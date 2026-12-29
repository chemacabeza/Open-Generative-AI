import type { Family } from "../../models";
import { ModelError, readHeader, type Header } from "./checkpoint";

export interface Adapter {
  family: Family;
  kind: "LoRA" | "LoHa" | "LoKr";
}

const PART = /[._](lora_down|lora_A|down|hada_w1_a|lokr_w1(?:_a)?)(?:\.weight|\.default\.weight)?$/;

export const isAdapter = ({ tensors }: Header) => {
  const names = Object.keys(tensors);
  return names.some((name) => /lora|hada_|lokr_/i.test(name) && PART.test(name)) && !names.some((name) => name.startsWith("model.diffusion_model.input_blocks.0.0."));
};

/** Decides from the tensors which models an adapter was made for. Labels and names are only hints. */
export function describeAdapter(header: Header): Adapter {
  if (!isAdapter(header)) throw new ModelError("This isn't a LoRA adapter.");
  const { tensors } = header;
  const names = Object.keys(tensors);
  const some = (pattern: RegExp) => names.some((name) => pattern.test(name));
  if (some(/dora_scale$/)) throw new ModelError("This is a DoRA adapter. The engine would only apply part of it, so it isn't supported.");
  const kind = some(/hada_w1_a$/) ? "LoHa" : some(/lokr_w1(_a)?$/) ? "LoKr" : "LoRA";
  if (kind === "LoRA" && names.some((name) => pairOf(name).some((other) => !(other in tensors)) && pairOf(name).length > 0)) throw new ModelError("This adapter is incomplete: some of its weights have no counterpart.");

  if (some(/(double_blocks|single_blocks|single_transformer_blocks)[._]\d/)) return { family: "flux", kind };
  if (!some(/(input_blocks|down_blocks|middle_block|mid_block|output_blocks|up_blocks)[._]/)) throw new ModelError("This adapter is for a kind of model that isn't supported.");
  const wide = names.find((name) => /attn2[._].*to_k.*(lora_down|lora_A|[._]down|hada_w1_b)/.test(name));
  const width = wide ? tensors[wide].shape[1] : undefined;
  if (width === 2048 || (width === undefined && some(/^lora_te2_/))) return { family: "sdxl", kind };
  // Some adapters leave out the cross-attention. Only the SDXL base network has ten transformer blocks in a row: Stable Diffusion 1 and 2 have one, the SDXL refiner has four.
  if (width === undefined && some(/(input_blocks|down_blocks|middle_block|mid_block|output_blocks|up_blocks)[._].*transformer_blocks[._]9[._]/)) return { family: "sdxl", kind };
  if (width === 768) return { family: "sd1", kind };
  throw new ModelError(width === 1024 ? "This adapter is for Stable Diffusion 2, which isn't supported." : "It isn't clear which models this adapter is for, so it isn't used.");
}

/** The names a down weight's other half may have. One of a pair without the other is a damaged file. */
function pairOf(name: string): string[] {
  if (name.includes("lora_down")) return [name.replace("lora_down", "lora_up")];
  if (name.includes("lora_A")) return [name.replace("lora_A", "lora_B")];
  if (name.includes("lora_up")) return [name.replace("lora_up", "lora_down")];
  if (name.includes("lora_B")) return [name.replace("lora_B", "lora_A")];
  return [];
}

export function inspectAdapter(file: string): Adapter & { size: number } {
  const { header, size } = readHeader(file);
  return { ...describeAdapter(header), size };
}
