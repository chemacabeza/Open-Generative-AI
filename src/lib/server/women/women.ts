import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { nameFile } from "../platform";
import path from "node:path";
import type { InstallItem, LocalLora } from "../../models";
import { type Shelf, coverUrl, type PreviewState } from "../../previews";
import { DEFAULT_STRENGTH, modelsForLora, NEW_PREFS, readLook, readPrefs, type CivitaiOffer, type Look, type Woman, type WomanLora, type WomenState } from "../../women";
import { parseModelUrl } from "../civitai/civitai";
import type { Db } from "../db";
import { KnownError } from "../errors";
import type { JobService } from "../jobService";
import { inspectAdapter } from "../local/adapter";
import type { LocalAi } from "../local/localAi";
import type { Previews } from "../previews/previews";
import type { Trained, Training } from "../training/training";

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_LORA = 4e9;
const SPARE = 2e9;
const MAX_LOOKS = 24;
/** Another strength only wins over the usual one when the test pictures show a clear difference. */
const CLEARLY = 0.05;
/** Differences of the average that are too small to matter. */
const ABOUT = 0.02;

class WomenError extends KnownError {}

interface Row {
  id: string;
  name: string | null;
  loras: string | null;
  words: string | null;
  favorite: number;
  hidden: number;
  prefs: string | null;
  looks: string | null;
  added_at: number;
}

interface Options {
  db: Db;
  local: LocalAi;
  previews: Pick<Previews, "view" | "people" | "lookUp" | "addModel" | "setOwnCover">;
  training: Pick<Training, "trained" | "progress">;
  jobs: Pick<JobService, "perWoman" | "image" | "get">;
  /** Where the pictures are, as the user knows the folder. */
  images: string | null;
  /** A file with what a separate copy of the studio knew, for the first start after it. */
  handover?: string;
  /** What color most photographs show, by the number of her page on Civitai. */
  hair?: () => ReadonlyMap<number | string, string>;
  /** What linked albums say about the LoRAs. */
  shelf?: () => Record<string, Shelf>;
  now?: () => number;
}

const list = (text: string | null): string[] => (text ? (JSON.parse(text) as string[]) : []);
const capital = (name: string) => name.trim().replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
/** "allison_lora" and "sofia_sdxl_v1" are Allison and Sofia. */
const nameOf = (file: string) => capital(file.replace(/[_-]?(lora|loha|lokr|sdxl|sd15?|flux|v\d+)(?=[_-]|$)/gi, "").replace(/[_-]+/g, " ").trim() || file);

/** A woman who can be shown: her page says that she is one, invented, and not a minor. */
function eligible({ description, subject, blocked }: { description: string; subject: string; blocked: string | null }) {
  const age = /\b(\d{1,3})[ -]years?[ -]old/i.exec(description)?.[1];
  return subject === "woman" && !blocked && /\b(?:completely|fully|entirely)?\s*fictional\b/i.test(description) && (age === undefined || Number(age) >= 18);
}

function aboutOf(description: string): string | null {
  const age = /\b(\d{2})[ -]years?[ -]old/i.exec(description)?.[1];
  const from = /\bwoman from (?:the )?(\p{Lu}[\p{L}-]*(?: \p{Lu}[\p{L}-]*)*)/u.exec(description)?.[1];
  return [age, from && `from ${from}`].filter(Boolean).join(", ") || null;
}

/** The strength of a trained LoRA: the gentlest one that is about as alike as the best in whole scenes. Without such tests, the usual one, unless its close-ups were clearly more alike at another. */
export function testedStrength(tested: Trained["tested"], scenes: Trained["scenes"] = []): { strength: number; why: string } {
  if (scenes.length > 0) {
    const means = [...Map.groupBy(scenes, ({ strength }) => strength)].map(([strength, all]) => ({ strength, likeness: all.reduce((sum, { likeness }) => sum + likeness, 0) / all.length })).sort((a, b) => a.strength - b.strength);
    const most = Math.max(...means.map(({ likeness }) => likeness));
    const chosen = means.find(({ likeness }) => most - likeness <= ABOUT)!;
    return { strength: chosen.strength, why: `Tested in close-ups and whole scenes: likeness ${chosen.likeness.toFixed(2)} at this strength.` };
  }
  const usual = tested.find(({ strength }) => strength === DEFAULT_STRENGTH);
  const best = [...tested].sort((a, b) => b.likeness - a.likeness)[0];
  if (!best) return { strength: DEFAULT_STRENGTH, why: "The studio’s usual strength. This LoRA hasn’t been tested yet." };
  const chosen = usual && best.likeness - usual.likeness < CLEARLY ? usual : best;
  return { strength: chosen.strength, why: `Tested after the training: likeness ${chosen.likeness.toFixed(2)} at this strength.` };
}

/** Who can be photographed, and what is remembered about each. LoRAs and their pictures belong to other parts of the studio. */
export class Women {
  constructor(private readonly options: Options) {
    if (options.handover) this.takeOver(options.handover);
  }

  /** What was set in a separate copy of the studio. Read once. Whoever is known here stays as she is. */
  private takeOver(file: string) {
    if (!existsSync(file)) return;
    try {
      const add = this.options.db.prepare("INSERT INTO women (id, name, loras, words, favorite, hidden, prefs, looks, added_at) VALUES (@id, @name, @loras, @words, @favorite, @hidden, @prefs, @looks, @added_at) ON CONFLICT (id) DO NOTHING");
      const rows = JSON.parse(readFileSync(file, "utf8")) as Row[];
      this.options.db.transaction(() => rows.forEach((row) => add.run(row)))();
      renameSync(file, `${file}.done`);
    } catch (error) {
      console.error("[azulejo] the copy's women couldn't be taken over:", error instanceof Error ? error.message : "unknown error");
    }
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  // ---------- Reading ----------

  view(): WomenState {
    return { ...this.read(), training: this.options.training.progress(), noGpu: process.env.AZULEJO_REQUIRE_GPU === "separate" ? "This copy of the studio has no graphics card, so that it doesn’t disturb your training. You can set everything up here, and make the pictures in the main studio." : null, folder: this.options.images };
  }

  private read(): Pick<WomenState, "women" | "candidates"> {
    const { local, previews, jobs, training } = this.options;
    const files = local.loras.list();
    const models = local.registry.list();
    const pictures = { ...previews.view(), shelf: this.options.shelf?.() };
    const people = previews.people();
    const trained = new Map(training.trained().map((each) => [each.sha256, each]));
    const rows = new Map((this.options.db.prepare("SELECT * FROM women").all() as Row[]).map((row) => [row.id, row]));
    const chosen = new Map([...rows.values()].flatMap((row) => list(row.loras).map((sha256) => [sha256, row.id] as const)));
    const removed = new Map<string, string>();

    // What a file contains decides whom it shows. Its name doesn't.
    const found = new Map<string, LocalLora[]>();
    const candidates: WomenState["candidates"] = [];
    for (const file of files) {
      const training = trained.get(file.sha256);
      const model = pictures.matches[file.sha256]?.model ?? training?.modelId ?? null;
      const person = model === null ? undefined : people.get(model);
      const own = training && training.modelId === null && training.subject === "woman" ? `training-${training.dataset}` : null;
      const id = chosen.get(file.sha256) ?? (person && eligible(person) ? `civitai-${model}` : null);
      const row = id ? rows.get(id) : undefined;
      if (id && !row?.hidden) found.set(id, [...(found.get(id) ?? []), file]);
      else if (person?.blocked || (person && person.subject !== "woman" && !id)) continue; // not someone for this studio
      else {
        if (id && row) removed.set(id, row.name ?? person?.name ?? nameOf(file.name));
        candidates.push({ sha256: file.sha256, name: capital(training?.name ?? person?.name ?? pictures.shelf?.[file.sha256]?.name ?? nameOf(file.name)), family: file.family, words: this.wordsFor(file, pictures, training), trained: own !== null, removed: (id && removed.get(id)) ?? null });
      }
    }
    for (const { id, loras, hidden } of rows.values()) if (loras && !hidden && !found.has(id)) found.set(id, []); // her file isn't here, or not yet

    const counts = jobs.perWoman();
    const colors = this.options.hair?.();
    const women = [...found].map(([id, mine]): Woman & { order: number } => {
      const row = rows.get(id);
      const model = [...mine.map(({ sha256 }) => pictures.matches[sha256]?.model ?? trained.get(sha256)?.modelId), Number(/^civitai-(\d+)$/.exec(id)?.[1])].find((each) => each) ?? null;
      const person = model === null ? undefined : people.get(model);
      const published = model === null ? undefined : pictures.models.find((each) => each.id === model);
      const loras = mine.map((file) => this.describe(file, pictures, trained.get(file.sha256), published?.strength ?? null, row, (model !== null && colors?.get(model)) || colors?.get(file.sha256) || null)).sort((a, b) => a.order - b.order);
      const usable = loras.some((lora) => modelsForLora(models, lora).length > 0);
      return {
        id,
        order: model ?? row?.added_at ?? 0,
        name: row?.name ?? capital(person?.name ?? trained.get(mine[0]?.sha256)?.name ?? nameOf(mine[0]?.name ?? "")),
        about: person ? aboutOf(person.description) : null,
        cover: coverOf(mine, pictures, model),
        gallery: published && published.here > 0 ? { model: published.id, pictures: published.here } : null,
        album: mine.flatMap(({ sha256 }) => { const shelf = pictures.shelf?.[sha256]; return shelf ? [{ id: shelf.album, photos: shelf.photos }] : []; })[0] ?? null,
        loras: loras.map(({ order, ...lora }) => (void order, lora)),
        problem: loras.length === 0 ? this.missing(row) : usable ? null : `There is no ${loras[0].family === "sdxl" ? "SDXL" : loras[0].family === "sd1" ? "Stable Diffusion 1.5" : "FLUX"} model on this computer to use her LoRA with. Add one under Local Models.`,
        favorite: row?.favorite === 1,
        added: Boolean(row?.loras),
        prefs: row?.prefs ? readPrefs(JSON.parse(row.prefs)) : NEW_PREFS,
        looks: row?.looks ? (JSON.parse(row.looks) as unknown[]).map(readLook) : [],
        images: counts[id] ?? 0,
      };
    });
    // Two characters can have the same name. The later one gets a number, until the user names her.
    women.sort((a, b) => a.order - b.order);
    const names = new Map<string, number>();
    for (const woman of women) {
      const key = woman.name.toLowerCase();
      const count = (names.get(key) ?? 0) + 1;
      names.set(key, count);
      if (count > 1 && !rows.get(woman.id)?.name) woman.name = `${woman.name} ${count}`;
    }
    return { women: women.map(({ order, ...woman }) => (void order, woman)).sort((a, b) => a.name.localeCompare(b.name)), candidates };
  }

  private missing(row: Row | undefined) {
    const wanted = list(row?.loras ?? null);
    const download = this.options.local.downloads.view().find(({ sha256, status }) => wanted.includes(sha256) && status !== "done");
    if (!download) return this.options.local.loras.checking > 0 ? "Her LoRA is still being read." : "Her LoRA file isn’t on this computer anymore. Put it back, or remove her.";
    return download.status === "failed" ? `Her LoRA couldn’t be downloaded: ${download.message ?? "see Downloads"}` : `Her LoRA is being downloaded: ${Math.floor((100 * download.received) / Math.max(1, download.size))}%.`;
  }

  /** Words that are certain: from the training itself, from her page, or from the file. */
  private wordsFor(file: LocalLora, pictures: PreviewState, training: Trained | undefined): string[] {
    if (training) return [`${training.trigger} ${training.subject}`];
    const match = pictures.matches[file.sha256];
    const published = match && pictures.models.find(({ id }) => id === match.model)?.versions.find(({ id }) => id === match.version)?.words;
    return published?.length ? published : file.words;
  }

  private describe(file: LocalLora, pictures: PreviewState, training: Trained | undefined, recommended: number | null, row: Row | undefined, hair: string | null): WomanLora & { order: number } {
    const typed = list(row?.loras ?? null).includes(file.sha256) ? list(row?.words ?? null) : [];
    const known = this.wordsFor(file, pictures, training);
    const triggers = known.length > 0 ? known : typed;
    const base = { sha256: file.sha256, name: file.name, family: file.family, hair, words: hair && !triggers.some((word) => /\bhair\b/i.test(word)) ? [...triggers, hair] : triggers };
    if (training) return { ...base, origin: "trained", ...testedStrength(training.tested, training.scenes), order: training.good ? 0 : 3 };
    const from = recommended === null ? { strength: DEFAULT_STRENGTH, why: "The studio’s usual strength. Her page doesn’t recommend another." } : { strength: recommended, why: "Recommended on her page." };
    // SDXL makes the better photographs, whoever published the file.
    return { ...base, origin: pictures.matches[file.sha256] ? "published" : "added", ...from, order: file.family === "sd1" ? 2 : 1 };
  }

  // ---------- Changing ----------

  private row(id: unknown): Row {
    if (typeof id !== "string" || !this.read().women.some((woman) => woman.id === id)) throw new WomenError("She isn’t in the studio anymore.", 404);
    this.options.db.prepare("INSERT INTO women (id, added_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING").run(id, this.now());
    return this.options.db.prepare("SELECT * FROM women WHERE id = ?").get(id) as Row;
  }

  private set(id: string, column: "name" | "favorite" | "hidden" | "prefs" | "looks" | "words" | "loras", value: string | number | null) {
    this.options.db.prepare(`UPDATE women SET ${column} = ? WHERE id = ?`).run(value, id);
  }

  favorite(id: unknown, on: unknown) {
    this.set(this.row(id).id, "favorite", on === true ? 1 : 0);
  }

  remember(id: unknown, prefs: unknown) {
    this.set(this.row(id).id, "prefs", JSON.stringify(readPrefs(prefs)));
  }

  /** Keeps a look, or lets it go. The same look is there once. */
  look(id: unknown, value: unknown, on: unknown) {
    const row = this.row(id);
    const look = readLook(value);
    const same = (each: Look) => JSON.stringify(each) === JSON.stringify(look);
    const rest = (row.looks ? (JSON.parse(row.looks) as unknown[]).map(readLook) : []).filter((each) => !same(each));
    this.set(row.id, "looks", JSON.stringify(on === false ? rest : [look, ...rest].slice(0, MAX_LOOKS)));
  }

  rename(id: unknown, name: unknown) {
    this.set(this.row(id).id, "name", readName(name));
  }

  /** Uses one of her finished pictures as her cover. The cover is a copy. */
  cover(id: unknown, job: unknown) {
    const woman = this.find(id);
    const picture = typeof job === "string" && this.options.jobs.get(job)?.woman?.id === woman.id ? this.options.jobs.image(job) : null;
    if (!picture) throw new WomenError("That picture isn’t here anymore.", 404);
    if (!woman.loras[0]) throw new WomenError("Her LoRA isn’t on this computer.");
    this.options.previews.setOwnCover(woman.loras[0].sha256, picture.path);
  }

  /** Takes her out of the studio. Her LoRA and every picture stay, and she can be added again. */
  remove(id: unknown) {
    this.set(this.row(id).id, "hidden", 1);
  }

  private find(id: unknown): Woman {
    const woman = this.read().women.find((each) => each.id === id);
    if (!woman) throw new WomenError("She isn’t in the studio anymore.", 404);
    return woman;
  }

  // ---------- Adding ----------

  /** Adds a woman from a LoRA on this computer. Someone who is already here isn't added twice. */
  add({ sha256, name, words, confirmed }: Record<string, unknown>): string {
    const { women, candidates } = this.read();
    const here = women.find(({ loras }) => loras.some((lora) => lora.sha256 === sha256));
    if (here) return here.id;
    const candidate = candidates.find((each) => each.sha256 === sha256);
    if (!candidate) throw new WomenError("That LoRA isn’t on this computer, or can’t be used here.", 404);
    mustConfirm(confirmed);
    const { previews, training, db } = this.options;
    const model = previews.view().matches[candidate.sha256]?.model ?? null;
    const dataset = training.trained().find((each) => each.sha256 === sha256 && each.modelId === null)?.dataset;
    const id = model ? `civitai-${model}` : dataset ? `training-${dataset}` : `lora-${candidate.sha256.slice(0, 16)}`;
    this.save(db, id, candidate.sha256, readName(name), readWords(words));
    return id;
  }

  private save(db: Db, id: string, sha256: string, name: string, words: string[]) {
    db.transaction(() => {
      db.prepare("INSERT INTO women (id, added_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING").run(id, this.now());
      const row = db.prepare("SELECT * FROM women WHERE id = ?").get(id) as Row;
      this.set(id, "loras", JSON.stringify([...new Set([...list(row.loras), sha256])]));
      this.set(id, "name", name);
      if (words.length > 0) this.set(id, "words", JSON.stringify(words));
      this.set(id, "hidden", 0);
    })();
  }

  /** What Civitai says about a LoRA, and whether it can be added. Downloads nothing. */
  async lookUp(url: unknown): Promise<CivitaiOffer> {
    const asked = typeof url === "string" ? parseModelUrl(url) : null;
    if (!asked) throw new WomenError("Paste the address of a LoRA on Civitai, such as https://civitai.com/models/12345.");
    const { local, previews } = this.options;
    const page = await previews.lookUp(asked.modelId);
    if (!page) throw new WomenError("That page isn’t a LoRA.");
    await local.catalog.addUrl(url);
    if (asked.versionId !== null) local.catalog.pin(asked.modelId, asked.versionId);
    const { model } = page;
    const item = this.offer(asked.modelId);
    const version = model.versions.find(({ id }) => id === (item?.versionId ?? asked.versionId)) ?? model.versions[0];
    const mine = new Set(model.versions.flatMap(({ files }) => files.map(({ sha256 }) => sha256)));
    const here = local.loras.list().find(({ sha256 }) => mine.has(sha256)) ?? null;
    const plan = local.installPlan(this.base());
    const already = this.read().women.find(({ id, loras }) => id === `civitai-${asked.modelId}` || loras.some(({ sha256 }) => mine.has(sha256)));
    return {
      modelId: asked.modelId,
      name: capital(model.name),
      creator: page.creator,
      about: aboutOf(model.description),
      version: version?.name ?? null,
      baseModel: version?.baseModel ?? "",
      words: version?.words ?? [],
      strength: model.strength,
      pictures: model.versions.reduce((sum, { images }) => sum + images.length, 0),
      license: item?.license ?? "",
      size: item?.size ?? null,
      folder: plan.folder,
      here: here?.sha256 ?? null,
      already: already?.id ?? null,
      problem:
        model.blocked ??
        (model.subject === "man" ? "Its page describes a man, and this studio is for women." : null) ??
        (already || here ? null : !item ? (plan.excluded.find(({ modelId }) => modelId === asked.modelId)?.reason ?? "It can’t be installed.") : !plan.writable ? `Nothing can be saved in ${plan.folder} from this copy of the studio.` : plan.key !== "ready" ? "Civitai only lets signed-in accounts download it. Add your Civitai key under Civitai, and try again." : null),
    };
  }

  private base() {
    return modelsForLora(this.options.local.registry.list(), { family: "sdxl" })[0]?.id;
  }

  private offer(modelId: number): InstallItem | undefined {
    return this.options.local.installPlan(this.base()).items.find((item) => item.modelId === modelId);
  }

  /** Downloads the LoRA that was reviewed, with the studio's usual checks, and imports its pictures. */
  async addCivitai({ modelId, name, words, confirmed }: Record<string, unknown>): Promise<string> {
    mustConfirm(confirmed);
    const { local, previews, db } = this.options;
    const offer = await this.lookUp(String(modelId));
    if (offer.already) return offer.already;
    if (offer.problem) throw new WomenError(offer.problem);
    const id = `civitai-${offer.modelId}`;
    const wanted = readName(name);
    if (offer.here) this.save(db, id, offer.here, wanted, readWords(words));
    else {
      const item = this.offer(offer.modelId)!;
      local.install(this.base(), [item], offer.folder);
      this.save(db, id, item.sha256, wanted, readWords(words));
    }
    try {
      previews.addModel(offer.modelId);
    } catch (error) {
      if (!(error instanceof Error && "httpStatus" in error)) throw error; // her pictures can be imported later
    }
    return id;
  }

  /** Takes a .safetensors file in parts, checks it, and keeps it with the other LoRAs. Answers with its content's name when it is complete. */
  async receive(body: ReadableStream<Uint8Array> | null, { name, upload, at, last }: { name: string; upload: string | null; at: number; last: boolean }): Promise<string | null> {
    if (!body || !upload || !ID.test(upload) || !/\.safetensors$/i.test(name)) throw new WomenError("Choose a LoRA file that ends in .safetensors.");
    const { local } = this.options;
    const { path: folder, writable, free, problem } = (await local.view()).downloadFolder;
    if (!writable) throw new WomenError(problem ?? `Nothing can be saved in ${folder} from this copy of the studio.`);
    if (free < SPARE) throw new WomenError("There is less than 2 GB free on the drive with the LoRAs.");
    const part = path.join(folder, `.${upload}.part.safetensors`);
    const size = statSync(part, { throwIfNoEntry: false })?.size ?? 0;
    if (size !== at) throw new WomenError("A part of the file is missing. Choose it again.", 409);
    let total = size;
    try {
      for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
        total += chunk.length;
        if (total > MAX_LORA) throw new WomenError("That file is too large for a LoRA.");
        appendFileSync(part, chunk, { mode: 0o644 });
      }
    } catch (error) {
      rmSync(part, { force: true });
      throw error;
    }
    if (!last) return null;
    try {
      inspectAdapter(part);
      const known = await local.sameLora(part);
      if (known) return known;
      const home = path.join(folder, "Added");
      mkdirSync(home, { recursive: true });
      return await local.loras.add(placeFor(part, home, path.basename(name).replace(/\.safetensors$/i, "").replace(/[^\p{L}\p{N}._ -]+/gu, "_").replace(/^\.+/, "").slice(0, 100) || "lora"));
    } finally {
      rmSync(part, { force: true });
    }
  }
}

/** A second name for the finished file, which fails instead of replacing anything. */
function placeFor(part: string, folder: string, stem: string) {
  for (let count = 1; ; count++) {
    const target = path.join(folder, `${stem}${count > 1 ? ` (${count})` : ""}.safetensors`);
    try {
      nameFile(part, target);
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || count > 99) throw error;
    }
  }
}

function coverOf(files: LocalLora[], pictures: PreviewState, model: number | null): string | null {
  const own = files.find(({ sha256 }) => pictures.covers[sha256]);
  const shown = own ?? files.find(({ sha256 }) => pictures.matches[sha256]) ?? files[0];
  const found = shown && coverUrl(shown, pictures);
  if (found) return found;
  const published = pictures.models.find(({ id }) => id === model);
  return published?.cover ? `/api/previews/file?model=${published.id}&image=${published.cover.id}&v=${published.cover.here}` : null;
}

function mustConfirm(confirmed: unknown) {
  if (confirmed !== true) throw new WomenError("Confirm first that she is an adult, and that you may use this LoRA.");
}

function readName(name: unknown): string {
  if (typeof name !== "string" || !name.trim()) throw new WomenError("Give her a name.");
  return name.replace(/\s+/g, " ").trim().slice(0, 60);
}

/** Words that the user copied from where the LoRA comes from. */
function readWords(words: unknown): string[] {
  const all = typeof words === "string" ? words.split(",") : [];
  return [...new Set(all.map((word) => word.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 100)).filter(Boolean))].slice(0, 12);
}

