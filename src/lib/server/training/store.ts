import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { nameFile } from "../platform";
import { DEFAULT_CONFIG, type Dataset, type DatasetSummary, type TrainingConfig, type TrainingImage, type TrainingJob } from "../../training";
import { KnownError } from "../errors";

export class TrainingError extends KnownError {}

/** What is saved in dataset.json. The pictures themselves are the files in `original`. */
export interface SavedDataset {
  version: 1;
  name: string;
  trigger: string;
  subject: string;
  source: Dataset["source"];
  config: TrainingConfig;
  approved: boolean;
  /** The user's word that these pictures may be used. */
  rights: { text: string; at: string };
  images: { file: string; sha256: string; url: string | null; imageId: number | null; versionId: number | null }[];
  /** The user's own choice for a picture, over the automatic one. */
  choices: Record<string, boolean>;
  /** Pictures whose caption the user wrote. Automatic captions leave those alone. */
  written?: string[];
}

export interface Report {
  images: (Omit<TrainingImage, "caption"> & { sha256?: string })[];
  summary: DatasetSummary;
}

export interface SavedJob extends TrainingJob {
  /** The trainer's process, while there is one. */
  pid: number | null;
  /** Saved states and how far the training was. The trainer counts from 0 after every start, so its own numbers don't say. */
  states?: { name: string; step: number }[];
}

const NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;
const FOLDERS = ["original", "processed", "captions", "validation", "output", "logs"] as const;
const VISIBLE = /^(original|processed|validation|output\/[\w.-]+\/sample)\/[\w.-]+\.(png|jpg|jpeg|webp)$|^contact-sheet\.jpg$/;

export const datasetName = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "subject";

/** The training folder: one folder per subject, and the list of jobs. */
export class TrainingStore {
  readonly studio: string;

  constructor(readonly folder: string) {
    this.studio = path.join(folder, ".studio");
  }

  prepare() {
    mkdirSync(this.studio, { recursive: true, mode: 0o700 });
  }

  ids(): string[] {
    if (!existsSync(this.folder)) return [];
    return readdirSync(this.folder).filter((name) => NAME.test(name) && existsSync(path.join(this.folder, name, "dataset.json"))).sort();
  }

  /** Only names that could have been made here, so a request can't leave the folder. */
  at(id: unknown, ...rest: string[]): string {
    if (typeof id !== "string" || !NAME.test(id)) throw new TrainingError("That dataset doesn't exist.", 404);
    return path.join(this.folder, id, ...rest);
  }

  read(id: unknown): SavedDataset {
    const file = this.at(id, "dataset.json");
    if (!existsSync(file)) throw new TrainingError("That dataset doesn't exist.", 404);
    return JSON.parse(readFileSync(file, "utf8")) as SavedDataset;
  }

  write(id: string, dataset: SavedDataset) {
    save(this.at(id, "dataset.json"), dataset);
  }

  create(id: string, dataset: Omit<SavedDataset, "version" | "config" | "approved" | "images" | "choices">): SavedDataset {
    const made: SavedDataset = { version: 1, ...dataset, config: DEFAULT_CONFIG, approved: false, images: [], choices: {} };
    if (existsSync(this.at(id, "dataset.json"))) throw new TrainingError("There is already a dataset with that name.");
    for (const name of FOLDERS) mkdirSync(this.at(id, name), { recursive: true });
    this.write(id, made);
    return made;
  }

  /** Adds a picture under a new name. Nothing that is there is ever replaced. */
  addImage(id: string, name: string, bytes: Buffer) {
    const temp = this.at(id, "original", `.${randomUUID()}.part`);
    writeFileSync(temp, bytes, { flag: "wx", flush: true });
    try {
      nameFile(temp, this.at(id, "original", name)); // fails if the name is taken
    } finally {
      rmSync(temp, { force: true });
    }
  }

  report(id: string): Report | null {
    const file = this.at(id, "report.json");
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Report) : null;
  }

  writeReport(id: string, report: Report) {
    save(this.at(id, "report.json"), report);
  }

  caption(id: string, processed: string): string | null {
    const file = this.at(id, "captions", `${path.parse(processed).name}.txt`);
    return (existsSync(file) && readFileSync(file, "utf8").trim()) || null;
  }

  writeCaption(id: string, processed: string, caption: string) {
    writeFileSync(this.at(id, "captions", `${path.parse(processed).name}.txt`), `${caption}\n`);
  }

  /** A picture the page may show, or null. */
  picture(id: unknown, name: unknown): string | null {
    if (typeof name !== "string" || !VISIBLE.test(name) || name.split("/").some((part) => part === "..")) return null;
    const file = this.at(id, name);
    return existsSync(file) ? file : null;
  }

  jobs(): SavedJob[] {
    const file = path.join(this.studio, "jobs.json");
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as SavedJob[]) : [];
  }

  writeJobs(jobs: SavedJob[]) {
    save(path.join(this.studio, "jobs.json"), jobs);
  }
}

/** Written next to the target and renamed, so a crash never leaves half a file. */
export function save(file: string, value: unknown) {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { flush: true });
  renameSync(temp, file);
}
