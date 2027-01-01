import type { Progress } from "./run";
export interface McpClient {
  endpoint: string;
  probe(): Promise<{ server: string; version: string }>;
  modelAvailability(modelType: string): Promise<string>;
  uploadImage(file: { name: string; bytes: Buffer; mime?: string }, options?: { signal?: AbortSignal }): Promise<string>;
  download(mediaId: string, options?: { signal?: AbortSignal }): Promise<{ filename?: string; bytes: Buffer }>;
  generate(settings: object, options?: { onProgress?: (event: Progress) => void; onJobId?: (id: string) => void; signal?: AbortSignal }): Promise<{ media_id: string; media_type?: string; filename?: string }>;
  /** Resolves when the job has ended, or when `over` says that it was long enough. */
  cancel(jobId: string | null, options?: { over?: () => boolean }): Promise<void>;
}
export function normalizeMcpUrl(url: string): string;
export function toProgressEvent(event: unknown): Progress | null;
export function createMcpClient(url: string, options?: { fetchImpl?: unknown }): McpClient;
