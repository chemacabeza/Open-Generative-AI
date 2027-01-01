import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { nameFile } from "../platform";
import path from "node:path";
import sharp from "sharp";
import { sizesFor, type InstallItem, type LocalLora, type LocalSettings } from "../../models";
import { type Shelf, coverUrl, type PreviewState } from "../../previews";
import { aboutProfile, NEW_PROFILE, newRoll, profileProblem, readProfile } from "../../profile";
import { readPage } from "../../womenFilter";
import { DEFAULT_STRENGTH, isCreated, modelsForLora, modelsForNobody, NEW_PREFS, readLook, readPrefs, type CivitaiOffer, type Extra, type Look, type Woman, type WomanLora, type WomenState } from "../../women";
import { parseModelUrl } from "../civitai/civitai";
import type { Db } from "../db";
import { KnownError } from "../errors";
import type { JobService } from "../jobService";
import { inspectImage } from "../image";
import { inspectAdapter } from "../local/adapter";
import type { LocalAi } from "../local/localAi";
import type { Previews } from "../previews/previews";
import type { Uploads } from "../uploads";
import type { Trained, Training } from "../training/training";

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Made by the page, so that pictures from before she was saved are hers too. */
const CREATED = /^created-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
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
  profile: string | null;
  added_at: number;
}

interface Options {
  db: Db;
  local: LocalAi;
  previews: Pick<Previews, "view" | "people" | "lookUp" | "addModel" | "setOwnCover" | "coverFile" | "file" | "restoreCover">;
  training: Pick<Training, "trained" | "progress">;
  jobs: Pick<JobService, "perWoman" | "image" | "get" | "ofWoman" | "keepInGallery">;
  uploads?: Pick<Uploads, "keep" | "find">;
  /** The file behind a picture of a linked album. */
  albumFile?: (image: string | null, cover: string | null) => string;
  /** Where the pictures are, as the user knows the folder. */
  images: string | null;
  /** A file with what a separate copy of the studio knew, for the first start after it. */
  handover?: string;
  /** What color most photographs show, by the number of her page on Civitai. */
  hair?: () => ReadonlyMap<number | string, string>;
  /** What linked albums say about the LoRAs. */
  shelf?: () => Record<string, Shelf>;
  /** LoRAs that show nobody and can be added to a picture. */
  extras?: () => Extra[];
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
    return { ...this.read(), training: this.options.training.progress(), extras: this.options.extras?.() ?? [], noGpu: process.env.AZULEJO_REQUIRE_GPU === "separate" ? "This copy of the studio has no graphics card, so that it doesn’t disturb your training. You can set everything up here, and make the pictures in the main studio." : null, folder: this.options.images };
  }

  private read(): Pick<WomenState, "women" | "candidates" | "removed"> {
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
    for (const { id, loras, hidden } of rows.values()) if ((loras || isCreated(id)) && !hidden && !found.has(id)) found.set(id, []); // her file isn't here, or not yet

    const photos = new Map((this.options.db.prepare("SELECT woman, at FROM women_photos").all() as { woman: string; at: number }[]).map(({ woman, at }) => [woman, at]));
    const nobody = modelsForNobody(models).length > 0;
    const earlier = Map.groupBy(this.options.db.prepare("SELECT id, woman, at, image IS NULL AS published FROM women_covers ORDER BY id DESC").all() as { id: number; woman: string; at: number; published: number }[], ({ woman }) => woman);
    const counts = jobs.perWoman();
    const colors = this.options.hair?.();
    const women = [...found].map(([id, mine]): Woman & { order: number } => {
      const row = rows.get(id);
      const model = [...mine.map(({ sha256 }) => pictures.matches[sha256]?.model ?? trained.get(sha256)?.modelId), Number(/^civitai-(\d+)$/.exec(id)?.[1])].find((each) => each) ?? null;
      const person = model === null ? undefined : people.get(model);
      const published = model === null ? undefined : pictures.models.find((each) => each.id === model);
      const loras = mine.map((file) => this.describe(file, pictures, trained.get(file.sha256), published?.strength ?? null, row, (model !== null && colors?.get(model)) || colors?.get(file.sha256) || null)).sort((a, b) => a.order - b.order);
      const profile = row?.profile ? readProfile(JSON.parse(row.profile)) : null;
      const created = isCreated(id);
      const about = person ? aboutOf(person.description) : null;
      const usable = loras.some((lora) => modelsForLora(models, lora).length > 0);
      return {
        id,
        order: model ?? row?.added_at ?? 0,
        name: row?.name ?? capital(person?.name ?? trained.get(mine[0]?.sha256)?.name ?? nameOf(mine[0]?.name ?? "")),
        about: (profile && aboutProfile(profile)) ?? about,
        profile,
        page: readPage(about),
        cover: created ? this.photoOf(id, photos.get(id)) : coverOf(mine, pictures, model),
        portrait: created ? this.portraitOf(id, photos.has(id)) : null,
        earlier: (earlier.get(id) ?? []).map(({ id: version, at, published }) => ({ id: version, at, picture: published ? coverOf(mine, { ...pictures, covers: {} }, model) : `/api/women/photo?id=${id}&version=${version}` })),
        gallery: published && published.here > 0 ? { model: published.id, pictures: published.here } : null,
        album: mine.flatMap(({ sha256 }) => { const shelf = pictures.shelf?.[sha256]; return shelf ? [{ id: shelf.album, photos: shelf.photos }] : []; })[0] ?? null,
        loras: loras.map(({ order, ...lora }) => (void order, lora)),
        problem: created && loras.length === 0 ? (nobody ? null : "There is no model on this computer to photograph her with. Add one under Local Models.") : loras.length === 0 ? this.missing(row) : usable ? null : `There is no ${loras[0].family === "sdxl" ? "SDXL" : loras[0].family === "sd1" ? "Stable Diffusion 1.5" : "FLUX"} model on this computer to use her LoRA with. Add one under Local Models.`,
        favorite: row?.favorite === 1,
        added: created || Boolean(row?.loras),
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
    return { women: women.map(({ order, ...woman }) => (void order, woman)).sort((a, b) => a.name.localeCompare(b.name)), candidates, removed: [...rows.values()].filter(({ id, hidden }) => hidden && isCreated(id)).map(({ id, name }) => ({ id, name: name ?? "" })) };
  }

  /** The photograph that was kept for her, or her first picture while there is none. */
  private photoOf(id: string, kept: number | undefined): string | null {
    if (kept) return `/api/women/photo?id=${id}&v=${kept}`;
    const first = this.firstOf(id);
    return first && `/api/jobs/${first}/image`;
  }

  /** One of her earlier profile pictures. */
  earlier(id: string, version: number): { bytes: Buffer; mime: string } | null {
    const row = this.options.db.prepare("SELECT image, mime FROM women_covers WHERE woman = ? AND id = ?").get(id, version) as { image: Buffer | null; mime: string | null } | undefined;
    return row?.image ? { bytes: row.image, mime: row.mime ?? "image/webp" } : null;
  }

  photo(id: string): Buffer | null {
    return (this.options.db.prepare("SELECT image FROM women_photos WHERE woman = ?").get(id) as { image: Buffer } | undefined)?.image ?? null;
  }

  private portraitOf(id: string, kept: boolean): Woman["portrait"] {
    const job = kept ? ((this.options.db.prepare("SELECT job FROM women_photos WHERE woman = ?").get(id) as { job: string | null }).job) : this.firstOf(id);
    return kept || job ? { job, who: this.whoIn(job) } : null;
  }

  /** The picture that shows how she looks, as large as it is here: the one that was chosen, or the same that is on her card. */
  portrait(id: string, who: string): Buffer | null {
    const kept = this.options.db.prepare("SELECT job, image FROM women_photos WHERE woman = ?").get(id) as { job: string | null; image: Buffer } | undefined;
    const job = kept ? kept.job : this.firstOf(id);
    const was = this.whoIn(job);
    if (was !== null && was !== who) return null; // she was changed since then
    const file = job && this.options.jobs.image(job)?.path;
    return file && existsSync(file) ? readFileSync(file) : (kept?.image ?? null);
  }

  /** Her first picture stands for her until another one is chosen, so that her face doesn't wander off with every new one. */
  private firstOf(id: string): string | null {
    return (this.options.db.prepare("SELECT id FROM jobs WHERE woman = ? AND deleted_at IS NULL AND status = 'completed' AND media = 'image' ORDER BY created_at, rowid LIMIT 1").get(id) as { id: string } | undefined)?.id ?? null;
  }

  /** How she was described when a picture was made. Null when that isn't known. */
  private whoIn(job: string | null): string | null {
    const settings = job && (this.options.db.prepare("SELECT settings FROM jobs WHERE id = ?").get(job) as { settings: string | null } | undefined)?.settings;
    return settings ? ((JSON.parse(settings) as LocalSettings).face?.who ?? null) : null;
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

  private set(id: string, column: "name" | "favorite" | "hidden" | "prefs" | "looks" | "words" | "loras" | "profile", value: string | number | null) {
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

  /** Uses one of her finished pictures as her profile picture, which is a copy. The one before stays, and can come back. */
  async cover(id: unknown, job: unknown): Promise<void> {
    const woman = this.find(id);
    const picture = typeof job === "string" && this.options.jobs.get(job)?.woman?.id === woman.id ? this.options.jobs.image(job) : null;
    if (!picture) throw new WomenError("That picture isn’t here anymore.", 404);
    const { db, previews } = this.options;
    if (isCreated(woman.id)) {
      if (woman.portrait?.job === job && this.photo(woman.id)) return; // it is there already
      const image = await photoFrom(picture.path);
      const before = await this.current(woman);
      return db.transaction(() => {
        this.putAside(woman.id, before);
        this.setPhoto(woman.id, image, job as string);
      })();
    }
    const holder = this.holder(woman);
    const before = await this.current(woman);
    if (before?.image?.equals(readFileSync(picture.path))) return;
    db.transaction(() => {
      this.putAside(woman.id, before);
      previews.setOwnCover(holder, picture.path); // without it, nothing is put aside either
    })();
  }

  /** The LoRA whose cover her card shows: the one that has a cover of its own, or the first. */
  private holder({ loras }: Woman): string {
    const { covers } = this.options.previews.view();
    const mine = new Set(loras.map(({ sha256 }) => sha256));
    const holder = this.options.local.loras.list().find(({ sha256 }) => mine.has(sha256) && covers[sha256])?.sha256 ?? loras[0]?.sha256;
    if (!holder) throw new WomenError("Her LoRA isn’t on this computer.");
    return holder;
  }

  /** The profile picture as it is now. Without an image, it is the published one. Null when there is none. */
  private async current(woman: Woman): Promise<{ image: Buffer | null; mime: string | null; job: string | null } | null> {
    if (isCreated(woman.id)) {
      const kept = this.photo(woman.id);
      const job = woman.portrait?.job ?? null;
      const file = kept ? null : job && this.options.jobs.image(job)?.path;
      return kept ? { image: kept, mime: "image/webp", job } : file && existsSync(file) ? { image: await photoFrom(file), mime: "image/webp", job } : null;
    }
    const holder = this.holder(woman);
    if (!this.options.previews.view().covers[holder]) return woman.cover ? { image: null, mime: null, job: null } : null;
    const image = readFileSync(this.options.previews.coverFile(holder));
    return { image, mime: inspectImage(image)?.mime ?? "image/png", job: null };
  }

  /** The same picture is among the earlier ones once. */
  private putAside(id: string, before: { image: Buffer | null; mime: string | null; job: string | null } | null) {
    if (!before) return;
    this.options.db.prepare("DELETE FROM women_covers WHERE woman = @id AND image IS @image").run({ id, image: before.image });
    this.options.db.prepare("INSERT INTO women_covers (woman, image, mime, job, at) VALUES (@id, @image, @mime, @job, @at)").run({ id, ...before, at: this.now() });
  }

  /** Brings back an earlier profile picture. The one that it replaces takes its place among the earlier ones. */
  async restoreCover(id: unknown, version: unknown): Promise<void> {
    const woman = this.find(id);
    const { db, previews } = this.options;
    const wanted = db.prepare("SELECT id, image, job FROM women_covers WHERE woman = ? AND id = ?").get(woman.id, typeof version === "number" ? version : -1) as { id: number; image: Buffer | null; job: string | null } | undefined;
    if (!wanted) throw new WomenError("That earlier picture isn’t here anymore.", 404);
    const before = await this.current(woman);
    db.transaction(() => {
      db.prepare("DELETE FROM women_covers WHERE id = ?").run(wanted.id);
      this.putAside(woman.id, before);
      if (isCreated(woman.id)) return this.setPhoto(woman.id, wanted.image!, wanted.job);
      const holder = this.holder(woman);
      if (wanted.image) previews.setOwnCover(holder, wanted.image);
      else previews.restoreCover(holder);
    })();
  }

  /** Keeps one of her pictures in her gallery, or takes it out. */
  gallery(id: unknown, job: unknown, on: unknown) {
    if (typeof job !== "string" || !this.options.jobs.keepInGallery(job, this.find(id).id, on !== false)) throw new WomenError("That picture isn’t here anymore.", 404);
  }

  /**
   * The photograph that a new one is made from, as a copy that nothing changes: one of her pictures, or her profile
   * picture. For a model, there is also one in exactly the size that it works in.
   */
  async original({ id, job, of, model, ratio }: Record<string, unknown>): Promise<{ original: string; picture: string; width: number; height: number; job: string | null }> {
    const woman = this.find(id);
    const { uploads, jobs, local } = this.options;
    if (!uploads) throw new WomenError("Pictures can’t be prepared here.");
    // "of" names a regenerated picture, and asks for the photograph that it was made from, also if that one was deleted since.
    const again = typeof of === "string" && jobs.get(of)?.woman?.id === woman.id ? jobs.get(of)!.woman!.regenerated : null;
    if (typeof of === "string" && !again) throw new WomenError("That picture isn’t here anymore.", 404);
    const own = typeof job === "string" ? job : null;
    if (own && jobs.get(own)?.woman?.id !== woman.id) throw new WomenError("That picture isn’t here anymore.", 404);
    const bytes = again ? readIf(uploads.find(again.original)?.path) : own ? readIf(jobs.image(own)?.path) : this.profilePicture(woman);
    if (!bytes) throw new WomenError(own || again ? "The file of that picture is missing." : "She has no photograph yet. Make one with Generate Image first.", 404);
    let kept, picture;
    try {
      const plain = sharp(bytes).rotate().removeAlpha().toColourspace("srgb");
      const { orientation } = await sharp(bytes).metadata();
      kept = uploads.keep(inspectImage(bytes) && (orientation ?? 1) === 1 ? bytes : await plain.clone().png().toBuffer());
      picture = kept;
      if (typeof model === "string") {
        const found = local.registry.list().find((each) => each.id === model && each.available);
        const size = found && sizesFor(found.family, found.variant)[String(ratio)];
        if (!size) throw new WomenError("That model isn’t here anymore, or doesn’t have this size.");
        const [width, height] = size;
        // Her head is at the top of a tall picture. In a wide one, it can be anywhere.
        if (kept.width !== width || kept.height !== height) picture = uploads.keep(await plain.resize(width, height, { fit: "cover", kernel: "lanczos3", position: kept.width! / kept.height! > width / height ? sharp.strategy.attention : "top" }).png().toBuffer());
      }
    } catch (error) {
      if (error instanceof KnownError) throw error;
      throw new WomenError("That photograph can’t be read. Choose another one.");
    }
    return { original: kept.id, picture: picture.id, width: kept.width!, height: kept.height!, job: again ? again.job : (own ?? woman.portrait?.job ?? null) };
  }

  /** The file behind what her card shows, as large as it is here. */
  private profilePicture(woman: Woman): Buffer | null {
    const { previews, jobs, local, albumFile } = this.options;
    if (isCreated(woman.id)) return (woman.portrait?.job && readIf(jobs.image(woman.portrait.job)?.path)) || this.photo(woman.id);
    if (!woman.cover) return null;
    const { pathname, searchParams } = new URL(woman.cover, "http://studio");
    const lora = searchParams.get("lora");
    if (pathname === "/api/previews/file") return readIf(lora ? previews.coverFile(lora) : previews.file(searchParams.get("model"), searchParams.get("image")));
    if (pathname === "/api/photos/file") return albumFile ? readIf(albumFile(searchParams.get("image"), searchParams.get("cover"))) : null;
    const beside = /^\/api\/local\/loras\/([0-9a-f]{64})\/preview$/.exec(pathname)?.[1];
    const found = beside ? local.loras.preview(beside) : null;
    return found && Buffer.from(found.bytes);
  }

  private setPhoto(id: string, image: Buffer, job: string | null) {
    this.options.db.prepare("INSERT INTO women_photos (woman, image, job, at) VALUES (@id, @image, @job, @at) ON CONFLICT (woman) DO UPDATE SET image = @image, job = @job, at = @at").run({ id, image, job, at: this.now() });
  }

  /**
   * Keeps a character from "Create a Woman", or what changed about anybody. Saving twice is the same as once: the page
   * gave her the number. `photo` is one of her pictures.
   */
  async saveProfile({ id, name, profile, prefs, photo }: Record<string, unknown>): Promise<string> {
    const problem = profileProblem(profile);
    if (problem) throw new WomenError(problem);
    const wanted = readName(name);
    const about = readProfile(profile);
    const { db } = this.options;
    const created = typeof id === "string" && CREATED.test(id);
    if (created && !db.prepare("SELECT 1 FROM women WHERE id = ?").get(id)) {
      // The same person under another number would be a second card of her. A shared name alone is fine.
      const same = (value: unknown) => JSON.stringify({ ...readProfile(value), roll: null });
      const twin = (db.prepare("SELECT id, profile FROM women WHERE hidden = 0 AND name = ? AND profile IS NOT NULL").all(wanted) as { id: string; profile: string }[]).find((each) => isCreated(each.id) && same(JSON.parse(each.profile)) === same(about));
      if (twin) throw new WomenError(`${wanted} is already in the studio with exactly these details. Change something about her, or edit the one who is here.`, 409);
    }
    if (created) db.prepare("INSERT INTO women (id, name, added_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING").run(id, wanted, this.now());
    const row = created ? (db.prepare("SELECT * FROM women WHERE id = ?").get(id) as Row) : this.row(id);
    if (row.hidden) throw new WomenError("She was removed. Bring her back first.", 409);
    const before = created ? null : this.find(row.id).name;
    db.transaction(() => {
      if (created || wanted !== before) this.set(row.id, "name", wanted);
      // With a LoRA, nothing about her looks is decided by chance.
      const kept = created ? { ...about, roll: about.roll ?? newRoll() } : { ...about, roll: null };
      const nothing = !created && JSON.stringify(kept) === JSON.stringify(NEW_PROFILE);
      this.set(row.id, "profile", nothing ? null : JSON.stringify(kept));
      if (prefs !== undefined) this.set(row.id, "prefs", JSON.stringify(readPrefs(prefs)));
    })();
    if (created && photo) await this.cover(row.id, photo);
    return row.id;
  }

  /** Gives a created character a LoRA that belongs to nobody. */
  link({ id, sha256, words, confirmed }: Record<string, unknown>) {
    const woman = this.find(id);
    if (!isCreated(woman.id)) throw new WomenError("She has a LoRA of her own.");
    if (typeof sha256 !== "string" || !this.read().candidates.some((each) => each.sha256 === sha256)) throw new WomenError("That LoRA isn’t on this computer, or belongs to somebody else.", 404);
    mustConfirm(confirmed);
    this.save(this.options.db, woman.id, sha256, woman.name, readWords(words));
  }

  unlink(id: unknown) {
    const woman = this.find(id);
    if (!isCreated(woman.id)) throw new WomenError("Her LoRA is what she is made of.");
    this.set(woman.id, "loras", null);
    this.set(woman.id, "words", null);
  }

  /** Brings back a created character that was removed. */
  restore(id: unknown) {
    if (typeof id !== "string" || !CREATED.test(id) || this.options.db.prepare("UPDATE women SET hidden = 0 WHERE id = ?").run(id).changes === 0) throw new WomenError("She isn’t here anymore.", 404);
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

const photoFrom = (file: string) => sharp(file).resize({ width: 640, height: 960, fit: "inside", withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
const readIf = (file: string | undefined) => (file && existsSync(file) ? readFileSync(file) : null);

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

