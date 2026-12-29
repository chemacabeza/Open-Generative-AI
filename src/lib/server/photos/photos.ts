import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Shelf } from "../../previews";
import { linksIn, personOf, type AlbumStatus, type ImportResult, type LinkState, type PhotoAlbum, type PhotoImage, type PhotosState } from "../../photos";
import type { Db } from "../db";
import { KnownError } from "../errors";
import { inspectImage } from "../image";
import { isDisconnected, nearest } from "../local/drives";
import { save } from "../training/store";
import type { Qualities } from "../previews/quality";
import type { Training } from "../training/training";
import { Google, type Picked } from "./google";
import { zipEntries } from "./zip";

/** "Originals" holds every picture once, under its checksum. The other folders with pictures only hold second names of the same files. */
const FOLDERS = ["Albums", "Originals", "Thumbnails", "Favorites", "Reference-Images", "Datasets", "Metadata"] as const;
const SHA256 = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_IMAGE = 100e6;
const MAX_ZIP = 40e9;
const MAX_THUMBNAIL = 400_000;
const NEEDED_BYTES = 2e9;
const LINKS_FILE = "links-to-import.txt";
const PICTURE = /\.(png|jpe?g|webp)$/i;

interface AlbumRow { id: string; url: string; name: string | null; title: string | null; description: string; state: LinkState; checked_at: number | null; added_at: number; favorite: number; lora: string | null; cover_file: string | null; cover_image: string | null }
interface ImageRow { sha256: string; ext: string; name: string; width: number; height: number; size: number; origin: "file" | "picker"; added_at: number; favorite: number; reference: number }
type Report = (done: number, total: number, label?: string) => void;
interface Task { label: string; done: number; total: number; work: (report: Report) => Promise<void> }

interface Options {
  db: Db;
  folder: string;
  /** Private to this studio: the connection to Google. */
  data: string;
  training: () => Pick<Training, "createLocal" | "addLocalImage" | "datasets"> & Partial<Pick<Training, "stateOf" | "trained">>;
  hasLora: (sha256: string) => boolean;
  google?: string;
  quality?: Pick<Qualities, "of" | "best">;
  /** How long to wait before each try. */
  wait?: readonly number[];
}

class PhotoError extends KnownError {}

/** The user's Google Photos links, and the pictures from them that are on this computer. It never changes anything at Google. */
export class Photos {
  readonly google: Google;
  private readonly tasks: Task[] = [];
  private task: Task | null = null;
  private problems: string[] = [];
  private result: ImportResult | null = null;
  private picking: { id: string; url: string; album: string | null; next: number; until: number } | null = null;
  private asking = false;
  private stopping = false;
  private adopted = false;

  constructor(private readonly options: Options) {
    this.google = new Google(options.data, options.google, options.wait);
  }

  // ---------- Reading ----------

  private at(...parts: string[]) {
    return path.join(this.options.folder, ...parts);
  }

  private problem() {
    return isDisconnected(this.options.folder) ? `The drive with ${this.options.folder} isn't connected. Nothing is stored anywhere else instead.` : null;
  }

  private albums() {
    return this.options.db.prepare("SELECT * FROM photo_albums ORDER BY added_at DESC, rowid").all() as AlbumRow[];
  }

  private images() {
    return this.options.db.prepare("SELECT * FROM photo_images ORDER BY added_at DESC, rowid").all() as ImageRow[];
  }

  private original({ sha256, ext }: Pick<ImageRow, "sha256" | "ext">) {
    return this.at("Originals", sha256.slice(0, 2), `${sha256}.${ext}`);
  }

  view(): PhotosState {
    const images = this.images();
    const items = this.options.db.prepare("SELECT album, sha256 FROM photo_items ORDER BY added_at, rowid").all() as { album: string; sha256: string }[];
    const inside = Map.groupBy(items, ({ album }) => album);
    const thumbs = new Set(existsSync(this.at("Thumbnails")) ? readdirSync(this.at("Thumbnails")).map((name) => name.split(".")[0]) : []);
    const made = this.options.db.prepare("SELECT id, album FROM photo_datasets").all() as { id: string; album: string | null }[];
    const own = new Set(made.map(({ id }) => id));
    const training = this.options.training();
    const datasets = own.size === 0 ? [] : training.datasets().filter(({ id }) => own.has(id));
    const taught = new Set((training.trained?.() ?? []).map(({ sha256 }) => sha256));
    const statusOf = (row: AlbumRow, count: number): AlbumStatus => {
      const mine = datasets.filter(({ id }) => made.some((each) => each.id === id && each.album === row.id));
      if (mine.some(({ id }) => training.stateOf?.(id) === "training")) return "training";
      if (row.lora) return taught.has(row.lora) ? "trained" : "ready";
      if (mine.some(({ id }) => training.stateOf?.(id) === "trained")) return "trained";
      return mine.length > 0 ? "dataset" : count === 0 ? "import" : "association";
    };
    const albums = this.albums().map((row): PhotoAlbum => {
      const list = (inside.get(row.id) ?? []).map(({ sha256 }) => sha256);
      const cover = row.cover_image ?? this.options.quality?.best(list) ?? (row.cover_file ? null : (list[0] ?? null));
      return {
        id: row.id, url: row.url, name: row.name ?? row.title ?? "Google Photos link", title: row.title, description: row.description, state: row.state, checkedAt: row.checked_at, addedAt: row.added_at, favorite: row.favorite === 1, lora: row.lora,
        cover: cover ? `/api/photos/file?image=${cover}${thumbs.has(cover) ? "&small=1" : ""}` : row.cover_file ? `/api/photos/file?cover=${row.id}&v=${row.checked_at}` : null,
        ownCover: row.cover_image !== null,
        status: statusOf(row, list.length),
        images: list,
      };
    });
    return {
      folder: this.options.folder,
      problem: this.problem(),
      albums,
      images: images.map(({ sha256, name, width, height, size, added_at, favorite, reference, origin }): PhotoImage => ({ sha256, name, width, height, size, addedAt: added_at, favorite: favorite === 1, reference: reference === 1, origin, thumbnail: thumbs.has(sha256), quality: this.judged(sha256) })),
      datasets,
      google: { ...this.google.view(), picking: this.picking && { url: this.picking.url, album: this.picking.album } },
      task: this.task && { label: this.task.label, done: this.task.done, total: this.task.total },
      result: this.result,
      problems: this.problems,
      bytes: images.reduce((sum, { size }) => sum + size, 0),
    };
  }

  private judged(sha256: string): PhotoImage["quality"] {
    const found = this.options.quality?.of(sha256);
    return found ? { score: found.score, notes: found.notes, print: found.print } : null;
  }

  /** Every picture here with its file. */
  files(): { sha256: string; file: string }[] {
    return this.problem() ? [] : this.images().map((image) => ({ sha256: image.sha256, file: this.original(image) }));
  }

  /** The album of each LoRA, for the LoRA lists. */
  byLora(): Record<string, string> {
    return Object.fromEntries(this.albums().flatMap(({ id, lora }) => (lora ? [[lora, id]] : [])));
  }

  /** Whom each linked LoRA shows, going by its album. */
  shelf(): Record<string, Shelf> {
    return Object.fromEntries(this.view().albums.flatMap(({ id, lora, name, images, cover }) => (lora ? [[lora, { album: id, name: personOf(name), photos: images.length, cover }]] : [])));
  }

  /** Imported photographs of people whose album is linked to a LoRA. Each content once per person. */
  references(): { sha256: string; file: string; lora: string; name: string; width: number; height: number; at: number }[] {
    if (this.problem()) return [];
    const rows = this.options.db.prepare("SELECT i.sha256, i.ext, i.width, i.height, i.added_at AS at, a.lora, coalesce(a.name, a.title, '') AS name FROM photo_items p JOIN photo_images i ON i.sha256 = p.sha256 JOIN photo_albums a ON a.id = p.album WHERE a.lora IS NOT NULL GROUP BY i.sha256, a.lora ORDER BY i.added_at DESC, i.rowid").all() as (Pick<ImageRow, "sha256" | "ext" | "width" | "height"> & { at: number; lora: string; name: string })[];
    return rows.map(({ ext, name, ...row }) => ({ ...row, name: personOf(name), file: this.original({ sha256: row.sha256, ext }) }));
  }

  /** Pictures are named by content or album, never by a path. */
  file(image: string | null, small: boolean, cover: string | null): string {
    if (cover !== null) {
      const { cover_file } = this.album(cover);
      const file = cover_file && this.at("Thumbnails", path.basename(cover_file));
      if (file && existsSync(file)) return file;
    } else {
      const row = this.image(image);
      const thumb = this.at("Thumbnails", `${row.sha256}.webp`);
      if (small && existsSync(thumb)) return thumb;
      if (existsSync(this.original(row))) return this.original(row);
    }
    throw new PhotoError("That picture isn't on this computer.", 404);
  }

  nameOf(image: string | null) {
    return this.image(image).name;
  }

  private album(id: unknown): AlbumRow {
    const row = typeof id === "string" && this.options.db.prepare("SELECT * FROM photo_albums WHERE id = ?").get(id);
    if (!row) throw new PhotoError("That album isn't in your library anymore.", 404);
    return row as AlbumRow;
  }

  private image(sha256: unknown): ImageRow {
    const row = typeof sha256 === "string" && SHA256.test(sha256) && this.options.db.prepare("SELECT * FROM photo_images WHERE sha256 = ?").get(sha256);
    if (!row) throw new PhotoError("That picture isn't in your library.", 404);
    return row as ImageRow;
  }

  private chosen(images: unknown): ImageRow[] {
    if (!Array.isArray(images) || images.length === 0) throw new PhotoError("Choose at least one picture.");
    return [...new Set(images)].map((each) => this.image(each));
  }

  // ---------- Links ----------

  private mustWork() {
    const problem = this.problem();
    if (problem) throw new PhotoError(problem, 409);
    for (const name of FOLDERS) mkdirSync(this.at(name), { recursive: true, mode: 0o700 });
  }

  /** Adds every new link in a text, and looks at each one. */
  addLinks(text: unknown): { added: number; known: number } {
    const { links, repeated } = linksIn(typeof text === "string" ? text.slice(0, 1e6) : "");
    if (links.length === 0) throw new PhotoError("There is no Google Photos link in that text. They start with https://photos.app.goo.gl/ or https://photos.google.com/.");
    this.mustWork();
    const add = this.options.db.prepare("INSERT OR IGNORE INTO photo_albums (id, url, added_at) VALUES (?, ?, ?)");
    const now = Date.now();
    const fresh = this.options.db.transaction(() => links.flatMap((url) => { const id = randomUUID(); return add.run(id, url, now).changes === 1 ? [id] : []; }))();
    this.keep();
    if (fresh.length > 0) this.check(fresh);
    return { added: fresh.length, known: links.length - fresh.length + repeated };
  }

  /** Asks Google for the title and the cover that it shows to anyone who has the link. */
  check(ids?: unknown) {
    const chosen = Array.isArray(ids) ? ids.map((id) => this.album(id).id) : this.albums().map(({ id }) => id);
    if (chosen.length === 0) throw new PhotoError("Add a Google Photos link first.");
    this.mustWork();
    this.add(chosen.length === 1 ? "Checking the link" : "Checking the links", async (report) => {
      let lost = 0;
      for (const [at, id] of chosen.entries()) {
        if (this.stopping) return;
        report(at, chosen.length);
        const row = this.options.db.prepare("SELECT * FROM photo_albums WHERE id = ?").get(id) as AlbumRow | undefined;
        if (!row) continue;
        try {
          const found = await this.google.look(row.url);
          let file = row.cover_file;
          if (found.cover) {
            const bytes = await this.google.cover(found.cover).catch(() => null);
            const info = bytes && inspectImage(bytes);
            if (info) {
              file = `cover-${id}.${info.ext}`;
              this.write(this.at("Thumbnails", file), bytes);
            }
          }
          // What was known stays when a link stops working.
          this.options.db.prepare("UPDATE photo_albums SET state = ?, title = coalesce(?, title), description = CASE WHEN description = '' THEN ? ELSE description END, cover_file = ?, checked_at = ? WHERE id = ?").run(found.state, titleOf(found.title), dateOf(found.title), file, Date.now(), id);
        } catch (error) {
          lost++;
          if (row.state === "waiting") this.options.db.prepare("UPDATE photo_albums SET state = 'unreachable', checked_at = ? WHERE id = ?").run(Date.now(), id);
          if (lost === 1) this.complain(messageOf(error));
        }
      }
      if (lost > 0) this.complain(`${lost} of ${chosen.length} links couldn't be checked. They are kept. Choose “Refresh library” to try again.`);
      this.keep();
    });
  }

  update(id: unknown, change: { name?: unknown; description?: unknown; favorite?: unknown; lora?: unknown; cover?: unknown }) {
    const row = this.album(id);
    this.mustWork();
    const set = (column: string, value: unknown) => this.options.db.prepare(`UPDATE photo_albums SET ${column} = ? WHERE id = ?`).run(value, row.id);
    if (typeof change.name === "string") set("name", change.name.replace(/\s+/g, " ").trim().slice(0, 120) || null);
    if (typeof change.description === "string") set("description", change.description.trim().slice(0, 1000));
    if (typeof change.favorite === "boolean") set("favorite", change.favorite ? 1 : 0);
    if (change.lora !== undefined) {
      if (change.lora !== null && !(typeof change.lora === "string" && this.options.hasLora(change.lora))) throw new PhotoError("That LoRA isn't on this computer.", 404);
      set("lora", change.lora);
    }
    if (change.cover !== undefined) set("cover_image", change.cover === null ? null : this.image(change.cover).sha256);
    this.keep();
  }

  /** Forgets the link. Imported pictures stay, and Google isn't told anything. */
  remove(id: unknown) {
    const row = this.album(id);
    this.mustWork();
    this.options.db.transaction(() => {
      this.options.db.prepare("DELETE FROM photo_items WHERE album = ?").run(row.id);
      this.options.db.prepare("DELETE FROM photo_albums WHERE id = ?").run(row.id);
    })();
    if (row.cover_file) rmSync(this.at("Thumbnails", path.basename(row.cover_file)), { force: true });
    rmSync(this.at("Albums", row.id), { recursive: true, force: true }); // second names only
    this.keep();
  }

  // ---------- Pictures ----------

  /** Takes one file from the user: a picture, or a ZIP file of them. Large files arrive in parts. */
  async receive(body: ReadableStream<Uint8Array> | null, { name, album, upload, at, last }: { name: string; album: string | null; upload: string | null; at: number; last: boolean }): Promise<ImportResult | null> {
    if (!body || !upload || !ID.test(upload)) throw new PhotoError("Choose a file first.");
    if (album) this.album(album);
    this.mustWork();
    const part = this.at("Originals", `.${upload}.part`);
    const size = statSync(part, { throwIfNoEntry: false })?.size ?? 0;
    if (size !== at) throw new PhotoError("A part of the file is missing. Choose it again.", 409);
    if (free(this.options.folder) < NEEDED_BYTES) throw new PhotoError("There is less than 2 GB free on the drive.");
    let total = size;
    try {
      for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
        total += chunk.length;
        if (total > MAX_ZIP) throw new PhotoError("That file is too large.");
        appendFileSync(part, chunk, { mode: 0o600 });
      }
      if (!last) return null;
    } catch (error) {
      rmSync(part, { force: true });
      throw error;
    }
    const result: ImportResult = { added: 0, duplicates: 0, skipped: [] };
    try {
      if (startOf(part).equals(Buffer.from("PK\x03\x04", "latin1"))) {
        for (const entry of zipEntries(part, MAX_IMAGE)) {
          if (PICTURE.test(entry.name)) this.take(result, entry.name, album, () => entry.read());
          else result.skipped.push({ name: entry.name, reason: reasonFor(entry.name) });
          await new Promise((resolve) => setImmediate(resolve)); // others get their answers meanwhile
        }
      } else if (total > MAX_IMAGE) throw new PhotoError("Choose pictures of up to 100 MB, or a ZIP file.");
      else this.take(result, name, album, () => readFileSync(part));
    } finally {
      rmSync(part, { force: true });
    }
    this.result = result;
    this.keep();
    return result;
  }

  private take(result: ImportResult, name: string, album: string | null, read: () => Buffer) {
    try {
      const bytes = read();
      if (!inspectImage(bytes)) result.skipped.push({ name, reason: reasonFor(name) });
      else if (this.store(bytes, name, album, "file")) result.added++;
      else result.duplicates++;
    } catch (error) {
      result.skipped.push({ name, reason: messageOf(error) });
    }
  }

  /** Keeps one picture. False when the same content was here before. */
  private store(bytes: Buffer, name: string, album: string | null, origin: "file" | "picker"): boolean {
    const info = inspectImage(bytes);
    if (!info) throw new PhotoError("it isn't a PNG, JPEG or WebP picture");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const file = this.original({ sha256, ext: info.ext });
    if (statSync(file, { throwIfNoEntry: false })?.size !== bytes.length) this.write(file, bytes);
    const now = Date.now();
    const fresh = this.options.db.prepare("INSERT OR IGNORE INTO photo_images (sha256, ext, name, width, height, size, origin, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(sha256, info.ext, name.slice(0, 200), info.width, info.height, bytes.length, origin, now).changes === 1;
    // The user's own copy of the same picture isn't bound to the picker's rules.
    if (!fresh && origin === "file") this.options.db.prepare("UPDATE photo_images SET origin = 'file' WHERE sha256 = ?").run(sha256);
    if (album) this.put(album, { sha256, ext: info.ext });
    return fresh;
  }

  private put(album: string, image: Pick<ImageRow, "sha256" | "ext">) {
    this.options.db.prepare("INSERT OR IGNORE INTO photo_items (album, sha256, added_at) VALUES (?, ?, ?)").run(album, image.sha256, Date.now());
    this.second(["Albums", album], image, true);
  }

  /** Adds or removes the second name of a picture in one of the other folders. */
  private second(folder: string[], image: Pick<ImageRow, "sha256" | "ext">, on: boolean) {
    const target = this.at(...folder, `${image.sha256.slice(0, 16)}.${image.ext}`);
    if (!on) return rmSync(target, { force: true });
    if (existsSync(target)) return;
    mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    try {
      linkSync(this.original(image), target);
    } catch {
      copyFileSync(this.original(image), target); // not every drive has links
    }
  }

  private write(file: string, bytes: Buffer) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = path.join(path.dirname(file), `.${randomUUID()}.part`);
    try {
      writeFileSync(temp, bytes, { flag: "wx", flush: true, mode: 0o600 });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  /** The page makes small pictures, because the browser can and the server can't. */
  thumbnail(sha256: unknown, bytes: Buffer) {
    const image = this.image(sha256);
    this.mustWork();
    const info = inspectImage(bytes);
    if (info?.ext !== "webp" || bytes.length > MAX_THUMBNAIL || Math.max(info.width, info.height) > 1024) throw new PhotoError("That isn't a small picture.");
    this.write(this.at("Thumbnails", `${image.sha256}.webp`), bytes);
  }

  mark(images: unknown, mark: "favorite" | "reference", on: unknown) {
    const chosen = this.chosen(images);
    this.mustWork();
    for (const image of chosen) {
      this.options.db.prepare(`UPDATE photo_images SET ${mark} = ? WHERE sha256 = ?`).run(on === true ? 1 : 0, image.sha256);
      this.second([mark === "favorite" ? "Favorites" : "Reference-Images"], image, on === true);
    }
    this.keep();
  }

  /** Puts pictures into an album of this library, or takes them out. Google Photos isn't changed. */
  assign(images: unknown, album: unknown, on: unknown) {
    const [chosen, { id, cover_image }] = [this.chosen(images), this.album(album)];
    this.mustWork();
    for (const image of chosen) {
      if (on === true) this.put(id, image);
      else {
        this.options.db.prepare("DELETE FROM photo_items WHERE album = ? AND sha256 = ?").run(id, image.sha256);
        this.second(["Albums", id], image, false);
        if (cover_image === image.sha256) this.options.db.prepare("UPDATE photo_albums SET cover_image = NULL WHERE id = ?").run(id);
      }
    }
    this.keep();
  }

  /** Deletes copies from this computer, after the page asked. Datasets have copies of their own. */
  delete(images: unknown) {
    const chosen = this.chosen(images);
    this.mustWork();
    for (const image of chosen) {
      for (const { album } of this.options.db.prepare("SELECT album FROM photo_items WHERE sha256 = ?").all(image.sha256) as { album: string }[]) this.second(["Albums", album], image, false);
      for (const folder of ["Favorites", "Reference-Images"]) this.second([folder], image, false);
      this.options.db.transaction(() => {
        this.options.db.prepare("DELETE FROM photo_items WHERE sha256 = ?").run(image.sha256);
        this.options.db.prepare("UPDATE photo_albums SET cover_image = NULL WHERE cover_image = ?").run(image.sha256);
        this.options.db.prepare("DELETE FROM photo_images WHERE sha256 = ?").run(image.sha256);
      })();
      rmSync(this.original(image), { force: true });
      rmSync(this.at("Thumbnails", `${image.sha256}.webp`), { force: true });
    }
    this.keep();
  }

  /** The picture that stands for an album. */
  coverOf(album: unknown): string {
    const row = this.album(album);
    const list = (this.options.db.prepare("SELECT sha256 FROM photo_items WHERE album = ? ORDER BY added_at, rowid").all(row.id) as { sha256: string }[]).map(({ sha256 }) => sha256);
    const image = row.cover_image ?? this.options.quality?.best(list) ?? (row.cover_file ? null : list[0]);
    if (image) return this.pathOf(image);
    if (!row.cover_file) throw new PhotoError("This album has no picture yet.");
    return this.at("Thumbnails", path.basename(row.cover_file));
  }

  pathOf(image: unknown) {
    const row = this.image(image);
    return this.original(row);
  }

  /** Copies pictures into a training dataset, which the user then reviews. Nothing is trained. */
  dataset({ images, dataset, name, subject, rights, personal, album }: Record<string, unknown>): string {
    const chosen = this.chosen(images);
    this.mustWork();
    if (rights !== true) throw new PhotoError("Confirm first that you may use these pictures.");
    // Google allows what its picker returns only for a model that is personal to that user.
    if (chosen.some(({ origin }) => origin === "picker") && personal !== true) throw new PhotoError("Confirm first that this LoRA stays personal. Google's rules ask for that when pictures come from its picker.");
    const training = this.options.training();
    const id = typeof dataset === "string" && dataset ? dataset : training.createLocal(name, subject, rights);
    for (const image of chosen) {
      training.addLocalImage(id, readFileSync(this.original(image)));
      this.second(["Datasets", id], image, true);
    }
    this.options.db.prepare("INSERT OR IGNORE INTO photo_datasets (id, added_at, album) VALUES (?, ?, ?)").run(id, Date.now(), typeof album === "string" ? this.album(album).id : null);
    this.keep();
    return id;
  }

  // ---------- The official picker ----------

  async pick(album: unknown): Promise<string> {
    const target = album ? this.album(album).id : null;
    this.mustWork();
    this.cancelPick();
    const { id, pickerUri, expireTime } = await this.google.start();
    this.picking = { id, url: `${pickerUri.replace(/\/$/, "")}/autoclose`, album: target, next: Date.now() + 4000, until: Date.parse(expireTime ?? "") || Date.now() + 60 * 60_000 };
    return this.picking.url;
  }

  cancelPick() {
    const { picking } = this;
    this.picking = null;
    if (picking) void this.google.end(picking.id).catch(() => undefined);
  }

  /** Called every second: takes over a file of links once, and asks Google whether the user has finished choosing. */
  async tick() {
    if (!this.task && !this.problem()) {
      this.adopt();
      this.importFile();
    }
    const { picking } = this;
    if (!picking || this.asking || Date.now() < picking.next) return;
    this.asking = true;
    try {
      const { mediaItemsSet, pollingConfig } = await this.google.session(picking.id);
      if (this.picking !== picking) return;
      picking.next = Date.now() + Math.max(2000, (parseFloat(pollingConfig?.pollInterval ?? "") || 5) * 1000);
      if (mediaItemsSet) {
        this.picking = null;
        this.fetch(picking.id, picking.album);
      } else if (Date.now() > picking.until) this.cancelPick();
    } catch (error) {
      if (this.picking === picking) this.picking = null;
      this.complain(messageOf(error));
    } finally {
      this.asking = false;
    }
  }

  private fetch(session: string, album: string | null) {
    this.add("Importing from Google Photos", async (report) => {
      const items = await this.google.picked(session);
      const result: ImportResult = { added: 0, duplicates: 0, skipped: [] };
      const target = album && this.options.db.prepare("SELECT id FROM photo_albums WHERE id = ?").get(album) ? album : null;
      for (const [at, item] of items.entries()) {
        if (this.stopping) break;
        report(at, items.length);
        const name = item.mediaFile?.filename ?? "picture";
        try {
          if (item.type !== "PHOTO") throw new PhotoError("it is a video");
          if (free(this.options.folder) < NEEDED_BYTES) throw new PhotoError("there is less than 2 GB free on the drive");
          if (this.store(await this.fetchOne(item), name, target, "picker")) result.added++;
          else result.duplicates++;
        } catch (error) {
          result.skipped.push({ name, reason: messageOf(error) });
        }
      }
      this.result = result;
      this.keep();
      await this.google.end(session).catch(() => undefined);
    });
  }

  private async fetchOne(item: Picked) {
    const bytes = await this.google.download(item, MAX_IMAGE);
    if (inspectImage(bytes)) return bytes;
    const { width = 4096, height = 4096 } = item.mediaFile.mediaFileMetadata ?? {};
    return this.google.download(item, MAX_IMAGE, [width, height]); // phones often save types that browsers don't show
  }

  // ---------- Tasks ----------

  private add(label: string, work: Task["work"]) {
    this.stopping = false;
    this.tasks.push({ label, done: 0, total: 0, work });
    void this.next();
  }

  private async next() {
    if (this.task) return;
    const task = this.tasks.shift();
    if (!task) return;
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
    this.problems = [...this.problems, text].slice(-20);
  }

  dismiss() {
    this.problems = [];
    this.result = null;
  }

  cancel() {
    this.tasks.length = 0;
    if (this.task) this.stopping = true;
  }

  /** Links that were put next to the library, such as by ./run.sh photos. The file is read once and kept under another name. */
  private importFile() {
    const file = this.at("Metadata", LINKS_FILE);
    if (!existsSync(file)) return;
    const done = this.at("Metadata", "links-imported.txt");
    try {
      const { added, known } = this.addLinks(readFileSync(file, "utf8"));
      console.log(`[azulejo] Google Photos: ${added} links added, ${known} were already known`);
    } catch (error) {
      this.complain(`${LINKS_FILE}: ${messageOf(error)}`);
    }
    renameSync(file, existsSync(done) ? this.at("Metadata", `links-imported-${Date.now()}.txt`) : done);
  }

  /** A studio with an empty library takes over the one that is on the drive already, with names, favorites, covers and LoRAs. */
  private adopt() {
    if (this.adopted) return;
    this.adopted = true;
    const { db } = this.options;
    const file = this.at("Metadata", "library.json");
    if (!existsSync(file) || db.prepare("SELECT 1 FROM photo_albums UNION ALL SELECT 1 FROM photo_images").get()) return;
    try {
      const { albums, images, datasets = [] } = JSON.parse(readFileSync(file, "utf8")) as { albums: (PhotoAlbum & { ownName?: string | null; coverImage?: string | null })[]; images: PhotoImage[]; datasets?: string[] };
      const covers = existsSync(this.at("Thumbnails")) ? readdirSync(this.at("Thumbnails")).filter((name) => name.startsWith("cover-")) : [];
      db.transaction(() => {
        const here = new Set<string>();
        for (const each of images.toReversed()) {
          const ext = SHA256.test(each.sha256) && ["png", "jpg", "webp"].find((ext) => existsSync(this.original({ sha256: each.sha256, ext })));
          if (!ext) continue;
          here.add(each.sha256);
          db.prepare("INSERT INTO photo_images (sha256, ext, name, width, height, size, origin, added_at, favorite, reference) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(each.sha256, ext, each.name, each.width, each.height, each.size, each.origin === "picker" ? "picker" : "file", each.addedAt, each.favorite ? 1 : 0, each.reference ? 1 : 0);
        }
        for (const each of albums) {
          if (!ID.test(each.id) || linksIn(each.url).links[0] !== each.url) continue;
          db.prepare("INSERT INTO photo_albums (id, url, name, title, description, state, checked_at, added_at, favorite, lora, cover_file, cover_image) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(each.id, each.url, each.ownName ?? null, each.title, each.description, each.state, each.checkedAt, each.addedAt, each.favorite ? 1 : 0, each.lora, covers.find((name) => name.startsWith(`cover-${each.id}.`)) ?? null, each.coverImage && here.has(each.coverImage) ? each.coverImage : null);
          for (const [at, sha256] of each.images.entries()) if (here.has(sha256)) db.prepare("INSERT OR IGNORE INTO photo_items (album, sha256, added_at) VALUES (?, ?, ?)").run(each.id, sha256, at);
        }
        for (const id of datasets) db.prepare("INSERT OR IGNORE INTO photo_datasets (id, added_at) VALUES (?, ?)").run(id, Date.now());
      })();
      console.log("[azulejo] Google Photos: took over the library that was on the drive");
    } catch (error) {
      this.complain(`library.json: ${messageOf(error)}`);
    }
  }

  /** The same records as in the database, next to the pictures, so that the folder explains itself. */
  private keep() {
    const { albums, images } = this.view();
    const rows = new Map(this.albums().map((row) => [row.id, row]));
    const datasets = (this.options.db.prepare("SELECT id FROM photo_datasets").all() as { id: string }[]).map(({ id }) => id);
    save(this.at("Metadata", "library.json"), { version: 1, savedAt: new Date().toISOString(), albums: albums.map(({ cover, ...rest }) => (void cover, { ...rest, ownName: rows.get(rest.id)!.name, coverImage: rows.get(rest.id)!.cover_image })), images, datasets });
  }

  async close() {
    this.cancel();
    this.cancelPick();
    for (let at = 0; this.task && at < 50; at++) await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const messageOf = (error: unknown) => {
  if (error instanceof Error && "httpStatus" in error) return error.message;
  console.error("[azulejo] photos:", error instanceof Error ? error.message : "unknown error");
  return "it failed. Details are in the app's log.";
};
const free = (folder: string) => {
  const { bavail, bsize } = statfsSync(nearest(folder));
  return bavail * bsize;
};
function startOf(file: string) {
  const fd = openSync(file, "r");
  try {
    const start = Buffer.alloc(4);
    readSync(fd, start, 0, 4, 0);
    return start;
  } finally {
    closeSync(fd);
  }
}
const reasonFor = (name: string) => (/\.(mp4|mov|webm|avi|mkv|3gp)$/i.test(name) ? "it is a video" : /\.(heic|heif)$/i.test(name) ? "HEIC pictures can't be shown here; download it as JPEG" : "it isn't a complete PNG, JPEG or WebP picture");

/** Google writes "Name · dates 📸". */
const titleOf = (title: string | null) => title?.replace(/\s*📸\s*$/u, "").split(" · ")[0].replace(/:(?=\S)/, ": ").trim().slice(0, 120) || null;
const dateOf = (title: string | null) => title?.replace(/\s*📸\s*$/u, "").split(" · ").slice(1).join(" · ").trim().slice(0, 120) ?? "";
