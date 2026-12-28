/*
 * The optional training service. The studio asks for one of two programs through a socket file on the
 * shared drive, and gets their output back. It has the graphics card, but no network, no keys and no port.
 *   node trainer.cjs          serves
 *   node trainer.cjs --check  tells whether a running one answers
 */
const { spawn } = require("node:child_process");
const { chmodSync, rmSync, writeFileSync } = require("node:fs");
const { connect, createServer } = require("node:net");
const path = require("node:path");
const { createInterface } = require("node:readline");

const socket = process.env.AZULEJO_TRAINER_SOCKET;
if (process.argv[2] === "--check") {
  const probe = connect(socket, () => process.exit(0));
  probe.on("error", () => process.exit(1));
} else serve();

function serve() {
  const python = path.join(process.env.AZULEJO_TRAINING_FOLDER, ".engine/venv/bin/python");
  const scripts = process.env.AZULEJO_TRAINING_SCRIPTS;
  const allowed = [path.join(scripts, "tool.py"), path.join(scripts, "run.py")];
  const names = ["PATH", "HOME", "LANG", "AZULEJO_TRAINER", "HF_HOME", "HF_HUB_DISABLE_TELEMETRY", "PYTHONDONTWRITEBYTECODE", "HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE"];
  const alive = `${socket}.alive`;
  const children = new Set();
  let closing = false;

  const beat = () => writeFileSync(alive, String(process.pid));
  const server = createServer((client) => {
    const send = (message) => client.writable && client.write(`${JSON.stringify(message)}\n`);
    let child = null;
    client.on("error", () => undefined);
    const start = async ({ program, args, cwd, env }) => {
      const valid = program === python && Array.isArray(args) && args.every((each) => typeof each === "string") && args[0] === "-u" && allowed.includes(args[1]);
      if (closing || !valid) {
        send({ err: Buffer.from(closing ? "AZULEJO: The training service is stopping.\n" : "AZULEJO: The training service refused that program.\n").toString("base64") });
        send({ exit: 1 });
        return client.end();
      }
      // One at a time: they share the card's memory, and a stopped one may still be saving.
      while (children.size > 0) await new Promise((resolve) => setTimeout(resolve, 100));
      if (client.destroyed) return;
      child = spawn(program, args, { cwd: typeof cwd === "string" ? cwd : "/tmp", env: Object.fromEntries(names.filter((name) => typeof env?.[name] === "string").map((name) => [name, env[name]])), stdio: ["pipe", "pipe", "pipe"] });
      const own = child;
      children.add(own);
      own.stdin.on("error", () => undefined);
      own.stdout.on("data", (chunk) => send({ out: chunk.toString("base64") }));
      own.stderr.on("data", (chunk) => send({ err: chunk.toString("base64") }));
      let over = false;
      const end = (code) => {
        if (over) return;
        over = true;
        children.delete(own);
        send({ exit: code ?? 1 });
        client.end();
      };
      own.once("error", () => end(1));
      own.once("close", end);
      for (const message of early.splice(0)) act(message);
    };
    const early = []; // what arrives while an earlier program ends
    const act = (message) => {
      if (!child) return early.push(message);
      if (typeof message.in === "string") child.stdin.write(Buffer.from(message.in, "base64"));
      else if (message.in === null) child.stdin.end();
      if (["SIGTERM", "SIGINT"].includes(message.signal)) child.kill(message.signal);
    };
    let asked = false;
    createInterface({ input: client }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return client.destroy();
      }
      if (asked) return act(message);
      asked = true;
      void start(message);
    });
    // Without the studio nobody would follow or stop it.
    client.once("close", () => {
      if (!child || !children.has(child)) return;
      const left = child;
      left.kill("SIGTERM");
      setTimeout(() => children.has(left) && left.kill("SIGKILL"), 20_000).unref();
    });
  });

  // When both containers stop, the studio first has the training saved. That is waited for.
  const stop = async () => {
    if (closing) return;
    closing = true;
    for (let at = 0; children.size > 0 && at < 600; at++) await new Promise((resolve) => setTimeout(resolve, 100));
    for (const child of children) child.kill("SIGKILL");
    rmSync(alive, { force: true });
    rmSync(socket, { force: true });
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());

  rmSync(socket, { force: true });
  server.listen(socket, () => {
    chmodSync(socket, 0o600);
    beat();
    setInterval(beat, 3000);
    console.log("[azulejo] the training service is ready. It does nothing until the studio asks.");
  });
}
