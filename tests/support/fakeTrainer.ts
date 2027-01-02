import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fakeLora } from "./fakeLora";

/**
 * Stands in for the trainer's Python: the same files and commands as sd-scripts and training/tool.py,
 * in a second and without a graphics card. `behavior` is read at every start.
 */
export function fakeTrainer(training: string, behavior: { stepMs?: number; crashAt?: number; /** How many faces it sees in every picture. */ faces?: number } = {}) {
  const engine = path.join(training, ".engine");
  mkdirSync(path.join(engine, "venv/bin"), { recursive: true });
  mkdirSync(path.join(engine, "sd-scripts"), { recursive: true });
  writeFileSync(path.join(engine, "version"), "1\n");
  copyFileSync(fakeLora(path.join(engine, "source.safetensors"), "trained"), path.join(engine, "trained.safetensors"));
  const set = (next: typeof behavior) => writeFileSync(path.join(engine, "behavior.json"), JSON.stringify(next));
  set(behavior);
  writeFileSync(path.join(engine, "venv/bin/python"), `#!${process.execPath}\n${SCRIPT}`, { mode: 0o755 });
  return { engine, set };
}

const SCRIPT = String.raw`
const fs = require("fs"), path = require("path");
const engine = process.env.AZULEJO_TRAINER;
const behavior = JSON.parse(fs.readFileSync(path.join(engine, "behavior.json")));
const args = process.argv.slice(2).filter((each) => each !== "-u");
fs.appendFileSync(path.join(engine, "calls"), JSON.stringify({ args, env: Object.keys(process.env) }) + "\n");
if (args[0].endsWith("tool.py")) {
  const request = JSON.parse(fs.readFileSync(0));
  const answer = { look, prepare, describe, evaluate, faces }[args[1]](request);
  console.log("PROGRESS 1 2 Working\nANSWER " + JSON.stringify(answer));
} else train();

function look({ files }) {
  return { pictures: files.map(() => ({ faces: 0, box: null, sure: 0, turn: 0, sharp: 0, light: 120, contrast: 0, print: "0" })) };
}
function faces({ files }) {
  const count = behavior.faces ?? 1;
  return { pictures: files.map(() => Array.from({ length: count }, (_, at) => [40 + at * 1100 / count, 150, 90, 120])) };
}
function prepare({ folder, choices }) {
  const images = fs.readdirSync(folder + "/original").filter((name) => !name.startsWith(".")).sort().map((file, at) => {
    const use = choices[file] ?? true;
    const processed = use ? String(at + 1).padStart(3, "0") + ".png" : null;
    if (use) fs.copyFileSync(folder + "/original/" + file, folder + "/processed/" + processed);
    return { file, width: 1024, height: 1024, score: 80, use, problems: [], notes: [], framing: "close-up", faces: 1, processed };
  });
  const usable = images.filter(({ use }) => use).length;
  return { images, summary: { found: images.length, usable, quality: 70, framing: { "close-up": usable }, likeness: 0.8, warnings: ["Only a few pictures."], buckets: [[1024, 1024]] } };
}
function describe({ folder, trigger, subject, pictures }) {
  for (const picture of pictures) fs.writeFileSync(folder + "/captions/" + picture.replace(".png", ".txt"), trigger + " " + subject + ", smiling\n");
  return { captions: {} };
}
function evaluate({ images }) {
  return { ceiling: 0.8, results: images.map(({ job, strength }) => ({ job, likeness: 0.1 + strength * 0.6, faces: 1, changed: strength * 20 })) };
}
function train() {
  const option = (name) => args[args.indexOf("--" + name) + 1];
  const out = option("output_dir"), name = option("output_name"), max = Number(option("max_train_steps"));
  const run = path.join(out, name + "_run");
  fs.mkdirSync(run + "/commands", { recursive: true });
  fs.mkdirSync(out + "/sample", { recursive: true });
  // Like sd-scripts, it counts from 0 after every start and repeats the epoch in which it was stopped.
  const from = args.includes("--resume") ? Math.floor(Number(option("initial_step")) / (max / 10)) * (max / 10) : 0;
  let step = 0, last_state = null;
  let state = "running";
  const started_at = Date.now() / 1000;
  const status = () => {
    fs.writeFileSync(run + "/status.tmp", JSON.stringify({ state, started_at, progress: { global_step: step, max_train_steps: max, epoch: Math.ceil((10 * (from + step)) / max) }, loss: { current: 0.1, average: 0.12 }, last_state, vram: [{ peak_allocated_mb: 9000 }] }));
    fs.renameSync(run + "/status.tmp", run + "/status.json");
  };
  const saveState = () => {
    const folder = out + "/" + name + "-step" + String(step).padStart(8, "0") + "-state";
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(folder + "/train_state.json", JSON.stringify({ current_step: step }));
    last_state = { path: folder, step };
  };
  console.log("steps: started");
  setInterval(() => {
    for (const file of fs.readdirSync(run + "/commands").filter((each) => each.endsWith(".json"))) {
      const { command } = JSON.parse(fs.readFileSync(run + "/commands/" + file));
      fs.unlinkSync(run + "/commands/" + file);
      if (command === "pause") state = "paused";
      if (command === "resume") state = "running";
      if (command === "stop") { saveState(); state = "stopped"; status(); process.exit(0); }
    }
    if (state === "running") step = Math.min(max - from, step + Math.ceil(max / 10));
    if (behavior.crashAt && step >= behavior.crashAt) { saveState(); status(); console.error("torch.OutOfMemoryError: CUDA out of memory"); process.exit(1); }
    fs.copyFileSync(path.join(out, "train", fs.readdirSync(out + "/train").find((each) => each.endsWith(".png"))), out + "/sample/" + name + "_1.png");
    if (from + step >= max) { fs.copyFileSync(engine + "/trained.safetensors", out + "/" + name + ".safetensors"); state = "finished"; status(); process.exit(0); }
    status();
  }, behavior.stepMs ?? 50);
}
`;
