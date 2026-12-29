/*
 * Runs inside the container once it is healthy: looks in the mounted folders and
 * lists the models that are new there. Reads files only. A model that you took
 * off the list stays off. Prints one line of JSON for run.sh.
 */
const { readFileSync, writeFileSync } = require("node:fs");

const base = `http://127.0.0.1:${process.env.PORT}`;
const SEEN = "/data/discovered.json";
const api = async (path, method = "GET", body) => {
  const response = await fetch(base + path, { method, ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `${path} answered ${response.status}`);
  return data;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const problems = [];
  let state = await api("/api/local");
  // Once a folder is added, only listed folders are searched, so the LoRA folder is always one of them.
  const wanted = [process.env.AZULEJO_LORA_FOLDER, ...JSON.parse(process.env.AZULEJO_FOLDERS || "[]")];
  for (const path of wanted) {
    if (state.folders.some((folder) => folder.custom && folder.path === path)) continue;
    await api("/api/local/folders", "POST", { path }).catch((error) => problems.push(`${path}: ${error.message}`));
  }
  state = (await api("/api/local/scan", "POST")) ?? (await api("/api/local"));
  // New LoRAs belong with the others, not in the studio's own folder.
  if (state.downloadFolder.path === "/data/models") await api("/api/local/download-folder", "PUT", { path: process.env.AZULEJO_LORA_FOLDER }).catch((error) => problems.push(error.message));
  let seen = [];
  try {
    seen = JSON.parse(readFileSync(SEEN, "utf8"));
  } catch {}
  const before = state.selected;
  const fresh = (state.found ?? []).filter((each) => each.problem === null && !each.added && !seen.includes(each.path));
  for (const each of fresh) {
    await api("/api/local/scan", "PUT", { id: each.id }).then(() => seen.push(each.path), (error) => problems.push(`${each.name}: ${error.message}`));
  }
  writeFileSync(SEEN, JSON.stringify([...new Set([...seen, ...(state.found ?? []).filter((each) => each.added).map((each) => each.path)])]));
  // Adding a model selects it. Go back to the one that was chosen.
  if (before) await api("/api/local/selected", "PUT", { model: before }).catch(() => undefined);
  for (let tries = 0; tries < 60 && (state = await api("/api/local")).checking > 0; tries++) await sleep(1000);
  console.log(JSON.stringify({ models: state.models.filter((each) => each.available).length, added: fresh.length, loras: state.loras.length, checking: state.checking, problems }));
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
