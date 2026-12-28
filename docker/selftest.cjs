/*
 * Runs in a temporary container with its own empty library: makes one real image
 * with the smallest model that is here, and with /extra also one SDXL image with that LoRA.
 */
const base = `http://127.0.0.1:${process.env.PORT}`;
const { spawn } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { existsSync } = require("node:fs");
const api = async (path, method = "GET", body) => {
  const response = await fetch(base + path, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${path}: ${data?.error ?? response.status}`);
  return data;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const gpu = process.env.AZULEJO_REQUIRE_GPU === "1";

/** One image, with what the card did meanwhile. */
async function make(found, loras = []) {
  const chosen = await api("/api/local/scan", "PUT", { id: found.id });
  const model = chosen.models.find(({ id }) => id === chosen.selected);
  const seen = { busy: 0, memoryMb: 0 };
  const watch = gpu ? spawn("nvidia-smi", ["--query-gpu=utilization.gpu,memory.used", "--format=csv,noheader,nounits", "-lms", "200"], { stdio: ["ignore", "pipe", "ignore"] }) : null;
  watch?.on("error", () => undefined);
  watch?.stdout.on("data", (chunk) => {
    for (const line of chunk.toString().trim().split("\n")) {
      const [busy, memoryMb] = line.split(",").map(Number);
      seen.busy = Math.max(seen.busy, busy || 0);
      seen.memoryMb = Math.max(seen.memoryMb, memoryMb || 0);
    }
  });
  try {
    const started = Date.now();
    const id = randomUUID();
    await api("/api/jobs", "POST", { requestId: id, mode: "local", model: model.id, prompt: found.family === "sdxl" ? "portrait of a woman in a blue coat" : "a blue and white ceramic tile with a lemon branch", aspectRatio: "1:1", settings: { steps: gpu ? 20 : 2, seed: 7, loras } });
    let job;
    do {
      await sleep(250);
      job = await api(`/api/jobs/${id}`);
    } while (["submitting", "queued", "processing"].includes(job.status) && Date.now() - started < 15 * 60_000);
    if (job.status !== "completed") throw new Error(`The image failed: ${job.message ?? job.status}`);
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    const bytes = Buffer.from(await (await fetch(`${base}/api/jobs/${id}/image`)).arrayBuffer());
    if (bytes.subarray(1, 4).toString() !== "PNG") throw new Error("The result isn't a PNG image.");
    if (gpu && !/nvidia/i.test(job.device ?? "")) throw new Error(`It ran on ${job.device}, not on the NVIDIA card.`);
    return { model: model.name, lora: null, device: job.device, size: `${job.width}x${job.height}`, seconds, ...seen, hash: createHash("sha256").update(bytes).digest("hex") };
  } finally {
    watch?.kill();
  }
}

(async () => {
  for (let i = 0; ; i++) {
    if (await api("/api/local").catch(() => null)) break;
    if (i > 60) throw new Error("The studio didn't answer.");
    await sleep(1000);
  }
  const lora = existsSync("/extra") && gpu;
  if (lora) await api("/api/local/folders", "POST", { path: "/extra" });
  const state = await api("/api/local/scan", "POST");
  const usable = (state.found ?? []).filter((each) => each.problem === null).sort((a, b) => Number(a.family !== "sd1") - Number(b.family !== "sd1") || a.size - b.size);
  if (usable.length === 0) throw new Error("No local model was found, so no image could be made.");
  const plain = await make(usable[0]);
  console.log(JSON.stringify(plain));
  if (!lora) return;

  // The same picture without and with a LoRA. It counts only if they differ.
  const xl = usable.find(({ path }) => path.endsWith("/sd_xl_base_1.0.safetensors")) ?? usable.find(({ family }) => family === "sdxl");
  if (!xl) return;
  let known;
  for (let i = 0; i < 60 && !known; i++) {
    known = (await api("/api/local")).loras.find(({ path }) => path.startsWith("/extra/"));
    if (!known) await sleep(500);
  }
  if (!known) throw new Error("The LoRA wasn't found.");
  const without = await make(xl);
  const { loras } = await api("/api/local/loras", "POST", { model: (await api("/api/local")).selected, loras: [{ sha256: known.sha256, name: known.name, strength: 0.8 }] });
  const made = await make(xl, loras);
  if (made.hash === without.hash) throw new Error("The LoRA changed nothing.");
  console.log(JSON.stringify({ ...made, lora: known.name }));
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
