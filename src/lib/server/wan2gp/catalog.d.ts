export interface Wan2gpModel { id: string; name: string; description: string; type: "image" | "video"; modelType: string; needsImage?: boolean; resolutions: Record<string, string>; aspectRatios: string[] }
export const WAN2GP_CATALOG: Wan2gpModel[];
export function getModelById(id: string): Wan2gpModel | null;
export function buildWan2gpSettings(model: Wan2gpModel, params?: { prompt?: string; negative_prompt?: unknown; aspect_ratio?: unknown; steps?: unknown; video_length?: unknown; seed?: unknown }, files?: { imageStart?: string }): Record<string, unknown>;
