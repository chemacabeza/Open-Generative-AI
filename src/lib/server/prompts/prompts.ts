import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import os from "node:os";
import { MAX_PROMPT_LENGTH, PRESETS, type GpuStatus } from "../../models";
import { clothingIn, KINDS, LOOKS, NO_SETTINGS, PRO_PRESETS, promptOf, ratioOf, readAnalysis, readLooks, sceneOf, type Analysis, type Kind, type Kinds, type LookRow, type PresetId, type PromptCard, type PromptState, type Settings, type Source, type VisionProgress } from "../../prompts";
import { hairOf, readLook, readReference, readScene, triggersOf, withoutWords, type Look, type Reference, type Scene, type Woman } from "../../women";
import type { Db } from "../db";
import { KnownError } from "../errors";
import type { Photos } from "../photos/photos";
import type { Previews } from "../previews/previews";
import { VisionFull, VisionGone, VisionStopped, type Vision } from "./vision";

const MAX_TRIES = 3;
/** Waits a little longer after each failure of the same picture, and when Ollama is away. */
const AGAIN_MS = 30_000;
/** How long the processor reads before the graphics card is tried again. */
const FULL_MS = 5 * 60_000;
/** What the rest of the computer keeps, beyond the model itself. */
const SPARE_GB = 4;
const PACE_OVER = 12;
const MAX_TEMPLATES = 500;

class PromptError extends KnownError {}

interface Row {
  sha256: string;
  /** "again" has a result, and is read once more. That result stays if nothing better comes. */
  state: "done" | "failed" | "again";
  analysis: string | null;
  model: string | null;
  device: string | null;
  seconds: number | null;
  tries: number;
  problem: string | null;
  at: number;
}
interface Note {
  key: string;
  prompt: string | null;
  negative: string | null;
  favorite: number;
  at: number;
}
interface Template {
  id: string;
  name: string;
  value: string;
  created_at: number;
  updated_at: number;
}
interface TemplateValue {
  prompt: string;
  negative: string | null;
  scene: Scene | null;
  look: Look | null;
  settings: Settings;
  kinds: Kinds;
  woman: string | null;
  /** The photograph it was taken from, which stays its picture. */
  from: Reference | null;
}

interface Options {
  db: Db;
  previews: Pick<Previews, "references">;
  /** Imported photographs of people whose album is linked to a LoRA. */
  photos?: Pick<Photos, "references">;
  women: () => Woman[];
  vision: Pick<Vision, "model" | "look" | "unload" | "loaded">;
  /** The graphics card is needed for something else: a training, or a picture. Then only the processor is used. */
  busy: () => "training" | "picture" | null;
  gpu: () => Promise<GpuStatus | null>;
  /** The preferred vision model. */
  model?: string;
  /** Prompts that were made in a separate copy of the studio. */
  handover?: string;
  now?: () => number;
  freeGb?: () => number;
}

type Table = "image_prompts" | "prompt_notes" | "prompt_templates" | "prompt_presets";
interface LookPreset extends LookRow {
  key: string;
}
const COLUMNS: Record<Table, string[]> = {
  image_prompts: ["sha256", "state", "analysis", "model", "device", "seconds", "tries", "problem", "at"],
  prompt_notes: ["key", "prompt", "negative", "favorite", "at"],
  prompt_presets: ["key", "model", "profile", "title", "ratio", "prompt", "position", "added_at"],
  prompt_templates: ["id", "name", "value", "created_at", "updated_at"],
};

/** Memory that programs could still get, in GB. */
function freeMemory(): number {
  try {
    return Number(/^MemAvailable:\s+(\d+)/m.exec(readFileSync("/proc/meminfo", "utf8"))![1]) / 1e6;
  } catch {
    return os.freemem() / 1e9;
  }
}

/** How busy all processors were since the last question. */
function meter() {
  const read = () => os.cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + times.user + times.nice + times.sys + times.irq + times.idle }), { idle: 0, all: 0 });
  let last = read();
  let value: number | null = null;
  return () => {
    const now = read();
    if (now.all - last.all > 500 * os.cpus().length) {
      value = Math.round(100 * (1 - (now.idle - last.idle) / (now.all - last.all)));
      last = now;
    }
    return value;
  };
}

const number = (value: unknown, low: number, high: number) => (typeof value === "number" && value >= low && value <= high ? value : null);
const words = (value: unknown, what = "Write a prompt first.") => {
  if (typeof value !== "string" || !value.trim()) throw new PromptError(what);
  if (value.trim().length > MAX_PROMPT_LENGTH) throw new PromptError(`Keep the prompt under ${MAX_PROMPT_LENGTH} characters.`);
  return value.trim();
};
const readKinds = (value: unknown): Kinds => {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return Object.fromEntries((Object.keys(KINDS) as Kind[]).flatMap((kind) => ((KINDS[kind].all as readonly unknown[]).includes(raw[kind]) ? [[kind, raw[kind] as string]] : [])));
};
const readSettings = (value: unknown): Settings => {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const text = (each: unknown, form: RegExp) => (typeof each === "string" && form.test(each) ? each : null);
  const [steps, seed] = [number(raw.steps, 1, 60), number(raw.seed, 0, 4294967295)];
  return { ratio: text(raw.ratio, /^\d{1,2}:\d{1,2}$/), steps: steps && Math.round(steps), guidance: number(raw.guidance, 1, 20), sampler: text(raw.sampler, /^[a-z0-9_+]{1,40}$/), seed: seed === null ? null : Math.round(seed) };
};

/** Settings that Civitai published with a picture, where this studio has the same ones. */
function publishedSettings(details: PromptCard["details"], ratio: string | null): Settings {
  const all = new Map(details.map(([name, value]) => [name.toLowerCase(), value]));
  const sampler = (all.get("sampler") ?? "").toLowerCase();
  const known = /^euler a/.test(sampler) ? "euler_a" : /^euler/.test(sampler) ? "euler" : /2m/.test(sampler) ? "dpm++2m" : null;
  return { ...readSettings({ steps: Number(all.get("steps") ?? NaN), guidance: Number(all.get("cfg scale") ?? all.get("guidance") ?? NaN) }), ratio, sampler: known && PRESETS.standard.samplers.includes(known) ? known : null };
}

/** The Prompt Gallery: the user's published photographs with words for each, and prompts to use again. */
export class Prompts {
  private working: { sha256: string; device: "processor" | "graphics card"; stop: AbortController; done: Promise<void> } | null = null;
  private model: { name: string; size: number } | null = null;
  private message: string | null = null;
  private gone = false;
  private after = 0;
  /** Until then the processor reads, because the graphics card had no room. */
  private fullUntil = 0;
  private ticking = false;
  private closed = false;
  private readonly waits = new Map<string, number>();
  private readonly cpu = meter();
  private gpu: GpuStatus | null = null;
  private measuredAt = 0;

  constructor(private readonly options: Options) {
    if (options.handover) this.takeOver(options.handover);
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  private setting(key: string): string | null {
    return (this.options.db.prepare("SELECT value FROM prompt_settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  private set(key: string, value: string) {
    this.options.db.prepare("INSERT INTO prompt_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  /** What was made in a separate copy of the studio. Read once. Whatever is known here stays. */
  private takeOver(file: string) {
    if (!existsSync(file)) return;
    try {
      const all = JSON.parse(readFileSync(file, "utf8")) as Partial<Record<Table, Record<string, unknown>[]>> & { running?: boolean };
      this.options.db.transaction(() => {
        for (const table of Object.keys(COLUMNS) as Table[]) {
          const add = this.options.db.prepare(`INSERT INTO ${table} (${COLUMNS[table].join(", ")}) VALUES (${COLUMNS[table].map((name) => `@${name}`).join(", ")}) ON CONFLICT DO NOTHING`);
          for (const row of all[table] ?? []) add.run(row);
        }
        if (all.running && this.setting("running") === null) this.set("running", "1");
      })();
      renameSync(file, `${file}.done`);
    } catch (error) {
      console.error("[azulejo] the copy's prompts couldn't be taken over:", error instanceof Error ? error.message : "unknown error");
    }
  }

  // ---------- Reading pictures ----------

  private rows(): Map<string, Row> {
    return new Map((this.options.db.prepare("SELECT * FROM image_prompts").all() as Row[]).map((row) => [row.sha256, row]));
  }

  /** Pictures without a result, each content once. */
  private open(rows: Map<string, Row>) {
    const files = new Map<string, string>();
    for (const { sha256, file } of [...this.options.previews.references(), ...this.imported()]) if (sha256 && file && !files.has(sha256)) files.set(sha256, file);
    return { files, open: [...files].filter(([sha256]) => !rows.has(sha256) || rows.get(sha256)!.state === "again") };
  }

  private imported() {
    return this.options.photos?.references() ?? [];
  }

  start() {
    this.set("running", "1");
    this.after = 0;
    void this.tick();
  }

  /** The picture that is being read is given up, and read again later. */
  async pause() {
    this.set("running", "0");
    this.message = null;
    this.working?.stop.abort();
    await this.working?.done;
    if (this.model) await this.options.vision.unload(this.model.name);
  }

  retry() {
    this.options.db.prepare("DELETE FROM image_prompts WHERE state = 'failed'").run();
    this.waits.clear();
    this.start();
  }

  /** The color of each woman's hair, by the number of her page, or by her LoRA when an album shows her. Only from photographs that were read. */
  hair(): ReadonlyMap<number | string, string> {
    const stamp = Object.values(this.options.db.prepare("SELECT count(*), max(at), (SELECT count(*) FROM photo_items), (SELECT group_concat(lora) FROM photo_albums) FROM image_prompts").get() as object).join("-");
    if (this.colors?.stamp === stamp) return this.colors.all;
    const rows = this.rows();
    const seen = new Map<number | string, string[]>();
    for (const { model, sha256 } of [...this.options.previews.references(), ...this.imported().map(({ lora, sha256 }) => ({ model: lora, sha256 }))]) {
      const analysis = sha256 && rows.get(sha256)?.analysis;
      const color = analysis && (JSON.parse(analysis) as Partial<Analysis>).hair_color;
      if (color) seen.set(model, [...(seen.get(model) ?? []), color]);
    }
    const all = new Map([...seen].flatMap(([model, colors]) => { const hair = hairOf(colors); return hair ? [[model, hair] as const] : []; }));
    this.colors = { stamp, all };
    return all;
  }
  private colors: { stamp: string; all: ReadonlyMap<number | string, string> } | null = null;

  /** Words for photographs that Civitai has none for, by the photograph's number there. */
  suggested(): Map<number, { prompt: string; source: Source }> {
    return new Map(this.cards().flatMap(({ key, prompt, source }) => {
      const id = /^photo-(\d+)$/.exec(key)?.[1];
      return id && prompt && source && source !== "original" ? [[Number(id), { prompt, source }] as const] : [];
    }));
  }

  favorites(): ReadonlySet<string> {
    return new Set((this.options.db.prepare("SELECT key FROM prompt_notes WHERE favorite = 1").all() as { key: string }[]).map(({ key }) => key));
  }

  /** Reads photographs once more, for a better description. The user's own words stay in any case. */
  again(keys: unknown) {
    const wanted = new Set(Array.isArray(keys) ? keys.slice(0, 5000).map((key) => Number(/^photo-(\d+)$/.exec(String(key))?.[1])) : []);
    const mine = new Set(Array.isArray(keys) ? keys.map(String) : []);
    const files = [...this.options.previews.references().filter(({ id, sha256 }) => sha256 && wanted.has(id)), ...this.imported().filter(({ sha256 }) => mine.has(`google-${sha256}`))];
    if (files.length === 0) throw new PromptError("Only photographs from Civitai or Google Photos can be read again.", 404);
    const mark = this.options.db.prepare("UPDATE image_prompts SET state = 'again', at = ? WHERE sha256 = ? AND state = 'done'");
    this.options.db.transaction(() => files.forEach(({ sha256 }) => mark.run(this.now(), sha256)))();
    this.start();
  }

  /** Called every second. Reads one picture at a time, and makes room when the graphics card is needed. */
  async tick() {
    if (this.closed || this.setting("running") !== "1") return;
    const busy = this.options.busy();
    if (this.working) {
      if (busy && this.working.device === "graphics card") {
        const { stop, done } = this.working;
        stop.abort();
        await done;
        if (this.model) await this.options.vision.unload(this.model.name);
      }
      return;
    }
    if (this.ticking || this.now() < this.after) return;
    this.ticking = true;
    try {
      const next = this.open(this.rows()).open.find(([sha256]) => (this.waits.get(sha256) ?? 0) <= this.now());
      if (!next) return void (this.message = null);
      this.model ??= await this.options.vision.model(this.options.model);
      this.gone = false;
      if (!this.model) return this.rest("There is no vision model in Ollama on this computer. Nothing is sent to one on the internet.");
      const device = busy || this.now() < this.fullUntil ? "processor" : "graphics card";
      const free = this.options.freeGb?.() ?? freeMemory();
      const needed = this.model.size / 1e9 + SPARE_GB;
      if (device === "processor" && free < needed && !(await this.options.vision.loaded(this.model.name))) return this.rest(`Waiting for memory: ${this.model.name} needs about ${Math.ceil(needed)} GB, and ${Math.floor(free)} GB is free.`);
      if (this.closed || this.setting("running") !== "1") return;
      this.message = this.now() < this.fullUntil && !busy ? "The graphics card has too little free memory, so the processor reads for now." : null;
      const stop = new AbortController();
      this.working = { sha256: next[0], device, stop, done: this.read(next[0], next[1], this.model, device, stop.signal).finally(() => (this.working = null)) };
    } catch (error) {
      this.model = null;
      this.gone = error instanceof VisionGone;
      this.rest(error instanceof KnownError ? error.message : "The vision model can’t be used right now.");
    } finally {
      this.ticking = false;
    }
  }

  private rest(message: string) {
    this.message = message;
    this.after = this.now() + AGAIN_MS;
  }

  private async read(sha256: string, file: string, { name }: { name: string }, device: "processor" | "graphics card", signal: AbortSignal) {
    const began = Date.now();
    try {
      // A third of the processor at most, so that a training and the computer itself don't feel it.
      const analysis = await this.options.vision.look(file, name, { gpu: device === "graphics card", threads: Math.max(2, Math.min(8, Math.floor(os.cpus().length / 3))), signal, again: this.tries.get(sha256) ?? 0 });
      if (!this.closed) this.keep({ sha256, state: "done", analysis: JSON.stringify(analysis), model: name, device, seconds: (Date.now() - began) / 1000, tries: 1, problem: null, at: this.now() });
      this.waits.delete(sha256);
      this.tries.delete(sha256);
    } catch (error) {
      if (signal.aborted || error instanceof VisionStopped || this.closed) return;
      if (error instanceof VisionGone) {
        this.model = null;
        this.gone = true;
        return this.rest(error.message);
      }
      if (error instanceof VisionFull) {
        this.fullUntil = this.now() + FULL_MS;
        return this.options.vision.unload(name);
      }
      const tries = (this.tries.get(sha256) ?? 0) + 1;
      this.tries.set(sha256, tries);
      if (tries < MAX_TRIES) return void this.waits.set(sha256, this.now() + AGAIN_MS * tries);
      this.tries.delete(sha256);
      const old = this.rows().get(sha256);
      if (old?.analysis) return this.keep({ ...old, state: "done", at: this.now() });
      this.keep({ sha256, state: "failed", analysis: null, model: name, device, seconds: null, tries, problem: error instanceof Error ? error.message : "It couldn’t be read.", at: this.now() });
    }
  }
  private readonly tries = new Map<string, number>();

  private keep(row: Row) {
    this.options.db.prepare("INSERT INTO image_prompts (sha256, state, analysis, model, device, seconds, tries, problem, at) VALUES (@sha256, @state, @analysis, @model, @device, @seconds, @tries, @problem, @at) ON CONFLICT (sha256) DO UPDATE SET state = excluded.state, analysis = excluded.analysis, model = excluded.model, device = excluded.device, seconds = excluded.seconds, tries = excluded.tries, problem = excluded.problem, at = excluded.at").run(row);
  }

  private async measure() {
    if (this.now() - this.measuredAt < 2500) return;
    this.measuredAt = this.now();
    this.gpu = await this.options.gpu();
  }

  private progress(rows: Map<string, Row>): VisionProgress {
    const references = [...this.options.previews.references(), ...this.imported().map((image) => ({ ...image, prompt: null }))];
    const here = new Set(references.flatMap(({ sha256 }) => sha256 ?? []));
    const known = [...rows.values()].filter(({ sha256 }) => here.has(sha256));
    const done = known.filter(({ state }) => state === "done");
    const failed = known.filter(({ state }) => state === "failed").length;
    const remaining = here.size - done.length - failed;
    const running = this.setting("running") === "1";
    const device = this.working?.device ?? null;
    const recent = done.filter((row) => row.seconds !== null && (!device || row.device === device)).sort((a, b) => b.at - a.at).slice(0, PACE_OVER);
    const pace = recent.length > 0 ? recent.reduce((sum, { seconds }) => sum + seconds!, 0) / recent.length : null;
    return {
      references: references.length,
      unique: here.size,
      originals: references.filter(({ prompt }) => prompt).length,
      done: done.length,
      remaining,
      failed,
      missing: references.filter(({ sha256 }) => !sha256).length,
      state: remaining === 0 && here.size > 0 ? "finished" : !running ? "paused" : this.working ? "running" : this.gone ? "unavailable" : "waiting",
      message: this.message,
      model: this.model?.name ?? done.sort((a, b) => b.at - a.at)[0]?.model ?? null,
      device,
      pace,
      secondsLeft: pace === null || remaining === 0 ? null : pace * remaining,
      cpu: this.cpu(),
      gpu: this.gpu && { busy: this.gpu.busy, usedMb: this.gpu.usedMb, totalMb: this.gpu.totalMb },
      memory: this.options.freeGb?.() ?? freeMemory(),
    };
  }

  // ---------- The cards ----------

  async view(withCards = false): Promise<PromptState> {
    await this.measure();
    const rows = this.rows();
    const { db } = this.options;
    const last = (sql: string) => Object.values(db.prepare(sql).get() as object).join("-");
    const progress = this.progress(rows);
    const stamp = [progress.references, progress.missing, last("SELECT count(*), max(at) FROM image_prompts"), last("SELECT count(*), max(at) FROM prompt_notes"), last("SELECT count(*), max(added_at) FROM prompt_presets"), last("SELECT count(*), max(updated_at) FROM prompt_templates"), last("SELECT count(*), max(completed_at) FROM jobs WHERE woman IS NOT NULL AND status = 'completed' AND deleted_at IS NULL")].join();
    return { progress, stamp, ...(withCards && { cards: this.cards(rows) }) };
  }

  private cards(rows = this.rows()): PromptCard[] {
    const women = this.options.women();
    const byModel = new Map(women.map((woman) => [woman.gallery?.model ?? Number(/^civitai-(\d+)$/.exec(woman.id)?.[1]), woman]));
    const byId = new Map(women.map((woman) => [woman.id, woman]));
    const notes = new Map((this.options.db.prepare("SELECT * FROM prompt_notes").all() as Note[]).map((note) => [note.key, note]));
    const made = this.made();
    const who = (woman: Woman | undefined) => ({ woman: woman ? { id: woman.id, name: woman.name } : null, lora: woman?.loras[0]?.name ?? null });

    const photos = this.options.previews.references().filter(({ sha256 }) => sha256).map((image): PromptCard => {
      const row = rows.get(image.sha256!);
      const analysis: Analysis | null = row?.analysis ? readAnalysis(JSON.parse(row.analysis)) : null;
      const scene = analysis && sceneOf(analysis);
      const woman = byModel.get(image.model);
      const key = `photo-${image.id}`;
      // The words of the woman it was published for, and commands for an engine, would only be in the way. The original stays below.
      const own = image.prompt ? withoutWords(image.prompt.replace(/\s+/g, " "), (woman?.loras ?? []).flatMap(triggersOf)).slice(0, 1800) || null : null;
      return this.noted({
        key, title: woman?.name ?? image.name, picture: `/api/previews/file?model=${image.model}&image=${image.id}&v=${image.sha256!.slice(0, 16)}`, width: image.width, height: image.height, ...who(woman),
        source: own ? "original" : scene ? "suggested" : null, prompt: own ?? (scene && promptOf(scene)), negative: image.negative, scene, look: null,
        settings: own ? publishedSettings(image.details, ratioOf(image.width, image.height)) : { ...NO_SETTINGS, ratio: ratioOf(image.width, image.height) },
        details: [...(image.prompt && image.prompt !== own ? [["Prompt as published", image.prompt] as [string, string]] : []), ...image.details], kinds: analysis?.kinds ?? {}, analysis, favorite: false, reference: { model: image.model, image: image.id }, page: image.page, ids: { model: image.model, version: image.versionId, image: image.id }, problem: row?.problem ?? null, at: Date.parse(image.createdAt ?? "") || 0,
      }, notes);
    });
    const byLora = new Map(women.flatMap((woman) => woman.loras.map(({ sha256 }) => [sha256, woman] as const)));
    const albums = this.imported().map((image): PromptCard => {
      const row = rows.get(image.sha256);
      const analysis: Analysis | null = row?.analysis ? readAnalysis(JSON.parse(row.analysis)) : null;
      const scene = analysis && sceneOf(analysis);
      const woman = byLora.get(image.lora);
      return this.noted({
        key: `google-${image.sha256}`, title: woman?.name ?? image.name, picture: `/api/photos/file?image=${image.sha256}`, width: image.width, height: image.height, ...who(woman),
        source: scene ? "suggested" : null, prompt: scene && promptOf(scene), negative: null, scene, look: null, settings: { ...NO_SETTINGS, ratio: ratioOf(image.width, image.height) },
        details: [["From", "Your Google Photos album"]], kinds: analysis?.kinds ?? {}, analysis, favorite: false, reference: { photo: image.sha256 }, page: null, problem: row?.problem ?? null, at: image.at,
      }, notes);
    });
    const pictures = new Map([...photos, ...albums].map((card) => [card.key, card]));
    const cardOf = (reference: Reference | null | undefined) => (!reference ? undefined : "image" in reference ? pictures.get(`photo-${reference.image}`) : "photo" in reference ? pictures.get(`google-${reference.photo}`) : undefined);

    const presets = (Object.entries(PRO_PRESETS) as [PresetId, (typeof PRO_PRESETS)[PresetId]][]).map(([id, { label, prompt, scene, kinds }]): PromptCard => {
      const job = made.find(({ reference }) => reference && "preset" in reference && reference.preset === id);
      return this.noted({ key: `preset-${id}`, title: label, picture: job?.picture ?? null, width: job?.width ?? 832, height: job?.height ?? 1216, woman: null, lora: null, source: "preset", prompt, negative: null, scene, look: null, settings: { ...NO_SETTINGS, ratio: "2:3" }, details: [], kinds, analysis: null, favorite: false, reference: { preset: id }, page: null, problem: null, at: 0 }, notes);
    });

    const looks = (this.options.db.prepare("SELECT * FROM prompt_presets ORDER BY position, key").all() as LookPreset[]).map((row): PromptCard => {
      const job = made.find(({ reference }) => reference && "preset" in reference && reference.preset === row.key);
      // By the number on Civitai alone. Two women may have the same name.
      const woman = byModel.get(row.model);
      const clothing = clothingIn(row.prompt);
      return this.noted({ key: `preset-${row.key}`, title: row.title, picture: job?.picture ?? null, width: job?.width ?? 896, height: job?.height ?? 1152, ...who(woman), profile: row.profile, source: "preset", prompt: row.prompt, negative: null, scene: clothing ? { clothing } : null, look: null, settings: { ...NO_SETTINGS, ratio: row.ratio }, details: [], kinds: {}, analysis: null, favorite: false, reference: { preset: row.key }, page: `https://civitai.com/models/${row.model}`, ids: { model: row.model, version: null, image: null }, problem: null, at: 0 }, notes);
    });

    const templates = (this.options.db.prepare("SELECT * FROM prompt_templates ORDER BY updated_at DESC").all() as Template[]).map((row): PromptCard => {
      const value = readTemplate(JSON.parse(row.value));
      const from = cardOf(value.from);
      const job = made.find(({ reference }) => reference && "template" in reference && reference.template === row.id);
      const woman = value.woman ? byId.get(value.woman) : undefined;
      return this.noted({ key: `template-${row.id}`, title: row.name, picture: from?.picture ?? job?.picture ?? null, width: from?.width ?? job?.width ?? 832, height: from?.height ?? job?.height ?? 1216, ...who(woman), source: "edited", prompt: value.prompt, negative: value.negative, scene: value.scene, look: value.look, settings: value.settings, details: [], kinds: value.kinds, analysis: null, favorite: false, reference: value.from ?? { template: row.id }, page: null, problem: null, at: row.updated_at }, notes, false);
    });

    const seen = new Set<string>();
    const history = made.flatMap((job): PromptCard[] => {
      const same = `${job.woman} ${job.prompt}`;
      if (seen.has(same)) return [];
      seen.add(same);
      const woman = byId.get(job.woman);
      // Trigger words belong to her, and stay behind.
      const starts = (woman?.loras ?? []).flatMap((lora) => [lora.words, triggersOf(lora)]).map((words) => `${words.join(", ")}, `).filter((start) => start.length > 2 && job.prompt.startsWith(start)).sort((a, b) => b.length - a.length)[0] ?? "";
      const from = cardOf(job.reference);
      return [this.noted({ key: `made-${job.id}`, title: woman?.name ?? "Your photograph", picture: job.picture, width: job.width, height: job.height, ...who(woman), source: "made", prompt: job.prompt.slice(starts.length), negative: job.settings.negativePrompt || null, scene: null, look: job.look, settings: { ratio: job.ratio, steps: job.settings.steps ?? null, guidance: job.settings.guidance ?? null, sampler: job.settings.sampler ?? null, seed: null }, details: [], kinds: from?.kinds ?? {}, analysis: null, favorite: false, reference: job.reference, page: null, problem: null, at: job.at }, notes)];
    });
    return [...looks, ...presets, ...templates, ...photos, ...albums, ...history];
  }

  /** Finished photographs of women, the newest first. */
  private made() {
    const rows = this.options.db.prepare("SELECT id, woman, prompt, look, reference, settings, aspect_ratio, width, height, completed_at FROM jobs WHERE woman IS NOT NULL AND status = 'completed' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1000").all() as { id: string; woman: string; prompt: string; look: string | null; reference: string | null; settings: string | null; aspect_ratio: string; width: number; height: number; completed_at: number }[];
    return rows.map(({ id, woman, prompt, look, reference, settings, aspect_ratio, width, height, completed_at }) => ({
      id, woman, prompt, width, height, picture: `/api/jobs/${id}/image`, ratio: aspect_ratio, at: completed_at,
      look: look ? readLook(JSON.parse(look)) : null,
      reference: reference ? readReference(JSON.parse(reference)) : null,
      settings: (settings ? JSON.parse(settings) : {}) as { negativePrompt?: string; steps?: number; guidance?: number; sampler?: string },
    }));
  }

  /** With the user's own words and heart. */
  private noted(plain: Omit<PromptCard, "before" | "ids" | "profile"> & Partial<PromptCard>, notes: Map<string, Note>, words = true): PromptCard {
    const card: PromptCard = { before: null, ids: null, profile: null, ...plain };
    const note = notes.get(card.key);
    if (!note) return card;
    return { ...card, favorite: note.favorite === 1, ...(words && note.prompt !== null && { prompt: note.prompt, negative: note.negative ?? card.negative, source: "edited" as const, before: card.source }) };
  }

  private find(key: unknown): PromptCard {
    const card = this.cards().find((each) => each.key === key);
    if (!card) throw new PromptError("That isn’t in the gallery anymore.", 404);
    return card;
  }

  // ---------- The user's changes ----------

  /** Adds the looks of a table. What is there already stays as it is, with its heart and its changes. */
  import(text: unknown) {
    if (typeof text !== "string" || !text.trim()) throw new PromptError("Paste the table first.");
    const { rows, problems } = readLooks(text);
    if (rows.length === 0) throw new PromptError(problems[0] ?? "There is no table in this text. Each row needs a model ID, a profile, a title, a shape and a prompt.");
    if (rows.length > MAX_TEMPLATES) throw new PromptError(`A table can have ${MAX_TEMPLATES} looks at most.`);
    const { db } = this.options;
    const add = db.prepare("INSERT INTO prompt_presets (key, model, profile, title, ratio, prompt, position, added_at) VALUES (@key, @model, @profile, @title, @ratio, @prompt, @position, @at) ON CONFLICT DO NOTHING");
    const added = db.transaction(() => rows.reduce((sum, row, position) => sum + add.run({ ...row, key: `${LOOKS}/${row.model}`, position, at: this.now() }).changes, 0))();
    return { rows: rows.length, added, known: rows.length - added, problems };
  }

  favorite(key: unknown, on: unknown) {
    const card = this.find(key);
    this.options.db.prepare("INSERT INTO prompt_notes (key, favorite, at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET favorite = excluded.favorite, at = excluded.at").run(card.key, on === true ? 1 : 0, this.now());
  }

  /** Keeps the user's words with a card. What Civitai or the vision model said stays, and can be brought back. */
  edit(key: unknown, prompt: unknown, negative: unknown) {
    const card = this.find(key);
    const [text, avoid] = [words(prompt), typeof negative === "string" ? negative.trim().slice(0, MAX_PROMPT_LENGTH) : null];
    const id = /^template-(.+)$/.exec(card.key)?.[1];
    if (id) {
      const row = this.options.db.prepare("SELECT * FROM prompt_templates WHERE id = ?").get(id) as Template;
      this.options.db.prepare("UPDATE prompt_templates SET value = ?, updated_at = ? WHERE id = ?").run(JSON.stringify({ ...readTemplate(JSON.parse(row.value)), prompt: text, negative: avoid }), this.now(), id);
      return;
    }
    this.options.db.prepare("INSERT INTO prompt_notes (key, prompt, negative, at) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET prompt = excluded.prompt, negative = excluded.negative, at = excluded.at").run(card.key, text, avoid, this.now());
  }

  /** Back to the words that were there before. */
  restore(key: unknown) {
    this.options.db.prepare("UPDATE prompt_notes SET prompt = NULL, negative = NULL, at = ? WHERE key = ?").run(this.now(), this.find(key).key);
  }

  save(name: unknown, value: unknown): string {
    if (typeof name !== "string" || !name.trim()) throw new PromptError("Give the template a name.");
    const { n } = this.options.db.prepare("SELECT count(*) AS n FROM prompt_templates").get() as { n: number };
    if (n >= MAX_TEMPLATES) throw new PromptError(`There are ${MAX_TEMPLATES} templates already. Delete one first.`);
    const id = randomUUID();
    const template = readTemplate(value);
    words(template.prompt);
    this.options.db.prepare("INSERT INTO prompt_templates (id, name, value, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, name.replace(/\s+/g, " ").trim().slice(0, 80), JSON.stringify(template), this.now(), this.now());
    return `template-${id}`;
  }

  duplicate(key: unknown): string {
    const card = this.find(key);
    return this.save(`${card.title} (copy)`, { ...card, prompt: words(card.prompt, "This photograph has no prompt yet."), woman: card.woman?.id ?? null, from: card.reference });
  }

  rename(key: unknown, name: unknown) {
    const id = /^template-(.+)$/.exec(String(key))?.[1];
    if (typeof name !== "string" || !name.trim()) throw new PromptError("Give the template a name.");
    if (this.options.db.prepare("UPDATE prompt_templates SET name = ?, updated_at = ? WHERE id = ?").run(name.replace(/\s+/g, " ").trim().slice(0, 80), this.now(), id ?? "").changes === 0) throw new PromptError("Only your own templates have a name to change.", 404);
  }

  /** Only templates can be deleted. Photographs and their prompts stay. */
  remove(key: unknown) {
    const id = /^template-(.+)$/.exec(String(key))?.[1];
    if (!id || this.options.db.prepare("DELETE FROM prompt_templates WHERE id = ?").run(id).changes === 0) throw new PromptError("Only your own templates can be deleted.", 404);
    this.options.db.prepare("DELETE FROM prompt_notes WHERE key = ?").run(String(key));
  }

  /** A picture that is being read is read again by the next session. */
  async close() {
    this.closed = true;
    this.working?.stop.abort();
    await this.working?.done;
  }
}

function readTemplate(value: unknown): TemplateValue {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return {
    prompt: typeof raw.prompt === "string" ? raw.prompt : "",
    negative: typeof raw.negative === "string" ? raw.negative.slice(0, MAX_PROMPT_LENGTH) : null,
    scene: readScene(raw.scene),
    look: raw.look ? readLook(raw.look) : null,
    settings: readSettings(raw.settings),
    kinds: readKinds(raw.kinds),
    woman: typeof raw.woman === "string" ? raw.woman.slice(0, 100) : null,
    from: readReference(raw.from),
  };
}
