import path from "node:path";
import { openDb } from "./db";
import { JobService } from "./jobService";
import { createDemoProvider } from "./providers/demo";
import { createMuapiProvider } from "./providers/muapi";
import { ImageStorage } from "./storage";

const TICK_MS = 250;

interface Runtime {
  jobs: JobService;
  live: { available: boolean };
}

// Next.js may load this module more than once per process; the runtime must exist only once.
const holder = globalThis as typeof globalThis & { __azulejo?: Runtime };

export function getRuntime(): Runtime {
  return (holder.__azulejo ??= start());
}

function start(): Runtime {
  const dataDir = path.resolve(/* turbopackIgnore: true */ process.env.AZULEJO_DATA_DIR || "data");
  const db = openDb(dataDir);
  const apiKey = process.env.MUAPI_API_KEY?.trim();
  const jobs = new JobService({
    db,
    storage: new ImageStorage(dataDir),
    providers: {
      demo: createDemoProvider(db, Number(process.env.AZULEJO_DEMO_DELAY_MS) || 5000),
      ...(apiKey && { live: createMuapiProvider(apiKey, process.env.MUAPI_BASE_URL || undefined) }),
    },
  });

  // The server follows pending jobs by itself, so images are saved even with no page open.
  jobs.recover();
  const timer = setInterval(() => {
    jobs.tick().catch((error: unknown) => {
      console.error("[azulejo] tick failed:", error instanceof Error ? error.message : "unknown error");
    });
  }, TICK_MS);
  timer.unref();
  return { jobs, live: { available: Boolean(apiKey) } };
}
