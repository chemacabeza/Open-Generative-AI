import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { Card } from "./card";
import { CloudProxy } from "./cloudProxy";
import { Combinations } from "./combinations";
import { openDb } from "./db";
import { Fooocus } from "./fooocus";
import { JobService } from "./jobService";
import { SdxlWorker } from "./hub/sdxl";
import { LocalAi } from "./local/localAi";
import { Offers } from "./mixer/offers";
import { createDemoProvider } from "./providers/demo";
import { createMuapiProvider, readBalance } from "./providers/muapi";
import { DEMO_ONLY, studioFolders } from "./platform";
import { Presets } from "./presets";
import { Photos } from "./photos/photos";
import { Previews } from "./previews/previews";
import { Qualities } from "./previews/quality";
import { ImageStorage } from "./storage";
import { Training } from "./training/training";
import { Uploads } from "./uploads";
import { Prompts } from "./prompts/prompts";
import { Vision } from "./prompts/vision";
import { readGpu } from "./local/gpu";
import { localProviders, Wan2gp } from "./wan2gp/wan2gp";
import { Women } from "./women/women";

const TICK_MS = 250;

interface Runtime {
  jobs: JobService;
  live: { available: boolean; balance?: () => Promise<number | null> };
  /** What the cloud studios ask of MuAPI goes through here. */
  cloud: CloudProxy;
  uploads: Uploads;
  /** Videos made on the user's own computer. */
  wan2gp: Wan2gp;
  /** Starts and stops the program Fooocus, which runs beside the studio. */
  fooocus: Fooocus;
  presets: Presets;
  /** Only the desktop app bundles the engine. */
  local: LocalAi | null;
  training: Training;
  /** Pictures of the user's published LoRAs. */
  previews: Previews;
  /** The user's Google Photos links, and pictures from them. */
  photos: Photos;
  /** Women Studio. It needs the engine. */
  women: Women | null;
  /** Its Prompt Gallery. */
  prompts: Prompts | null;
  /** What was saved in the LoRA Mixer. */
  combinations: Combinations;
  /** LoRAs that the LoRA Mixer proposes. */
  offers: Offers | null;
  /** Lets submissions in progress get their answer, then closes the database. */
  close: () => Promise<void>;
}

// Next.js may load this module more than once per process; the runtime must exist only once.
const holder = globalThis as typeof globalThis & { __azulejo?: Runtime };

export function getRuntime(): Runtime {
  return (holder.__azulejo ??= start());
}

/** Where SDXL Base is: in the app's own folder, or in one that is only read. */
function trainingBase(own: string) {
  let others: string[] = [];
  try {
    others = JSON.parse(process.env.AZULEJO_FOLDERS || "[]") as string[];
  } catch {}
  const places = [own, ...others].map((folder) => path.join(/* turbopackIgnore: true */ folder, "sd_xl_base_1.0.safetensors"));
  return places.find((file) => existsSync(/* turbopackIgnore: true */ file)) ?? places[0];
}

function start(): Runtime {
  const dataDir = path.resolve(/* turbopackIgnore: true */ process.env.AZULEJO_DATA_DIR || "data");
  const folders = studioFolders();
  const db = openDb(dataDir);
  const uploads = new Uploads(dataDir);
  const apiKey = process.env.MUAPI_API_KEY?.trim();
  const engine = process.env.AZULEJO_ENGINE_DIR;
  const local: LocalAi | null = engine ? new LocalAi(dataDir, path.resolve(/* turbopackIgnore: true */ engine), { token: process.env.HF_TOKEN?.trim() || null, hub: process.env.AZULEJO_HUB_URL || undefined, civitaiKey: process.env.CIVITAI_API_KEY?.trim() || null, civitai: process.env.AZULEJO_CIVITAI_URL || undefined, oneStorage: Boolean(process.env.AZULEJO_STORAGE), loraFolder: folders.loras, modelFolder: folders.models, uploads, creator: () => previews.creator, worker: new SdxlWorker(process.env.AZULEJO_RESOURCES_DIR || null) }) : null;
  if (local && process.env.AZULEJO_EXECUTION === "demo") local.engine.off = DEMO_ONLY;
  const manager = { socket: process.env.AZULEJO_FOOOCUS || null, tool: path.join(/* turbopackIgnore: true */ process.cwd(), "scripts/fooocus/manager.py") };
  const card = new Card(manager);
  if (local) local.engine.card = card;
  const wan2gp: Wan2gp = new Wan2gp({
    dataDir,
    card,
    uploads,
    off: process.env.AZULEJO_EXECUTION === "demo" ? DEMO_ONLY : null,
    busy: () => local?.engine.working === true || training.usesCard(),
    onStart: async () => local?.engine.letGo(),
    onIdle: () => local?.engine.wake(),
  });
  const jobs = new JobService({
    db,
    storage: new ImageStorage(dataDir),
    uploads,
    providers: {
      demo: createDemoProvider(db, Number(process.env.AZULEJO_DEMO_DELAY_MS) || 5000),
      local: localProviders(local?.engine ?? null, wan2gp),
      ...(apiKey && { live: createMuapiProvider(apiKey, process.env.MUAPI_BASE_URL || undefined, uploads) }),
    },
  });

  const training: Training = new Training({
    folder: folders.training,
    scripts: process.env.AZULEJO_TRAINING_SCRIPTS || path.join(/* turbopackIgnore: true */ process.cwd(), "training"),
    ...(process.env.AZULEJO_TRAINER_SOCKET && process.env.AZULEJO_TRAINER_CLIENT && { service: { socket: process.env.AZULEJO_TRAINER_SOCKET, client: process.env.AZULEJO_TRAINER_CLIENT } }),
    loraFolder: folders.loras,
    base: trainingBase(folders.models),
    local,
    card,
    video: () => wan2gp.working,
    others: process.env.AZULEJO_TRAINED_FOLDER || undefined,
    civitai: process.env.AZULEJO_CIVITAI_URL || undefined,
  });
  training.connect(jobs);
  if (local) {
    const trains = local.engine.hold;
    local.engine.hold = () => trains() || wan2gp.working;
  }
  const previews: Previews = new Previews({
    db,
    trained: () => training.trained(),
    folder: path.join(folders.loras, "Previews"),
    data: dataDir,
    loras: () => local?.loras.list() ?? [],
    civitai: process.env.AZULEJO_CIVITAI_URL || undefined,
    best: (images) => qualities.best(images),
    print: (sha256) => qualities.print(sha256),
  });
  const qualities: Qualities = new Qualities({
    db,
    folder: folders.training,
    engine: training.engine,
    busy: () => training.busy() || !training.idle,
    pictures: () => [...previews.references().flatMap(({ sha256, file }) => (sha256 && file ? [{ sha256, file }] : [])), ...photos.files()],
  });
  const photos: Photos = new Photos({
    db,
    folder: folders.photos,
    data: dataDir,
    training: () => training,
    hasLora: (sha256) => local?.loras.list().some((lora) => lora.sha256 === sha256) ?? false,
    google: process.env.AZULEJO_GOOGLE_URL || undefined,
    quality: qualities,
  });
  // A picture of several people is painted person by person, so their faces have to be found first.
  if (local) local.engine.faces = async (file, wanted) => {
    if (!training.engine.ready || training.engine.off) return null;
    const folder = path.join(folders.training, ".engine", `.faces-${randomUUID()}`); // its service can read there
    mkdirSync(folder, { mode: 0o700 });
    try {
      copyFileSync(file, path.join(folder, "scene.png"));
      const { pictures, marks } = await training.engine.run<{ pictures: [number, number, number, number][][]; marks?: [number, number][][][] }>("faces", { files: [path.join(folder, "scene.png")], ...(wanted && { wanted }) });
      return pictures[0].map(([left, top, width, height], at) => ({ left, top, width, height, ...(marks?.[0]?.[at] && { marks: marks[0][at] }) }));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  };
  const photosTimer = setInterval(() => void photos.tick(), 1000);
  photosTimer.unref();
  const offers = local && new Offers(dataDir, { downloads: local.downloads, loras: local.loras, loraFolder: () => local.newLoras(), civitaiState: () => local.civitaiState() });
  /** Approved files that waited for the Civitai key or for the drive. */
  const beginOffers = () => {
    try {
      offers?.begin();
    } catch (error) {
      console.error("[azulejo] approved LoRAs didn't start:", error instanceof Error ? error.message : "unknown error");
    }
  };
  if (local && offers) local.accompany = (sha256, target) => offers.accompany(sha256, target);
  beginOffers();
  const previewTimer = setInterval(() => (previews.tick(), beginOffers()), 60_000);
  previewTimer.unref();
  const qualityTimer = setInterval(() => qualities.tick(), 5000);
  qualityTimer.unref();
  const trainingTimer = setInterval(() => void training.tick(), 1000);
  trainingTimer.unref();

  const women: Women | null = local && new Women({ db, local, previews, training, jobs, uploads, albumFile: (image, cover) => photos.file(image, false, cover), images: process.env.AZULEJO_IMAGES_FOLDER || path.join(dataDir, "images"), handover: path.join(dataDir, "women.json"), hair: () => prompts?.hair() ?? new Map(), shelf: () => photos.shelf(), extras: () => offers?.installed(local.loras.list()) ?? [] });
  if (local && women) local.engine.portrait = async (id, who) => women.portrait(id, who);
  const separate = process.env.AZULEJO_REQUIRE_GPU === "separate"; // the main studio decides what the graphics card does
  const prompts: Prompts | null = women && new Prompts({
    db,
    previews,
    photos,
    women: () => women.view().women,
    vision: new Vision(process.env.AZULEJO_VISION || "http://127.0.0.1:11434"),
    model: process.env.AZULEJO_VISION_MODEL || undefined,
    busy: () => (separate || training.busy() ? "training" : jobs.waitingLocally() ? "picture" : null),
    gpu: () => readGpu(),
    handover: path.join(dataDir, "prompts.json"),
  });
  const promptsTimer = setInterval(() => void prompts?.tick(), 1000);
  promptsTimer.unref();

  // The server follows pending jobs by itself, so images are saved even with no page open.
  jobs.recover();
  const timer = setInterval(() => {
    jobs.tick().catch((error: unknown) => {
      console.error("[azulejo] tick failed:", error instanceof Error ? error.message : "unknown error");
    });
  }, TICK_MS);
  timer.unref();
  return {
    jobs,
    live: { available: Boolean(apiKey), ...(apiKey && { balance: () => readBalance(apiKey, process.env.MUAPI_BASE_URL || undefined) }) },
    cloud: new CloudProxy({ key: apiKey || null, base: process.env.MUAPI_BASE_URL || undefined, accepted: (what) => jobs.adopt(what) }),
    uploads,
    wan2gp,
    fooocus: new Fooocus({
      ...manager,
      off: separate ? "This copy of the studio can’t see what the main one does with the graphics card. Start Fooocus in the main studio." : null,
      busy: () => (training.usesCard() ? "A LoRA is being trained" : local?.engine.working || wan2gp.working ? "Something is being made" : null),
      onStart: async () => local?.engine.letGo(), // a model that was kept loaded
    }),
    presets: new Presets(db),
    local,
    training,
    previews,
    photos,
    women,
    prompts,
    offers,
    combinations: new Combinations({ db, picture: (id) => jobs.image(id) !== null }),
    close: async () => {
      const video = wan2gp.close();
      clearInterval(trainingTimer);
      clearInterval(previewTimer);
      clearInterval(photosTimer);
      clearInterval(qualityTimer);
      clearInterval(promptsTimer);
      await Promise.all([video, jobs.submissionsSettled(), training.close(), previews.close(), photos.close(), qualities.close(), prompts?.close(), local?.close()]);
      clearInterval(timer);
      card.close();
      db.close();
    },
  };
}
