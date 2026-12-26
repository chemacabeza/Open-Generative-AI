// Shared by the browser and the server. Contains no secrets.
export type Mode = "demo" | "live";

export interface ModelInfo {
  id: string;
  label: string;
  mode: Mode;
  ratios: readonly string[];
}

// Live IDs, endpoints and ratios come from https://api.muapi.ai/openapi.json
// (schemas NanoBananaRequest and GoogleImagen4), checked on 2026-12-26.
export const MODELS: readonly ModelInfo[] = [
  { id: "demo-print", label: "Demo print", mode: "demo", ratios: ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"] },
  {
    id: "nano-banana",
    label: "Nano Banana",
    mode: "live",
    ratios: ["1:1", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "16:9", "9:16", "21:9"],
  },
  { id: "google-imagen4-fast", label: "Imagen 4 Fast", mode: "live", ratios: ["1:1", "4:3", "3:4", "16:9", "9:16"] },
];

export const MAX_PROMPT_LENGTH = 2000;
export const EXAMPLE_PROMPT = "A cobalt sun above terracotta hills, ivory sky, hand-printed texture.";

export const modelsFor = (mode: Mode) => MODELS.filter((model) => model.mode === mode);
export const findModel = (id: string) => MODELS.find((model) => model.id === id);
