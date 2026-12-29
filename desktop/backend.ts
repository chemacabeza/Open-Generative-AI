/*
 * Runs outside the window, in Electron's own Node.js process. Settings arrive as
 * a message, so secrets never appear in the command line or process environment.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { importLibrary, ImportError, undoInterruptedImport } from "./library";
import { DEMO_ONLY } from "../src/lib/server/platform";
import { backUp, migrate, type MigrationResult } from "./migrate";
import type { Settings } from "./profile";
import type { Service } from "./serviceKey";

export type BackendRequest =
  | { type: "serve"; dataDir: string; secret: string; settings: Settings }
  | { type: "import"; from: string; dataDir: string }
  | { type: "check-key"; service: Service; key: string }
  | { type: "use-key"; service: Service; key: string }
  | { type: "migrate"; from: string; storage: string; dataDir: string }
  | { type: "back-up"; dataDir: string; folder: string }
  | { type: "execution"; demo: boolean }
  | { type: "stop" };

export type BackendReply =
  | { type: "ready"; port: number }
  | { type: "checked"; problem: string | null }
  | { type: "updated" }
  | { type: "imported"; entries: number; images: number }
  | { type: "migrated"; result: MigrationResult }
  | { type: "progress"; done: number; total: number; name: string }
  | { type: "backed-up"; folder: string }
  | { type: "failed"; message: string };

const reply = (message: BackendReply) => process.parentPort.postMessage(message);

process.parentPort.on("message", ({ data }: { data: BackendRequest }) => {
  const work = data.type === "serve" ? serve(data) : data.type === "import" ? runImport(data) : data.type === "use-key" ? useKey(data) : data.type === "check-key" ? checkKey(data) : data.type === "migrate" ? runMigration(data) : data.type === "back-up" ? runBackUp(data) : data.type === "execution" ? useExecution(data) : stop();
  work.catch((error: unknown) => {
    console.error("[azulejo] backend failed:", error instanceof Error ? error.message : "unknown error");
    process.exit(1);
  });
});

async function serve({ dataDir, secret, settings }: Extract<BackendRequest, { type: "serve" }>) {
  undoInterruptedImport(dataDir);
  Object.assign(process.env, settings, {
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    AZULEJO_DATA_DIR: dataDir,
    AZULEJO_ENGINE_DIR: path.join(__dirname, "../engine"),
    AZULEJO_TRAINING_SCRIPTS: path.join(__dirname, "../training"),
    AZULEJO_RESOURCES_DIR: path.join(__dirname, ".."), // the package's own folder, which only root can change
    AZULEJO_LAUNCH_SECRET: secret,
    __NEXT_PRIVATE_STANDALONE_CONFIG: readFileSync(path.join(__dirname, "next-config.json"), "utf8"),
  });
  process.chdir(__dirname);
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- must load after the settings above
  const { startServer } = require("next/dist/server/lib/start-server") as {
    startServer: (options: { dir: string; port: number; hostname: string; isDev: boolean; minimalMode: boolean; allowRetry: boolean }) => Promise<unknown>;
  };
  // Port 0: the system picks a free one, and only this process can be behind it.
  await startServer({ dir: __dirname, port: 0, hostname: "127.0.0.1", isDev: false, minimalMode: false, allowRetry: false });
  reply({ type: "ready", port: Number(process.env.PORT) });
}

async function runImport({ from, dataDir }: Extract<BackendRequest, { type: "import" }>) {
  try {
    reply({ type: "imported", ...(await importLibrary(from, dataDir)) });
  } catch (error) {
    if (!(error instanceof ImportError)) console.error("[azulejo] import failed:", error instanceof Error ? error.message : "unknown error");
    reply({ type: "failed", message: error instanceof ImportError ? error.message : "The library couldn't be read or copied. Nothing was imported." });
  }
}

async function runMigration({ from, storage, dataDir }: Extract<BackendRequest, { type: "migrate" }>) {
  try {
    let told = 0;
    undoInterruptedImport(dataDir);
    const result = await migrate(from, storage, dataDir, (done, total, name) => {
      if (Date.now() - told < 250) return;
      told = Date.now();
      reply({ type: "progress", done, total, name });
    });
    reply({ type: "migrated", result });
  } catch (error) {
    if (!(error instanceof ImportError)) console.error("[azulejo] migration failed:", error instanceof Error ? error.message : "unknown error");
    reply({ type: "failed", message: error instanceof ImportError ? error.message : "The migration stopped. What was copied is kept. Check the drive and its free space, then repeat it." });
  }
}

async function runBackUp({ dataDir, folder }: Extract<BackendRequest, { type: "back-up" }>) {
  try {
    reply({ type: "backed-up", folder: await backUp(dataDir, folder) });
  } catch (error) {
    console.error("[azulejo] backup failed:", error instanceof Error ? error.message : "unknown error");
    reply({ type: "failed", message: "The backup couldn't be written. Check the drive and its free space." });
  }
}

async function useExecution({ demo }: Extract<BackendRequest, { type: "execution" }>) {
  process.env.AZULEJO_EXECUTION = demo ? "demo" : "local";
  const engine = (globalThis as { __azulejo?: { local: { engine: { off: string | null } } | null } }).__azulejo?.local?.engine;
  if (engine) engine.off = demo ? DEMO_ONLY : null;
  reply({ type: "updated" });
}

interface Keys {
  useCivitaiKey: (key: string) => Promise<void>;
  checkCivitaiKey: (key: string) => Promise<void>;
  useHubToken: (token: string) => Promise<void>;
  checkHubToken: (token: string) => Promise<void>;
}

const localAi = () => (globalThis as { __azulejo?: { local: Keys | null } }).__azulejo?.local;

async function useKey({ service, key }: Extract<BackendRequest, { type: "use-key" }>) {
  process.env[service === "civitai" ? "CIVITAI_API_KEY" : "HF_TOKEN"] = key;
  await (service === "civitai" ? localAi()?.useCivitaiKey(key) : localAi()?.useHubToken(key));
  reply({ type: "updated" });
}

async function checkKey({ service, key }: Extract<BackendRequest, { type: "check-key" }>) {
  const local = localAi();
  const problem = local
    ? await (service === "civitai" ? local.checkCivitaiKey(key) : local.checkHubToken(key)).then(
        () => null,
        (error: unknown) => (error instanceof Error && "httpStatus" in error ? error.message : "It couldn't be checked. Try again."),
      )
    : "The studio is still starting. Try again.";
  reply({ type: "checked", problem });
}

async function stop() {
  const { __azulejo: runtime } = globalThis as { __azulejo?: { close: () => Promise<void> } };
  await runtime?.close();
  process.exit(0);
}
