import { spawn } from "node:child_process";
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FooocusView } from "../../src/lib/fooocus";
import { Fooocus } from "../../src/lib/server/fooocus";
import { FakeFooocus } from "../support/fakeFooocus";
import { TENSORS } from "../support/fakeCheckpoint";

const opened = (port = 0) => new Promise<Server>((resolve) => { const server = createServer().listen(port, "127.0.0.1", () => resolve(server)); });
const portOf = (server: Server) => (server.address() as AddressInfo).port;
const freePort = async () => {
  const server = await opened();
  const port = portOf(server);
  await new Promise((resolve) => server.close(resolve));
  return Math.min(port, 65000);
};

describe.skipIf(process.platform !== "linux")("Fooocus", { timeout: 40_000 }, () => {
  let fake: FakeFooocus;
  let port: number;
  beforeEach(async () => {
    port = await freePort();
    fake = new FakeFooocus(port);
  });
  afterEach(() => fake.dispose());
  const config = () => JSON.parse(readFileSync(path.join(fake.app, "config.txt"), "utf8")) as Record<string, unknown>;
  const linked = (kind: string) => readdirSync(path.join(fake.app, ".service/library", kind)).sort();
  const studio = (busy: string | null = null, socket: string | null = null) => new Fooocus({ socket, tool: fake.tool, busy: () => busy });
  const until = async (state: FooocusView["state"], ask = studio()) => {
    await vi.waitFor(async () => expect((await ask.view()).state).toBe(state), { timeout: 15_000, interval: 200 });
    return ask.view();
  };

  it("finds models by their content, links each once, and leaves the files alone", async () => {
    fake.checkpoint("one/liked.safetensors");
    mkdirSync(path.join(fake.models, "two"));
    linkSync(path.join(fake.models, "one/liked.safetensors"), path.join(fake.models, "two/other name.safetensors"));
    fake.checkpoint("one/old.safetensors", TENSORS.sd1);
    fake.lora("one/misleading checkpoint name.safetensors");
    fake.lora("a/same.safetensors", "1");
    fake.lora("b/same.safetensors", "22");
    fake.checkpoint("video/part.safetensors", { "model.diffusion_model.time_stack.weight": [1] });
    fake.checkpoint("caches/hidden.safetensors");
    writeFileSync(path.join(fake.models, "broken.safetensors"), "not a model");
    for (const name of ["vae/program.pt", "embeddings/program.bin", "one/program.ckpt"]) { // these formats can contain programs
      mkdirSync(path.dirname(path.join(fake.models, name)), { recursive: true });
      writeFileSync(path.join(fake.models, name), "pickled");
    }
    mkdirSync(path.join(fake.models, "helpers/controlnet"), { recursive: true });
    const before = statSync(path.join(fake.models, "one/liked.safetensors"));

    expect((await fake.run("models")).code).toBe(0);
    expect(linked("checkpoint")).toEqual(["liked.safetensors", "old.safetensors"]);
    expect([...linked("vae"), ...linked("embedding")]).toEqual([]);
    expect(linked("lora")).toEqual(["misleading checkpoint name.safetensors", "same (b).safetensors", "same.safetensors"]);
    expect(readlinkSync(path.join(fake.app, ".service/library/lora/same.safetensors"))).toBe(path.join(fake.models, "a/same.safetensors"));
    expect(statSync(path.join(fake.models, "one/liked.safetensors")).mtimeMs).toBe(before.mtimeMs);
    expect(config()).toMatchObject({ default_model: "liked.safetensors", path_controlnet: path.join(fake.models, "helpers/controlnet"), path_inpaint: path.join(fake.app, "models/inpaint") });
  });

  it("keeps the user's own settings and Fooocus' own downloads, and drops links to files that are gone", async () => {
    fake.checkpoint("b.safetensors");
    await fake.run("models");
    writeFileSync(path.join(fake.app, "config.txt"), JSON.stringify({ ...config(), default_cfg_scale: 5, default_model: "gone.safetensors", path_outputs: "/somewhere" }));
    writeFileSync(path.join(fake.app, ".service/library/lora/downloaded.safetensors"), "its own");
    fake.lora("new.safetensors");
    fake.set({ OGA_FOOOCUS_MODELS: fake.models });
    await fake.run("models");
    expect(config()).toMatchObject({ default_cfg_scale: 5, default_model: "b.safetensors", path_outputs: "/somewhere" });
    expect(linked("lora")).toEqual(["downloaded.safetensors", "new.safetensors"]);
    fake.set({ OGA_FOOOCUS_MODELS: path.join(fake.root, "elsewhere") });
    await fake.run("models");
    expect(linked("lora")).toEqual(["downloaded.safetensors"]);
    writeFileSync(path.join(fake.app, "config.txt"), "{broken");
    expect((await fake.run("models")).err).toContain("isn't valid JSON");
    expect(readFileSync(path.join(fake.app, "config.txt"), "utf8")).toBe("{broken");
  });

  it("tells revisions from copies, knows refiners, and isn't stopped by a strange file", async () => {
    const weights = (name: string, last: string) => (fake.lora(name, "1"), writeFileSync(path.join(fake.models, name), `${"x".repeat(50_000)}${last}`, { flag: "a" }));
    weights("a/mine.safetensors", "first");
    weights("b/mine.safetensors", "first");
    weights("c/mine.safetensors", "other");
    const middle = path.join(fake.models, "d/mine.safetensors"); // differs in one place only
    mkdirSync(path.dirname(middle));
    writeFileSync(middle, readFileSync(path.join(fake.models, "a/mine.safetensors")).fill("y", 20_001, 20_002));
    fake.checkpoint("refiner.safetensors", { "model.diffusion_model.input_blocks.0.0.weight": [1], "first_stage_model.decoder.conv_in.weight": [1], "conditioner.embedders.0.model.weight": [1] });
    const list = Buffer.from("[]");
    writeFileSync(path.join(fake.models, "list.safetensors"), Buffer.concat([Buffer.from([2, 0, 0, 0, 0, 0, 0, 0]), list]));
    fake.set({ OGA_FOOOCUS_MODELS: "central" }); // from the app's own folder
    const { out } = await fake.run("models");
    expect(linked("lora")).toEqual(["mine (c).safetensors", "mine (d).safetensors", "mine.safetensors"]);
    expect(out).toContain("refiner refiner.safetensors");
    expect(existsSync(path.join(fake.app, ".service/library/checkpoint/refiner.safetensors"))).toBe(true); // the link works
    await expect(studio().act("start")).rejects.toThrow("No SDXL model was found"); // a refiner alone isn't enough
  });

  it("remembers which files are copies, and compares again when one of them changes", async () => {
    const [one, two] = ["a/mine.safetensors", "b/mine.safetensors"].map((name) => (fake.lora(name, "1"), path.join(fake.models, name)));
    const cache = path.join(fake.app, ".service/copies.json");
    await fake.run("models");
    expect(linked("lora")).toEqual(["mine.safetensors"]);
    const [[key, answer]] = Object.entries(JSON.parse(readFileSync(cache, "utf8")) as Record<string, boolean>);
    expect(answer).toBe(true);

    // The remembered answer is used while nothing changes, which a wrong one shows.
    writeFileSync(cache, JSON.stringify({ [key]: false }));
    await fake.run("models");
    expect(linked("lora")).toEqual(["mine (b).safetensors", "mine.safetensors"]);

    // Same name and size, one other byte at the end.
    writeFileSync(cache, JSON.stringify({ [key]: true }));
    const bytes = readFileSync(two);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(two, bytes);
    await fake.run("models");
    expect(statSync(two).size).toBe(statSync(one).size);
    expect(linked("lora")).toEqual(["mine (b).safetensors", "mine.safetensors"]);

    writeFileSync(two, readFileSync(one)); // a copy again
    await fake.run("models");
    expect(linked("lora")).toEqual(["mine.safetensors"]);

    writeFileSync(cache, "{damaged");
    await fake.run("models");
    expect(linked("lora")).toEqual(["mine.safetensors"]);
  });

  it("notices a program that ended at once, and can start again", async () => {
    fake.checkpoint("liked.safetensors");
    writeFileSync(path.join(fake.app, "gone"), "");
    await studio().act("start");
    await until("failed");
    const file = path.join(fake.app, ".service/run.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), pid: 999_999_999, born: null })); // it was gone before anyone looked
    expect((await studio().view()).state).toBe("failed");
  });

  it("starts, answers, restarts on a free port and stops", async () => {
    fake.checkpoint("liked.safetensors");
    const fooocus = studio();
    expect((await fooocus.view()).state).toBe("stopped");
    const taken = await opened(port);
    expect((await fooocus.act("start")).state).toMatch(/starting|running/);
    const first = await until("running");
    expect(first.port).toBe(port + 1);
    expect((await fetch(first.url!)).status).toBe(200);
    await fooocus.act("start"); // it runs already, so nothing happens
    expect((await fooocus.view()).startedAt).toBe(first.startedAt);
    await new Promise((resolve) => taken.close(resolve));

    await fooocus.act("restart");
    const second = await until("running");
    expect(second.port).toBe(port);
    expect(second.startedAt).toBeGreaterThan(first.startedAt!);
    await expect(fetch(first.url!)).rejects.toThrow();
    expect((await fooocus.act("stop")).state).toBe("stopped");
    await expect(fetch(second.url!)).rejects.toThrow();

    const log = readFileSync(path.join(fake.app, ".service/fooocus.log"), "utf8");
    expect(log).toContain("--disable-preset-download"); // nothing large is downloaded unasked
    expect(log).toContain("keys []");
    expect(log).toContain("verified True");
    expect(lstatSync(path.join(fake.app, ".service/fooocus.log")).mode & 0o077).toBe(0);
  });

  it("has the studio give the card back first, and only when it starts", async () => {
    fake.checkpoint("liked.safetensors");
    const gave: string[] = [];
    const fooocus = new Fooocus({ socket: null, tool: fake.tool, busy: () => null, onStart: async () => void gave.push((await studio().view()).state) });
    await fooocus.view();
    await fooocus.act("models");
    await fooocus.act("start");
    await fooocus.act("stop");
    expect(gave).toEqual(["stopped"]);
  });

  it("lets nothing in between the two steps of a restart, and gives the lock back after an error", async () => {
    // Asks the lock itself at the decisive moments, so nothing here depends on timing.
    const script = path.join(fake.root, "lock.py");
    writeFileSync(script, `import fcntl, sys, threading
sys.path.insert(0, ${JSON.stringify(path.dirname(fake.tool))})
import manager as m
def free():
    with open(m.OWN / "lock", "w") as file:
        try: fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: return False
        return True
def another(name):
    def work():
        with m.alone(): order.append(name)
    thread = threading.Thread(target=work, daemon=True); thread.start(); return thread
def ended(threads):
    for thread in threads: thread.join(10)
    return not any(thread.is_alive() for thread in threads)
order, waiting = [], []
stop = m.stop
def first():
    waiting.append(another("other stop")); assert not free(); stop(); assert not free(); order.append("stop")
def second():
    waiting.append(another("models")); assert not free(); order.append("start")
m.stop, m.start = first, second
m.restart()
assert ended(waiting) and free()
assert order[:2] == ["stop", "start"] and sorted(order[2:]) == ["models", "other stop"], order
def fails(): raise m.Problem("no model")
for at, name in enumerate(("start", "stop")):
    m.stop, m.start = (stop, fails) if name == "start" else (fails, second)
    try: m.restart()
    except m.Problem: pass
    else: raise AssertionError(name)
    assert free() and ended([another("after " + name)]) and free()
def looking(): assert not free(); order.append("looked")
m.configure = looking
m.look(); assert free() and order[-1] == "looked"
print("good")
`);
    const { execFileSync } = await import("node:child_process");
    expect(execFileSync("python3", ["-I", "-B", script], { encoding: "utf8", timeout: 35_000 })).toBe("good\n");
  });

  it("answers many requests at once, and ends in the state that was asked for last", async () => {
    fake.checkpoint("liked.safetensors");
    const server = spawn("python3", ["-I", "-B", fake.tool, "serve", fake.socket]);
    try {
      await vi.waitFor(() => expect(existsSync(fake.socket)).toBe(true), { timeout: 5000 });
      const fooocus = studio(null, fake.socket);
      await Promise.all((["start", "restart", "stop", "models", "restart", "start", "stop", "restart"] as const).flatMap((action) => [fooocus.act(action), fooocus.view()]));
      await fooocus.act("start");
      const { port: at } = await until("running", fooocus);
      expect((await fooocus.act("stop")).state).toBe("stopped");
      await expect(fetch(`http://127.0.0.1:${at}`)).rejects.toThrow(); // and nothing was left behind
    } finally {
      server.kill();
    }
  });

  it("says why it stopped, without showing prompts", async () => {
    fake.checkpoint("liked.safetensors");
    writeFileSync(path.join(fake.app, "broken"), "");
    await studio().act("start");
    const view = await until("failed");
    expect(view.problem).toContain("too little free memory");
    expect(JSON.stringify(view)).not.toContain("secret prompt");
    expect((await studio().act("stop")).state).toBe("stopped");
  });

  it("refuses to start without what it needs, and says what to do", async () => {
    const fooocus = studio();
    await expect(fooocus.act("start")).rejects.toMatchObject({ httpStatus: 409, message: expect.stringContaining("No SDXL model was found") });
    fake.checkpoint("old.safetensors", TENSORS.sd1);
    await expect(fooocus.act("start")).rejects.toThrow("No SDXL model was found");
    fake.set({ OGA_FOOOCUS_MODELS: "/media/not-connected/models" });
    await expect(fooocus.act("start")).rejects.toThrow("/media/not-connected/models");
    fake.set({ OGA_FOOOCUS_PORT: "80" });
    await expect(fooocus.act("start")).rejects.toThrow("OGA_FOOOCUS_PORT");
    await expect(studio("A LoRA is being trained").act("start")).rejects.toMatchObject({ httpStatus: 409 });
    await expect(fooocus.act("rm -rf")).rejects.toMatchObject({ httpStatus: 400 });
    expect(existsSync(path.join(fake.app, ".service/run.json"))).toBe(false);
  });

  it("isn't started by a copy of the studio that can't see the graphics card's other work", async () => {
    fake.checkpoint("liked.safetensors");
    const copy = new Fooocus({ socket: null, tool: fake.tool, busy: () => null, off: "Use the main studio." });
    await expect(copy.act("start")).rejects.toMatchObject({ httpStatus: 409, message: "Use the main studio." });
    await expect(copy.act("restart")).rejects.toMatchObject({ httpStatus: 409 });
    expect((await copy.view()).state).toBe("stopped");
  });

  it("gives its own Docker container the same models, only to read", async () => {
    fake.checkpoint("liked.safetensors");
    mkdirSync(path.join(fake.models, "helpers/controlnet"), { recursive: true });
    const { out } = await fake.run("container");
    const options = out.trim().split("\n");
    expect(options).toContain(`--publish=127.0.0.1:${port}:7865`); // this computer only
    expect(options).toContain(`--mount=type=bind,source=${fake.models},target=${fake.models},readonly`);
    expect(options).toContain("--env=default_model=liked.safetensors");
    const locks = path.join(fake.app, ".service/card");
    expect(options).toEqual(expect.arrayContaining([`--env=OGA_CARD=${locks}`, `--mount=type=bind,source=${locks},target=${locks},readonly`]));
    const writable = options.filter((option) => option.startsWith("--mount") && !option.endsWith(",readonly")).map((option) => /source=([^,]+)/.exec(option)![1]);
    expect(writable).toHaveLength(7);
    expect(writable).toContain(path.join(fake.models, "helpers/controlnet"));
    for (const folder of writable) expect(folder === path.join(fake.models, "helpers/controlnet") || folder.startsWith(path.join(fake.app, "models/"))).toBe(true);
  });

  it("works the same through the socket that Docker uses, and offers nothing else there", async () => {
    fake.checkpoint("liked.safetensors");
    const server = spawn("python3", ["-I", "-B", fake.tool, "serve", fake.socket]);
    try {
      await vi.waitFor(() => expect(existsSync(fake.socket)).toBe(true), { timeout: 5000 });
      expect(statSync(fake.socket).mode & 0o077).toBe(0);
      const fooocus = studio(null, fake.socket);
      await fooocus.act("start");
      await until("running", fooocus);
      const ask = (method: string, url: string) => new Promise<number>((resolve) => void import("node:http").then(({ request }) => request({ socketPath: fake.socket, method, path: url }, (answer) => resolve(answer.statusCode!)).end()));
      expect(await ask("GET", "/stop")).toBe(404);
      expect(await ask("POST", "/../../etc/passwd")).toBe(404);
      expect((await fooocus.view()).state).toBe("running");
      expect((await fooocus.act("stop")).state).toBe("stopped");
    } finally {
      server.kill();
    }
    expect(await studio(null, path.join(fake.root, "nobody.sock")).view()).toMatchObject({ state: "offline" });
  });
});

it("keeps models, environments, pictures and settings of Fooocus out of Git", async () => {
  const { execFileSync } = await import("node:child_process");
  const root = path.resolve(import.meta.dirname, "../..");
  if (!existsSync(path.join(root, ".git"))) return; // in Docker
  const secret = ["fooocus_env/bin/python", ".service/library/lora/a.safetensors", "outputs/2027/a.png", "config.txt", "auth.json", "models/loras/a.safetensors", "models/prompt_expansion/fooocus_expansion/pytorch_model.bin"].map((file) => `Fooocus/${file}`);
  expect(execFileSync("git", ["-C", root, "check-ignore", ...secret], { encoding: "utf8" }).trim().split("\n")).toEqual(secret);
});
