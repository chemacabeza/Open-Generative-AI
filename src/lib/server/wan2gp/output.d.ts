import type { Progress } from "./run";
export function createProgressParser(): (chunk: string) => Progress[];
export function findSavedPath(output: string): string | null;
export function summarizeRun(run: { exitCode: number | null; signal: string | null; output: string }): { ok: boolean; savedPath?: string | null; error?: string };
export function tailLines(output: string, count?: number): string;
