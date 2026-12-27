/*
 * Runs in a temporary container with its own empty library: makes one real image
 * with the smallest model that is here, restarts nothing and downloads nothing.
 */
const base = `http://127.0.0.1:${process.env.PORT}`;
const { randomUUID } = require("node:crypto");
const api = async (path, method = "GET", body) => {
  const response = await fetch(base + path, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${path}: ${data?.error ?? response.status}`);
  return data;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  for (let i = 0; ; i++) {
    if (await api("/api/local").catch(() => null)) break;
    if (i > 60) throw new Error("The studio didn't answer.");
    await sleep(1000);
  }
  const state = await api("/api/local/scan", "POST");
  const usable = (state.found ?? []).filter((each) => each.problem === null).sort((a, b) => Number(a.family !== "sd1") - Number(b.family !== "sd1") || a.size - b.size);
  if (usable.length === 0) throw new Error("No local model was found, so no image could be made.");
  const chosen = await api("/api/local/scan", "PUT", { id: usable[0].id });
  const model = chosen.models.find(({ id }) => id === chosen.selected);
  const started = Date.now();
  const id = randomUUID();
  const steps = process.env.AZULEJO_REQUIRE_GPU === "1" ? 20 : 2;
  await api("/api/jobs", "POST", { requestId: id, mode: "local", model: model.id, prompt: "a blue and white ceramic tile with a lemon branch", aspectRatio: "1:1", settings: { steps, seed: 7 } });
  let job;
  do {
    await sleep(500);
    job = await api(`/api/jobs/${id}`);
  } while (["submitting", "queued", "processing"].includes(job.status) && Date.now() - started < 15 * 60_000);
  if (job.status !== "completed") throw new Error(`The image failed: ${job.message ?? job.status}`);
  const image = await fetch(`${base}/api/jobs/${id}/image`);
  const bytes = Buffer.from(await image.arrayBuffer());
  if (bytes.subarray(1, 4).toString() !== "PNG") throw new Error("The result isn't a PNG image.");
  if (process.env.AZULEJO_REQUIRE_GPU === "1" && !/nvidia/i.test(job.device ?? "")) throw new Error(`It ran on ${job.device}, not on the NVIDIA card.`);
  console.log(JSON.stringify({ model: model.name, device: job.device, size: `${job.width}x${job.height}`, bytes: bytes.length, seconds: Math.round((Date.now() - started) / 100) / 10 }));
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
