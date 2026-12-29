/** Main process or trusted Node backend only. All paths originate there. */
export type Identity = Readonly<{
  repository: string;
  file: string;
  bytes: number;
  sha256: string;
}>;
export type Model = Identity & { readonly revision: string };
export const SDXL: Identity;
export const suggestedFolder: string;
export function supports(item: Model): boolean;
export interface Job {
  readonly model: Model;
  readonly folder: string;
  readonly source?: string | null;
}
export interface Progress {
  phase: 'checking' | 'copying' | 'downloading';
  bytes: number;
  total: number;
}
export interface Monitor {
  signal?: AbortSignal;
  onProgress?(event: Progress): void;
}
export interface Review {
  existing: string | null;
  partialBytes: number;
  freeBytes: number;
  requiredBytes: number;
}
export interface Ready {
  path: string;
  reused: boolean;
}
export interface Hooks extends Monitor {
  validateCandidate(file: Ready & {finalPath:string; signal?:AbortSignal}): boolean | Promise<boolean>;
  register(file: Ready): string | Promise<string>;
}
export function createSdxlBridge(resourcesRoot: string): {
  review(job: Job, hooks?: Monitor): Promise<Review>;
  installApproved(job: Job & {approved:true}, hooks: Hooks): Promise<Ready & {modelId:string}>;
};
