export function isBlockedFileType(filename?: string, contentType?: string): boolean;
export function validateUploadProxyTarget(target: unknown, options?: { env?: Record<string, string | undefined> }): { ok: true; url: string } | { ok: false; reason: string };
export function forwardUpload(url: string, body: FormData, fetchImpl?: typeof fetch): Promise<{ status: number; error?: string; reason?: string; text?: string }>;
