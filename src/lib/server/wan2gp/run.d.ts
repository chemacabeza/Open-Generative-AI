import type { ChildProcess } from "node:child_process";
export interface Install { dir: string; python: string; wgpPath: string; defaultsDir: string; ckptsDir: string }
export interface Progress { status: string; progress?: number; step?: number; totalSteps?: number; downloadedBytes?: number; message?: string }
export function defaultPythonPath(dir: string, platform?: string): string;
export function resolveInstall(from?: { dir?: string; python?: string }, platform?: string): Install | null;
export function checkInstall(install: Install | null): { ok: boolean; error?: string };
export function localModelStatus(install: Install, modelTypes: string[]): Map<string, string>;
export function killTree(child: ChildProcess | null): void;
export function runGeneration(options: { install: Install; settings: object; runDir: string; onProgress?: (event: Progress) => void }): { child: ChildProcess; done: Promise<string> };
export function dryRun(options: { install: Install; settings: object; runDir: string }): Promise<{ ok: boolean; message: string }>;
