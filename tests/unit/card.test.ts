import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Card } from "../../src/lib/server/card";
import { FakeFooocus } from "../support/fakeFooocus";

/** Fooocus' worker as it is, with a picture that takes as long as the file `slow` exists. */
const WORKER = `import threading
class AsyncTask:
    def __init__(self, args):
        self.args, self.yields, self.results, self.last_stop, self.processing = args, [], [], False, False
async_tasks = []
def worker():
    global async_tasks
    import os, time
    while True:
        time.sleep(0.01)
        if len(async_tasks) > 0:
            task = async_tasks.pop(0)
            print("begin", task.args[0], flush=True)
            while os.path.exists("slow"): time.sleep(0.01)
            print("end", task.args[0], flush=True)
            task.yields.append(["finish", task.results])
threading.Thread(target=worker, daemon=True).start()
`.replace("import os, time", "import os, time, modules.default_pipeline");
const PIPELINE = `print("loading", flush=True)
`;
const MAIN = `import sys
import modules.async_worker as worker
for line in sys.stdin:
    worker.async_tasks.append(worker.AsyncTask([line.strip()]))
`;

/** The list itself, with a clock and a card made up for it, so nothing depends on timing. */
const ALONE = `import sys
sys.path.insert(0, sys.argv[1])
import fcntl, oga_card as o
now, free, unloaded = [100.0], [16e9], []
o.time.monotonic = lambda: now[0]
o.memory = lambda: (free[0], 16e9)
o.unload = lambda: unloaded.append(now[0])
for name in ("card", "turn"): open(sys.argv[2] + "/" + name, "w").close()
class Task:
    def __init__(self): self.yields, self.results, self.last_stop = [], [], False
def later(seconds): now[0] += seconds; return len(tasks)
def other(name):
    lock = o.Lock(sys.argv[2] + "/" + name)
    return lock if lock.take() else None
tasks = o.Tasks([], o.Lock(sys.argv[2] + "/card"), o.Lock(sys.argv[2] + "/turn"))
assert len(tasks) == 0 and later(31) == 0 and len(unloaded) == 1 # what it loaded at its start

studio = other("card")
first = Task(); tasks.append(first)
assert later(1) == 0 and later(1) == 0 and later(1) == 0
assert [each[1][1] for each in first.yields] == [o.STUDIO] # said once
assert not other("turn") # whoever waits is next
first.last_stop = "skip"; assert later(1) == 0 and first.last_stop is False
first.last_stop = "stop"; assert later(1) == 0
assert first.yields[-1] == ["finish", []] and list.__len__(tasks) == 0
turn = other("turn"); assert turn; turn.give()

second = Task(); tasks.append(second)
assert later(1) == 0
studio.give(); free[0] = 5e9 # another program is there
assert later(1) == 0 and "5.0 GB are free, and about 8.5 GB" in second.yields[-1][1][1]
for name in ("card", "turn"): lock = other(name); assert lock, name; lock.give() # nobody else has to wait for that
free[0] = 9e9
assert later(3) == 1 and not other("card") and other("turn")
assert tasks.pop(0) is second

third = Task(); tasks.append(third)
turn = other("turn"); assert turn # the studio waits in the meantime
unloaded.clear()
assert later(5) == 0 and not other("card") and not unloaded # a moment for what Fooocus does after a picture
assert later(3) == 0 and len(unloaded) == 1 # the memory goes with the card, and before it
studio = other("card"); assert studio; turn.give()
assert later(1) == 0
studio.give(); assert later(1) == 1
tasks.pop(0); fourth = Task(); tasks.append(fourth)
assert later(1) == 1 and len(unloaded) == 1 # nobody waits, so it goes on at once
tasks.pop(0); assert later(1) == 0 and later(20) == 0 and not other("card") and len(unloaded) == 1
turn = other("turn"); assert turn # now somebody does
assert later(1) == 0 and len(unloaded) == 2 and other("card"); turn.give()
assert later(50) == 0 and len(unloaded) == 2 # only once

fifth = Task(); tasks.append(fifth); assert later(1) == 1; tasks.pop(0)
assert later(1) == 0 and later(25) == 0 and not other("card") and later(10) == 0 and other("card") and len(unloaded) == 3

sixth = Task(); tasks.append(sixth); assert later(1) == 1 # Stop, in the moment before it begins
sixth.last_stop = "stop"; assert later(0) == 0 and not other("card")
assert later(50) == 0; lock = other("card"); assert lock; lock.give()

# While Fooocus waits to load its models at its start.
import types
sys.modules["torch"] = types.ModuleType("torch")
folder = sys.argv[2]
finder = o.Finder(folder)
worker = sys.modules["modules.async_worker"] = types.ModuleType("worker"); worker.async_tasks = []
finder.worker(lambda module: None, worker)
stopped, kept = Task(), Task(); worker.async_tasks.extend([stopped, kept]); studio = other("card"); looks = []
def sleep(seconds):
    looks.append(seconds)
    if len(looks) == 2: stopped.last_stop = "stop"
    if len(looks) == 5: studio.give(); free[0] = 5e9
    if len(looks) == 6: lock = other("card"); assert lock and other("turn"); lock.give() # it waits for memory now, and keeps nobody waiting
    if len(looks) == 8: free[0] = 9e9
o.time.sleep = sleep
finder.pipeline(lambda module: None, None)
assert [each[0] for each in stopped.yields] == ["preview", "finish"] and [each[1][1][:31] for each in kept.yields] == [o.STUDIO[:31], "Waiting for graphics memory: 5."]
assert len(looks) == 8
assert not other("card") and other("turn")
finder.card.give(); unloaded.clear()
def fails(module): raise ImportError("no pipeline")
try: finder.pipeline(fails, None); raise SystemExit("it went on")
except ImportError: pass
assert other("card") and len(unloaded) == 1 # the worker is gone, so nobody else would give it back

def broken(): raise RuntimeError("no card")
o.memory = broken
tasks.append(Task()); assert later(1) == 1 # Fooocus works as without this
print("good")
`;

it.skipIf(process.platform !== "linux")("has Fooocus wait for the card and for memory, in turns, and give both back", () => {
  const fake = new FakeFooocus(7000);
  const script = path.join(fake.root, "alone.py");
  writeFileSync(script, ALONE);
  expect(execFileSync("python3", ["-I", "-B", script, path.resolve("scripts/fooocus/python"), fake.root], { encoding: "utf8" })).toMatch(/good\n$/);
  return fake.dispose();
});

describe.skipIf(process.platform !== "linux")("the graphics card", { timeout: 40_000 }, () => {
  let fake: FakeFooocus;
  let running: ChildProcess[];
  let cards: Card[];
  const run = (...args: string[]) => {
    const child = spawn("python3", args, { cwd: fake.app, env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: path.join(fake.root, "scripts/fooocus/python"), OGA_CARD: path.join(fake.app, ".service/card") } as unknown as NodeJS.ProcessEnv });
    running.push(child);
    return child;
  };
  const serve = async () => {
    const child = run("-I", "-B", fake.tool, "serve", fake.socket);
    await vi.waitFor(() => expect(existsSync(fake.socket)).toBe(true), { timeout: 5000 });
    return child;
  };
  const studio = (socket: string | null = fake.socket) => {
    const card = new Card({ socket, tool: fake.tool });
    cards.push(card);
    return card;
  };
  const fooocus = () => {
    mkdirSync(path.join(fake.app, ".service"), { recursive: true });
    chmodSync(path.join(fake.app, ".service"), 0o755); // as an earlier version left it
    execFileSync("python3", ["-I", "-B", "-c", `import sys; sys.path.insert(0, ${JSON.stringify(path.dirname(fake.tool))}); import manager; manager.card_locks()`]);
    mkdirSync(path.join(fake.app, "modules"), { recursive: true });
    writeFileSync(path.join(fake.app, "modules/async_worker.py"), WORKER);
    writeFileSync(path.join(fake.app, "main.py"), MAIN);
    writeFileSync(path.join(fake.app, "modules/default_pipeline.py"), PIPELINE);
    writeFileSync(path.join(fake.app, "torch.py"), "class cuda:\n  is_available = staticmethod(lambda: True)\n  mem_get_info = staticmethod(lambda *_: (20_000_000_000, 24_000_000_000))\n  memory_reserved = staticmethod(lambda *_: 0)\n"); // the same answer on every computer
    const child = run("main.py");
    let said = "";
    child.stdout!.on("data", (text) => (said += text));
    child.stderr!.on("data", (text) => (said += text));
    return { child, make: (name: string) => child.stdin!.write(`${name}\n`), said: () => said, until: (text: string) => vi.waitFor(() => expect(said).toContain(text), { timeout: 10_000, interval: 20 }) };
  };
  const slow = () => path.join(fake.app, "slow");

  beforeEach(() => {
    fake = new FakeFooocus(7000);
    running = [];
    cards = [];
  });
  afterEach(async () => {
    for (const card of cards) card.close();
    for (const child of running) child.kill("SIGKILL");
    await fake.dispose();
  });

  it.each(["through the socket", "directly"])("is used by one of them at a time, %s", async (way) => {
    await serve();
    const card = studio(way === "directly" ? null : fake.socket);
    expect(await card.take("picture")).toBe(true);
    expect(await card.take("video")).toBe(true); // the studio's own parts see each other
    const program = fooocus();
    await program.until("the studio is using it"); // it loads models at its start, which has to wait too
    const before = program.said();
    expect(before).not.toContain("loading");
    program.make("one");
    card.leave("picture");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(program.said()).toBe(before);
    writeFileSync(slow(), "");
    card.leave("video");
    await program.until("begin one");

    const said: string[] = [];
    let taken = false;
    const waiting = card.take("training", (message) => said.push(message)).then((answer) => (taken = answer));
    await vi.waitFor(() => expect(said).toEqual([expect.stringContaining("Fooocus is using it")]), { timeout: 5000 });
    program.make("two");
    expect(taken).toBe(false);
    execFileSync("rm", [slow()]);
    await waiting;
    expect(taken).toBe(true); // before the second picture, although Fooocus had that ready
    expect(program.said()).toBe(`${before}loading\nbegin one\nend one\n`);
    card.leave("training");
    await program.until("end two");
  });

  it("is free again when either of them crashes", async () => {
    const manager = await serve();
    const program = fooocus();
    writeFileSync(slow(), "");
    program.make("one");
    await program.until("begin one");
    program.child.kill("SIGKILL");
    const card = studio();
    expect(await card.take("picture")).toBe(true);

    const second = fooocus();
    second.make("two");
    await second.until("the studio is using it");
    const before = second.said();
    execFileSync("rm", [slow()]);
    manager.kill("SIGKILL"); // as in an update, while the studio goes on
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(second.said()).toBe(before); // not for a moment was it free
    execFileSync("rm", [fake.socket]);
    await serve();
    expect(await card.take("video")).toBe(true);
    expect(second.said()).toBe(before);
    card.close();
    await second.until("end two");
  });

  it.each(["through the socket", "directly"])("is asked for until somebody gives up, and a late answer changes nothing, %s", async (way) => {
    await serve();
    const program = fooocus();
    writeFileSync(slow(), "");
    program.make("one");
    await program.until("begin one");
    const card = studio(way === "directly" ? null : fake.socket);
    const first = card.take("first");
    await new Promise((resolve) => setTimeout(resolve, 300));
    card.leave("first");
    expect(await card.take("second")).toBe(false); // it came in the moment of giving up, and has to ask again
    expect(await first).toBe(false);
    const again = card.take("second");
    execFileSync("rm", [slow()]);
    expect(await again).toBe(true);
    card.leave("first");
    program.make("two");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(program.said()).not.toContain("begin two");
    card.leave("second");
    await program.until("end two");
    expect(statSync(path.join(fake.app, ".service")).mode & 0o077).toBe(0);
  });

  it("lets one caller give up while another goes on waiting", async () => {
    await serve();
    const program = fooocus();
    writeFileSync(slow(), "");
    program.make("one");
    await program.until("begin one");
    const card = studio();
    const video = card.take("video");
    const picture = card.take("picture");
    await new Promise((resolve) => setTimeout(resolve, 200));
    card.leave("video");
    expect(await video).toBe(false); // at once, although Fooocus is still busy
    execFileSync("rm", [slow()]);
    expect(await picture).toBe(true);
    card.close();
    expect(await card.take("video")).toBe(false);
  });

  it("isn't taken for free when the manager ends while somebody waits, or can't lend it", async () => {
    const manager = await serve();
    const program = fooocus();
    writeFileSync(slow(), "");
    program.make("one");
    await program.until("begin one");
    const card = studio();
    const waiting = card.take("picture");
    await new Promise((resolve) => setTimeout(resolve, 300));
    manager.kill("SIGKILL");
    expect(await waiting).toBe(false);
    expect(await card.take("picture")).toBe(false); // the next one isn't there yet
    execFileSync("rm", [fake.socket, slow()]);
    await program.until("end one");

    const tool = readFileSync(fake.tool, "utf8");
    writeFileSync(fake.tool, tool.replace("[sys.executable, \"-I\", \"-c\", HOLD", "[\"/nothing\", \"-I\", \"-c\", HOLD"));
    const broken = await serve();
    expect(await studio().take("picture")).toBe(false);
    broken.kill("SIGKILL");
    execFileSync("rm", [fake.socket]);
    writeFileSync(fake.tool, tool);
    await serve();
    expect(await card.take("picture")).toBe(true);
  });

  it("is also lent when the manager only starts while it is in use", async () => {
    const card = studio();
    expect(await card.take("training")).toBe(true); // nobody was there to ask
    await serve();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const program = fooocus();
    program.make("one");
    await program.until("the studio is using it");
    expect(program.said()).not.toContain("loading");
    card.leave("training");
    await program.until("end one");
  });

  it("is never in the way where there is no Fooocus, or an older one", async () => {
    expect(await studio(path.join(fake.root, "nobody.sock")).take("picture")).toBe(true);
    expect(await new Card({ socket: null, tool: path.join(fake.root, "nothing.py") }).take("picture")).toBe(true);
    writeFileSync(fake.tool, readFileSync(fake.tool, "utf8").replace('("POST", "card")', '("POST", "unknown")'));
    await serve();
    expect(await studio().take("picture")).toBe(true);
  });
});
