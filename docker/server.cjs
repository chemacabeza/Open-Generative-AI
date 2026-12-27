/* Starts the studio's production server in the container, and stops it without losing work. */
const { readFileSync } = require("node:fs");
const path = require("node:path");

const KEYS = ["HF_TOKEN", "CIVITAI_API_KEY", "MUAPI_API_KEY", "MUAPI_BASE_URL"];
const server = "/app/server";

// Keys come from a mounted file, so they never show up in `docker inspect`.
try {
  for (const line of readFileSync("/run/secrets/azulejo_keys", "utf8").split("\n")) {
    const [, name, value] = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
    if (KEYS.includes(name) && value) process.env[name] = value.replace(/^(["'])(.*)\1$/, "$2");
  }
} catch (error) {
  if (error.code !== "ENOENT") console.error("[azulejo] the key file can't be read:", error.code);
}

process.env.NEXT_MANUAL_SIG_HANDLE = "true";
process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = readFileSync(path.join(server, "next-config.json"), "utf8");
process.chdir(server);

let stopping = false;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[azulejo] ${signal}: finishing what was started, then closing the database.`);
  try {
    await globalThis.__azulejo?.close();
    console.log("[azulejo] stopped safely.");
    process.exit(0);
  } catch (error) {
    console.error("[azulejo] stopping failed:", error instanceof Error ? error.message : "unknown error");
    process.exit(1);
  }
}
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));

const { startServer } = require(path.join(server, "node_modules/next/dist/server/lib/start-server"));
startServer({ dir: server, port: Number(process.env.PORT), hostname: "0.0.0.0", isDev: false, minimalMode: false, allowRetry: false }).catch((error) => {
  console.error("[azulejo] the server didn't start:", error instanceof Error ? error.message : "unknown error");
  process.exit(1);
});
