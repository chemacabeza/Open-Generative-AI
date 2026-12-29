/** One tested kind of file per model. Sizes, checksums and licenses are always read from the Hub. */
export interface Recommended {
  name: string;
  repo: string;
  file: string;
  /** What to know before downloading it. */
  note: string | null;
}

export const RECOMMENDED: readonly Recommended[] = [
  { name: "SDXL Base 1.0", repo: "stabilityai/stable-diffusion-xl-base-1.0", file: "sd_xl_base_1.0.safetensors", note: null },
  { name: "SDXL Turbo", repo: "stabilityai/sdxl-turbo", file: "sd_xl_turbo_1.0_fp16.safetensors", note: "Its license is for non-commercial use." },
  { name: "Stable Diffusion 1.5", repo: "stable-diffusion-v1-5/stable-diffusion-v1-5", file: "v1-5-pruned-emaonly.safetensors", note: null },
  { name: "DreamShaper 8", repo: "Lykon/DreamShaper", file: "DreamShaper_8_pruned.safetensors", note: null },
  { name: "FLUX.1 schnell", repo: "black-forest-labs/FLUX.1-schnell", file: "flux1-schnell.safetensors", note: "Its repository has the model in parts, which this app can’t install yet." },
];
