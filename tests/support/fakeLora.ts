import { fakeCheckpoint } from "./fakeCheckpoint";

const block = (width: number) => ({
  "lora_unet_input_blocks_4_1_transformer_blocks_0_attn2_to_k.lora_down.weight": [4, width],
  "lora_unet_input_blocks_4_1_transformer_blocks_0_attn2_to_k.lora_up.weight": [64, 4],
  "lora_unet_input_blocks_4_1_transformer_blocks_0_attn2_to_k.alpha": [],
});
export const LORA = { sdxl: block(2048), sd1: block(768), sd2: block(1024) };

/** A real adapter's structure without weights. Each seed gives different content. */
export const fakeLora = (file: string, seed: string | number = 0, tensors: Record<string, number[]> = LORA.sdxl) =>
  fakeCheckpoint(file, { ...tensors, [`lora_te1_${seed}.alpha`]: [] });
