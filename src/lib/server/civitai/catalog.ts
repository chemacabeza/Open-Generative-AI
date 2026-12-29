import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AppliedLora, CatalogView, CivitaiModel, CivitaiVersion } from "../../models";
import { KnownError } from "../errors";
import { ModelError } from "../local/checkpoint";
import { isUsername, parseModelUrl, type Civitai } from "./civitai";

type Saved = Omit<CatalogView, "working" | "suggested">;
const EMPTY: Saved = { creator: null, source: null, refreshedAt: null, complete: true, message: null, models: [] };
const MAX_IMPORT = 5 * 1024 * 1024;
const MAX_LOOKUPS = 60;

/** The user's own list of Civitai LoRAs. It lives in their data folder, never in the app. */
export class Catalog {
  private readonly file: string;
  private saved: Saved;

  constructor(
    folder: string,
    private readonly civitai: Civitai,
  ) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.file = path.join(folder, "civitai.json");
    this.saved = read(this.file);
  }

  view(): Saved {
    return this.saved;
  }

  get models(): readonly CivitaiModel[] {
    return this.saved.models;
  }

  /** Adds the models of a catalog file. Details that are already known stay. */
  import(text: string, source: string | null = null) {
    let body: { creator?: unknown; models?: unknown };
    try {
      body = JSON.parse(text);
    } catch {
      throw new ModelError("That isn't a catalog file. Choose a .json file with a list of models.");
    }
    if (!Array.isArray(body?.models) || body.models.length === 0) throw new ModelError("That file has no list of models.");
    if (body.creator !== undefined && !isUsername(body.creator)) throw new ModelError("The catalog's creator isn't a valid Civitai name.");
    const creator = (body.creator as string | undefined) ?? this.saved.creator;
    const added: CivitaiModel[] = [];
    for (const { modelId, name, url } of body.models as { modelId?: unknown; name?: unknown; url?: unknown }[]) {
      const parsed = typeof url === "string" ? parseModelUrl(url) : null;
      if (!Number.isSafeInteger(modelId) || (modelId as number) <= 0 || typeof name !== "string" || !name.trim() || (url !== undefined && parsed?.modelId !== modelId)) {
        throw new ModelError(`The catalog has an entry that isn't valid: ${JSON.stringify({ modelId, name }).slice(0, 100)}. Nothing was imported.`);
      }
      if ([...this.saved.models, ...added].some(({ id }) => id === modelId)) continue;
      const id = modelId as number;
      added.push({ id, name: name.trim().slice(0, 200), author: creator ?? "", url: `https://civitai.com/models/${id}`, downloads: 0, license: "", versions: [], checkedAt: null, listed: true, pinned: null, problem: null });
    }
    this.write({ ...this.saved, creator, source: source ?? this.saved.source, models: [...this.saved.models, ...added] });
  }

  /** Reads a catalog from disk, and remembers where it was. */
  importFile(file: string) {
    if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== ".json") throw new ModelError("Type the full path of a .json file.");
    this.import(readText(file), file);
  }

  /** Looks again at the file it came from, or for one in the downloads folder the first time. */
  seed(home: string) {
    const file = this.saved.source ?? (this.saved.models.length === 0 ? findCatalog(path.join(home, "Downloads")) : null);
    if (!file) return;
    try {
      this.importFile(file);
    } catch (error) {
      if (this.saved.models.length === 0) throw error;
      // The file may be gone. What was imported stays.
    }
  }

  set creator(creator: unknown) {
    if (!isUsername(creator)) throw new ModelError("Type a Civitai user name.");
    this.write({ ...this.saved, creator });
  }

  /** Which version the plan should use, or null for the newest one that works. */
  pin(modelId: unknown, versionId: unknown) {
    const model = this.saved.models.find(({ id }) => id === modelId);
    if (!model || (versionId !== null && !model.versions.some(({ id }) => id === versionId))) throw new ModelError("That version isn't in the catalog.");
    this.write({ ...this.saved, models: this.saved.models.map((each) => (each === model ? { ...each, pinned: versionId as number | null } : each)) });
  }

  /** Metadata only. Whatever arrives before a problem is kept, and nothing known is dropped. */
  async refresh(): Promise<void> {
    const { creator } = this.saved;
    const listed: CivitaiModel[] = [];
    let problem: string | null = null;
    if (creator) {
      try {
        await this.civitai.published(creator, (models) => {
          for (const model of models) if (!listed.some(({ id }) => id === model.id)) listed.push(model);
        });
      } catch (error) {
        problem = messageOf(error);
      }
    }
    this.merge(listed, creator !== null && problem === null);
    // Models the list didn't have: ones by someone else, or missing from a partial answer.
    const rest = this.saved.models.filter(({ id }) => !listed.some((each) => each.id === id)).slice(0, MAX_LOOKUPS);
    for (const { id } of rest) {
      if (problem !== null) break;
      try {
        this.merge([{ ...(await this.civitai.model(id)), listed: false }], null);
      } catch (error) {
        if (error instanceof KnownError && error.httpStatus < 500 && error.httpStatus !== 403) this.mark(id, error.message);
        else problem = messageOf(error);
      }
    }
    this.write({ ...this.saved, complete: problem === null, message: problem && `${problem} The list below is from earlier and may be out of date.`, refreshedAt: problem === null ? Date.now() : this.saved.refreshedAt });
  }

  /** Adds or updates one model from its address. */
  async addUrl(text: unknown): Promise<{ modelId: number; versionId: number | null }> {
    const parsed = typeof text === "string" ? parseModelUrl(text) : null;
    if (!parsed) throw new ModelError("Paste a model's address, such as https://civitai.com/models/12345.");
    const model = await this.civitai.model(parsed.modelId);
    if (parsed.versionId !== null && !model.versions.some(({ id }) => id === parsed.versionId)) throw new ModelError("That model has no such version.");
    this.merge([{ ...model, listed: this.saved.models.find(({ id }) => id === model.id)?.listed ?? false }], null);
    return parsed;
  }

  /** Where an installed file was published. The caller's choice counts if the content really matches. */
  identify(lora: AppliedLora): AppliedLora {
    const matches = this.saved.models.flatMap((model) => model.versions.filter(({ files }) => files.some(({ sha256 }) => sha256 === lora.sha256)).map((version) => ({ model, version })));
    const match = matches.find(({ model, version }) => model.id === lora.modelId && version.id === lora.versionId) ?? matches[0];
    const { sha256, strength } = lora;
    return match
      ? { sha256, strength, name: match.model.name, modelId: match.model.id, versionId: match.version.id, versionName: match.version.name }
      : { sha256, strength, name: lora.name, modelId: null, versionId: null, versionName: null };
  }

  private mark(id: number, problem: string) {
    this.write({ ...this.saved, models: this.saved.models.map((each) => (each.id === id ? { ...each, problem } : each)) });
  }

  /** `complete` is null for single models, which say nothing about the rest of the list. */
  private merge(fresh: CivitaiModel[], complete: boolean | null) {
    const old = this.saved.models;
    const updated = fresh.map((model) => {
      const known = old.find(({ id }) => id === model.id);
      const gone: CivitaiVersion[] = (known?.versions ?? []).filter(({ id }) => !model.versions.some((each) => each.id === id)).map((version) => ({ ...version, gone: true, problem: "Civitai doesn't list this version anymore." }));
      return { ...model, pinned: known?.pinned ?? null, versions: [...model.versions, ...gone] };
    });
    const by = new Map(updated.map((model) => [model.id, model]));
    if (complete === null) return this.write({ ...this.saved, models: [...old.map((each) => by.get(each.id) ?? each), ...updated.filter(({ id }) => !old.some((each) => each.id === id))] });
    // Civitai's order first, then everything it didn't mention.
    const rest = old.filter(({ id }) => !by.has(id)).map((each) => (complete ? { ...each, listed: false } : each));
    this.write({ ...this.saved, models: [...updated, ...rest] });
  }

  private write(next: Saved) {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600, flush: true });
    renameSync(`${this.file}.tmp`, this.file);
    this.saved = next;
  }
}

const messageOf = (error: unknown) => (error instanceof KnownError ? error.message : "The refresh failed.");

/** The newest file named like "someone-civitai-loras.json". */
function findCatalog(folder: string) {
  try {
    const files = readdirSync(folder).filter((name) => /civitai-loras\.json$/i.test(name)).map((name) => path.join(folder, name));
    return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
  } catch {
    return null;
  }
}

function readText(file: string) {
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    throw new ModelError("That file can't be read. Check its path.");
  }
  try {
    const { size } = statSync(file);
    if (size > MAX_IMPORT) throw new ModelError("That file is too large to be a catalog.");
    const bytes = Buffer.alloc(size);
    return bytes.subarray(0, readSync(fd, bytes, 0, size, 0)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function read(file: string): Saved {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
    if (Array.isArray(saved.models)) return { ...EMPTY, ...saved };
  } catch {}
  return EMPTY;
}
