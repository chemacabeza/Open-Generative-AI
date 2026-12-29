import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readRam, sizeOf, toStart, toStop, watchRam } from "../../src/lib/server/local/ram";

let root: string;
const file = (name: string, text: string) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), text); };
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  root = mkdtempSync(path.join(tmpdir(), "azulejo-ram-"));
  file("proc/meminfo", "MemTotal:       64000000 kB\nMemFree:        1000 kB\nMemAvailable:   40000000 kB\n");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
const ended = (child: ReturnType<typeof spawn>) => new Promise((resolve) => child.once("exit", (_code, signal) => resolve(signal)));

it("knows what is free, in the computer and in a container with a limit", () => {
  expect(readRam(root)).toEqual({ available: 40_000_000 * 1024, total: 64_000_000 * 1024 });
  file("sys/fs/cgroup/memory.max", "max\n");
  file("sys/fs/cgroup/memory.current", "5000000000\n");
  expect(readRam(root)!.total).toBe(64_000_000 * 1024);
  file("sys/fs/cgroup/memory.max", "16000000000\n");
  file("sys/fs/cgroup/memory.stat", "anon 1\ninactive_file 1000000000\n");
  expect(readRam(root)).toEqual({ available: 12e9, total: 16e9 });
  expect(readRam(path.join(root, "nowhere"))).toBeNull(); // a Mac
});

it("counts what the graphics driver holds only once", () => {
  file("proc/7/status", "Name:\tsd-server\nVmRSS:\t108498088 kB\nRssAnon:\t92 kB\nRssFile:\t54248916 kB\nRssShmem:\t54249080 kB\n");
  expect(sizeOf(7, root)).toBe((92 + 54_249_080) * 1024);
  expect(sizeOf(8, root)).toBe(0);
});

it("asks less of a small computer", () => {
  expect([toStart({ available: 0, total: 64e9 }), toStop({ available: 0, total: 64e9 })]).toEqual([6e9, 3e9]);
  expect([toStart({ available: 0, total: 8e9 }), toStop({ available: 0, total: 8e9 })]).toEqual([2e9, 1e9]);
});

it("stops a program that uses too much, or when the computer has little left, and leaves others alone", async () => {
  const plenty = () => ({ available: 40e9, total: 64e9 });
  const greedy = spawn("sleep", ["20"]), last = spawn("sleep", ["20"]), modest = spawn("sleep", ["0.8"]);
  watchRam(greedy, plenty, 12e9, () => 13e9);
  watchRam(last, () => ({ available: 2.9e9, total: 64e9 }));
  watchRam(modest, plenty, 12e9, () => 11e9);
  expect(await Promise.all([greedy, last, modest].map(ended))).toEqual(["SIGKILL", "SIGKILL", null]);
});
