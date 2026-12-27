import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CatalogModel, CatalogRequest, Family, HubFile, ModelStyle } from "../../models";
import { RECOMMENDED } from "../../recommended";
import { ModelError } from "../local/checkpoint";
import { KnownError } from "../errors";
import type { Hub, RepoFacts } from "./hub";

/** What is kept about a repository. Everything in it is public. */
type Item = Omit<CatalogModel, "alternative" | "existing">;

interface Saved {
  version: 1;
  refreshedAt: number | null;
  items: Item[];
  /** Repositories without a file worth listing. */
  passed: string[];
  /** Where each search goes on. Null at its end. */
  cursors: Record<string, string | null>;
}

interface Search {
  text?: string;
  family?: Family;
  /** Some authors don't tag their models as text-to-image. */
  any?: boolean;
}

/** Families the app is asked for by name. What they contain is still checked file by file. */
const NAMES = ["RealVisXL", "Realistic Vision", "Juggernaut XL", "Animagine XL", "DreamShaper", "Playground aesthetic", "stable-diffusion-2-1", "FLUX.1 schnell"];
const STYLES: Record<ModelStyle, { pattern: RegExp; words: string[] }> = {
  photo: { pattern: /photo|realis|realvis|juggernaut|epicr/i, words: ["photorealistic", "realistic", "photo"] },
  anime: { pattern: /anime|animagine|manga|waifu|illustrious|noobai|pony|counterfeit|meina|anything-?v/i, words: ["anime", "illustrious"] },
  art: { pattern: /\bart\b|artistic|artwork|paint|dream|illustration|digital-art|openjourney|midjourney|sketch|comic/i, words: ["art", "painting", "illustration"] },
  architecture: { pattern: /architect|interior|building|exterior/i, words: ["architecture", "interior"] },
  landscape: { pattern: /landscape|scenery|\bnature\b/i, words: ["landscape", "scenery"] },
};
const FIRST_LOOK = 60;
const MORE = 30;
const MAX_ITEMS = 400;
const AT_ONCE = 4;
/** Repositories with more files than this are collections, not one model. */
const COLLECTION = 24;
const SMALLEST = 1.5e9;
const LARGEST = 20e9;
const ADULT = /nsfw|porn|hentai|lustify|xxx|nipple|\bsex|hassanblend|hardblend/i;
const OTHER = /gguf|lora\b|lora-|controlnet|inpaint|refiner|onnx|openvino|coreml|embedding|textual_inversion|ip-adapter|\bvae\b|-mflux|upscal/i;
const PART = /inpaint|refiner|lora|controlnet|ip-adapter|(^|[/_.-])(vae|clip|t5|unet|ae|text_encoder)([/_.-]|\d|$)|scaled|int8|convrot|nf4|bnb/i;

/**
 * Finds models on Hugging Face that this app can run. The search only suggests repositories.
 * One file of each is chosen, and its first bytes decide whether it can run. Nothing is downloaded.
 */
export class HubCatalog {
  private readonly file: string;
  private saved: Saved;
  private work: { step: string; done: Promise<void>; stop: AbortController } | null = null;
  message: string | null = null;

  constructor(
    folder: string,
    private readonly hub: Hub,
    /** Runs after each search, to compare what was found with this computer. */
    private readonly found: () => void = () => {},
    /** Files below this aren't complete models. */
    private readonly smallest = SMALLEST,
  ) {
    this.file = path.join(folder, "hub-catalog.json");
    this.saved = read(this.file);
  }

  get refreshedAt() {
    return this.saved.refreshedAt;
  }

  get working() {
    return this.work?.step ?? null;
  }

  get items(): readonly Item[] {
    return this.saved.items;
  }

  /** One recommended file per distinct model. The others say what they are another version of. */
  view(): Omit<CatalogModel, "existing">[] {
    const groups = new Map<string, Item[]>();
    const usable = this.saved.items.filter(({ state }) => state !== "blocked");
    for (const item of usable) {
      const id = groupOf(item);
      groups.set(id, [...(groups.get(id) ?? []), item]);
    }
    const seen = new Map<string, Item>();
    const best = new Map([...groups].map(([id, items]) => [id, bestOf(items)]));
    return this.saved.items.map((item) => {
      const first = item.state === "blocked" ? item : best.get(groupOf(item))!;
      const same = item.sha256 ? seen.get(item.sha256) : undefined;
      if (item.sha256 && !same) seen.set(item.sha256, item);
      return { ...item, alternative: same ? `The same file as ${same.repo}.` : first === item ? null : `Another version of ${first.name}, which is the suggested one.` };
    });
  }

  find(repo: unknown, file: unknown) {
    return this.saved.items.find((item) => item.repo === repo && item.file === file);
  }

  /** Reads the known models again and looks for the most used ones. Asking twice does the work once. */
  refresh() {
    this.start("Asking Hugging Face what is published…", async (signal) => {
      await this.look(RECOMMENDED.map(({ repo }) => repo), signal);
      const searches: Search[] = [{ family: "sdxl" }, { family: "sd1" }, ...NAMES.map((text) => ({ text, any: true }))];
      this.save({ cursors: {}, passed: [] });
      const names = await this.search(searches, signal, 12);
      const known = this.saved.items.map(({ repo }) => repo).filter((repo) => !RECOMMENDED.some((each) => each.repo === repo));
      await this.look([...new Set([...known, ...names.slice(0, FIRST_LOOK)])], signal);
      this.save({ refreshedAt: Date.now() });
    });
  }

  /** Looks further, for what the filters ask for. */
  discover({ family, style, query, repos }: CatalogRequest) {
    const known = isFamily(family) ? family : undefined;
    const wanted = typeof style === "string" && Object.hasOwn(STYLES, style) ? STYLES[style as ModelStyle] : null;
    const text = typeof query === "string" ? query.trim().slice(0, 100) : "";
    const listed = Array.isArray(repos) ? repos.filter((each) => typeof each === "string").slice(0, 100) : null;
    this.start(listed ? "Checking the search results…" : "Looking for more models on Hugging Face…", async (signal) => {
      const before = this.saved.items.filter(({ state }) => state !== "blocked").length;
      const families: (Family | undefined)[] = known ? [known] : ["sdxl", "sd1"];
      const searches: Search[] = text
        ? [{ text, family: known }, { text, any: true }]
        : wanted
          ? families.flatMap((each) => wanted.words.map((word) => ({ text: word, family: each })))
          : [...families.map((each) => ({ family: each })), ...(known ? [] : Object.values(STYLES).map(({ words }) => ({ text: words[0], family: "sdxl" as const })))];
      let names = listed ?? [];
      // Pages can hold nothing new, so it goes on for a while.
      for (let round = 0; !listed && names.length < MORE && round < 4; round++) names = [...new Set([...names, ...(await this.search(searches, signal, 40))])];
      await this.look(names.slice(0, listed ? 100 : MORE), signal);
      const added = this.saved.items.filter(({ state }) => state !== "blocked").length - before;
      this.message = added > 0 ? `Found ${added} more ${added === 1 ? "model" : "models"}.` : "Nothing new that can run here was found. Try another family, style or search.";
    });
  }

  async settled() {
    await this.work?.done;
  }

  async close() {
    this.work?.stop.abort();
    await this.settled();
  }

  private start(step: string, run: (signal: AbortSignal) => Promise<void>) {
    if (this.work) return;
    this.message = null;
    const stop = new AbortController();
    const work = { step, stop, done: Promise.resolve() };
    this.work = work;
    work.done = run(stop.signal)
      .catch((error: unknown) => {
        if (stop.signal.aborted) return;
        if (!(error instanceof KnownError)) console.error("[azulejo] looking for models failed:", error instanceof Error ? error.message : "unknown error");
        this.message = error instanceof KnownError ? error.message : "The list couldn’t be updated. Try again.";
      })
      .finally(() => {
        this.work = null;
        if (!stop.signal.aborted) this.found();
      });
  }

  /** Names of repositories that aren't in the list yet, the most used ones of each search first. */
  private async search(searches: readonly Search[], signal: AbortSignal, limit: number) {
    const pages: string[][] = [];
    for (const each of searches) {
      signal.throwIfAborted();
      const id = JSON.stringify([each.text ?? "", each.family ?? "", each.any ?? false]);
      const cursor = this.saved.cursors[id];
      if (cursor === null) continue;
      const page = await this.hub.search({ query: each.text ?? "", family: each.family ?? null, sort: "popular", cursor: cursor ?? null, any: each.any, limit: each.text ? limit : 40 });
      this.save({ cursors: { ...this.saved.cursors, [id]: page.next } });
      const known = new Set([...this.saved.items.map(({ repo }) => repo), ...this.saved.passed]);
      pages.push(page.results.filter(({ id, likely, adult }) => likely && !adult && !known.has(id) && !ADULT.test(id) && !OTHER.test(id)).map(({ id }) => id));
    }
    // One from each in turn, so no search takes all the places.
    const longest = Math.max(0, ...pages.map(({ length }) => length));
    return [...new Set(Array.from({ length: longest }, (_, at) => pages.flatMap((page) => page.slice(at, at + 1))).flat())];
  }

  private async look(repos: readonly string[], signal: AbortSignal) {
    const queue = [...new Set(repos)];
    const total = queue.length;
    let offline: unknown = null;
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let repo = queue.shift(); repo && !offline; repo = queue.shift()) {
          signal.throwIfAborted();
          if (this.work) this.work.step = `Checking what can run here: ${total - queue.length} of ${total}…`;
          try {
            const item = await this.read(repo, signal);
            const rest = this.saved.items.filter((each) => each.repo !== repo);
            if (item && rest.length < MAX_ITEMS) this.save({ items: [...rest, item] });
            else this.save({ items: rest, passed: [...new Set([...this.saved.passed, repo])] });
          } catch (error) {
            signal.throwIfAborted();
            // One missing repository says nothing about the others. No connection, or a limit, does.
            if (!(error instanceof KnownError)) throw error;
            if ((error as { temporary?: boolean }).temporary) offline = error;
          }
        }
      }),
    );
    if (offline) throw offline;
  }

  /** Chooses one file and checks it. Null when the repository has nothing like a checkpoint. */
  private async read(repo: string, signal: AbortSignal): Promise<Item | null> {
    const suggested = RECOMMENDED.find((each) => each.repo === repo);
    const facts = await this.hub.facts(repo, signal);
    if (!suggested && (facts.tags.includes("not-for-all-audiences") || ADULT.test(repo))) return null;
    const files = suggested ? facts.files.filter(({ path }) => path === suggested.file) : candidates(facts, this.smallest);
    let refused: { file: HubFile; state: Item["state"]; reason: string | null } | null = null;
    for (const file of files.slice(0, 3)) {
      const before = this.saved.items.find((each) => each.repo === repo && each.sha256 !== null && each.sha256 === file.sha256);
      // The same content gives the same answer, unless it depends on the account or the rules changed.
      if (before && before.checked === RULES && !facts.gated && before.state !== "access") return describe(facts, file, before.state, before.reason, before);
      const denied = file.state === "blocked" ? undefined : await this.hub.check(repo, facts.revision, file, signal);
      signal.throwIfAborted();
      if (file.state === "unchecked") throw new ModelError(file.note ?? "It couldn't be checked now.");
      const reason = file.state === "blocked" ? file.note : !file.sha256 || !file.size ? "Hugging Face doesn’t publish a checksum for this file, so it can’t be verified." : null;
      const state = denied ? "access" : reason ? "blocked" : (file.state as "ready" | "untested");
      if (!reason) return describe(facts, file, state, file.note);
      refused ??= { file, state, reason };
    }
    return refused ? describe(facts, refused.file, refused.state, refused.reason) : null;
  }

  private save(change: Partial<Saved>) {
    this.saved = { ...this.saved, ...change };
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
}

/** Raised when the compatibility checks change, so that saved answers are worked out again. */
const RULES = 1;

function describe(facts: RepoFacts, file: HubFile, state: Item["state"], reason: string | null, known: Pick<Item, "family" | "variant" | "kind" | "memory"> | HubFile = file): Item {
  const suggested = RECOMMENDED.find((each) => each.repo === facts.id);
  const text = [facts.id, file.path, ...facts.tags].join(" ");
  return {
    name: suggested?.name ?? titleOf(facts.id),
    repo: facts.id,
    file: file.path,
    note: suggested?.note ?? (/\bnc\b|non-?commercial/i.test(facts.license) ? "Its license is for non-commercial use." : null),
    recommended: suggested !== undefined,
    state,
    reason,
    revision: facts.revision,
    size: file.size,
    sha256: file.sha256,
    license: facts.license,
    kind: known.kind,
    family: known.family ?? null,
    variant: known.variant ?? null,
    memory: known.memory,
    styles: (Object.keys(STYLES) as ModelStyle[]).filter((style) => STYLES[style].pattern.test(text)),
    downloads: facts.downloads,
    likes: facts.likes,
    updatedAt: facts.updatedAt,
    gated: facts.gated,
    checked: RULES,
  };
}

/** Complete checkpoints by name and size, the most suitable first. */
function candidates({ files }: RepoFacts, smallest: number) {
  const whole = files.filter(({ path, size }) => !path.includes("/") && size >= smallest && size <= LARGEST && /\.(safetensors|sft)$/i.test(path) && !PART.test(path) && !ADULT.test(path));
  if (whole.length > COLLECTION) return [];
  const score = ({ path, size }: HubFile) => (/fp16|half|pruned/i.test(path) ? 2 : 0) + (/fp8|fp32|nonema|non-ema/i.test(path) ? -3 : 0) + (/lcm|lightning|hyper/i.test(path) ? -1 : 0) + (size > 9e9 ? -2 : 0);
  return whole.sort((a, b) => score(b) - score(a) || compareVersions(versionOf(b.path), versionOf(a.path)) || a.size - b.size || a.path.localeCompare(b.path));
}

const isFamily = (value: unknown): value is Family => value === "sd1" || value === "sdxl" || value === "flux";
const titleOf = (repo: string) =>
  repo
    .split("/")[1]
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/^[a-z]/, (letter) => letter.toUpperCase())
    .replace(/\bxl\b/g, "XL");
const VERSION = /(?:^|[^a-z0-9])v?(\d{1,3}(?:[._]\d{1,2})*)(?![a-z0-9])/gi;
/** Names of the architecture aren't versions of a model. */
const plain = (name: string) => name.replace(/stable[-_ ]diffusion|sd[-_ ]?xl|sd[-_ ]?1\.?5|1024px|\.safetensors$/gi, " ");
const versionOf = (name: string) => ([...plain(name).matchAll(VERSION)].at(-1)?.[1] ?? "").split(/[._]/).filter(Boolean).map(Number);

function compareVersions(a: number[], b: number[]) {
  for (let at = 0; at < Math.max(a.length, b.length); at++) if ((a[at] ?? 0) !== (b[at] ?? 0)) return (a[at] ?? 0) - (b[at] ?? 0);
  return 0;
}

/** The model's name without author, version and precision, so copies and versions come together. */
export function lineOf(name: string) {
  return plain(name.split("/").at(-1)!)
    .replace(/([-_ ])b\d+(?![a-z0-9])/gi, "$1")
    .replace(/([a-uw-z])(v?\d)/gi, "$1 $2")
    .replace(VERSION, " ")
    .replace(/fp16|fp32|no[-_ ]?vae|baked[-_ ]?vae|vae|pruned|final|webui|half|zero/gi, " ")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

const groupOf = (item: Item) => `${lineOf(item.repo)} ${item.family} ${item.variant}`;

function bestOf(items: readonly Item[]) {
  const suggested = items.find(({ recommended }) => recommended);
  if (suggested) return suggested;
  // The most used copy tells who makes it. Of theirs, the newest version.
  const author = [...items].sort((a, b) => b.downloads - a.downloads)[0].repo.split("/")[0];
  return items.filter(({ repo }) => repo.startsWith(`${author}/`)).sort((a, b) => compareVersions(versionOf(b.repo), versionOf(a.repo)) || b.downloads - a.downloads)[0];
}

function read(file: string): Saved {
  const empty: Saved = { version: 1, refreshedAt: null, items: [], passed: [], cursors: {} };
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
    return saved.version === 1 && Array.isArray(saved.items) ? { ...empty, ...saved } : empty;
  } catch {
    return empty;
  }
}
