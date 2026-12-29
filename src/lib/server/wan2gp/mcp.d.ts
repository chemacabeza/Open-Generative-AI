import type { Progress } from "./run";
export interface McpClient {
  endpoint: string;
  probe(): Promise<{ server: string; version: string }>;
  modelAvailability(modelType: string): Promise<string>;
  uploadImage(file: { name: string; bytes: Buffer; mime?: string }): Promise<string>;
  download(mediaId: string): Promise<{ filename?: string; bytes: Buffer }>;
  generate(settings: object, options?: { onProgress?: (event: Progress) => void; onJobId?: (id: string) => void; signal?: AbortSignal }): Promise<{ media_id: string; media_type?: string; filename?: string }>;
  cancel(jobId: string | null): Promise<void>;
}
export function normalizeMcpUrl(url: string): string;
export function toProgressEvent(event: unknown): Progress | null;
export function createMcpClient(url: string, options?: { fetchImpl?: unknown }): McpClient;
