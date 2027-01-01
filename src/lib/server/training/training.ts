import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { CONFIG_LIMITS, isTrainingActive, planSteps, RESOLUTIONS, type Dataset, type TrainerGpu, type TrainingConfig, type TrainingImage, type TrainingState } from "../../training";
import type { JobInput, JobView } from "../../jobs";
import { settingsFor } from "../../models";
import { inspectImage } from "../image";
import { inspectAdapter } from "../local/adapter";
import { inspectFile } from "../local/checkpoint";
import { isDisconnected } from "../local/drives";
import type { LocalAi } from "../local/localAi";
import { CivitaiImages, type SourceImage, type SourceModel } from "./civitaiImages";
import { TrainerEngine, type TrainerService } from "./python";
import { datasetName, save, TrainingError, TrainingStore, type Report, type SavedDataset, type SavedJob } from "./store";
import { Card } from "../card";

const NEEDED_MB = 11_000;
const NEEDED_BYTES = 5e9;
const RIGHTS = "The user confirmed that these pictures are their own or may be used for training, with the consent of anyone real who is shown.";
const LOCK_MS = 15_000;
const STOP_MS = 90_000;
/** With validation pictures. Replaced by this computer's own speed after the first training. */
const SECONDS_PER_STEP = 0.75;
export const STRENGTHS = [0, 0.4, 0.7, 1] as const;

interface Maker {
  create: (id: string, input: JobInput, modelName: string) => unknown;
  get: (id: string) => JobView | null;
  image: (id: string) => { path: string } | null;
}

interface Options {
  folder: string;
  scripts: string;
  /** Where training runs in a container of its own. */
  service?: TrainerService;
  loraFolder: string;
  base: string;
  local: LocalAi | null;
  civitai?: string;
  /** The folder of a studio that trains elsewhere on this computer. It is only read. */
  others?: string;
  gpu?: () => Promise<TrainerGpu | null>;
  /** The graphics card, where Fooocus uses it too. */
  card?: Pick<Card, "take" | "leave"> | null;
  /** Whether a video is being made on that card. */
  video?: () => boolean;
  now?: () => number;
}

interface Task {
  label: string;
  done: number;
  total: number;
  work: (progress: (done: number, total: number, label?: string) => void) => Promise<void>;
}

/** Finds pictures, prepares them, trains one LoRA at a time, and tests the result. */
export class Training {
  readonly store: TrainingStore;
  readonly engine: TrainerEngine;
  private readonly civitai: CivitaiImages;
  private found: SourceModel[] = [];
  private creator = "";
  private readonly tasks: Task[] = [];
  private task: Task | null = null;
  private problems: string[] = [];
  private jobs: SavedJob[] = [];
  private running: { /** Its name for the graphics card, or null while it is paused. */ user: string | null; job: SavedJob; child: ReturnType<TrainerEngine["train"]>; folder: string; since: number; stopBy: number | null; /** Where this start of the trainer began. */ from: number; pace: Pace } | null = null;
  private maker: Maker | null = null;
  private readonly owner = randomUUID();
  private owned = false;
  private checked = 0;
  private ticking = false;
  private gpu: TrainerGpu | null = null;
  private baseChecked: string | null = null;

  constructor(private readonly options: Options) {
    this.store = new TrainingStore(options.folder);
    this.engine = new TrainerEngine(options.folder, options.scripts, options.service);
    this.civitai = new CivitaiImages(options.civitai);
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  /** Images are made by the same queue as all others. */
  connect(maker: Maker) {
    this.maker = maker;
    if (this.options.local) this.options.local.engine.hold = () => this.usesCard();
  }

  /** Pictures are being described on the card. */
  private describing = false;

  /** True while local images have to wait. A paused training has given the memory back. */
  usesCard() {
    return this.describing || (this.running !== null && this.running.job.status !== "paused");
  }

  // ---------- State ----------

  private problem(): string | null {
    const { folder } = this.options;
    if (isDisconnected(folder)) return `The drive with ${folder} isn't connected. Nothing is stored anywhere else instead.`;
    if (!existsSync(path.dirname(folder))) return `${path.dirname(folder)} doesn't exist.`;
    return null;
  }

  async view(): Promise<TrainingState> {
    const problem = this.problem();
    const { folder, base } = this.options;
    this.gpu = await (this.options.gpu ?? readTrainerGpu)();
    const datasets = problem ? [] : this.store.ids().map((id) => this.describe(id));
    return {
      folder,
      free: problem ? 0 : freeAt(folder),
      problem: problem ?? (this.elsewhere() ? "Another Open Generative AI is working in the training folder. You can look, but not change anything." : null),
      engine: this.engine.view(),
      base: { path: base, ready: existsSync(base) },
      gpu: this.gpu,
      mac: process.platform === "darwin",
      creator: this.creator,
      found: this.found.map((model) => {
        const { sources, ...rest } = model;
        void sources;
        return { ...rest, imported: datasets.some(({ source }) => source.kind === "civitai" && !source.selection && source.modelId === model.id) };
      }),
      datasets,
      jobs: (this.owned || problem ? this.jobs : this.store.jobs()).map((job) => {
        const { pid, states, ...rest } = job;
        void [pid, states];
        return { ...rest, comparison: job.comparison.map((each) => ({ ...each, status: this.maker?.get(each.job)?.status ?? each.status })) };
      }),
      task: this.task && { label: this.task.label, done: this.task.done, total: this.task.total },
      waitingTasks: this.tasks.length,
      problems: this.problems,
    };
  }

  private describe(id: string): Dataset {
    const saved = this.store.read(id);
    const report = this.store.report(id);
    const used = report?.images.filter(({ use }) => use) ?? [];
    const plan = used.length > 0 ? planSteps(used.length, saved.config) : null;
    return {
      id,
      name: saved.name,
      trigger: saved.trigger,
      subject: saved.subject,
      source: saved.source,
      folder: this.store.at(id),
      images: saved.images.length,
      summary: report?.summary ?? null,
      captions: used.filter(({ processed }) => processed && this.store.caption(id, processed)).length,
      approved: saved.approved,
      config: saved.config,
      plan: plan && { ...plan, minutes: Math.ceil((plan.steps * this.speed(saved.config)) / 60 + 5), megabytes: 5 * 9 * saved.config.rank + 700 },
    };
  }

  private speed(config: TrainingConfig) {
    const last = this.jobs.filter(({ secondsPerStep, config: used }) => secondsPerStep && used.resolution === config.resolution && used.batch === config.batch).at(-1);
    return last?.secondsPerStep ?? SECONDS_PER_STEP * config.batch * (config.resolution / 1024) ** 2;
  }

  images(id: unknown): TrainingImage[] {
    const saved = this.store.read(id);
    const report = this.store.report(id as string);
    if (!report) return saved.images.map(({ file }) => ({ file, width: 0, height: 0, score: 0, use: true, problems: [], notes: [], framing: null, faces: 0, processed: null, caption: null }));
    return report.images.map((image) => ({ ...image, caption: image.processed ? this.store.caption(id as string, image.processed) : null }));
  }

  // ---------- Pictures ----------

  private add(label: string, work: Task["work"]) {
    this.mustWork();
    this.tasks.push({ label, done: 0, total: 0, work });
    void this.nextTask();
  }

  private async nextTask() {
    if (this.task) return;
    const task = this.tasks.shift();
    if (!task) return;
    this.task = task;
    try {
      await task.work((done, total, label) => Object.assign(task, { done, total, ...(label && { label }) }));
    } catch (error) {
      this.complain(`${task.label}: ${error instanceof Error && "httpStatus" in error ? error.message : "it failed. Details are in the app's log."}`);
      if (!(error instanceof Error && "httpStatus" in error)) console.error("[azulejo] training task failed:", error);
    } finally {
      this.task = null;
      void this.nextTask();
    }
  }

  private complain(text: string) {
    this.problems = [...this.problems, text].slice(-20);
  }

  clearProblems() {
    this.problems = [];
  }

  /** Every change starts here, so two copies of the app never write to the same folder. */
  private mustWork() {
    const problem = this.problem();
    if (problem) throw new TrainingError(problem, 409);
    this.claim();
    if (!this.owned) throw new TrainingError("Another Open Generative AI is using the training folder. Close it to work here.", 409);
  }

  /** Takes the folder while there is work. An app that is only open doesn't keep others out. */
  private claim() {
    const now = Date.now();
    if (this.owned && now - this.checked < 5000) return;
    this.checked = now;
    this.store.prepare();
    if (this.elsewhere()) {
      this.owned = false;
      return;
    }
    save(this.ownerFile(), { id: this.owner, at: now });
    if (!this.owned) {
      this.owned = true;
      // Whatever ran in a copy of the app that is gone has ended with it.
      this.jobs = this.store.jobs().map((job) => (isTrainingActive(job.status) && job.status !== "waiting" ? { ...job, status: "interrupted" as const, pid: null, resumable: this.lastState(job) !== null, message: "The app closed while this was running." } : job));
      this.keep();
    }
  }

  private ownerFile() {
    return path.join(this.store.studio, "owner.json");
  }

  /** True while another copy of the app is working in this folder. */
  private elsewhere() {
    const file = this.ownerFile();
    if (!existsSync(file)) return false;
    const { id, at } = JSON.parse(readFileSync(file, "utf8")) as { id: string; at: number };
    return id !== this.owner && Date.now() - at < LOCK_MS;
  }

  private release() {
    if (this.owned) rmSync(this.ownerFile(), { force: true });
    this.owned = false;
  }

  private keep() {
    this.store.writeJobs(this.jobs);
  }

  discover(creator: unknown) {
    const name = typeof creator === "string" ? creator.trim() : "";
    this.add(`Looking for LoRAs by ${name.slice(0, 60)}`, async (progress) => {
      const found = await this.civitai.discover(name, (count) => progress(count, count));
      this.found = found;
      this.creator = name;
    });
  }

  /** Downloads the example pictures that the creator posted for these models. */
  importModels(ids: unknown, rights: unknown) {
    if (rights !== true) throw new TrainingError("Confirm first that you may use these pictures.");
    if (!Array.isArray(ids) || ids.length === 0) throw new TrainingError("Choose at least one model.");
    const chosen = ids.map((id) => {
      const model = this.found.find((each) => each.id === id);
      if (!model) throw new TrainingError("The list changed. Look for the models again.");
      if (model.blocked) throw new TrainingError(`${model.name}: ${model.blocked}`);
      return model;
    });
    const { creator } = this;
    for (const model of chosen) this.add(`Importing ${model.name}`, (progress) => this.importModel(creator, model, progress));
  }

  private async importModel(creator: string, model: SourceModel, progress: (done: number, total: number, label?: string) => void) {
    if (freeAt(this.options.folder) < NEEDED_BYTES) throw new TrainingError("There is less than 5 GB free on the training drive.");
    const id = this.store.ids().find((each) => {
      const { source } = this.store.read(each);
      return source.kind === "civitai" && !source.selection && source.modelId === model.id;
    }) ?? model.dataset;
    const dataset = this.store.ids().includes(id)
      ? this.store.read(id)
      : this.store.create(id, {
          name: model.name,
          trigger: `${id.replace(/-\d+$/, "").replace(/-/g, "")}azl${/-\d+$/.test(id) ? model.id % 100 : ""}`,
          subject: model.subject,
          source: { kind: "civitai", creator, modelId: model.id, versionIds: model.versions.map(({ id }) => id), url: model.url, words: [...new Set(model.versions.flatMap(({ words }) => words))] },
          rights: { text: RIGHTS, at: new Date(this.now()).toISOString() },
        });
    if (dataset.source.kind !== "civitai" || dataset.source.modelId !== model.id) throw new TrainingError(`There is already another dataset named ${id}.`);
    const owned = new Set<number>();
    for (const { id: version } of model.versions) for (const image of await this.civitai.ownedBy(creator, version)) owned.add(image);
    const have = new Set(dataset.images.map(({ imageId }) => imageId));
    const sources = model.sources.filter(({ id }) => owned.has(id));
    const wanted = sources.filter((source, at) => !have.has(source.id) && sources.findIndex((other) => other.id === source.id) === at);
    let failed = 0;
    for (const [at, source] of wanted.entries()) {
      progress(at, wanted.length, `Importing ${model.name}`);
      try {
        const { bytes, ext } = await this.civitai.download(source);
        const file = `${source.id}.${ext}`;
        if (!existsSync(this.store.at(id, "original", file))) this.store.addImage(id, file, bytes);
        dataset.images.push({ file, sha256: createHash("sha256").update(bytes).digest("hex"), url: source.url, imageId: source.id, versionId: source.versionId });
        this.store.write(id, dataset);
      } catch (error) {
        failed++;
        console.error("[azulejo] picture not imported:", error instanceof Error ? error.message : "unknown error");
      }
    }
    if (failed > 0) this.complain(`${model.name}: ${failed} pictures couldn't be downloaded. Import it again to fetch only those.`);
  }

  /** A separate dataset of pictures that were chosen in the LoRA gallery. Originals that are already here are used again. */
  createFrom(model: { id: number; name: string; creator: string; url: string; subject: string; versionIds: number[]; words: string[] }, images: SourceImage[], name: unknown, rights: unknown): string {
    this.mustWork();
    if (rights !== true) throw new TrainingError("Confirm first that you may use these pictures.");
    if (typeof name !== "string" || !name.trim()) throw new TrainingError("Give the dataset a name.");
    const wanted = datasetName(name);
    const taken = new Set(this.store.ids());
    let id = wanted;
    for (let at = 2; taken.has(id); at++) id = `${wanted}-${at}`;
    const { creator, url, words, versionIds } = model;
    this.store.create(id, {
      name: name.trim().slice(0, 60),
      trigger: `${id.replace(/-/g, "")}azl`,
      subject: model.subject,
      source: { kind: "civitai", creator, modelId: model.id, versionIds, url, words, selection: true },
      rights: { text: RIGHTS, at: new Date(this.now()).toISOString() },
    });
    this.add(`Collecting pictures for ${id}`, async (progress) => {
      const here = new Map([...taken].flatMap((other) => this.store.read(other).images.flatMap(({ imageId, file }) => (imageId === null ? [] : [[imageId, this.store.at(other, "original", file)] as const]))));
      let failed = 0;
      for (const [at, image] of images.entries()) {
        progress(at, images.length);
        try {
          const file = here.get(image.id);
          const found = file && existsSync(file) ? { bytes: readFileSync(file), ext: path.extname(file).slice(1) } : await this.civitai.download(image);
          const target = `${image.id}.${found.ext}`;
          this.store.addImage(id, target, found.bytes);
          const dataset = this.store.read(id);
          this.store.write(id, { ...dataset, images: [...dataset.images, { file: target, sha256: createHash("sha256").update(found.bytes).digest("hex"), url: image.url, imageId: image.id, versionId: image.versionId }] });
        } catch (error) {
          failed++;
          console.error("[azulejo] picture not added:", error instanceof Error ? error.message : "unknown error");
        }
      }
      if (failed > 0) this.complain(`${id}: ${failed} pictures couldn't be downloaded.`);
    });
    if (this.engine.view().state === "ready") {
      this.prepare([id]);
      this.describePictures([id]);
    }
    return id;
  }

  private stores() {
    return [this.store, ...(this.options.others ? [new TrainingStore(this.options.others)] : [])];
  }

  /** The LoRAs that were trained here, with what is known for certain about each. */
  trained(): Trained[] {
    return this.stores().flatMap((store) =>
      (store === this.store && this.owned ? this.jobs : store.jobs()).flatMap((job): Trained[] => {
        if (!job.output) return [];
        const file = store.at(job.dataset, "dataset.json");
        if (!existsSync(file)) return [];
        const { name, trigger, subject, source } = store.read(job.dataset);
        const [face] = job.comparison.map(({ prompt }) => prompt);
        const tested = job.comparison.flatMap(({ prompt, strength, likeness }) => (prompt === face && strength > 0 && typeof likeness === "number" ? [{ strength, likeness }] : []));
        return [{ sha256: job.output.sha256, dataset: job.dataset, name, trigger, subject, modelId: source.kind === "civitai" ? source.modelId : null, good: job.verdict?.good ?? null, tested, scenes: scenesOf(store.at(job.dataset, "scenes.json"), job.output.sha256) }];
      }),
    );
  }

  /** The training that uses the graphics card now, and how many wait after it. */
  progress(): { name: string; step: number; steps: number; secondsLeft: number | null; waiting: number } | null {
    for (const store of this.stores()) {
      const jobs = store === this.store && this.owned ? this.jobs : store.jobs();
      const now = jobs.find(({ status }) => isTrainingActive(status) && status !== "waiting" && status !== "paused");
      if (now) return { name: now.name, step: now.step, steps: now.steps, secondsLeft: now.secondsLeft, waiting: jobs.filter(({ status }) => status === "waiting").length };
    }
    return null;
  }

  /** Nothing is being prepared, so the service that both use is free. */
  get idle(): boolean {
    return this.task === null && this.tasks.length === 0;
  }

  /** What became of a dataset: a training that runs or waits, a finished LoRA, or nothing yet. */
  stateOf(dataset: string): "training" | "trained" | null {
    const jobs = this.stores().flatMap((store) => (store === this.store && this.owned ? this.jobs : store.jobs())).filter((job) => job.dataset === dataset);
    return jobs.some(({ status }) => isTrainingActive(status)) ? "training" : jobs.some(({ output }) => output) ? "trained" : null;
  }

  /** Training, or between two trainings: the graphics card isn't free for anything that takes long. */
  busy(): boolean {
    return this.stores().some((store) => (store === this.store && this.owned ? this.jobs : store.jobs()).some(({ status }) => isTrainingActive(status) && status !== "paused"));
  }

  /** What other parts of the studio show about datasets. */
  datasets() {
    return this.store.ids().map((id) => { const { images, approved } = this.store.read(id); return { id, images: images.length, approved }; });
  }

  /** An empty dataset for the user's own pictures. */
  createLocal(name: unknown, subject: unknown, rights: unknown): string {
    this.mustWork();
    if (rights !== true) throw new TrainingError("Confirm first that you may use these pictures.");
    if (typeof name !== "string" || !name.trim()) throw new TrainingError("Give the dataset a name.");
    const id = datasetName(name);
    this.store.create(id, {
      name: name.trim().slice(0, 60),
      trigger: `${id.replace(/-/g, "")}azl`,
      subject: word(subject, "What it shows"),
      source: { kind: "local" },
      rights: { text: RIGHTS, at: new Date(this.now()).toISOString() },
    });
    return id;
  }

  addLocalImage(id: unknown, bytes: Buffer) {
    this.mustWork();
    const dataset = this.store.read(id);
    const info = inspectImage(bytes);
    if (!info) throw new TrainingError("That isn't a complete PNG, JPEG or WebP picture.");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (dataset.images.some((image) => image.sha256 === sha256)) return; // it is already there
    const file = `${sha256.slice(0, 16)}.${info.ext}`;
    this.store.addImage(id as string, file, bytes);
    this.store.write(id as string, { ...dataset, approved: false, images: [...dataset.images, { file, sha256, url: null, imageId: null, versionId: null }] });
  }

  prepare(ids: unknown) {
    for (const id of this.chosen(ids)) {
      const { name } = this.store.read(id);
      this.add(`Preparing ${name}`, async (progress) => {
        this.notTraining(id);
        const { choices, images } = this.store.read(id);
        const report = await this.engine.run<Report>("prepare", { folder: this.store.at(id), choices, order: images.map(({ file }) => file) }, (done, total, label) => progress(done, total, `${name}: ${label.toLowerCase()}`));
        this.store.writeReport(id, report);
        this.store.write(id, { ...this.store.read(id), approved: false }); // what was approved has changed
      });
    }
  }

  describePictures(ids: unknown) {
    for (const id of this.chosen(ids)) {
      const { name } = this.store.read(id);
      this.add(`Describing ${name}`, async (progress) => {
        const { trigger, subject, written = [] } = this.store.read(id);
        const used = this.store.report(id)?.images.flatMap(({ use, processed }) => (use && processed ? [processed] : [])) ?? [];
        if (used.length === 0) throw new TrainingError("Prepare the dataset first.");
        const pictures = used.filter((each) => !written.includes(each));
        if (pictures.length === 0) return;
        const say = (message: string) => progress(0, pictures.length, `${name}: ${message}`);
        const { card } = this.options;
        try {
          for (;;) {
            // Also a paused one: the service runs one program at a time, so this would wait for it forever.
            if (this.running) throw new TrainingError("The graphics card is training. Wait for it to finish, or cancel it. It can go on later.", 409);
            if (card && !(await Card.wait(card, "describing", say, () => this.closing))) return;
            const before = this.before();
            if (!before && !this.running) break; // nothing began in the meantime
            card?.leave("describing");
            if (before) say(before);
            await new Promise((resolve) => setTimeout(resolve, 1000));
            if (this.closing) return;
          }
          this.describing = true;
          await this.engine.run("describe", { folder: this.store.at(id), trigger, subject, pictures }, (done, total) => progress(done, total, `${name}: describing pictures`));
        } finally {
          this.describing = false;
          card?.leave("describing");
          this.options.local?.engine.wake();
        }
        this.store.write(id, { ...this.store.read(id), approved: false });
      });
    }
  }

  private chosen(ids: unknown): string[] {
    this.mustWork();
    if (!Array.isArray(ids) || ids.length === 0) throw new TrainingError("Choose at least one dataset.");
    return [...new Set(ids)].map((id) => {
      this.store.read(id);
      return id as string;
    });
  }

  private notTraining(id: string) {
    if (this.jobs.some((job) => job.dataset === id && isTrainingActive(job.status) && job.status !== "waiting")) throw new TrainingError("This dataset is being trained right now.", 409);
  }

  /** Changes what the user may choose. Anything that affects the result asks for a new approval. */
  update(id: unknown, change: Record<string, unknown>) {
    this.mustWork();
    const dataset = this.store.read(id);
    const next: SavedDataset = { ...dataset };
    if (change.trigger !== undefined) next.trigger = word(change.trigger, "The trigger word");
    if (change.subject !== undefined) next.subject = word(change.subject, "What it shows");
    if (change.config !== undefined) next.config = checkConfig(change.config);
    if (typeof change.picture === "string" && typeof change.use === "boolean") {
      if (!dataset.images.some(({ file }) => file === change.picture)) throw new TrainingError("That picture isn't in this dataset.");
      next.choices = { ...dataset.choices, [change.picture]: change.use };
    }
    if (typeof change.processed === "string" && typeof change.caption === "string") {
      if (!this.store.report(id as string)?.images.some(({ processed }) => processed === change.processed)) throw new TrainingError("That picture isn't in this dataset.");
      const caption = change.caption.replace(/\s+/g, " ").trim().slice(0, 600);
      this.store.writeCaption(id as string, change.processed, caption);
      const others = (dataset.written ?? []).filter((each) => each !== change.processed);
      next.written = caption ? [...others, change.processed] : others;
    }
    if ((next.trigger !== dataset.trigger || next.subject !== dataset.subject) && this.store.report(id as string)) {
      for (const { processed } of this.store.report(id as string)!.images) {
        const caption = processed && this.store.caption(id as string, processed);
        if (caption) this.store.writeCaption(id as string, processed, caption.replace(`${dataset.trigger} ${dataset.subject}`, `${next.trigger} ${next.subject}`));
      }
    }
    this.store.write(id as string, { ...next, approved: false });
  }

  approve(ids: unknown, approved: unknown) {
    for (const id of this.chosen(ids)) {
      const { summary, captions } = this.describe(id);
      if (approved === true && (!summary || summary.usable === 0)) throw new TrainingError(`${id}: prepare it first.`);
      if (approved === true && captions < summary!.usable) throw new TrainingError(`${id}: generate captions first.`);
      this.store.write(id, { ...this.store.read(id), approved: approved === true });
    }
  }

  // ---------- Training ----------

  /** Queues approved datasets. A second click on one that is already queued changes nothing. */
  train(ids: unknown) {
    const chosen = this.chosen(ids);
    if (!this.engine.ready) throw new TrainingError("Install the trainer first. It is under Training Configuration.");
    if (this.engine.off) throw new TrainingError(this.engine.off);
    this.checkBase();
    for (const id of chosen) if (!this.store.read(id).approved) throw new TrainingError(`${id}: review and approve it first.`);
    for (const id of chosen) {
      if (this.jobs.some((job) => job.dataset === id && isTrainingActive(job.status))) continue;
      const { config, plan } = this.describe(id);
      const job: SavedJob = {
        id: `${new Date(this.now()).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${randomUUID().slice(0, 4)}`,
        dataset: id,
        name: this.outputName(id),
        status: "waiting",
        message: null,
        config,
        steps: plan!.steps,
        epochs: plan!.epochs,
        step: 0,
        epoch: 0,
        loss: null,
        secondsLeft: null,
        secondsPerStep: null,
        peakMb: null,
        device: null,
        samples: [],
        resumable: false,
        createdAt: this.now(),
        startedAt: null,
        finishedAt: null,
        output: null,
        comparison: [],
        verdict: null,
        pid: null,
      };
      this.freeze(job, plan!.repeats);
      this.jobs.push(job);
    }
    this.keep();
  }

  /** SDXL's own file, read far enough to know what it is. */
  private checkBase() {
    const { base } = this.options;
    if (this.baseChecked === base && existsSync(base)) return;
    if (!existsSync(base)) throw new TrainingError(`The base model isn't there: ${base}`);
    if (inspectFile(base).family !== "sdxl") throw new TrainingError("The base model isn't an SDXL checkpoint.");
    this.baseChecked = base;
  }

  /** The next free name, such as sofia_sdxl_v2. */
  private outputName(id: string) {
    for (let version = 1; ; version++) {
      const name = `${id.replace(/-/g, "_")}_sdxl_v${version}`;
      if (!existsSync(path.join(this.options.loraFolder, `${name}.safetensors`)) && !this.jobs.some((job) => job.name === name)) return name;
    }
  }

  private folderOf(job: SavedJob) {
    return this.store.at(job.dataset, "output", job.id);
  }

  /** Keeps the exact pictures and captions of this job, so that later changes to the dataset don't touch it. */
  private freeze(job: SavedJob, repeats: number) {
    const folder = this.folderOf(job);
    const { trigger, subject } = this.store.read(job.dataset);
    mkdirSync(path.join(folder, "train"), { recursive: true });
    for (const { use, processed } of this.store.report(job.dataset)!.images) {
      if (!use || !processed) continue;
      linkOrCopy(this.store.at(job.dataset, "processed", processed), path.join(folder, "train", processed));
      writeFileSync(path.join(folder, "train", `${path.parse(processed).name}.txt`), `${this.store.caption(job.dataset, processed) ?? `${trigger} ${subject}`}\n`);
    }
    const { config } = job;
    // JSON strings are also valid TOML strings.
    writeFileSync(
      path.join(folder, "dataset.toml"),
      `[[datasets]]\nresolution = ${config.resolution}\nbatch_size = ${config.batch}\nenable_bucket = true\nbucket_no_upscale = true\nbucket_reso_steps = 64\nmin_bucket_reso = 512\nmax_bucket_reso = 2048\n\n  [[datasets.subsets]]\n  image_dir = ${JSON.stringify(path.join(folder, "train"))}\n  caption_extension = ".txt"\n  num_repeats = ${repeats}\n`,
    );
    const size = `--w 832 --h 1216 --s 24 --l 7 --d ${config.seed} --n blurry, deformed, extra fingers, text, watermark`;
    writeFileSync(path.join(folder, "validation.txt"), `${validationPrompts(trigger, subject).slice(0, 2).map((prompt) => `${prompt} ${size}`).join("\n")}\n`);
    save(path.join(folder, "job.json"), { ...job, repeats, base: this.options.base, trainer: "sd-scripts v0.13.1" });
  }

  private args(job: SavedJob, state: SavedState | null): string[] {
    const { config } = job;
    const folder = this.folderOf(job);
    const every = String(Math.max(1, Math.round(job.epochs / 5)));
    return [
      "--pretrained_model_name_or_path", this.options.base,
      "--dataset_config", path.join(folder, "dataset.toml"),
      "--output_dir", folder,
      "--output_name", job.name,
      "--logging_dir", this.store.at(job.dataset, "logs"),
      "--save_model_as", "safetensors",
      "--save_precision", "fp16",
      "--network_module", "networks.lora",
      "--network_dim", String(config.rank),
      "--network_alpha", String(config.alpha),
      // The text encoders stay as they are, which SDXL LoRAs do best with, and which saves memory.
      "--network_train_unet_only",
      "--cache_text_encoder_outputs",
      "--cache_latents",
      "--learning_rate", String(config.learningRate),
      "--optimizer_type", "AdamW8bit",
      "--lr_scheduler", "constant_with_warmup",
      "--lr_warmup_steps", String(Math.round(job.steps * 0.05)),
      "--max_train_steps", String(job.steps),
      "--mixed_precision", "bf16",
      "--no_half_vae",
      "--gradient_checkpointing",
      "--sdpa",
      "--seed", String(config.seed),
      "--max_data_loader_n_workers", "0",
      "--save_every_n_epochs", every,
      "--save_state",
      "--save_last_n_epochs_state", every,
      "--sample_prompts", path.join(folder, "validation.txt"),
      "--sample_every_n_epochs", every,
      "--sample_sampler", "euler_a",
      "--run_control",
      "--console_log_simple",
      ...(state ? ["--resume", state.path, "--initial_step", String(state.step)] : []),
    ];
  }

  /** The newest complete saved state of a job, which training can go on from. */
  private lastState(job: SavedJob): SavedState | null {
    const [last] = (job.states ?? [])
      .map(({ name, step }) => ({ path: path.join(this.folderOf(job), name), step }))
      .filter((state) => existsSync(path.join(state.path, "train_state.json"))) // written last
      .sort((a, b) => b.step - a.step);
    return last && last.step > 0 && last.step < job.steps ? last : null;
  }

  private rememberState(job: SavedJob, status: Status | null, from: number) {
    const { path: file, step } = status?.last_state ?? {};
    if (!file || !step) return;
    const name = path.basename(file);
    job.states = [...(job.states ?? []).filter((each) => each.name !== name), { name, step: from + step }];
  }

  private find(id: unknown): SavedJob {
    const job = this.jobs.find((each) => each.id === id);
    if (!job) throw new TrainingError("That training doesn't exist.", 404);
    return job;
  }

  pause(id: unknown) {
    this.mustWork();
    const job = this.find(id);
    if (job.status !== "training" || this.running?.job !== job) throw new TrainingError("Only a training that is making steps can be paused.");
    this.command({ command: "pause" });
    this.set(job, { status: "pausing", message: "Finishing the current step." });
  }

  /** Goes on with a paused training, or from the last saved state of one that was interrupted. */
  resume(id: unknown) {
    this.mustWork();
    const job = this.find(id);
    if (job.status === "paused") return this.set(job, { status: "resuming", message: "Waiting for local images to finish." });
    if (!["interrupted", "failed", "canceled"].includes(job.status) || !this.lastState(job)) throw new TrainingError("There is no saved state to go on from. Train it again instead.");
    this.set(job, { status: "waiting", message: "It goes on from the last saved state.", finishedAt: null });
  }

  cancel(id: unknown) {
    this.mustWork();
    const job = this.find(id);
    if (job.status === "waiting") {
      this.set(job, { status: "canceled", finishedAt: this.now(), message: null });
      return this.stopAsking(job);
    }
    if (this.running?.job !== job) throw new TrainingError("It isn't running.");
    this.stop("Saving, so that it can go on later.");
  }

  private stop(message: string) {
    const { job } = this.running!;
    if (this.running!.stopBy !== null) return;
    this.running!.stopBy = this.now() + STOP_MS;
    if (job.status === "starting") this.running!.child.kill("SIGTERM"); // it has nothing to save yet
    else this.command({ command: "stop", save: true, save_state: true });
    this.set(job, { status: "stopping", message });
    this.stopAsking(job);
  }

  /** sd-scripts takes commands as files. It must never see one that is only half written. */
  private command(command: object) {
    const { job, folder } = this.running!;
    const commands = path.join(folder, `${job.name}_run`, "commands");
    mkdirSync(commands, { recursive: true });
    const file = path.join(commands, `${BigInt(this.now()) * 1_000_000n}_azulejo.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(command));
    renameSync(`${file}.tmp`, file);
  }

  private set(job: SavedJob, change: Partial<SavedJob>) {
    Object.assign(job, change);
    this.keep();
  }

  /** Called every second by the server. */
  async tick() {
    if (this.ticking && this.asking) {
      // Fooocus may take long, and the folder stays this app's in the meantime.
      try {
        this.claim();
      } catch {} // the next look tries again
      return;
    }
    if (this.ticking || this.problem() || !existsSync(this.store.studio)) return;
    if (!this.owned && Date.now() - this.checked < 5000) return;
    if (!this.running && !this.task && this.tasks.length === 0 && !(this.owned ? this.jobs : this.store.jobs()).some(({ status }) => isTrainingActive(status))) {
      this.release();
      this.checked = Date.now();
      return;
    }
    this.ticking = true;
    try {
      this.claim();
      if (!this.owned) return;
      if (this.running) this.follow();
      else {
        const testing = this.jobs.find(({ status }) => status === "testing");
        if (testing) await this.finishTest(testing);
        else await this.startNext();
      }
    } catch (error) {
      console.error("[azulejo] training:", error instanceof Error ? error.message : "unknown error");
    } finally {
      this.ticking = false;
    }
  }

  private async startNext() {
    const job = this.jobs.find(({ status }) => status === "waiting");
    if (!job || this.task) return;
    if (this.engine.off) return this.wait(job, this.engine.off);
    const before = this.before();
    if (before) return this.wait(job, before);
    const { card } = this.options;
    const user = this.user();
    try {
      if (!(await this.ask(job, user, "waiting"))) return;
      await this.launch(job, user);
    } finally {
      if (this.running?.user !== user) card?.leave(user);
    }
  }

  /** Other work of the studio that has to end first. */
  private before() {
    return this.options.local?.engine.working ? "Waiting for local images to finish." : this.options.video?.() ? "Waiting for a local video to finish." : null;
  }

  /** A name for the card for each start and each time it goes on, so that an old request never gives back a newer one's. */
  private user = () => `training ${randomUUID()}`;
  /** Who waits for Fooocus. */
  private asking: { job: SavedJob; user: string } | null = null;

  private async ask(job: SavedJob, user: string, status: SavedJob["status"]) {
    const { card } = this.options;
    if (!card) return true;
    const asking = (this.asking = { job, user });
    try {
      return await card.take(user, (message) => job.status === status && this.wait(job, message));
    } finally {
      if (this.asking === asking) this.asking = null;
    }
  }

  /** Nobody waits for the card for this training anymore. */
  private stopAsking(job: SavedJob | undefined = this.asking?.job) {
    if (this.asking && this.asking.job === job) this.options.card?.leave(this.asking.user);
  }

  private async launch(job: SavedJob, user: string) {
    await this.options.local?.engine.letGo();
    const gpu = await (this.options.gpu ?? readTrainerGpu)();
    if (!gpu) return this.fail(job, process.platform === "darwin" ? "Training needs an NVIDIA card. Train on your remote computer, in Remote Mode." : "No NVIDIA card was found. Training never moves to the processor.");
    if (gpu.totalMb - gpu.usedMb < NEEDED_MB) return this.wait(job, `Waiting for ${Math.round(NEEDED_MB / 1000)} GB of free graphics memory. Another program is using ${Math.round(gpu.usedMb / 1000)} GB.`);
    if (freeAt(this.options.folder) < NEEDED_BYTES) return this.fail(job, "There is less than 5 GB free on the training drive.");
    try {
      this.checkBase();
    } catch (error) {
      return this.fail(job, (error as Error).message);
    }
    if (job.status !== "waiting" || this.closing || this.task || !this.owned) return; // it was canceled, or something else began in the meantime
    const before = this.before();
    if (before) return this.wait(job, before);
    const state = this.lastState(job);
    const folder = this.folderOf(job);
    const child = this.engine.train("sdxl_train_network.py", this.args(job, state), this.logOf(job));
    const epoch = job.steps / job.epochs;
    const from = state ? Math.floor(state.step / epoch) * epoch : 0; // it repeats the epoch in which it was stopped
    this.running = { user, job, child, folder, since: this.now(), stopBy: null, from, pace: { active: 0, last: null, first: null } };
    this.set(job, { status: "starting", message: "Loading the model and reading the pictures.", startedAt: job.startedAt ?? this.now(), pid: child.pid ?? null, device: gpu.name });
    let ended = false;
    const end = (code: number | null) => {
      if (ended) return;
      ended = true;
      const status = readStatus(path.join(folder, `${job.name}_run`, "status.json"));
      if (this.running && status && status.started_at * 1000 >= this.running.since - 5000) this.rememberState(job, status, from);
      this.leaveCard();
      this.stopAsking(job);
      this.running = null;
      void this.end(job, code).catch((error: unknown) => this.fail(job, error instanceof Error && "httpStatus" in error ? error.message : "The finished file couldn't be installed. Details are in the log."));
      this.options.local?.engine.wake();
    };
    child.once("error", () => end(null));
    child.once("close", end);
  }

  private wait(job: SavedJob, message: string) {
    if (job.message !== message) this.set(job, { message });
  }

  private fail(job: SavedJob, message: string) {
    this.set(job, { status: "failed", message, finishedAt: this.now(), pid: null, resumable: this.lastState(job) !== null });
  }

  private logOf(job: SavedJob) {
    return this.store.at(job.dataset, "logs", `${job.id}.log`);
  }

  /** A paused training needs the card again. */
  private async goOn(job: SavedJob) {
    if (this.resuming) return;
    this.resuming = true;
    const { card } = this.options;
    const user = this.user();
    try {
      if (!(await this.ask(job, user, "resuming"))) return;
      await this.options.local?.engine.letGo();
      if (this.running?.job !== job || job.status !== "resuming" || this.before()) return; // it was canceled, or a picture was faster
      this.command({ command: "resume" });
      this.leaveCard(); // what it had before the pause, if that was still there
      this.running.user = user;
      this.set(job, { status: "training", message: "Going on." });
    } catch (error) {
      console.error("[azulejo] a paused training couldn't go on:", error instanceof Error ? error.message : "unknown error"); // the next look tries again
    } finally {
      this.resuming = false;
      if (this.running?.user !== user) card?.leave(user);
    }
  }
  private resuming = false;

  private leaveCard() {
    if (this.running?.user) this.options.card?.leave(this.running.user);
    if (this.running) this.running.user = null;
  }

  private follow() {
    const { job, folder, child, since, stopBy, from, pace } = this.running!;
    if (stopBy !== null && this.now() > stopBy) child.kill("SIGKILL");
    if (job.status === "paused") this.leaveCard();
    if (job.status === "resuming" && !this.before()) return void this.goOn(job);
    const status = readStatus(path.join(folder, `${job.name}_run`, "status.json"));
    if (!status || status.started_at * 1000 < since - 5000) return; // from an earlier run
    const { progress, loss, vram, state } = status;
    this.rememberState(job, status, from);
    // The trainer forgets its speed at every validation picture, so it is measured here: only while it works, and including those pictures.
    const now = this.now();
    if (state === "running" && progress.global_step > 0) {
      pace.first ??= progress.global_step;
      if (pace.last !== null) pace.active += now - pace.last;
      pace.last = now;
    } else pace.last = null;
    const made = progress.global_step - (pace.first ?? 0);
    const secondsPerStep = made >= 10 ? round(pace.active / 1000 / made) : null;
    const step = Math.min(job.steps, from + progress.global_step);
    const change: Partial<SavedJob> = {
      step,
      epoch: progress.epoch,
      loss: loss?.average ?? loss?.current ?? null,
      secondsLeft: secondsPerStep && Math.round((job.steps - step) * secondsPerStep),
      secondsPerStep: secondsPerStep ?? job.secondsPerStep,
      peakMb: Math.max(job.peakMb ?? 0, vram?.[0]?.peak_allocated_mb ?? 0) || null,
    };
    if (state === "paused" && job.status === "pausing") Object.assign(change, { status: "paused", message: "Paused. The graphics memory is free for images." });
    else if (state === "running" && job.status === "starting") Object.assign(change, { status: "training", message: null });
    else if (state === "running" && job.status === "training" && job.message === "Going on.") change.message = null;
    const samples = path.join(folder, "sample");
    if (existsSync(samples)) change.samples = readdirSync(samples).filter((name) => name.endsWith(".png")).sort().map((name) => `output/${job.id}/sample/${name}`);
    const paused = change.status === "paused";
    this.set(job, change);
    if (paused) this.options.local?.engine.wake();
  }

  /** The process is gone. Its exit code and its files say how it went. */
  private async end(job: SavedJob, code: number | null) {
    const folder = this.folderOf(job);
    const file = path.join(folder, `${job.name}.safetensors`);
    const state = readStatus(path.join(folder, `${job.name}_run`, "status.json"))?.state;
    if (job.status === "stopping") {
      const resumable = this.lastState(job) !== null;
      return this.set(job, { status: this.closing ? "interrupted" : "canceled", message: resumable ? "Stopped. It can go on from where it was." : "Stopped.", finishedAt: this.now(), pid: null, resumable });
    }
    if (code !== 0 || state !== "finished" || !existsSync(file)) return this.fail(job, explain(tail(this.logOf(job))));
    for (const sample of job.samples) linkOrCopy(this.store.at(job.dataset, sample), this.store.at(job.dataset, "validation", `${job.id}-${path.basename(sample)}`));
    if (inspectAdapter(file).family !== "sdxl") return this.fail(job, "The finished file isn't an SDXL LoRA, so it wasn't installed.");
    const target = this.install(file, job.name);
    const sha256 = createHash("sha256").update(readFileSync(target)).digest("hex");
    this.set(job, { pid: null, resumable: false, step: job.steps, secondsLeft: 0, output: { path: target, file: path.basename(target), sha256, size: statSync(target).size } });
    if (this.options.local) await this.options.local.loras.add(target);
    this.test(job.id);
  }

  /** Copies under a name that is free, and fails instead of replacing a file. */
  private install(file: string, name: string): string {
    const { loraFolder } = this.options;
    if (isDisconnected(loraFolder) || !existsSync(loraFolder)) throw new TrainingError(`The LoRA folder isn't there: ${loraFolder}. The finished file is in ${path.dirname(file)}.`);
    const temp = path.join(loraFolder, `.${name}.${randomUUID()}.part`);
    copyFileSync(file, temp, constants.COPYFILE_EXCL);
    try {
      for (let version = Number(/_v(\d+)$/.exec(name)![1]); ; version++) {
        const target = path.join(loraFolder, `${name.replace(/_v\d+$/, "")}_v${version}.safetensors`);
        try {
          linkSync(temp, target);
          return target;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
    } finally {
      rmSync(temp, { force: true });
    }
  }

  // ---------- Testing ----------

  /** Makes the same pictures without the LoRA and at three strengths, with the engine that will use it. */
  test(id: unknown) {
    this.mustWork();
    const job = this.find(id);
    const { local } = this.options;
    if (!job.output) throw new TrainingError("There is no finished LoRA to test.");
    const untested = (why: string) => this.set(job, { status: "done", finishedAt: job.finishedAt ?? this.now(), message: `Installed, but not tested: ${why}`, verdict: null });
    if (!local || !this.maker) return untested("this version has no local engine.");
    const { trigger, subject } = this.store.read(job.dataset);
    void local.add(this.options.base).then((model) => {
      const comparison = validationPrompts(trigger, subject).flatMap((prompt) =>
        STRENGTHS.map((strength) => {
          const input: JobInput = { mode: "local", model: model.id, prompt, aspectRatio: "3:4", settings: { ...settingsFor(model.variant)!, negativePrompt: "blurry, deformed, extra fingers, text, watermark", seed: job.config.seed, loras: strength ? [{ sha256: job.output!.sha256, name: job.name, strength, modelId: null, versionId: null, versionName: null }] : [] } };
          const request = randomUUID();
          this.maker!.create(request, local.prepare(input), model.name);
          return { prompt, strength, job: request, status: "queued" };
        }),
      );
      this.set(job, { status: "testing", message: "Making the same pictures with and without it.", comparison, verdict: null });
    }).catch((error: unknown) => untested(error instanceof Error ? error.message : "the engine couldn't be started."));
  }

  private async finishTest(job: SavedJob) {
    const views = job.comparison.map((each) => ({ each, view: this.maker!.get(each.job) }));
    if (views.some(({ view }) => view && !["completed", "failed", "unconfirmed"].includes(view.status))) return;
    const made = views.filter(({ view }) => view?.status === "completed");
    if (made.length < views.length) {
      const reason = views.find(({ view }) => view?.status === "failed")?.view?.message;
      return this.set(job, { status: "done", finishedAt: this.now(), message: null, verdict: { good: false, text: `Installed, but ${views.length - made.length} of ${views.length} test pictures failed${reason ? `: ${reason}` : "."}` } });
    }
    const references = this.store.report(job.dataset)!.images.flatMap(({ use, processed }) => (use && processed ? [this.store.at(job.dataset, "processed", processed)] : []));
    const { results, ceiling } = await this.engine.run<{ results: { job: string; likeness: number | null; faces: number; changed: number | null; sharpness: number; saturation: number; clipped: number }[]; ceiling: number | null }>("evaluate", { references, images: made.map(({ each }) => ({ job: each.job, file: this.maker!.image(each.job)!.path, strength: each.strength, prompt: each.prompt })) });
    const comparison = job.comparison.map((each) => ({ ...each, status: "completed", ...results.find((result) => result.job === each.job) }));
    this.set(job, { status: "done", finishedAt: this.now(), message: null, comparison, verdict: judge(comparison, ceiling) });
    save(path.join(this.folderOf(job), "comparison.json"), { comparison, ceiling, verdict: job.verdict });
  }

  log(id: unknown): string {
    return tail(this.logOf(this.find(id)), 24_000);
  }

  private closing = false;

  /** Saves the state of a running training, for as long as the app may take to close. */
  async close() {
    this.closing = true;
    this.stopAsking();
    if (!this.describing) this.options.card?.leave("describing"); // it may be waiting
    const { running } = this;
    if (running) {
      this.stop("The app is closing. Saving, so that it can go on later.");
      const gone = new Promise<void>((resolve) => running.child.once("close", () => resolve()));
      await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 45_000))]);
      running.child.kill("SIGKILL");
    }
    this.engine.close();
    this.release();
  }
}

interface SavedState {
  path: string;
  /** How far the training was when it was saved. */
  step: number;
}

export interface Trained {
  sha256: string;
  dataset: string;
  name: string;
  trigger: string;
  subject: string;
  modelId: number | null;
  /** What the test pictures said, or null before that. */
  good: boolean | null;
  /** How much the close-ups looked like the training pictures. */
  tested: { strength: number; likeness: number }[];
  /** The same in whole scenes, where a face is small and the prompt long. Measured with the model for photographs. */
  scenes: { strength: number; likeness: number }[];
}

/** Results of "scenes.json" next to a dataset, for exactly this LoRA file. */
function scenesOf(file: string, sha256: string): Trained["scenes"] {
  if (!existsSync(file)) return [];
  try {
    const all = (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)[sha256];
    return Array.isArray(all) ? all.filter((each): each is Trained["scenes"][number] => typeof each?.strength === "number" && typeof each?.likeness === "number" && each.strength > 0 && each.strength <= 2) : [];
  } catch {
    return []; // it only refines what is known already
  }
}

/** How long the trainer has been at work since its first step, in milliseconds. */
interface Pace {
  active: number;
  last: number | null;
  first: number | null;
}

/** The third doesn't name the subject, to see whether the LoRA takes over everything. */
export const validationPrompts = (trigger: string, subject: string) => [
  `${trigger} ${subject}, close-up portrait, soft daylight, plain background, photograph`,
  `${trigger} ${subject}, wearing a red coat, walking in a city street, full body, photograph`,
  "a wooden sailing boat on a calm lake at sunrise, photograph",
];

/** What the measurements say. They measure faces and pixels, not taste, so the pictures are shown next to it. */
export function judge(comparison: { prompt: string; strength: number; likeness?: number | null; changed?: number | null; faces?: number }[], ceiling: number | null): { good: boolean; text: string } {
  const [face, scene, other] = [...new Set(comparison.map(({ prompt }) => prompt))];
  const at = (prompt: string, strength: number) => comparison.find((each) => each.prompt === prompt && each.strength === strength);
  const best = STRENGTHS.slice(1).map((strength) => ({ strength, likeness: at(face, strength)?.likeness ?? -1 })).sort((a, b) => b.likeness - a.likeness)[0];
  const before = at(face, 0)?.likeness ?? 0;
  if (!STRENGTHS.slice(1).some((strength) => (at(face, strength)?.changed ?? 0) > 2)) return { good: false, text: "The pictures hardly change with this LoRA, so it learned next to nothing." };
  if (ceiling === null || best.likeness < 0) return { good: false, text: "It changes the pictures, but no face could be compared. Judge them yourself." };
  const says = `Likeness of the face: ${before.toFixed(2)} without it, ${best.likeness.toFixed(2)} at strength ${best.strength}. The training pictures reach ${ceiling.toFixed(2)} among themselves.`;
  if (best.likeness < 0.363 || best.likeness - before < 0.1) return { good: false, text: `${says} That is too little to count as the same face.` };
  const notes = [
    ...((at(scene, 0.7)?.likeness ?? 0) < 0.3 ? ["The likeness is weak in the full-body scene."] : []),
    ...((at(other, 1)?.changed ?? 0) > 45 ? ["It also changes a picture without the subject a lot, a sign of overtraining. Use a lower strength."] : []),
  ];
  return { good: true, text: [says, ...notes].join(" ") };
}

export function checkConfig(value: unknown): TrainingConfig {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const number = (name: keyof typeof CONFIG_LIMITS, whole = true) => {
    const [min, max] = CONFIG_LIMITS[name];
    const given = raw[name];
    if (typeof given !== "number" || !Number.isFinite(given) || given < min || given > max || (whole && !Number.isInteger(given))) throw new TrainingError(`Choose a value from ${min} to ${max} for ${name === "learningRate" ? "the learning rate" : name}.`);
    return given;
  };
  if (!RESOLUTIONS.includes(raw.resolution as 1024)) throw new TrainingError("Choose a resolution from the list.");
  return { resolution: raw.resolution as number, rank: number("rank"), alpha: number("alpha"), batch: number("batch"), learningRate: number("learningRate", false), seed: number("seed"), steps: raw.steps === null || raw.steps === undefined ? null : number("steps") };
}

function word(value: unknown, what: string): string {
  if (typeof value !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} _-]{1,39}$/u.test(value.trim())) throw new TrainingError(`${what} must have 2 to 40 letters or numbers.`);
  return value.trim();
}

function linkOrCopy(from: string, to: string) {
  if (existsSync(to)) return;
  try {
    linkSync(from, to);
  } catch {
    copyFileSync(from, to, constants.COPYFILE_EXCL);
  }
}

const freeAt = (folder: string) => {
  const { bavail, bsize } = statfsSync(existsSync(folder) ? folder : path.dirname(folder));
  return bavail * bsize;
};
const round = (value: number) => Math.round(value * 100) / 100;

interface Status {
  state: string;
  started_at: number;
  progress: { global_step: number; epoch: number };
  loss?: { current: number | null; average: number | null };
  last_state?: { path?: string; step?: number } | null;
  vram?: { peak_allocated_mb: number | null }[];
}

/** Null while the trainer is writing it, or before it does. */
function readStatus(file: string): Status | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Status;
  } catch {
    return null;
  }
}

function tail(file: string, bytes = 8000): string {
  if (!existsSync(file)) return "";
  const { size } = statSync(file);
  const part = Buffer.alloc(Math.min(size, bytes));
  const fd = openSync(file, "r");
  try {
    readSync(fd, part, 0, part.length, size - part.length);
  } finally {
    closeSync(fd);
  }
  return part.toString("utf8").split(/\r|\n/).filter((line, at, all) => line.trim() && !(/^steps:/.test(line) && /^steps:/.test(all[at + 1] ?? ""))).join("\n");
}

function explain(log: string) {
  if (/out of memory/i.test(log)) return "The graphics card ran out of memory. Close other programs that use it, then resume or train again.";
  const own = /^AZULEJO: ((?:PyTorch|The training service).+)$/m.exec(log)?.[1];
  if (own) return own;
  if (/No space left/i.test(log)) return "The training drive is full.";
  return "The trainer stopped with an error. Open the log to see it.";
}

export async function readTrainerGpu(): Promise<TrainerGpu | null> {
  try {
    const { stdout } = await promisify(execFile)("nvidia-smi", ["--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"], { timeout: 3000 });
    const [name, ...rest] = stdout.split("\n")[0].split(",").map((part) => part.trim());
    const [busy, usedMb, totalMb, temperature] = rest.map(Number);
    return name && [busy, usedMb, totalMb].every(Number.isFinite) ? { name, busy, usedMb, totalMb, temperature } : null;
  } catch {
    return null;
  }
}
