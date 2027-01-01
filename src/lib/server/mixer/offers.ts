import { createHash } from "node:crypto";
import { copyFileSync, constants, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Offer, OffersView, OfferView } from "../../offers";
import { OFFER_FOLDERS } from "../../offers";
import type { Downloads, Wanted } from "../hub/downloads";
import type { LocalLora } from "../../models";
import type { Extra } from "../../women";
import { ModelError } from "../local/checkpoint";
import known from "./offers.json";

export interface Listed extends Offer {
  file: string;
  pictures: string[];
  civitai?: { modelId: number; versionId: number; fileId: number };
  hub?: { repo: string; revision: string };
}
/** The part of the local AI that this needs. */
export interface OfferLocal {
  downloads: Pick<Downloads, "start" | "view" | "pause" | "resume">;
  loras: { list: () => readonly { sha256: string }[] };
  loraFolder: () => { path: string; free: number; writable: boolean };
  civitaiState: () => OffersView["key"];
}
/** What the user approved, once for the whole list. It outlasts a restart, because the Civitai key may only arrive with one. */
interface Approval {
  at: string;
  /** SHA-256 of the approved files, and of those that were handed to the downloads. */
  files: string[];
  started: string[];
}

const MAX_PICTURE = 30 * 1024 * 1024;

export class Offers {
  private readonly folder: string;
  private readonly fetching = new Map<string, Promise<string | null>>();

  constructor(
    data: string,
    private readonly local: OfferLocal,
    private readonly list: readonly Listed[] = known as Listed[],
    private readonly get: typeof fetch = fetch,
  ) {
    this.folder = path.join(data, "mixer-offers");
  }

  /** Those that are on this computer, as Women Studio adds them to a picture. */
  installed(loras: readonly Pick<LocalLora, "sha256" | "family">[]): Extra[] {
    const here = new Map(loras.map((each) => [each.sha256, each]));
    return this.list.flatMap(({ sha256, title, words, strength }) => {
      const file = here.get(sha256);
      return file ? [{ sha256, name: title, family: file.family, words, strength }] : [];
    });
  }

  view(): OffersView {
    const { path: folder, free, writable } = this.local.loraFolder();
    const here = new Set(this.local.loras.list().map(({ sha256 }) => sha256));
    const downloads = new Map(this.local.downloads.view().map((each) => [each.sha256, each]));
    const approval = this.approval();
    const items = this.list.map(({ pictures, civitai, hub, file, ...offer }): OfferView => {
      void hub; void file; // only the server needs them
      const download = downloads.get(offer.sha256);
      const installed = here.has(offer.sha256);
      return {
        ...offer, pictures: pictures.length, source: civitai ? "Civitai" : "Hugging Face",
        state: installed ? "installed" : download && download.status !== "done" ? "started" : approval?.files.includes(offer.sha256) && !approval.started.includes(offer.sha256) ? "approved" : "open",
        download: installed || !download || download.status === "done" ? null : { id: download.id, status: download.status, received: download.received, size: download.size, speed: download.speed, message: download.message },
      };
    });
    return { items, folder, free, writable, key: this.local.civitaiState() };
  }

  /** Approves exactly what was on the screen. The total has to be the one that the user saw. */
  approve(ids: unknown, total: unknown) {
    if (!Array.isArray(ids) || ids.length === 0) throw new ModelError("Select at least one LoRA.");
    const chosen = [...new Set(ids)].map((id) => this.list.find((each) => each.id === id));
    if (chosen.some((each) => !each) || chosen.reduce((sum, each) => sum + each!.size, 0) !== total) throw new ModelError("The list changed since you opened it. Nothing was started. Open it again.");
    const { path: folder, free, writable } = this.local.loraFolder();
    if (!writable) throw new ModelError(`This copy of the studio can only read ${folder}, so nothing was started. Approve the list in your main studio.`);
    const state = new Map(this.view().items.map((each) => [each.id, each.state]));
    const missing = chosen.filter((each) => state.get(each!.id) === "open").map((each) => each!);
    const needed = missing.reduce((sum, { size }) => sum + size, 0);
    if (needed > free) throw new ModelError(`There isn’t enough space in ${folder}. Nothing was started.`);
    const before = this.approval();
    const files = missing.map(({ sha256 }) => sha256);
    this.keep({ at: new Date().toISOString(), files: [...new Set([...(before?.files ?? []), ...files])], started: (before?.started ?? []).filter((sha256) => !files.includes(sha256)) });
    this.begin();
  }

  /** Starts approved files that can start now. Ones that the user canceled aren't started again. */
  begin() {
    const approval = this.approval();
    const { path: folder, writable } = this.local.loraFolder();
    if (!approval || !writable) return;
    const here = new Set(this.local.loras.list().map(({ sha256 }) => sha256));
    const waiting = this.list.filter(({ sha256 }) => approval.files.includes(sha256) && !approval.started.includes(sha256) && !here.has(sha256));
    // Separate batches, so that a refused key doesn't hold up the files that need none.
    for (const [name, files] of [["hub", waiting.filter(({ hub }) => hub)], ["civitai", this.local.civitaiState() === "ready" ? waiting.filter(({ civitai }) => civitai) : []]] as const) {
      if (files.length === 0) continue;
      this.local.downloads.start(files.map((each) => this.wanted(each, folder)), folder, `mixer ${name} ${approval.at}`);
      approval.started.push(...files.map(({ sha256 }) => sha256));
      this.keep(approval);
    }
  }

  async control(action: unknown) {
    if (action !== "pause" && action !== "resume") throw new ModelError("Choose pause or resume.");
    const mine = this.view().items.flatMap(({ download }) => download ?? []);
    // Waiting ones first, so that pausing one doesn't start the next.
    const order = action === "pause" ? [...mine].sort((a, b) => Number(a.status !== "queued") - Number(b.status !== "queued")) : mine;
    for (const { id } of order) await this.local.downloads[action](id);
  }

  private wanted(offer: Listed, folder: string): Wanted {
    const place = path.join(folder, OFFER_FOLDERS[offer.slot]);
    const plain = path.join(place, `${offer.title}.safetensors`);
    return {
      kind: "lora", title: offer.title, file: offer.file, size: offer.size, sha256: offer.sha256,
      repo: offer.hub?.repo ?? `civitai/${offer.civitai!.modelId}-${offer.civitai!.versionId}`,
      revision: offer.hub?.revision ?? `version ${offer.civitai!.versionId}, file ${offer.civitai!.fileId}`,
      target: existsSync(plain) ? path.join(place, `${offer.title} (${offer.id}).safetensors`) : plain,
      ...(offer.civitai && { civitai: offer.civitai }),
    };
  }

  /** Puts its description and a picture next to a file that was installed from this list. Files that are there already stay as they are. */
  async accompany(sha256: string, target: string) {
    const offer = this.list.find((each) => each.sha256 === sha256);
    if (!offer) return;
    const stem = target.slice(0, -path.extname(target).length);
    const { slot, title, name, author, use, url, base, license, strength, words, note, size } = offer;
    try {
      writeFileSync(`${stem}.metadata.json`, `${JSON.stringify({ title, name, author, category: OFFER_FOLDERS[slot], use, source: url, baseModel: base, license, recommendedStrength: strength, trainedWords: words, note, size, sha256 }, null, 2)}\n`, { flag: "wx" });
    } catch {} // the LoRA works without it
    const pictures = await Promise.all(offer.pictures.map((_, at) => this.picture(offer.id, at)));
    pictures.filter((each) => each !== null).forEach((file, at) => {
      try {
        copyFileSync(file, at === 0 ? `${stem}.preview.webp` : `${stem}.example-${at + 1}.webp`, constants.COPYFILE_EXCL);
      } catch {}
    });
  }

  /** An example picture, fetched once and then kept here. */
  picture(id: string, at: number): Promise<string | null> {
    const url = this.list.find((each) => each.id === id)?.pictures[at];
    if (!url) return Promise.resolve(null);
    const file = path.join(this.folder, `${createHash("sha256").update(url).digest("hex").slice(0, 32)}.webp`);
    if (existsSync(file)) return Promise.resolve(file);
    let work = this.fetching.get(file);
    if (!work) {
      work = this.fetchPicture(url, file).catch(() => null).finally(() => this.fetching.delete(file));
      this.fetching.set(file, work);
    }
    return work;
  }

  private async fetchPicture(url: string, file: string) {
    // Civitai keeps smaller versions, which are enough here.
    const response = await this.get(url.replace("/original=true/", "/width=800/"), { signal: AbortSignal.timeout(30_000), cache: "no-store" });
    if (!response.ok || !/^image\//.test(response.headers.get("content-type") ?? "") || Number(response.headers.get("content-length") ?? 0) > MAX_PICTURE) {
      await response.body?.cancel();
      return null;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_PICTURE) return null;
    const small = await sharp(bytes, { limitInputPixels: 60_000_000 }).rotate().resize({ width: 720, height: 960, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, small, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    return file;
  }

  private approval(): Approval | null {
    try {
      const saved = JSON.parse(readFileSync(path.join(this.folder, "approval.json"), "utf8")) as Partial<Approval>;
      return Array.isArray(saved.files) && Array.isArray(saved.started) ? { at: String(saved.at), files: saved.files, started: saved.started } : null;
    } catch {
      return null;
    }
  }

  private keep(approval: Approval) {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    const file = path.join(this.folder, "approval.json");
    writeFileSync(`${file}.tmp`, JSON.stringify(approval, null, 1), { mode: 0o600, flush: true });
    renameSync(`${file}.tmp`, file);
  }
}
