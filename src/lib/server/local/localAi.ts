import { randomUUID } from "node:crypto";
import { accessSync, constants, createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { sizesFor } from "../../models";
import type { AppliedLora, CatalogView, DownloadPlan, Folder, ImportOffer, InstallItem, InstallPlan, LocalState, ModelSource, CatalogModel, CatalogRequest, HubCatalogView } from "../../models";
import { batchBlock } from "../../batch";
import type { JobInput } from "../../jobs";
import { Catalog } from "../civitai/catalog";
import { Civitai } from "../civitai/civitai";
import { planInstall } from "../civitai/plan";
import { Downloads, freeSpace, SPARE, targetFor, type Wanted } from "../hub/downloads";
import { HubCatalog, lineOf } from "../hub/discover";
import { Hub } from "../hub/hub";
import type { RequestOptions } from "../hub/remote";
import { SdxlWorker } from "../hub/sdxl";
import { inspectAdapter, isAdapter } from "./adapter";
import { inspectFile, ModelError, readHeader } from "./checkpoint";
import { isDisconnected, isLoraFolder, nearest, onRoot, realFolder } from "./drives";
import { readGpu } from "./gpu";
import { outOfMemory } from "./mac";
import { LocalEngine, LORA_TAG, LORA_TAG_PROBLEM } from "./engine";
import { FileHashes } from "./hashes";
import { LoraPreferences } from "./loraPrefs";
import { LoraLibrary } from "./loras";
import { ModelRegistry, type Destination } from "./registry";
import type { Uploads } from "../uploads";
import { ModelScan, checkFolder, suggestFolders } from "./scan";
import { FolderWatch } from "./watch";

const SYNC_AGAIN_MS = 10 * 60_000;

interface Options {
  token?: string | null;
  hub?: string;
  civitaiKey?: string | null;
  civitai?: string;
  home?: string;
  loraFolder?: string | null;
  /** Suggested for checkpoints until the user chooses a folder. */
  modelFolder?: string;
  uploads?: Uploads;
  /** Whose pictures were imported. Without a catalog of their own, that is whose LoRAs are listed. */
  creator?: () => string | null;
  /** Has the bundled worker for SDXL. */
  worker?: SdxlWorker;
  free?: (folder: string) => number;
  retryMs?: readonly number[];
  /** Everything is in one storage folder, as on a Mac, so new LoRAs go to its folder for them. */
  oneStorage?: boolean;
}

type HubIdentity = Pick<Wanted, "repo" | "revision" | "file" | "size" | "sha256">;

const repoOf = ({ modelId, versionId }: Pick<InstallItem, "modelId" | "versionId">) => `civitai/${modelId}-${versionId}`;

/** Everything behind the Model Library and Settings. */
export class LocalAi {
  readonly registry: ModelRegistry;
  readonly engine: LocalEngine;
  readonly scan: ModelScan;
  readonly hub: Hub;
  readonly downloads: Downloads;
  readonly loras: LoraLibrary;
  readonly loraPrefs: LoraPreferences;
  /** Looks for changed adapters while the page asks for the state. */
  readonly watch: FolderWatch;
  readonly catalog: Catalog;
  /** Models found on Hugging Face. */
  readonly models: HubCatalog;
  /** Files on this computer with the content of a found model. */
  private here = new Map<string, string>();
  private comparing: { stop: AbortController; again: boolean; done: Promise<void> } | null = null;
  private comparedOnce = false;
  private readonly civitai: Civitai;
  private civitaiKey: string | null;
  private syncing: { step: string; done: Promise<void> } | null = null;
  private syncedAt = 0;
  private suggested: CatalogView["suggested"] = [];
  private readonly hashes: FileHashes;
  private readonly home: string;
  private readonly uploads: Uploads | undefined;
  private readonly loraFolder: string | null;
  private readonly modelFolder: string;
  private readonly worker: SdxlWorker;
  /** The last file that was checked for an import. */
  private offer: (ModelSource & ImportOffer) | null = null;

  private readonly creatorHere: () => string | null;
  /** Puts notes and pictures next to a new LoRA, before it is read. */
  accompany: ((sha256: string, target: string) => Promise<void>) | null = null;

  constructor(
    dataDir: string,
    engineFolder: string,
    { token = null, hub, civitaiKey = null, civitai, home = homedir(), loraFolder = null, modelFolder = path.join(dataDir, "models"), worker = new SdxlWorker(null), uploads, creator = () => null, free, retryMs, oneStorage = false }: Options = {},
  ) {
    this.home = home;
    this.creatorHere = creator;
    this.loraFolder = loraFolder;
    this.modelFolder = modelFolder;
    this.worker = worker;
    this.registry = new ModelRegistry(path.join(dataDir, "models"), (oneStorage && loraFolder) || undefined);
    this.hashes = new FileHashes(this.registry.folder);
    this.loras = new LoraLibrary(this.registry.folder, this.hashes);
    this.engine = new LocalEngine(engineFolder, this.registry, this.hashes, this.loras, uploads);
    this.engine.memory = async (device) => {
      // A Mac shares its memory, so a full one is normal. Pictures only wait when macOS says that none is left.
      if (this.engine.mac) return (await outOfMemory()) ? { free: 0, total: totalmem() } : null;
      const gpu = await readGpu();
      return gpu?.name === device ? { free: (gpu.totalMb - gpu.usedMb) * 1024 ** 2, total: gpu.totalMb * 1024 ** 2 } : null;
    };
    this.uploads = uploads;
    this.loraPrefs = new LoraPreferences(this.registry.folder);
    this.scan = new ModelScan(this.registry, home, loraFolder, modelFolder);
    this.watch = new FolderWatch(
      () => this.scan.snapshot(),
      () => {
        this.scan.refreshAdapters();
        return this.loras.update(this.scan.adapters());
      },
    );
    this.hub = new Hub(token, hub);
    this.models = new HubCatalog(this.registry.folder, this.hub, () => this.compare(), hub ? 0 : undefined); // a stand-in for tests has small files
    this.civitai = new Civitai(civitaiKey, civitai);
    this.civitaiKey = civitaiKey;
    this.catalog = new Catalog(this.registry.folder, this.civitai);
    this.downloads = new Downloads(this.registry.folder, this.hashes, {
      worker,
      open: async (wanted, options) => (wanted.from ? readLocal(wanted.from, options) : wanted.civitai ? this.civitai.file(wanted.civitai, options) : this.hub.file(wanted.repo, wanted.revision, wanted.file, options)),
      inspect: ({ kind }, file) => void (kind === "lora" ? inspectAdapter(file) : inspectModel(file)),
      finish: async ({ kind, repo, revision, file, sha256 }, target) => {
        if (kind !== "lora") return this.register(target, { repo, revision, file, sha256 });
        await this.accompany?.(sha256, target);
        return this.loras.add(target);
      },
      free,
      atOnce: () => this.registry.atOnce,
      retryMs,
    });
    this.downloads.begin();
  }

  async view(): Promise<LocalState> {
    if (this.scan.view() !== null) this.watch.keep(); // the first look is up to the page
    return {
      models: this.registry.list((file) => this.hashes.peek(file)),
      loras: this.loras.list(),
      loraPrefs: this.loraPrefs.view(),
      checking: this.loras.checking,
      civitaiKey: this.civitai.hasKey,
      selected: this.registry.selected,
      found: this.scan.view(),
      folders: this.scan.folders(),
      downloads: this.downloads.view(),
      atOnce: this.registry.atOnce,
      downloadSpeed: this.downloads.speed,
      downloadFolder: describeFolder(this.registry.downloads),
      modelFolder: this.modelDestination(),
      hubToken: this.hub.hasToken,
      devices: await this.engine.listDevices(),
      device: this.registry.device,
      demo: this.engine.off !== null,
      memoryProfile: this.engine.mac?.label ?? null,
      automatic: (await this.engine.automaticDevice()).name,
    };
  }

  async chooseDevice(device: unknown) {
    if (device !== "auto" && !(await this.engine.listDevices()).some(({ id }) => id === device)) throw new ModelError("That device isn't available.");
    this.registry.device = device as string;
  }

  /** Lists what is in the folders. Adapters are then read in the background. */
  look() {
    this.scan.run();
    void this.loras.update(this.scan.adapters()).catch((error: unknown) => console.error("[azulejo] reading adapters failed:", error instanceof Error ? error.message : "unknown error"));
  }

  /** Adds files from the file picker, of either kind. */
  async pick(file: string) {
    if (path.extname(file).toLowerCase() === ".safetensors" && isAdapter(readHeader(file).header)) await this.loras.add(file);
    else await this.add(file);
  }

  /** Checks a local request against what is really here, and names its adapters. */
  prepare(input: JobInput): JobInput {
    if (LORA_TAG.test(input.prompt)) throw new ModelError(LORA_TAG_PROBLEM);
    if (input.settings?.people?.some(({ prompt, face }) => LORA_TAG.test(prompt) || LORA_TAG.test(face))) throw new ModelError(LORA_TAG_PROBLEM);
    if (input.settings?.edit) this.checkEdit(input);
    const loras = input.settings?.loras;
    if (!input.settings || !loras) return input;
    return { ...input, settings: { ...input.settings, loras: this.checkLoras(input.model, loras) } };
  }

  /** The engine would stretch a picture of another size, so it has to fit exactly. */
  private checkEdit({ model, aspectRatio, settings }: JobInput) {
    const { family, variant } = this.registry.resolve(model);
    if (family === "flux") throw new ModelError("Changing a picture needs a Stable Diffusion model. Choose another one.");
    const [width, height] = sizesFor(family, variant ?? "standard")[aspectRatio];
    const { image, mask } = settings!.edit!;
    for (const [id, what] of [[image, "picture"], ...(mask ? [[mask, "mask"]] : [])]) {
      const file = this.uploads?.find(id);
      if (file?.type !== "image") throw new ModelError(`The ${what} isn't here anymore. Choose it again.`);
      if (file.width !== width || file.height !== height) throw new ModelError(`The ${what} must be ${width} × ${height} pixels for this model.`);
    }
  }

  /** The same adapters with their published names, if every file is unchanged and fits the model. */
  checkLoras(model: unknown, loras: readonly AppliedLora[]): AppliedLora[] {
    this.loras.resolve(loras, this.registry.resolve(typeof model === "string" ? model : "").family);
    return loras.map((lora) => this.catalog.identify(lora));
  }

  // ---------- Civitai ----------

  expand(typed: string) {
    return typed.trim().replace(/^~(?=\/)/, this.home);
  }

  catalogView(): CatalogView {
    const scanned = this.scan.folders().map(({ path: folder }) => `${folder}${path.sep}`);
    const suggested = this.suggested.filter((each) => !scanned.some((folder) => `${each.path}${path.sep}`.startsWith(folder)));
    return { ...this.catalog.view(), working: this.syncing?.step ?? null, suggested };
  }

  /** Imports, scans, matches and refreshes. Downloads nothing. Asking twice does the work once. */
  sync(again = true): void {
    if (this.syncing || (!again && Date.now() - this.syncedAt < SYNC_AGAIN_MS)) return;
    const sync = { step: "Looking for LoRAs on this computer.", done: Promise.resolve() };
    this.syncing = sync;
    sync.done = (async () => {
      let problem: unknown;
      try {
        this.catalog.seed(this.home);
      } catch (error) {
        problem = error;
      }
      const creator = this.creatorHere();
      if (creator && !this.catalog.view().creator && this.catalog.models.length === 0) this.catalog.creator = creator;
      this.look();
      const suggesting = suggestFolders(this.home).then((found) => (this.suggested = found));
      const checking = this.civitaiKey ? this.civitai.recheck(this.civitaiKey) : null;
      await Promise.all([this.loras.settled(), suggesting, checking]);
      sync.step = "Asking Civitai what is published.";
      if (this.catalog.view().creator || this.catalog.models.length > 0) await this.catalog.refresh();
      this.syncedAt = Date.now();
      if (problem) throw problem;
    })()
      .catch((error: unknown) => console.error("[azulejo] sync failed:", error instanceof Error ? error.message : "unknown error"))
      .finally(() => (this.syncing = null));
  }

  async synced() {
    await this.syncing?.done;
  }

  /** A key that was added or changed while the app is open. */
  async useCivitaiKey(key: string) {
    this.civitaiKey = key.trim() || null;
    this.civitai.use(this.civitaiKey);
    if (this.civitaiKey) await this.civitai.recheck(this.civitaiKey);
  }

  civitaiState() {
    return !this.civitai.hasKey ? ("missing" as const) : this.civitai.refused ? ("refused" as const) : ("ready" as const);
  }

  /** Where new LoRAs go, and what can still be promised there. */
  newLoras() {
    const { path: folder, writable } = describeFolder(this.registry.downloads);
    const { free, needed } = this.downloads.space(folder, 0);
    return { path: folder, writable, free: writable ? Math.max(0, free - needed) : 0 };
  }

  checkCivitaiKey(key: string) {
    return this.civitai.check(key.trim());
  }

  /** What installing the missing adapters would do. Starts nothing. */
  installPlan(modelId?: unknown): InstallPlan {
    const models = this.registry.list();
    const base = models.find(({ id }) => id === modelId) ?? models.find(({ id }) => id === this.registry.selected) ?? models.find(({ available }) => available);
    const folder = this.registry.downloads;
    const { free, writable } = describeFolder(folder);
    const outcome = planInstall(this.catalog.models, this.loras.list(), base?.family ?? "sdxl", new Set(this.downloads.unfinished().map(({ sha256 }) => sha256)));
    const checked = (items: InstallItem[]) =>
      items.map((item) => {
        const target = targetFor(folder, repoOf(item), item.file);
        return existsSync(target) ? { ...item, conflict: target } : item;
      });
    return {
      ...outcome,
      items: checked(outcome.items),
      upgrades: checked(outcome.upgrades),
      base: base?.name ?? "any SDXL checkpoint",
      folder,
      free: writable ? Math.max(0, this.downloads.space(folder, 0).free - this.downloads.space(folder, 0).needed) : free,
      writable,
      key: this.civitaiState(),
    };
  }

  /** Starts exactly the files the user approved. If anything about them changed since, nothing starts. */
  install(modelId: unknown, approved: unknown, folder: unknown) {
    const plan = this.installPlan(modelId);
    if (folder !== plan.folder) throw new ModelError("The destination changed. Review the list again.");
    if (!Array.isArray(approved)) throw new ModelError("Select at least one LoRA.");
    const offered = [...plan.items, ...plan.upgrades];
    const chosen = new Map<number, (typeof offered)[number]>();
    const unfinished = new Set(this.downloads.unfinished().map(({ sha256 }) => sha256));
    for (const each of approved as Partial<(typeof offered)[number]>[]) {
      if (typeof each?.sha256 === "string" && unfinished.has(each.sha256)) continue; // a second click
      const item = offered.find((known) => known.fileId === each?.fileId && known.versionId === each.versionId && known.modelId === each.modelId && known.sha256 === each.sha256 && known.size === each.size);
      if (!item) throw new ModelError("The list changed since you reviewed it. Nothing was started. Review it again.");
      chosen.set(item.fileId, item);
    }
    if (chosen.size === 0 && approved.length > 0) return; // all of it has already started
    const block = batchBlock(plan, [...chosen.values()]);
    if (block) throw new ModelError(block.reason);
    this.downloads.start(
      [...chosen.values()].map(({ modelId, versionId, fileId, model, version, file, size, sha256 }) => ({
        kind: "lora",
        title: `${model} ${version}`,
        // Also the folder's name, which keeps models with equal names apart.
        repo: repoOf({ modelId, versionId }),
        revision: `version ${versionId}, file ${fileId}`,
        file,
        size,
        sha256,
        civitai: { modelId, versionId, fileId },
      })),
      plan.folder,
      new Date().toISOString(),
    );
  }

  /** The LoRA here with the same content as a file, if there is one. */
  async sameLora(file: string): Promise<string | null> {
    const sha256 = await this.hashes.of(file);
    return this.loras.list().some((lora) => lora.sha256 === sha256) ? sha256 : null;
  }

  /** Adds a file, or finds the entry that already has the same content. */
  async add(file: string) {
    if (!this.registry.known(file)) {
      for (const each of this.registry.list()) {
        if (each.available && (await this.hashes.same(each.path, file).catch(() => false))) return each;
      }
    }
    return this.registry.add(file, { parts: this.scan.components() });
  }

  addFolder(folder: unknown) {
    this.registry.folders = [...this.registry.folders, checkFolder(folder, this.home)];
    this.look();
  }

  removeFolder(folder: unknown) {
    this.registry.folders = this.registry.folders.filter((each) => each !== folder);
    this.look();
  }

  chooseDownloadFolder(folder: unknown) {
    this.registry.downloads = checkFolder(folder, this.home, true);
  }

  /** The chosen folder for checkpoints, or the suggested one, and why nothing can be saved there. */
  private modelDestination(): Folder {
    const chosen = this.registry.checkpoints;
    const folder = chosen?.path ?? this.modelFolder;
    const problem = unsuitable(folder, chosen, this.loraFolder);
    return { path: folder, free: problem ? 0 : Math.max(0, this.downloads.space(folder, 0).free - SPARE), writable: problem === null, problem };
  }

  chooseModelFolder(typed: unknown) {
    const folder = checkFolder(typed, this.home, true);
    const problem = unsuitable(folder, null, this.loraFolder);
    if (problem) throw new ModelError(problem);
    this.registry.checkpoints = { path: folder, root: onRoot(folder) };
  }

  /** Works out what downloading a file would do. Reads its header and looks for the same file here first. Writes nothing. */
  async plan(repoId: string, name: string): Promise<DownloadPlan> {
    const repo = await this.hub.open(repoId);
    const file = repo.files.find(({ path }) => path === name);
    if (!file) throw new ModelError("That file isn't in the repository anymore. Open it again.");
    if (file.state === "unchecked") await this.hub.check(repo.id, repo.revision, file);
    const { path: folder, problem: unusable } = this.modelDestination();
    const identity = { repo: repo.id, revision: repo.revision, file: file.path, size: file.size, sha256: file.sha256 ?? "" };
    const special = this.worker.supports(identity);
    const unfit = file.state === "blocked" || file.state === "unchecked" ? file.note : !file.sha256 || !file.size ? "Hugging Face doesn't publish a size and checksum for this file, so it can't be verified." : !special && this.worker.isNamed(repo.id, file.path) ? "Hugging Face now publishes a different file under this name than the one this app knows, so it isn't installed. Look for a newer version of Open Generative AI." : null;
    const existing = unfit ? null : await this.sameFile(file.size, file.sha256!);
    const { target, conflict, taken } = unfit || existing ? { target: this.usualPlace(folder, identity), conflict: null, taken: null } : this.placeFor(folder, identity);
    const started = this.downloads.unfinished().some(({ sha256 }) => sha256 === file.sha256);
    let stopped: string | null = null;
    let saved = 0;
    let required = 0;
    if (special && !unusable && !existing && !started && existsSync(path.dirname(target))) {
      try {
        ({ partialBytes: saved, requiredBytes: required } = await this.worker.review(identity, realpathSync(path.dirname(target))));
      } catch (error) {
        if (!(error instanceof ModelError)) throw error;
        stopped = error.message;
      }
    }
    const space = unusable ? { needed: file.size + SPARE, free: 0, problem: null } : this.downloads.space(folder, file.size - saved);
    const needed = Math.max(space.needed, required);
    const full = space.problem ?? (!unusable && space.free < needed ? `There isn't enough space in ${folder}. Free some space, or choose a folder on another drive.` : null);
    return {
      repo: repo.id,
      revision: repo.revision,
      file,
      license: repo.license,
      folder,
      target,
      needed,
      free: space.free,
      saved,
      conflict,
      existing,
      started,
      importable: unfit === null,
      problem: unfit ?? (existing ? null : (unusable ?? stopped ?? full ?? taken)),
    };
  }

  private usualPlace(folder: string, file: HubIdentity) {
    return this.worker.supports(file) ? path.join(folder, path.basename(file.file)) : targetFor(folder, file.repo, file.file);
  }

  /** Where a file goes. Next to an unrelated file of the same name, it gets another one. */
  private placeFor(folder: string, file: HubIdentity) {
    const usual = this.usualPlace(folder, file);
    const used = (target: string) => existsSync(target) || this.downloads.unfinished().some((each) => each.target === target && each.sha256 !== file.sha256);
    if (!used(usual)) return { target: usual, conflict: null, taken: null };
    const target = targetFor(folder, file.repo, this.worker.supports(file) ? file.file : renamed(file));
    return { target, conflict: path.basename(usual), taken: used(target) ? `There are already other files at ${usual} and ${target}. Move one of them, or choose another folder.` : null };
  }

  /** Starts the download that a plan described. The commit and the folder have to be the ones the user saw. */
  async download(repoId: string, name: string, revision: string, folder: string) {
    this.startModel(await this.approved(repoId, name, revision, folder));
  }

  private async approved(repoId: string, name: string, revision: string, folder: string) {
    const plan = await this.plan(repoId, name);
    if (plan.revision !== revision) throw new ModelError("The repository changed in the meantime. Open it again.");
    if (plan.folder !== folder) throw new ModelError("The destination changed. Review the download again.");
    if (plan.existing) throw new ModelError("This file is already on your computer. Use the existing model.");
    if (plan.problem) throw new ModelError(plan.problem);
    return plan;
  }

  private startModel(plan: DownloadPlan, from?: string) {
    const real = checkFolder(plan.folder, this.home, true);
    this.downloads.start([{ ...wantedFrom(plan, real), ...(from && { from }) }], real);
  }

  // ---------- Models on Hugging Face ----------

  /** What was found so far. Asks nobody. */
  modelCatalog(): HubCatalogView {
    // What an earlier session found.
    if (!this.comparedOnce && this.models.items.length > 0 && !this.models.working) {
      this.comparedOnce = true;
      this.compare();
    }
    const installed = this.registry.list((file) => this.hashes.peek(file)).filter(({ available }) => available);
    const mine = new Set(installed.flatMap(({ sha256, source }) => [sha256, source?.sha256]));
    const lines = installed.map(({ name, path: file, family }) => ({ name, family, line: lineOf(path.basename(file)) }));
    return {
      refreshedAt: this.models.refreshedAt,
      working: this.models.working,
      comparing: this.comparing !== null,
      message: this.models.message,
      items: this.models.view().map((item) => {
        const existing = (item.sha256 && this.here.get(item.sha256)) || null;
        // Published under another version, so its content differs from the one that is here.
        const line = lineOf(item.repo);
        const other = item.recommended || item.alternative || existing || mine.has(item.sha256) || line.length < 8 ? undefined : lines.find((each) => each.family === item.family && each.line.startsWith(line));
        return { ...item, existing, alternative: item.alternative ?? (other ? `You have another version of it: ${other.name}.` : null) };
      }),
    };
  }

  /** Searches Hugging Face in the background. Downloads no model. */
  lookForModels(request: CatalogRequest) {
    if (request.refresh === true) this.models.refresh();
    else this.models.discover(request);
  }

  /** Finds out which of the found models are on this computer already, by their full content. Large files take a while, once. */
  private compare() {
    if (this.comparing) return void (this.comparing.again = true);
    const stop = new AbortController();
    const work = { stop, again: false, done: Promise.resolve() };
    this.comparing = work;
    work.done = this.locate(stop.signal)
      .catch((error: unknown) => {
        if (!stop.signal.aborted) console.error("[azulejo] comparing models failed:", error instanceof Error ? error.message : "unknown error");
      })
      .finally(() => {
        this.comparing = null;
        if (work.again && !stop.signal.aborted) this.compare();
      });
  }

  private async locate(signal: AbortSignal) {
    const sizes = this.scan.sizes();
    for (const { path: file, size, available } of this.registry.list()) if (available) sizes.set(size, [...new Set([file, ...(sizes.get(size) ?? [])])]);
    const here = new Map<string, string>();
    for (const size of new Set(this.models.items.filter(({ sha256, state }) => sha256 && state !== "blocked").map((item) => item.size))) {
      for (const file of sizes.get(size) ?? []) {
        const sha256 = await this.hashes.of(file, signal).catch(() => null);
        signal.throwIfAborted();
        if (sha256 && !here.has(sha256)) here.set(sha256, file);
        if (sha256 && !this.here.has(sha256)) this.here.set(sha256, file); // shown as soon as it is known
      }
    }
    this.here = here;
  }

  /** When the comparison is over. */
  async compared() {
    while (this.comparing) await this.comparing.done;
  }

  /** Starts exactly the models the user approved, at the commit that was checked. Ones that are already here are listed from where they are. */
  async downloadModels(approved: unknown, folder: unknown) {
    if (!Array.isArray(approved) || approved.length === 0) throw new ModelError("Select at least one model.");
    const { path: destination, problem } = this.modelDestination();
    if (problem) throw new ModelError(`${problem} Nothing was started.`);
    if (destination !== folder) throw new ModelError("The destination changed. Nothing was started. Review the models again.");
    const chosen = new Map<string, CatalogModel>();
    const view = this.modelCatalog().items;
    for (const each of approved as Partial<CatalogModel>[]) {
      const known = view.find(({ repo, file }) => repo === each?.repo && file === each.file);
      if (!known) throw new ModelError("That model isn't in the list anymore. Nothing was started. Review the models again.");
      if (known.revision !== each.revision || known.sha256 !== each.sha256 || known.size !== each.size) throw new ModelError(`${known.name} changed on Hugging Face in the meantime. Nothing was started. Review the models again.`);
      if ((known.state !== "ready" && known.state !== "untested") || !known.sha256) throw new ModelError(`${known.name} can't be downloaded. ${known.reason ?? ""} Nothing was started.`);
      if (this.worker.isNamed(known.repo, known.file) && !this.worker.supports({ ...known, sha256: known.sha256 })) throw new ModelError(`Hugging Face now publishes a different file for ${known.name} than the one this app knows. Nothing was started. Look for a newer version of Open Generative AI.`);
      if (!chosen.has(known.sha256)) chosen.set(known.sha256, known);
    }
    const started = new Set(this.downloads.unfinished().map(({ sha256 }) => sha256));
    const missing: Wanted[] = [];
    const here: [string, ModelSource][] = [];
    for (const { name, repo, revision, file, size, sha256 } of [...chosen.values()].filter((each) => !started.has(each.sha256!))) {
      const wanted = { repo, revision, file, size, sha256: sha256! };
      const existing = await this.sameFile(size, wanted.sha256);
      if (existing) {
        here.push([existing, { repo, revision, file, sha256: wanted.sha256 }]);
        continue;
      }
      const place = this.placeFor(destination, wanted);
      if (place.taken) throw new ModelError(`${name}: ${place.taken} Nothing was started.`);
      missing.push({ kind: "model", title: name, ...wanted, target: place.target });
    }
    if (missing.length > 0) {
      const real = checkFolder(destination, this.home, true);
      this.downloads.start(missing.map((each) => ({ ...each, target: path.join(real, path.relative(destination, each.target!)) })), real, new Date().toISOString());
    }
    for (const [file, source] of here) {
      this.here.set(source.sha256, file);
      await this.register(file, source);
    }
  }

  chooseAtOnce(count: unknown) {
    this.registry.atOnce = count as number;
    this.downloads.begin();
  }

  /** A token that was added, changed or removed while the app is open. */
  async useHubToken(token: string) {
    this.hub.use(token.trim() || null);
  }

  async checkHubToken(token: string) {
    await this.hub.account(token.trim());
  }

  /** Uses the local copy of a Hub file, and records where that content is published. */
  async useExisting(repoId: string, name: string) {
    const { repo, revision, file, existing } = await this.plan(repoId, name);
    if (!existing) throw new ModelError("That file isn't on this computer anymore.");
    this.registry.select(await this.register(existing, { repo, revision, file: file.path, sha256: file.sha256! }));
  }

  /** Checks that a file the user picked is exactly the published one. Changes nothing. */
  async checkImport(repoId: string, name: string, revision: string, picked: string): Promise<ImportOffer> {
    const { file, importable, problem, ...plan } = await this.plan(repoId, name);
    if (plan.revision !== revision) throw new ModelError("The repository changed in the meantime. Open it again.");
    if (!importable) throw new ModelError(problem!);
    if (path.extname(picked).toLowerCase() !== ".safetensors") throw new ModelError("Choose a file that ends in .safetensors. A browser gives a download its real name once it is complete.");
    let size: number;
    try {
      picked = realpathSync(picked);
      size = statSync(picked).size;
    } catch {
      throw new ModelError("That file can't be found.");
    }
    const count = (bytes: number) => bytes.toLocaleString("en");
    if (size !== file.size) throw new ModelError(`That isn't ${file.path}, or its download isn't complete. It has ${count(size)} bytes, and the published file has ${count(file.size)}.`);
    if ((await this.hashes.of(picked)) !== file.sha256) throw new ModelError(`That file has the size of ${file.path}, but its content doesn't match the published checksum. It wasn't changed or added.`);
    inspectModel(picked);
    this.offer = { id: randomUUID(), path: picked, repo: plan.repo, revision, file: file.path, sha256: file.sha256! };
    return { id: this.offer.id, path: picked };
  }

  /** Uses the checked file where it is, or copies it into the folder for checkpoints. The original always stays. */
  async finishImport(id: unknown, how: unknown, folder: string) {
    const offer = this.offer;
    if (!offer || offer.id !== id) throw new ModelError("Choose the downloaded file again.");
    const { path: file, repo, revision, file: name, sha256 } = offer;
    const source = { repo, revision, file: name, sha256 };
    if ((await this.hashes.of(file).catch(() => null)) !== source.sha256) throw new ModelError("That file changed or went away. Choose it again.");
    if (how === "here") this.registry.select(await this.register(file, source));
    else if (how === "copy") this.startModel(await this.approved(source.repo, source.file, source.revision, folder), file);
    else throw new ModelError("Choose whether to use the file where it is or to copy it.");
    this.offer = null;
  }

  /** Lists a verified file once, also when the same content is listed under another name. */
  private async register(file: string, source: ModelSource) {
    const known = this.registry.known(file) ? null : await this.installed(source.sha256, statSync(file).size);
    if (!known) return this.registry.add(file, { source, parts: this.scan.components() }).id;
    this.registry.attribute(known.id, source);
    return known.id;
  }

  /** A listed, unchanged model with this content. */
  private async installed(sha256: string, size: number) {
    for (const model of this.registry.list()) {
      if (model.available && model.size === size && (await this.hashes.of(model.path).catch(() => null)) === sha256) return model;
    }
    return null;
  }

  /** The full content decides, not the name. Looks at the list, the destination and every scanned folder. */
  private async sameFile(size: number, sha256: string) {
    const listed = this.registry.list().filter(({ available }) => available);
    for (const file of new Set([...listed.map((model) => model.path), ...this.scan.ofSize(size)])) {
      try {
        if (statSync(file).size === size && (await this.hashes.of(file)) === sha256) return file;
      } catch (error) {
        if ((error as Error).name === "AbortError") throw error; // closing: unknown isn't the same as missing
        // It went away.
      }
    }
    return null;
  }

  async close() {
    this.watch.close();
    await this.models.close();
    this.comparing?.stop.abort();
    await this.comparing?.done;
    this.engine.close();
    await this.downloads.close();
  }
}

/** What a reviewed plan downloads, in the folder's real place. */
function wantedFrom({ repo, revision, file: { path: file, size, sha256 }, folder, target }: DownloadPlan, real: string): Wanted {
  return { kind: "model", title: file.split("/").at(-1)!, repo, revision, file, size, sha256: sha256!, target: path.join(real, path.relative(folder, target)) };
}

function describeFolder(folder: string) {
  try {
    accessSync(folder, constants.W_OK);
    return { path: folder, free: Math.max(0, freeSpace(folder) - SPARE), writable: true };
  } catch {
    return { path: folder, free: 0, writable: false };
  }
}

/** Why checkpoints can't be saved in a folder, or null. A suggested one may not exist yet. */
function unsuitable(folder: string, chosen: Destination | null, loraFolder: string | null) {
  try {
    if (isDisconnected(folder) || (chosen?.root === false && onRoot(folder))) return `The drive for ${folder} isn't connected. Connect it, or choose another folder.`;
    if (chosen && !existsSync(folder)) return `The folder ${folder} isn't available. Connect its drive, or choose another folder.`;
    const real = realFolder(folder);
    if (isLoraFolder(real) || (loraFolder && `${real}${path.sep}`.startsWith(`${realFolder(loraFolder)}${path.sep}`))) return `${folder} is for LoRAs. Choose another folder for checkpoints.`;
    const start = nearest(folder);
    if (!statSync(start).isDirectory()) return `${start} is a file. Choose a folder.`;
    accessSync(start, constants.R_OK | constants.W_OK | constants.X_OK);
    return null;
  } catch {
    return `The folder ${folder} can't be written to. Choose another one.`;
  }
}

/** Adds the start of the checksum to the name, as in "model-31e35c80.safetensors". */
function renamed({ file, sha256 }: HubIdentity) {
  const { name, ext } = path.parse(file);
  return `${name}-${sha256.slice(0, 8)}${ext}`;
}

function inspectModel(file: string) {
  if (inspectFile(file).role !== "checkpoint") throw new ModelError("This is only a part of a model, so it can't be used on its own.");
}

/** Answers like a download server, from a file on this computer. */
function readLocal(file: string, { headers, signal }: RequestOptions) {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    throw new ModelError(`The file ${file} isn't there anymore, so it can't be copied.`);
  }
  const start = Number(/^bytes=(\d+)-$/.exec(headers?.Range ?? "")?.[1] ?? 0);
  const body = Readable.toWeb(createReadStream(file, { start, signal })) as ReadableStream<Uint8Array>;
  return new Response(body, { status: start > 0 ? 206 : 200, headers: { "content-length": String(size - start), ...(start > 0 && { "content-range": `bytes ${start}-${size - 1}/${size}` }) } });
}
