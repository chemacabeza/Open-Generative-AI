import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
tasks = o.Tasks([], sys.argv[2])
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
    mkdirSync(path.join(fake.app, ".service/card"), { recursive: true });
    for (const name of ["card", "turn"]) writeFileSync(path.join(fake.app, ".service/card", name), "");
    mkdirSync(path.join(fake.app, "modules"), { recursive: true });
    writeFileSync(path.join(fake.app, "modules/async_worker.py"), WORKER);
    writeFileSync(path.join(fake.app, "main.py"), MAIN);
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
    const program = fooocus();
    expect(await card.take("picture")).toBe(true);
    expect(await card.take("video")).toBe(true); // the studio's own parts see each other
    program.make("one");
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(program.said()).toBe("");
    card.leave("picture");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(program.said()).toBe("");
    writeFileSync(slow(), "");
    card.leave("video");
    await program.until("begin one");

    const said: string[] = [];
    let taken = false;
    const waiting = card.take("training", (message) => said.push(message)).then((answer) => (taken = answer));
    await vi.waitFor(() => expect(said).toEqual([expect.stringContaining("Fooocus is making a picture")]), { timeout: 5000 });
    program.make("two");
    expect(taken).toBe(false);
    execFileSync("rm", [slow()]);
    await waiting;
    expect(taken).toBe(true); // before the second picture, although Fooocus had that ready
    expect(program.said()).toBe("begin one\nend one\n");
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
    manager.kill("SIGKILL"); // as in an update, while the studio goes on: it asks the new one again
    execFileSync("rm", [fake.socket]);
    await serve();
    await new Promise((resolve) => setTimeout(resolve, 1800));
    execFileSync("rm", [slow()]);
    second.make("two");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(second.said()).toBe("");
    card.close();
    await second.until("end two");
  });

  it("is never in the way where there is no Fooocus, or an older one", async () => {
    expect(await studio(path.join(fake.root, "nobody.sock")).take("picture")).toBe(true);
    expect(await new Card({ socket: null, tool: path.join(fake.root, "nothing.py") }).take("picture")).toBe(true);
    writeFileSync(fake.tool, readFileSync(fake.tool, "utf8").replace('("POST", "card")', '("POST", "unknown")'));
    await serve();
    expect(await studio().take("picture")).toBe(true);
  });
});
