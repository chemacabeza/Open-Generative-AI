import Database from "better-sqlite3";
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createSocket } from "node:net";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backUp, migrate } from "../../desktop/migrate";
import { resolveProfile } from "../../desktop/profile";
import { checkAddress, fingerprint, Remote } from "../../desktop/remote";
import { missingDrive, moveStorage, prepareStorage, STORAGE_FOLDERS } from "../../desktop/storage";
import { openWeb } from "../../desktop/web";
import { DEFAULT_LOCAL_SETTINGS } from "../../src/lib/models";
import { nameFile, spawnBound, studioFolders } from "../../src/lib/server/platform";
import { LocalEngine } from "../../src/lib/server/local/engine";
import { FileHashes } from "../../src/lib/server/local/hashes";
import { LocalAi } from "../../src/lib/server/local/localAi";
import { LoraLibrary } from "../../src/lib/server/local/loras";
import { graphicsBusy, macOptions, macProfile, macSize, usedMemory } from "../../src/lib/server/local/mac";
import { ModelRegistry } from "../../src/lib/server/local/registry";
import { LAUNCH_HEADER } from "../../src/lib/server/localOnly";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { makeLibrary } from "../support/fixtureLibrary";

const GB = 1024 ** 3;
const ROOT = path.resolve(import.meta.dirname, "../..");
let root: string;
beforeEach(() => (root = mkdtempSync(path.join(tmpdir(), "azulejo mac "))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const wait = async (until: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; !until(); await new Promise((resolve) => setTimeout(resolve, 25))) if (Date.now() > end) throw new Error("it never happened");
};

describe("folders on a Mac", () => {
  const env = { NODE_ENV: "test" } as NodeJS.ProcessEnv;
  it("are in the home folder, and never the Ubuntu ones", () => {
    expect(studioFolders(env, "darwin", "/Users/me")).toEqual({ models: "/Users/me/Open-Generative-AI/Models", loras: "/Users/me/Open-Generative-AI/LoRAs", photos: "/Users/me/Open-Generative-AI/Google-Photos", training: "/Users/me/Open-Generative-AI/Training" });
    expect(studioFolders({ ...env, AZULEJO_STORAGE: "/Volumes/My SSD/A" }, "darwin", "/Users/me").models).toBe("/Volumes/My SSD/A/Models");
    expect(Object.values(resolveProfile(env, "/Users/me", "darwin")).every((each) => each.startsWith("/Users/me/Library/"))).toBe(true);
  });
  it("are in the home folder on Ubuntu too", () => {
    expect(studioFolders(env, "linux", "/home/me")).toEqual({ models: "/home/me/Open-Generative-AI/Models", loras: "/home/me/Open-Generative-AI/LoRAs", photos: "/home/me/Open-Generative-AI/Google-Photos", training: "/home/me/Open-Generative-AI/LoRA-Training" });
    expect(resolveProfile(env, "/home/me", "linux").data).toBe("/home/me/.local/share/open-generative-ai");
  });
});

describe("storage folder", () => {
  it("is created, and holds the pictures that were in the library", () => {
    const data = path.join(root, "Library");
    const storage = path.join(root, "Open-Generative-AI");
    mkdirSync(path.join(data, "images"), { recursive: true });
    writeFileSync(path.join(data, "images/a.png"), "picture");
    prepareStorage(storage, data);
    prepareStorage(storage, data);
    for (const name of STORAGE_FOLDERS) expect(statSync(path.join(storage, name)).isDirectory()).toBe(true);
    expect(lstatSync(path.join(data, "images")).isSymbolicLink()).toBe(true);
    expect(readFileSync(path.join(storage, "Images/a.png"), "utf8")).toBe("picture");
    const next = path.join(root, "My SSD/Open-Generative-AI");
    moveStorage(storage, next, data);
    expect(readFileSync(path.join(data, "images/a.png"), "utf8")).toBe("picture");
    expect(readFileSync(path.join(next, "Images/a.png"), "utf8")).toBe("picture");
    expect(existsSync(path.join(storage, "Images/a.png"))).toBe(true); // the old folder stays complete
    expect(() => moveStorage(next, path.join(next, "inside"), data)).toThrow(/outside/);
  });
  it("is never replaced when its drive is away", () => {
    expect(missingDrive("/Volumes/No Such Drive/Open-Generative-AI")).toBe("/Volumes/No Such Drive");
    expect(() => prepareStorage("/Volumes/No Such Drive/Open-Generative-AI", path.join(root, "Library"))).toThrow(/isn't connected/);
  });
});

describe("memory of a Mac", () => {
  it("chooses a profile by itself, or the one that was set", () => {
    expect([8, 16, 24, 32].map((each) => macProfile(each * GB, undefined).id)).toEqual(["8", "16", "24", "24"]);
    expect(macProfile(16 * GB, "8").id).toBe("8");
    expect(macProfile(16 * GB, "nonsense").id).toBe("16");
  });
  it("paints SDXL smaller and with smaller weights on 8 GB only", () => {
    const small = macProfile(8 * GB, undefined);
    const large = macProfile(16 * GB, undefined);
    expect(macSize(small, "sdxl", [1024, 1024])).toEqual([768, 768]);
    for (const size of [[896, 1152], [832, 1216], [1344, 768]] as const) for (const side of macSize(small, "sdxl", size)) expect(side % 64).toBe(0);
    expect(macSize(small, "sd1", [512, 768])).toEqual([512, 768]);
    expect(macSize(large, "sdxl", [896, 1152])).toEqual([896, 1152]);
    expect(macOptions(small, "sdxl", "MTL0")).toEqual(expect.arrayContaining(["--max-vram", "4", "--params-backend", "disk", "--vae-tiling", "--type", "q8_0"]));
    expect(macOptions(small, "sd1", "MTL0")).not.toContain("--type");
    expect(macOptions(large, "sdxl", "MTL0")).not.toContain("--type");
    expect(macOptions(small, "sdxl", "CPU")).not.toContain("--max-vram");
  });
  it("reads what macOS reports", () => {
    const text = `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               10000.\nPages active:                            200000.\nPages inactive:                          100000.\nPages speculative:                         5000.\n`;
    expect(usedMemory(text, 8 * GB)).toBe(8 * GB - 115000 * 16384);
    expect(usedMemory("something else", 8 * GB)).toBeNull();
    expect(graphicsBusy(`"PerformanceStatistics" = {"Tiler Utilization %"=3,"Device Utilization %"=42}`)).toBe(42);
  });
});

describe("the engine on a Mac", () => {
  const start = (memory: number, device = "MTL0\\tApple M1\\nBLAS\\tAccelerate\\nCPU\\tApple M1") => {
    const folder = fakeEngine(path.join(root, "engine"));
    const program = path.join(folder, "sd-cli");
    writeFileSync(program, readFileSync(program, "utf8").replace("CPU\\tTest CPU", device).replace('cp \'', 'node -e "" ; cp \''));
    const registry = new ModelRegistry(path.join(root, "models"));
    const hashes = new FileHashes(registry.folder);
    const engine = new LocalEngine(folder, registry, hashes, new LoraLibrary(registry.folder, hashes), undefined, macProfile(memory, undefined));
    const model = registry.add(fakeCheckpoint(path.join(root, "xl.safetensors"), TENSORS.sdxl)).id;
    return { engine, model, calls: () => readFileSync(path.join(folder, "calls"), "utf8") };
  };
  const input = (model: string) => ({ mode: "local" as const, model, prompt: "a door", aspectRatio: "1:1", settings: DEFAULT_LOCAL_SETTINGS });

  it("uses Metal, never the helper library, with the profile's options", async () => {
    const { engine, model, calls } = start(16 * GB);
    expect((await engine.automaticDevice()).id).toBe("MTL0");
    expect((await engine.listDevices()).map(({ id }) => id)).toEqual(["MTL0", "CPU"]);
    const { providerJobId, device } = await engine.submit("x", input(model));
    expect(device).toBe("Apple M1");
    await wait(() => existsSync(path.join(root, "engine/calls")));
    expect(calls()).toContain("--backend|MTL0|--max-vram|9|--params-backend|disk|--attn-type|flash|--vae-tiling|");
    expect(calls()).toContain("-W|1024|-H|1024|");
    for (let result = await engine.check(providerJobId); result.state !== "completed"; result = await engine.check(providerJobId)) {
      expect(result.state).not.toBe("failed");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    engine.close();
  });
  it("stays small on 8 GB, falls back to the processor, and refuses what can't fit", async () => {
    const { engine, model, calls } = start(8 * GB, "CPU\\tApple M1");
    await engine.submit("x", input(model));
    await wait(() => existsSync(path.join(root, "engine/calls")));
    expect(calls()).toContain("--backend|CPU|--vae-tiling|--type|q8_0|");
    expect(calls()).toContain("-W|768|-H|768|");
    engine.close();
    (engine.mac as { largest: number }).largest = 10;
    await expect(engine.submit("y", input(model))).rejects.toThrow(/too much for this Mac/);
    engine.off = "Demo Mode is on.";
    await expect(engine.submit("z", input(model))).rejects.toThrow("Demo Mode is on.");
  });
});

describe("new LoRAs", () => {
  it("go to the storage folder on a Mac, and nowhere else than before on Ubuntu", async () => {
    const make = (oneStorage: boolean) => new LocalAi(path.join(root, String(oneStorage)), fakeEngine(path.join(root, "engine")), { home: root, loraFolder: path.join(root, "LoRAs"), oneStorage });
    const [mac, ubuntu] = [make(true), make(false)];
    expect((await mac.view()).downloadFolder.path).toBe(path.join(root, "LoRAs"));
    expect((await ubuntu.view()).downloadFolder.path).toBe(path.join(root, "false/models"));
    await Promise.all([mac.close(), ubuntu.close()]);
  });
});

describe("programs that belong to the app", () => {
  it("end with it on a Mac too, even after a crash", async () => {
    const script = path.join(root, "parent.mts");
    writeFileSync(script, `import { spawnBound } from ${JSON.stringify(path.join(ROOT, "src/lib/server/platform.ts"))};\nconst child = spawnBound("KILL", "/bin/sleep", ["60"], { stdio: "ignore" }, "darwin");\nconsole.log(child.pid);\nsetInterval(() => undefined, 1000);\n`);
    const bundle = path.join(root, "parent.cjs");
    execFileSync(path.join(ROOT, "node_modules/.bin/esbuild"), [script, "--bundle", "--platform=node", `--outfile=${bundle}`, "--log-level=error"]);
    const parent = spawn(process.execPath, [bundle], { stdio: ["ignore", "pipe", "inherit"] });
    const pid = Number(await new Promise<string>((resolve) => parent.stdout.once("data", (chunk: Buffer) => resolve(chunk.toString()))));
    const alive = () => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };
    expect(alive()).toBe(true);
    parent.kill("SIGKILL");
    await wait(() => !alive());
  });
  it("can be stopped directly, and report their end", async () => {
    const child = spawnBound("KILL", "/bin/sleep", ["60"], { stdio: "ignore" }, "darwin");
    const ended = new Promise((resolve) => child.once("exit", (_code, signal) => resolve(signal)));
    child.kill("SIGKILL");
    expect(await ended).toBe("SIGKILL");
  });
  it("never replace a file", () => {
    writeFileSync(path.join(root, "a"), "new");
    writeFileSync(path.join(root, "b"), "old");
    expect(() => nameFile(path.join(root, "a"), path.join(root, "b"))).toThrow(/EEXIST/);
    expect(readFileSync(path.join(root, "b"), "utf8")).toBe("old");
  });
});

/** A studio that only writes down what it is asked. */
async function fakeStudio() {
  const seen: { url: string; headers: Record<string, unknown>; body: string }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    seen.push({ url: request.url!, headers: request.headers, body });
    const answer = request.url === "/api/local/gpu" ? { name: "NVIDIA GeForce RTX 4090" } : request.url === "/api/local" ? { models: [1, 2], loras: [1] } : { total: 0 };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, seen, port: (server.address() as { port: number }).port };
}
const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((each) => each()));
const closeLater = (server: Server) => closing.push(() => (server.close(), server.closeAllConnections()));

describe("the address for browsers", () => {
  it("passes pages on with the secret, and refuses other sites and the app's own powers", async () => {
    const studio = await fakeStudio();
    closeLater(studio.server);
    let target: { port: number; secret: string | null } | null = { port: studio.port, secret: "s3cret" };
    const web = await openWeb(0, () => target);
    closeLater(web);
    const { port } = web.address() as { port: number };
    const at = `http://localhost:${port}`;
    const answer = await fetch(`${at}/lora-mixer?x=1`, { method: "POST", body: "hello", headers: { origin: at, "x-azulejo-picked": "1", [LAUNCH_HEADER]: "guess" } });
    expect(answer.status).toBe(200);
    expect(studio.seen[0]).toMatchObject({ url: "/lora-mixer?x=1", body: "hello", headers: { [LAUNCH_HEADER]: "s3cret", "x-azulejo-browser": "1" } });
    expect(studio.seen[0].headers).not.toHaveProperty("x-azulejo-picked");
    expect((await fetch(`${at}/api/jobs`, { headers: { origin: "https://example.com" } })).status).toBe(403);
    expect((await fetch(`${at}/desktop/execution`)).status).toBe(404);
    expect((await promisify(execFile)("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", "Host: evil.example", `${at}/`])).stdout).toBe("403");
    expect(studio.seen).toHaveLength(1);
    target = null;
    expect((await fetch(`${at}/`)).status).toBe(503);
  });
});

describe("a remote computer", () => {
  it("is only named in ways that ssh can't take for options", () => {
    expect(checkAddress({ host: "ubuntu.local", user: "me" })).toEqual({ host: "ubuntu.local", user: "me", port: 22, studio: 4321 });
    for (const bad of [{ host: "-oProxyCommand=x", user: "me" }, { host: "a b", user: "me" }, { host: "a", user: "-x" }, { host: "a", user: "me;ls" }, { host: "a", user: "me", port: 0 }, {}, null]) expect(() => checkAddress(bad)).toThrow();
  });

  const SSHD = "/usr/sbin/sshd";
  it.skipIf(!existsSync(SSHD))("is reached through a real SSH tunnel, only after its fingerprint was confirmed", async () => {
    const studio = await fakeStudio();
    closeLater(studio.server);
    const place = path.join(root, "server");
    mkdirSync(place, { mode: 0o700 });
    const free = await new Promise<number>((resolve) => {
      const socket = createSocket();
      socket.listen(0, "127.0.0.1", () => {
        const { port } = socket.address() as { port: number };
        socket.close(() => resolve(port));
      });
    });
    // sshd's own settings can't have spaces in some paths, so its files have a folder without any.
    const plain = mkdtempSync(path.join(tmpdir(), "azulejo-sshd-"));
    closing.push(() => rmSync(plain, { recursive: true, force: true }));
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", path.join(plain, "host")]);
    writeFileSync(path.join(plain, "allowed"), "", { mode: 0o600 });
    writeFileSync(path.join(plain, "config"), `Port ${free}\nListenAddress 127.0.0.1\nHostKey ${plain}/host\nAuthorizedKeysFile ${plain}/allowed\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nStrictModes no\nPidFile none\n`);
    const serve = (): ChildProcess => {
      const child = spawn(SSHD, ["-D", "-e", "-f", path.join(plain, "config")], { stdio: "ignore" });
      closing.push(() => child.kill());
      return child;
    };
    serve();
    const remote = new Remote(path.join(root, "Application Support", "Remote"));
    closing.push(() => remote.disconnect());
    expect(remote.mode).toBe("local");
    expect(() => remote.choose("remote")).toThrow(/Set up/);
    await remote.setAddress({ host: "127.0.0.1", user: userInfo().username, port: free, studio: studio.port });
    let shown = "";
    for (let tries = 0; !shown && tries < 20; tries++) shown = await remote.look().catch(() => "");
    expect(shown).toBe(fingerprint(readFileSync(path.join(plain, "host.pub"), "utf8")));
    expect(() => remote.trust("SHA256:something")).toThrow();
    remote.trust(shown);
    await expect(remote.test()).rejects.toThrow(/doesn't know this Mac's key/);
    const line = remote.view().authorize!;
    expect(line).toContain(`permitopen="127.0.0.1:${studio.port}"`);
    writeFileSync(path.join(plain, "allowed"), `${line}\n`, { mode: 0o600 });
    expect(await remote.test()).toBe("Connected to NVIDIA GeForce RTX 4090, with 2 models and 1 LoRAs.");
    expect(remote.reachable).toBeNull(); // a test in Local Mode hangs up again
    remote.choose("remote");
    await wait(() => remote.reachable !== null);
    expect((await fetch(`http://127.0.0.1:${remote.reachable}/api/jobs`)).status).toBe(200);
    // The key opens nothing else: no commands, and no other port.
    const key = path.join(root, "Application Support", "Remote", "key");
    expect(statSync(key).mode & 0o077).toBe(0);
    expect(() => execFileSync("ssh", ["-F", "/dev/null", "-i", key, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-p", String(free), "127.0.0.1", "id"], { stdio: "pipe" })).toThrow();
    // It is remembered, and an impostor with another key is refused.
    remote.disconnect();
    const again = new Remote(path.join(root, "Application Support", "Remote"));
    closing.push(() => again.disconnect());
    expect(again.mode).toBe("remote");
    const file = path.join(root, "Application Support", "Remote", "mode.json");
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", path.join(plain, "other")]);
    writeFileSync(file, readFileSync(file, "utf8").replace(/ssh-ed25519 [^"]+/, readFileSync(path.join(plain, "other.pub"), "utf8").split(" ").slice(0, 2).join(" ")));
    const fooled = new Remote(path.join(root, "Application Support", "Remote"));
    closing.push(() => fooled.disconnect());
    await expect(fooled.test()).rejects.toThrow(/fingerprint is different/);
    fooled.forget();
    expect(existsSync(key)).toBe(false);
    expect(fooled.mode).toBe("local");
  }, 60_000);
});

describe("moving from Ubuntu", () => {
  const tool = path.join(ROOT, "migration/azulejo-migrate.py");
  const export_ = (storage: string, to: string, ...options: string[]) => execFileSync("python3", ["-I", tool, "export", "--storage", storage, "--to", to, ...options], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  function ubuntu() {
    const storage = path.join(root, "Shared drive/Open-Generative-AI");
    const data = path.join(storage, "Docker/data");
    mkdirSync(path.join(storage, "Models/a"), { recursive: true });
    mkdirSync(path.join(storage, "Docker/downloads"), { recursive: true });
    mkdirSync(path.join(storage, "LoRAs/Previews/one"), { recursive: true });
    writeFileSync(path.join(storage, "LoRAs/Previews/one/1.webp"), "preview");
    writeFileSync(path.join(storage, "LoRAs/ana.safetensors"), "ana's weights");
    writeFileSync(path.join(storage, "LoRAs/ana.json"), "{}");
    writeFileSync(path.join(storage, "LoRAs/eva.safetensors"), "eva's weights");
    writeFileSync(path.join(storage, "Models/a/xl.safetensors"), "a model");
    writeFileSync(path.join(storage, "Docker/downloads/lora-prefs.json"), `{"favorites":[]}`);
    const { db, ids } = makeLibrary(data, 2);
    db.prepare("UPDATE jobs SET provenance = ?").run(JSON.stringify({ file: `${storage}/Models/a/xl.safetensors` }));
    db.close();
    cpSync(path.join(data, "images"), path.join(storage, "Docker/images"), { recursive: true });
    return { storage, ids };
  }

  it("brings what was chosen, checked and without paths of the other computer, once", async () => {
    const { storage, ids } = ubuntu();
    const drive = path.join(root, "My SSD");
    mkdirSync(drive);
    const before = readdirSync(storage, { recursive: true }).filter((each) => !/-(wal|shm)$/.test(String(each))).sort();
    export_(storage, drive, "--history", "--previews", "--lora", "ana", "--model", "xl");
    expect(readdirSync(storage, { recursive: true }).filter((each) => !/-(wal|shm)$/.test(String(each))).sort()).toEqual(before);
    const made = path.join(drive, "Azulejo-Migration");
    for (const file of ["manifest.json", "library/azulejo.db"]) expect(readFileSync(path.join(made, file)).includes("Shared drive")).toBe(false);
    expect(existsSync(path.join(made, "files/LoRAs/eva.safetensors"))).toBe(false);

    const mac = path.join(root, "Open-Generative-AI");
    const data = path.join(root, "Library");
    prepareStorage(mac, data);
    writeFileSync(path.join(mac, "Models/same under another name.safetensors"), "a model");
    const result = await migrate(drive, mac, data);
    expect(result).toMatchObject({ entries: 2, conflicts: [], present: 1, copied: 3, note: null });
    expect(sha(path.join(mac, "LoRAs/ana.safetensors"))).toBe(sha(path.join(storage, "LoRAs/ana.safetensors")));
    expect(existsSync(path.join(mac, "Models/a/xl.safetensors"))).toBe(false); // it was here already
    expect(readdirSync(path.join(mac, "Images"))).toHaveLength(2);
    expect(lstatSync(path.join(data, "images")).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(data, "models/lora-prefs.json"))).toBe(true);
    const db = new Database(path.join(data, "azulejo.db"), { readonly: true });
    expect(db.prepare("SELECT count(*) AS n FROM jobs WHERE provenance LIKE ?").get(`%${mac}/Models/%`)).toEqual({ n: ids.length });
    db.close();
    // A second time adds nothing, and keeps the history that is here.
    expect(await migrate(made, mac, data)).toMatchObject({ copied: 0, present: 4, entries: null, note: expect.stringMatching(/history of its own/) });
    const backup = await backUp(data, path.join(mac, "Backups"));
    expect(existsSync(path.join(backup, "azulejo.db"))).toBe(true);
  }, 30_000);

  it("stops at a damaged file, continues later, and replaces nothing", async () => {
    const { storage } = ubuntu();
    const drive = path.join(root, "ssd");
    mkdirSync(drive);
    export_(storage, drive, "--all-loras");
    const eva = path.join(drive, "Azulejo-Migration/files/LoRAs/eva.safetensors");
    const right = readFileSync(eva);
    chmodSync(eva, 0o600);
    writeFileSync(eva, "eva's w3ights");
    const mac = path.join(root, "mac");
    prepareStorage(mac, path.join(root, "Library"));
    await expect(migrate(drive, mac, path.join(root, "Library"))).rejects.toThrow(/damaged/);
    expect(readdirSync(path.join(mac, "LoRAs")).filter((name) => name.startsWith("eva"))).toEqual([]);
    writeFileSync(eva, right);
    writeFileSync(path.join(mac, "LoRAs/eva.safetensors"), "my own file");
    expect(await migrate(drive, mac, path.join(root, "Library"))).toMatchObject({ conflicts: ["LoRAs/eva.safetensors"], entries: null });
    expect(readFileSync(path.join(mac, "LoRAs/eva.safetensors"), "utf8")).toBe("my own file");
  }, 30_000);

  it("refuses unclear names, and lists that point elsewhere", async () => {
    const { storage } = ubuntu();
    expect(() => export_(storage, root, "--lora", "a")).toThrow(/More than one/);
    expect(() => export_(storage, root)).toThrow(/Nothing was chosen/);
    const bad = path.join(root, "bad");
    mkdirSync(bad);
    for (const name of ["../../etc/x", "Models/../../x", "/etc/passwd", "Other/x"]) {
      writeFileSync(path.join(bad, "manifest.json"), JSON.stringify({ format: 1, files: [{ path: name, size: 1, sha256: "0".repeat(64) }], settings: [], library: null }));
      await expect(migrate(bad, root, path.join(root, "Library"))).rejects.toThrow(/can read/);
    }
  }, 30_000);
});
