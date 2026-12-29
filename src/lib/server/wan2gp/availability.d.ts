import type { Wan2gpModel } from "./catalog";
export function withWan2gpAvailability(model: Wan2gpModel, engine: { ok: boolean; error?: string; mode?: string | null; modelStatus?: Map<string, string> } | null): Wan2gpModel & { ready: boolean; unavailableReason?: string; availabilityNote?: string };
