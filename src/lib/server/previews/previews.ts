import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { LocalLora } from "../../models";
import type { PreviewGallery, PreviewImage, PreviewKin, PreviewMatch, PreviewModel, PreviewState } from "../../previews";
import { isUsername } from "../civitai/civitai";
import type { Db } from "../db";
import { KnownError } from "../errors";
import { inspectImage } from "../image";
import { isDisconnected, nearest } from "../local/drives";
import { CivitaiImages, type PostedImage, type ProfileModel, type SourceImage } from "../training/civitaiImages";
import { save } from "../training/store";
import { closest, sketchOf, type Sketch } from "./likeness";
import { FolderLock } from "./lock";

const FOLDER = /^[a-z0-9][a-z0-9-]{0,80}$/;
/** Covers that the user chose from their own files, by the content of the LoRA. No model's folder can have this name. */
const COVERS = "_covers";
const COVER = /^([0-9a-f]{64})-([0-9a-f]{16})\.(webp|png|jpg)$/;
const MAX_COVER = 30 * 1024 * 1024;
const FILE = /^preview-\d{2,4}\.(webp|png|jpg)$/;
const NEEDED_BYTES = 1e9;
const AT_ONCE = 3;
export const SYNC_EVERY_MS = 24 * 60 * 60_000;
const RETRY_MS = 60 * 60_000;

interface SavedImage extends PostedImage {
  file: string | null;
  sha256: string | null;
  size: number;
  sameAs: number | null;
  problem: string | null;
}

/** metadata.json: everything about one model, so that the pictures can be used without internet and without this app. */
interface Saved {
  version: 1;
  modelId: number;
  name: string;
  url: string;
  creator: string;
  description: string;
  subject: string;
  strength: number | null;
  blocked: string | null;
  versions: Omit<ProfileModel["versions"][number], "images">[];
  /** The user's choice. Without one, it's the best portrait, or the first picture. */
  cover: number | null;
  images: SavedImage[];
  checkedAt: number;
}

interface Profile {
  creator: string;
  auto: boolean;
  syncedAt: number | null;
  triedAt: number | null;
}

type Report = (done: number, total: number, label?: string) => void;
interface Task {
  label: string;
  done: number;
  total: number;
  bytes: number;
  work: (report: Report) => Promise<void>;
}

/** Whom a LoRA shows, as it is remembered. */
interface Person {
  sha256: string;
  model: number | null;
  by: PreviewMatch["by"] | PreviewKin["by"];
  compared: string | null;
}

interface Options {
  db: Db;
  /** LoRAs trained here, with the published model whose pictures they were trained on. */
  trained?: () => readonly { sha256: string; modelId: number | null }[];
  /** ".../LoRAs/Previews". It is only created when there is something to store. */
  folder: string;
  /** For what is only known on this computer. */
  data: string;
  loras: () => readonly LocalLora[];
  civitai?: string;
  /** The best portrait among photographs, by content, or null while that isn't known. */
  best?: (images: readonly string[]) => string | null;
  /** The same for the same photograph, however it was stored. Null while that isn't known. */
  print?: (sha256: string) => string | null;
  now?: () => number;
}

class PreviewError extends KnownError {}

/** The pictures of a creator's own LoRAs, kept next to the LoRAs. It never changes or removes a LoRA. */
export class Previews {
  private readonly civitai: CivitaiImages;
  private readonly lock: FolderLock;
  private readonly tasks: Task[] = [];
  private task: Task | null = null;
  private problems: string[] = [];
  private stopping = false;
  private readonly cache = new Map<string, { stamp: string; saved: Saved }>();
  private weights: Record<string, string> | null = null;
  private weighing = false;
  private comparing = false;
  private closed = false;

  constructor(private readonly options: Options) {
    this.civitai = new CivitaiImages(options.civitai);
    this.lock = new FolderLock(path.join(options.folder, ".owner.json"));
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  // ---------- Reading ----------

  private problem(): string | null {
    const { folder } = this.options;
    if (isDisconnected(folder)) return `The drive with ${folder} isn't connected. Nothing is stored anywhere else instead.`;
    return this.lock.elsewhere() ? "Another Open Generative AI is importing pictures into this folder. You can look, but not change anything." : null;
  }

  private profile(): Profile {
    const empty: Profile = { creator: "", auto: true, syncedAt: null, triedAt: null };
    try {
      return { ...empty, ...(JSON.parse(readFileSync(path.join(this.options.folder, "profile.json"), "utf8")) as Partial<Profile>) };
    } catch {
      return empty;
    }
  }

  private setProfile(change: Partial<Profile>) {
    save(path.join(this.options.folder, "profile.json"), { ...this.profile(), ...change });
  }

  /** Every model with pictures, by folder. Files that another copy of the app changed are read again. */
  private all(): Map<string, Saved> {
    const { folder } = this.options;
    const found = new Map<string, Saved>();
    if (!existsSync(folder)) return found;
    for (const name of readdirSync(folder)) {
      if (!FOLDER.test(name)) continue;
      const stat = statSync(path.join(folder, name, "metadata.json"), { throwIfNoEntry: false });
      if (!stat) continue;
      const stamp = `${stat.mtimeMs} ${stat.size} ${stat.ino}`;
      let known = this.cache.get(name);
      if (known?.stamp !== stamp) {
        try {
          known = { stamp, saved: JSON.parse(readFileSync(path.join(folder, name, "metadata.json"), "utf8")) as Saved };
          if (!Number.isSafeInteger(known.saved.modelId) || !Array.isArray(known.saved.images)) continue;
          this.cache.set(name, known);
        } catch {
          continue;
        }
      }
      found.set(name, known.saved);
    }
    return found;
  }

  private find(id: unknown): { name: string; saved: Saved } {
    for (const [name, saved] of this.all()) if (saved.modelId === Number(id)) return { name, saved };
    throw new PreviewError("There are no pictures of that model here.", 404);
  }

  private write(name: string, saved: Saved) {
    save(path.join(this.options.folder, name, "metadata.json"), saved);
    this.cache.delete(name); // two changes can happen within one tick of the clock
  }

  /** Where a picture is stored, or null when it isn't here. */
  private stored(name: string, { images }: Saved, image: SavedImage): { file: string; sha256: string } | null {
    const owner = image.sameAs === null ? image : images.find(({ id }) => id === image.sameAs);
    if (!owner?.file || !owner.sha256 || !FILE.test(owner.file)) return null;
    const file = path.join(this.options.folder, name, owner.file);
    return statSync(file, { throwIfNoEntry: false })?.size === owner.size ? { file, sha256: owner.sha256 } : null;
  }

  private show(name: string, saved: Saved): PreviewModel {
    const here = saved.images.filter((image) => this.stored(name, saved, image));
    const cover = here.find(({ id }) => id === saved.cover) ?? this.bestOf(name, saved, here) ?? here[0];
    return {
      id: saved.modelId,
      name: saved.name,
      folder: name,
      url: saved.url,
      creator: saved.creator,
      versions: saved.versions.map(({ id, name, baseModel, words }) => ({ id, name, baseModel, words })),
      strength: saved.strength,
      changed: saved.cover !== null,
      cover: cover ? { id: cover.id, here: this.stored(name, saved, cover)!.sha256.slice(0, 16) } : null,
      images: saved.images.length,
      here: here.length,
      unique: here.filter(({ sameAs }) => sameAs === null).length,
      bytes: here.reduce((sum, { size, sameAs }) => sum + (sameAs === null ? size : 0), 0),
      problems: saved.images.filter((image) => image.problem && !here.includes(image)).length,
      blocked: saved.blocked,
      checkedAt: saved.checkedAt,
    };
  }

  /** The best portrait among them, as far as they have been judged. The user's own choice goes before it. */
  private bestOf(name: string, saved: Saved, here: SavedImage[]): SavedImage | undefined {
    if (!this.options.best || saved.cover !== null) return undefined;
    const byContent = new Map(here.filter(({ sameAs }) => sameAs === null).map((image) => [image.sha256!, image]));
    // A photograph that was published for two people doesn't tell them apart, so it is the last choice.
    // Civitai stores it anew for each page, so its content differs and only its looks are the same.
    const marks = (sha256: string | null) => (sha256 ? [sha256, this.options.print?.(sha256) ?? sha256] : []);
    const others = new Set([...this.all().values()].flatMap((each) => (each.modelId === saved.modelId ? [] : each.images.flatMap(({ sha256 }) => marks(sha256)))));
    const best = this.options.best([...byContent.keys()].filter((sha256) => !marks(sha256).some((mark) => others.has(mark)))) ?? this.options.best([...byContent.keys()]);
    return best === null ? undefined : byContent.get(best);
  }

  /** Every LoRA on this computer that shows this person. They share one cover. */
  private lorasOf(model: number, lora?: unknown): string[] {
    const saved = [...this.all().values()];
    const matches = this.match(saved);
    const kin = this.kin(matches, saved);
    return [...new Set([...(typeof lora === "string" ? [lora] : []), ...Object.keys(matches).filter((sha256) => matches[sha256].model === model), ...Object.keys(kin).filter((sha256) => kin[sha256].model === model)])];
  }

  view(): PreviewState {
    const { creator, auto, syncedAt } = this.profile();
    const models = [...this.all()];
    const matches = this.match(models.map(([, saved]) => saved));
    const kin = this.kin(matches, models.map(([, saved]) => saved));
    return {
      folder: this.options.folder,
      creator,
      auto,
      syncedAt,
      problem: this.problem(),
      task: this.task && { label: this.task.label, done: this.task.done, total: this.task.total, bytes: this.task.bytes },
      waiting: this.tasks.length,
      problems: this.problems,
      models: models.map(([name, saved]) => this.show(name, saved)).sort((a, b) => a.folder.localeCompare(b.folder)),
      matches,
      kin,
      comparing: this.comparing,
      covers: Object.fromEntries([...this.covers()].map(([lora, file]) => [lora, COVER.exec(file)![2]])),
    };
  }

  /** What the pages of the models say about whom they show, by model. */
  people(): Map<number, Pick<Saved, "name" | "description" | "subject" | "blocked">> {
    return new Map([...this.all().values()].map(({ modelId, name, description, subject, blocked }) => [modelId, { name, description, subject, blocked }]));
  }

  /** Asks Civitai about one model. Stores nothing. */
  lookUp(id: number) {
    return this.civitai.one(id);
  }

  /** Imports the pictures that the maker of one model posted for it. */
  addModel(id: number) {
    this.add("Reading a model's page", async (report) => {
      const found = await this.civitai.one(id);
      if (!found || found.model.blocked) return;
      await this.update(found.creator, found.model);
      await this.download([...this.all()].filter(([, saved]) => saved.modelId === id).map(([name]) => name), report);
    });
  }

  /** Asks Civitai whether it knows exactly this file, and imports the pictures of its page. Only the checksum is sent. */
  findOnline(lora: unknown) {
    if (!this.options.loras().some(({ sha256 }) => sha256 === lora)) throw new PreviewError("That LoRA isn't on this computer anymore.", 404);
    this.add("Looking for a LoRA on Civitai", async (report) => {
      const id = await this.civitai.modelOf(lora as string);
      const found = id === null ? null : await this.civitai.one(id);
      if (!found || found.model.blocked) return;
      await this.update(found.creator, found.model);
      await this.download([...this.all()].filter(([, saved]) => saved.modelId === id).map(([name]) => name), report);
    });
  }

  gallery(id: unknown): PreviewGallery {
    const { name, saved } = this.find(id);
    return {
      ...this.show(name, saved),
      path: path.join(this.options.folder, name),
      subject: saved.subject,
      pictures: saved.images.map(({ id, versionId, url, width, height, prompt, negative, details, createdAt, sameAs, problem }, at): PreviewImage => {
        const file = this.stored(name, saved, saved.images[at]);
        return { id, versionId, original: url, page: `https://civitai.com/images/${id}`, width, height, prompt, negative, details, createdAt, sameAs, here: file && file.sha256.slice(0, 16), problem: file ? null : problem };
      }),
    };
  }

  /** Whose LoRAs these are, once they were imported. */
  get creator(): string | null {
    return this.profile().creator || null;
  }

  /** Every picture of the user's own models and of women, with its file here, if there is one. Shoes and styles of others only have a gallery. */
  references(): (Pick<PreviewImage, "id" | "versionId" | "width" | "height" | "prompt" | "negative" | "details" | "createdAt" | "page"> & { model: number; name: string; file: string | null; sha256: string | null })[] {
    const mine = this.profile().creator.toLowerCase();
    return [...this.all()].flatMap(([folder, saved]) => saved.blocked || (saved.creator.toLowerCase() !== mine && saved.subject !== "woman") ? [] : saved.images.map((image) => {
      const { id, versionId, width, height, prompt, negative, details, createdAt } = image;
      const here = this.stored(folder, saved, image);
      return { id, versionId, width, height, prompt, negative, details, createdAt, page: `https://civitai.com/images/${id}`, model: saved.modelId, name: saved.name, file: here?.file ?? null, sha256: here?.sha256 ?? null };
    }));
  }

  /** The file of one picture. The page names it by number, never by path. */
  file(model: unknown, image: unknown): string {
    const { name, saved } = this.find(model);
    const wanted = saved.images.find(({ id }) => id === Number(image));
    const file = wanted && this.stored(name, saved, wanted);
    if (!file) throw new PreviewError("That picture isn't on this computer.", 404);
    return file.file;
  }

  /** Covers from the user's own files, by the SHA-256 of their LoRA. */
  private covers(): Map<string, string> {
    const folder = path.join(this.options.folder, COVERS);
    return new Map(existsSync(folder) ? readdirSync(folder).flatMap((name) => (COVER.test(name) ? [[name.slice(0, 64), name] as const] : [])) : []);
  }

  coverFile(lora: unknown): string {
    const name = this.covers().get(String(lora));
    if (!name) throw new PreviewError("This LoRA has no cover of its own.", 404);
    return path.join(this.options.folder, COVERS, name);
  }

  /** What the training studio needs to take over chosen pictures. */
  sources(model: unknown, images: unknown) {
    const { saved } = this.find(model);
    if (saved.blocked) throw new PreviewError(saved.blocked);
    const chosen = Array.isArray(images) ? saved.images.filter(({ id, sameAs }) => images.includes(id) && (sameAs === null || !images.includes(sameAs))) : [];
    if (chosen.length === 0) throw new PreviewError("Choose at least one picture.");
    const { modelId, name, creator, url, subject, versions } = saved;
    return { model: { id: modelId, name, creator, url, subject, versionIds: versions.map(({ id }) => id), words: [...new Set(versions.flatMap(({ words }) => words))] }, images: chosen.map(({ id, url, versionId }): SourceImage => ({ id, url, versionId })) };
  }

  // ---------- Matching ----------

  /** Only content counts. File names say nothing about what is in a file. */
  private match(models: Saved[]): Record<string, PreviewMatch> {
    const bySha = new Map<string, PreviewMatch>();
    const byWeights = new Map<string, PreviewMatch>();
    const published = new Map<string, string>();
    for (const { modelId: model, versions } of models) {
      for (const { id: version, files } of versions) {
        for (const { sha256, weights } of files) {
          bySha.set(sha256, { model, version, by: "sha256" });
          if (weights) byWeights.set(weights, { model, version, by: "weights" });
          if (weights) published.set(sha256, weights);
        }
      }
    }
    const matches: Record<string, PreviewMatch> = {};
    const rest: LocalLora[] = [];
    const loras = bySha.size > 0 ? this.options.loras() : [];
    for (const lora of loras) {
      const found = bySha.get(lora.sha256);
      if (found) matches[lora.sha256] = found;
      else rest.push(lora);
    }
    // Only when a published file has no exact copy here can one be here with other notes in it.
    const missing = [...published].filter(([sha256]) => !matches[sha256]);
    if (missing.length === 0 || rest.length === 0) return matches;
    this.weights ??= readWeights(this.weightsFile());
    for (const { sha256 } of rest) {
      const found = byWeights.get(this.weights[sha256]);
      if (found) matches[sha256] = found;
    }
    void this.weigh(rest.filter(({ sha256 }) => !(sha256 in this.weights!)));
    return matches;
  }

  private remembered(): Map<string, Person> {
    return new Map((this.options.db.prepare("SELECT sha256, model, by, compared FROM lora_people").all() as Person[]).map((row) => [row.sha256, row]));
  }

  private keep(rows: readonly Person[]) {
    if (rows.length === 0) return;
    const put = this.options.db.prepare("INSERT INTO lora_people (sha256, model, by, compared, at) VALUES (@sha256, @model, @by, @compared, @at) ON CONFLICT (sha256) DO UPDATE SET model = excluded.model, by = excluded.by, compared = excluded.compared, at = excluded.at");
    this.options.db.transaction(() => rows.forEach((row) => put.run({ ...row, at: this.now() })))();
  }

  /** LoRAs that aren't a published file, but show someone who has pictures here. Names never decide that. */
  private kin(matches: Record<string, PreviewMatch>, models: Saved[]): Record<string, PreviewKin> {
    const kin: Record<string, PreviewKin> = {};
    const loras = models.length > 0 ? this.options.loras() : [];
    if (loras.length === 0) return kin;
    const shown = new Set(models.filter(({ blocked }) => !blocked).map(({ modelId }) => modelId));
    const known = this.remembered();
    const trained = new Map((this.options.trained?.() ?? []).map(({ sha256, modelId }) => [sha256, modelId]));
    const against = checksum(Buffer.from(Object.keys(matches).sort().join())).slice(0, 16);
    const news: Person[] = [];
    const unclear: LocalLora[] = [];
    for (const lora of loras) {
      const { sha256 } = lora;
      const old = known.get(sha256);
      const match = matches[sha256];
      const taught = trained.get(sha256) ?? null;
      const now: Person | null = match
        ? { sha256, model: match.model, by: match.by, compared: null }
        : old?.by === "chosen"
          ? old
          : taught !== null
            ? { sha256, model: taught, by: "training", compared: null }
            : old?.by === "training" || (old?.by === "likeness" && (old.model !== null || old.compared === against))
              ? old
              : null;
      if (!now) {
        unclear.push(lora);
        continue;
      }
      if (now !== old && (now.model !== old?.model || now.by !== old.by)) news.push(now);
      if (!match && now.model !== null && shown.has(now.model)) kin[sha256] = { model: now.model, by: now.by as PreviewKin["by"] };
    }
    this.keep(news);
    // Files whose content is still being recognized may belong to someone after all.
    if (unclear.length > 0 && !this.weighing) void this.compare(unclear, loras.filter(({ sha256 }) => matches[sha256] && shown.has(matches[sha256].model)), matches, against);
    return kin;
  }

  /** Reads a little of every LoRA. It takes some seconds, once for each new one. */
  private async compare(unclear: LocalLora[], published: LocalLora[], matches: Record<string, PreviewMatch>, against: string) {
    if (this.comparing || this.closed) return;
    this.comparing = true;
    try {
      const read = ({ path: file }: LocalLora) => sketchOf(file).catch(() => null);
      const known: { model: number; family: string; sketch: Sketch }[] = [];
      for (const lora of published) {
        if (this.closed) return;
        const sketch = await read(lora);
        if (sketch) known.push({ model: matches[lora.sha256].model, family: lora.family, sketch });
      }
      for (const lora of unclear) {
        const sketch = known.length > 0 ? await read(lora) : null;
        if (this.closed) return;
        const model = sketch && closest(sketch, known.filter(({ family }) => family === lora.family));
        // The user may have said it in the meantime.
        if (this.remembered().get(lora.sha256)?.by !== "chosen") this.keep([{ sha256: lora.sha256, model, by: "likeness", compared: against }]);
      }
    } catch (error) {
      console.error("[azulejo] LoRAs couldn't be compared:", error instanceof Error ? error.message : "unknown error");
    } finally {
      this.comparing = false;
    }
  }

  /** The user says whom a LoRA shows, or that it's nobody with pictures here. */
  link(lora: unknown, model: unknown) {
    const found = this.options.loras().find(({ sha256 }) => sha256 === lora);
    if (!found) throw new PreviewError("That LoRA isn't on this computer.", 404);
    if (this.match([...this.all().values()])[found.sha256]) throw new PreviewError("That is the published file itself. Its pictures are certain.");
    const person = model === null || model === undefined ? null : this.find(model).saved;
    if (person?.blocked) throw new PreviewError(person.blocked);
    this.keep([{ sha256: found.sha256, model: person?.modelId ?? null, by: "chosen", compared: null }]);
  }

  /** Looks at every LoRA again that nobody was found for. What the user chose stays. */
  matchAgain() {
    this.options.db.prepare("DELETE FROM lora_people WHERE by = 'likeness' AND model IS NULL").run();
    this.view();
  }

  private weightsFile() {
    return path.join(this.options.data, "lora-weights.json");
  }

  /** Civitai's AutoV3: the checksum of a file without its notes, so that changed notes don't hide a LoRA. Read once per file. */
  private async weigh(loras: LocalLora[]) {
    if (this.weighing || loras.length === 0) return;
    this.weighing = true;
    try {
      for (const { sha256, path: file } of loras) {
        this.weights![sha256] = await weightsOf(file).catch(() => "");
      }
      mkdirSync(this.options.data, { recursive: true });
      save(this.weightsFile(), this.weights);
    } finally {
      this.weighing = false;
    }
  }

  // ---------- Tasks ----------

  private mustWork() {
    const problem = this.problem();
    if (problem) throw new PreviewError(problem, 409);
    mkdirSync(this.options.folder, { recursive: true });
    if (!this.lock.take()) throw new PreviewError("Another Open Generative AI is importing pictures into this folder. Try again when it's done.", 409);
  }

  /** A small change that is over at once. */
  private briefly(work: () => void) {
    this.mustWork();
    try {
      work();
    } finally {
      if (!this.task) this.lock.release();
    }
  }

  private add(label: string, work: Task["work"]) {
    this.mustWork();
    this.stopping = false;
    this.tasks.push({ label, done: 0, total: 0, bytes: 0, work });
    void this.next();
  }

  private async next() {
    if (this.task) return;
    const task = this.tasks.shift();
    if (!task) return this.lock.release();
    this.task = task;
    try {
      await task.work((done, total, label) => Object.assign(task, { done, total, ...(label && { label }) }));
    } catch (error) {
      this.complain(`${task.label}: ${messageOf(error)}`);
    } finally {
      this.task = null;
      void this.next();
    }
  }

  private complain(text: string) {
    this.problems = [...this.problems, text].slice(-50);
  }

  dismiss() {
    this.problems = [];
  }

  cancel() {
    this.tasks.length = 0;
    if (this.task) this.stopping = true;
  }

  setAuto(on: unknown) {
    this.briefly(() => this.setProfile({ auto: on === true }));
  }

  /** Called every minute. Reads the profile again once a day, for as long as that is wanted. */
  tick() {
    if (this.task || !existsSync(path.join(this.options.folder, "profile.json")) || this.problem()) return;
    const { creator, auto, syncedAt, triedAt } = this.profile();
    const now = this.now();
    if (!creator || !auto || now - (syncedAt ?? 0) < SYNC_EVERY_MS || now - (triedAt ?? 0) < RETRY_MS) return;
    this.sync(creator);
  }

  /** Reads the whole profile, and downloads the pictures that aren't here yet. */
  sync(creator: unknown = this.profile().creator) {
    const name = typeof creator === "string" ? creator.trim() : "";
    if (!isUsername(name)) throw new PreviewError("Enter the name of your Civitai account.");
    this.add(`Reading the profile of ${name}`, async (report) => {
      this.setProfile({ creator: name, triedAt: this.now() });
      const models = await this.civitai.profile(name, (count) => report(count, 0));
      if (models.length === 0) throw new PreviewError(`Civitai lists no LoRAs by ${name}. Check the name.`);
      const before = this.problems.length;
      for (const [at, model] of models.entries()) {
        if (this.stopping) return;
        report(at, models.length, `Reading ${model.name}`);
        await this.update(name, model).catch((error: unknown) => this.complain(`${model.name}: ${messageOf(error)}`));
      }
      await this.download([...this.all().keys()], report);
      if (!this.stopping && this.problems.length === before) this.setProfile({ syncedAt: this.now() });
    });
  }

  /** Asks Civitai again about chosen models. */
  refresh(ids: unknown) {
    const chosen = this.chosen(ids);
    this.add(chosen.length === 1 ? `Refreshing ${chosen[0].saved.name}` : "Refreshing pictures", async (report) => {
      const creators = new Set(chosen.map(({ saved }) => saved.creator));
      for (const creator of creators) {
        const models = (await this.civitai.profile(creator, () => undefined)).filter(({ id }) => chosen.some(({ saved }) => saved.modelId === id));
        for (const [at, model] of models.entries()) {
          if (this.stopping) return;
          report(at, models.length, `Refreshing ${model.name}`);
          await this.update(creator, model).catch((error: unknown) => this.complain(`${model.name}: ${messageOf(error)}`));
        }
      }
      await this.download(chosen.map(({ name }) => name), report);
    });
  }

  /** Downloads what is known but not here. */
  downloadAll(ids?: unknown) {
    const names = (ids === undefined ? this.everything() : this.chosen(ids)).map(({ name }) => name);
    this.add("Downloading pictures", (report) => this.download(names, report));
  }

  /** Reads every stored picture, and replaces those that are gone or damaged. */
  repair() {
    const names = this.everything().map(({ name }) => name);
    this.add("Checking the stored pictures", async (report) => {
      for (const [at, name] of names.entries()) {
        if (this.stopping) return;
        report(at, names.length, "Checking the stored pictures");
        const saved = this.all().get(name);
        if (!saved) continue;
        const damaged = saved.images.filter((image) => {
          if (!image.file) return false;
          const stored = this.stored(name, saved, image);
          return !stored || checksum(readFileSync(stored.file)) !== image.sha256;
        });
        if (damaged.length > 0) this.write(name, { ...saved, images: saved.images.map((image) => (damaged.includes(image) ? { ...image, size: 0, sha256: null } : image)) });
        await new Promise((resolve) => setImmediate(resolve));
      }
      await this.download(names, report);
    });
  }

  /** Keeps a copy of the user's own picture as the cover. Synchronizing never touches it. */
  setOwnCover(lora: unknown, source: string | Buffer) {
    this.briefly(() => {
      if (typeof lora !== "string" || !this.options.loras().some(({ sha256 }) => sha256 === lora)) throw new PreviewError("That LoRA isn't on this computer.", 404);
      if ((typeof source === "string" ? statSync(source).size : source.length) > MAX_COVER) throw new PreviewError("Choose a picture of up to 30 MB.");
      const bytes = typeof source === "string" ? readFileSync(source) : source;
      const found = inspectImage(bytes);
      if (!found) throw new PreviewError("Choose a PNG, JPEG or WebP picture.");
      if (free(this.options.folder) < NEEDED_BYTES) throw new PreviewError("There is less than 1 GB free on the drive with the LoRAs.");
      const folder = path.join(this.options.folder, COVERS);
      mkdirSync(folder, { recursive: true });
      const name = `${lora}-${checksum(bytes).slice(0, 16)}.${found.ext}`;
      const temp = path.join(folder, `.${randomUUID()}.part`);
      try {
        writeFileSync(temp, bytes, { flag: "wx", flush: true });
        renameSync(temp, path.join(folder, name));
      } finally {
        rmSync(temp, { force: true });
      }
      this.dropOwnCover(lora, name);
    });
  }

  /** Removes the copies made for this LoRA. The files they were made from are the user's, and stay. */
  private dropOwnCover(lora: string, except?: string) {
    const folder = path.join(this.options.folder, COVERS);
    if (!existsSync(folder)) return;
    for (const name of readdirSync(folder)) if (COVER.exec(name)?.[1] === lora && name !== except) rmSync(path.join(folder, name));
  }

  /** Back to the first picture on Civitai, or to none. */
  restoreCover(lora: unknown, model?: unknown) {
    this.briefly(() => {
      if (model === undefined || model === null) return void (typeof lora === "string" && this.dropOwnCover(lora));
      for (const each of this.lorasOf(Number(model), lora)) this.dropOwnCover(each);
      const { name, saved } = this.find(model);
      const next = { ...saved, cover: null };
      this.write(name, next);
      this.placeCover(name, next);
    });
  }

  setCover(model: unknown, image: unknown, lora?: unknown) {
    this.briefly(() => {
      const { name, saved } = this.find(model);
      const chosen = saved.images.find(({ id }) => id === image);
      if (!chosen || !this.stored(name, saved, chosen)) throw new PreviewError("That picture isn't on this computer.");
      for (const each of this.lorasOf(saved.modelId, lora)) this.dropOwnCover(each);
      const next = { ...saved, cover: chosen.id };
      this.write(name, next);
      this.placeCover(name, next);
    });
  }

  private everything() {
    const all = [...this.all()].map(([name, saved]) => ({ name, saved }));
    if (all.length === 0) throw new PreviewError("Import your Civitai images first.");
    return all;
  }

  private chosen(ids: unknown) {
    if (!Array.isArray(ids) || ids.length === 0) throw new PreviewError("Choose at least one LoRA.");
    return [...new Set(ids)].map((id) => this.find(id));
  }

  /** Takes over what Civitai says about one model. What is stored stays, and so does the user's cover. */
  private async update(creator: string, model: ProfileModel) {
    const all = this.all();
    let name = [...all].find(([, { modelId }]) => modelId === model.id)?.[0];
    // A folder belongs to one model for good. Names can be used twice, model numbers can't.
    name ??= existsSync(path.join(this.options.folder, model.slug)) ? `${model.slug.replace(/-\d+$/, "")}-${model.id}` : model.slug;
    const old = all.get(name);
    const posted: PostedImage[] = [];
    if (!model.blocked) {
      for (const version of model.versions) {
        const mine = await this.civitai.posts(creator, version.id);
        const order = new Map(version.images.map(({ id }, at) => [id, at]));
        posted.push(...mine.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || a.id - b.id));
      }
    }
    const fresh = new Map(posted.map((image) => [image.id, image]));
    const known = new Map((old?.images ?? []).map((image) => [image.id, image]));
    const images = [...fresh.values()].map((image): SavedImage => {
      const { file = null, sha256 = null, size = 0, sameAs = null, problem = null } = known.get(image.id) ?? {};
      return { ...image, file, sha256, size, sameAs, problem };
    });
    // A picture that was taken down there is still the user's own, and stays here.
    images.push(...[...known.values()].filter(({ id }) => !fresh.has(id)));
    const { versions, id, url, description, subject, strength, blocked } = model;
    mkdirSync(path.join(this.options.folder, name), { recursive: true });
    this.write(name, { version: 1, modelId: id, name: model.name, url, creator, description, subject, strength, blocked, versions: versions.map(({ images, ...rest }) => (void images, rest)), cover: old?.cover ?? null, images, checkedAt: this.now() });
  }

  private async download(names: string[], report: Report) {
    const wanted = names.flatMap((name) => {
      const saved = this.all().get(name);
      return saved && !saved.blocked ? saved.images.filter((image) => !this.stored(name, saved, image)).map(({ id }) => ({ name, id })) : [];
    });
    let done = 0;
    report(0, wanted.length, "Downloading pictures");
    if (wanted.length === 0) return;
    const queue = [...wanted];
    const failed = new Map<string, number>();
    const worker = async () => {
      for (let next = queue.shift(); next && !this.stopping; next = queue.shift()) {
        const { name, id } = next;
        const saved = this.all().get(name)!;
        const image = saved.images.find((each) => each.id === id)!;
        report(done, wanted.length, `Downloading pictures of ${saved.name}`);
        try {
          if (free(this.options.folder) < NEEDED_BYTES) throw new PreviewError("There is less than 1 GB free on the drive with the LoRAs.");
          const { bytes } = await this.civitai.download(this.civitai.smaller(image));
          this.store(name, id, bytes);
          if (this.task) this.task.bytes += bytes.length;
        } catch (error) {
          failed.set(name, (failed.get(name) ?? 0) + 1);
          this.change(name, id, { problem: messageOf(error) });
        }
        report(++done, wanted.length);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    for (const [name, count] of failed) this.complain(`${this.all().get(name)?.name ?? name}: ${count} ${count === 1 ? "picture" : "pictures"} couldn't be downloaded. Open its gallery to see why, or choose “Download missing previews”.`);
  }

  /** Always reads the newest state first, because several pictures arrive at the same time. */
  private change(name: string, id: number, change: Partial<SavedImage>) {
    const saved = this.all().get(name)!;
    const next = { ...saved, images: saved.images.map((image) => (image.id === id ? { ...image, ...change } : image)) };
    this.write(name, next);
    return next;
  }

  private store(name: string, id: number, bytes: Buffer) {
    const saved = this.all().get(name)!;
    const sha256 = checksum(bytes);
    const twin = saved.images.find((image) => image.id !== id && image.sameAs === null && image.sha256 === sha256 && this.stored(name, saved, image));
    if (twin) return this.placeCover(name, this.change(name, id, { sameAs: twin.id, file: null, sha256: null, size: 0, problem: null }));
    const { ext } = inspectImage(bytes)!; // checked when it arrived
    const before = saved.images.find((image) => image.id === id)?.file;
    const number = Math.max(0, ...saved.images.map(({ file }) => Number(/\d+/.exec(file ?? "")?.[0] ?? 0))) + 1;
    const file = before && before.endsWith(`.${ext}`) ? before : `preview-${String(number).padStart(2, "0")}.${ext}`;
    const temp = path.join(this.options.folder, name, `.${randomUUID()}.part`);
    try {
      writeFileSync(temp, bytes, { flag: "wx", flush: true });
      renameSync(temp, path.join(this.options.folder, name, file));
    } finally {
      rmSync(temp, { force: true });
    }
    this.placeCover(name, this.change(name, id, { file, sha256, size: bytes.length, sameAs: null, problem: null }));
  }

  /** cover.webp is a second name for the chosen picture, so it takes no space. */
  private placeCover(name: string, saved: Saved) {
    const cover = this.show(name, saved).cover;
    const image = cover && saved.images.find(({ id }) => id === cover.id);
    const source = image && this.stored(name, saved, image);
    if (!source) return;
    const target = path.join(this.options.folder, name, `cover${path.extname(source.file)}`);
    const now = statSync(target, { throwIfNoEntry: false });
    if (now && now.ino === statSync(source.file).ino) return;
    const temp = path.join(this.options.folder, name, `.${randomUUID()}.part`);
    try {
      linkSync(source.file, temp);
    } catch {
      copyFileSync(source.file, temp); // not every drive has links
    }
    renameSync(temp, target);
    for (const ext of ["webp", "png", "jpg"]) if (`cover.${ext}` !== path.basename(target)) rmSync(path.join(this.options.folder, name, `cover.${ext}`), { force: true });
  }

  async close() {
    this.closed = true;
    this.cancel();
    for (let at = 0; this.task && at < 50; at++) await new Promise((resolve) => setTimeout(resolve, 100));
    this.lock.release();
  }
}

const checksum = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const messageOf = (error: unknown) => {
  if (error instanceof Error && "httpStatus" in error) return error.message;
  console.error("[azulejo] pictures:", error instanceof Error ? error.message : "unknown error");
  return "it failed. Details are in the app's log.";
};
const free = (folder: string) => {
  const { bavail, bsize } = statfsSync(nearest(folder));
  return bavail * bsize;
};

function readWeights(file: string): Record<string, string> {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

/** The first 12 digits, which is what Civitai publishes. */
export async function weightsOf(file: string): Promise<string> {
  const head = createReadStream(file, { end: 7 });
  let start = Buffer.alloc(0);
  for await (const chunk of head) start = Buffer.concat([start, chunk as Buffer]);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { start: 8 + Number(start.readBigUInt64LE()) })) hash.update(chunk as Buffer);
  return hash.digest("hex").slice(0, 12);
}
