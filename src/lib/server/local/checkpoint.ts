import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import type { Family, Variant } from "../../models";
import { KnownError } from "../errors";

/** A problem with a model file, worth showing in these words. */
export class ModelError extends KnownError {}

export const MAX_HEADER = 100 * 1024 * 1024; // the format's own limit

interface Tensor {
  dtype: string;
  shape: number[];
  data_offsets: [number, number];
}

export interface Header {
  tensors: Record<string, Tensor>;
  metadata: Record<string, unknown>;
}

export type FluxPart = "clip_l" | "t5xxl" | "vae";
export const FLUX_PARTS: Record<FluxPart, string> = { clip_l: "the CLIP-L text encoder", t5xxl: "the T5-XXL text encoder", vae: "the FLUX.1 VAE" };

export interface Description {
  /** A "checkpoint" runs on its own. "flux" is only the diffusion part, and the others complete it. */
  role: "checkpoint" | "flux" | FluxPart;
  family: Family;
  variant: Variant;
  /** Bytes of the part that has to fit on the graphics card while sampling. */
  diffusion: number;
}

/** The header's length from a file's first 8 bytes. */
export function headerLength(prefix: Buffer, size: number) {
  if (prefix.length < 8) throw notSafetensors();
  const length = Number(prefix.readBigUInt64LE());
  if (length < 2 || length > MAX_HEADER || length + 8 > size) throw notSafetensors();
  return length;
}

/** Parses a header, which is plain data and can't run code, and checks that it describes the whole file. */
export function parseHeader(bytes: Buffer, size: number): Header {
  let all: Record<string, unknown>;
  try {
    all = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw notSafetensors();
  }
  if (typeof all !== "object" || all === null || Array.isArray(all)) throw notSafetensors();
  const { __metadata__: metadata, ...tensors } = all;
  let end = 0;
  for (const tensor of Object.values(tensors) as Partial<Tensor>[]) {
    const last = tensor?.data_offsets?.[1];
    if (!Array.isArray(tensor?.shape) || typeof last !== "number") throw notSafetensors();
    end = Math.max(end, last);
  }
  if (end + bytes.length + 8 !== size) throw new ModelError("This model file is incomplete or damaged. Download or copy it again.");
  return { tensors: tensors as Record<string, Tensor>, metadata: typeof metadata === "object" && metadata ? (metadata as Record<string, unknown>) : {} };
}

/** Reads only a local .safetensors file's header, and works out what the file is. */
export function inspectFile(file: string): Description & { size: number } {
  const { header, size } = readHeader(file);
  return { ...classify(header, file.split("/").at(-1)!), size };
}

export function readHeader(file: string): { header: Header; size: number } {
  const fd = open(file);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new ModelError("That isn't a regular file.");
    const read = (length: number, from: number) => {
      const bytes = Buffer.alloc(length);
      for (let at = 0; at < length; ) {
        const count = readSync(fd, bytes, at, length - at, from + at);
        if (count === 0) throw notSafetensors();
        at += count;
      }
      return bytes;
    };
    if (stat.size < 8) throw notSafetensors();
    return { header: parseHeader(read(headerLength(read(8, 0), stat.size), 8), stat.size), size: stat.size };
  } finally {
    closeSync(fd);
  }
}

function open(file: string) {
  try {
    return openSync(file, "r");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new ModelError(code === "EACCES" ? "You don't have permission to read that file." : "That file can't be found.");
  }
}

const notSafetensors = () => new ModelError("That isn't a valid .safetensors file.");

/** Decides from the tensors, not the name. The name only helps to suggest settings. */
export function classify({ tensors, metadata }: Header, name: string): Description {
  const names = Object.keys(tensors);
  const has = (prefix: string) => names.some((each) => each.startsWith(prefix));
  const width = (tensor: string) => tensors[tensor]?.shape[1];
  const bytes = (prefix: string) =>
    names.filter((each) => each.startsWith(prefix)).reduce((sum, each) => sum + tensors[each].data_offsets[1] - tensors[each].data_offsets[0], 0);

  // Weights scaled for one other program: the engine's guides don't cover them.
  if (names.some((each) => each === "scaled_fp8" || each.endsWith(".scale_weight"))) throw new ModelError("This file uses scaled FP8 weights, which aren't supported. Choose another precision.");

  for (const prefix of ["model.diffusion_model.", ""]) {
    if (!has(`${prefix}double_blocks.`)) continue;
    // These sizes belong to FLUX.1 alone. FLUX.2, Chroma and the editing models differ.
    if (width(`${prefix}img_in.weight`) !== 64 || width(`${prefix}vector_in.in_layer.weight`) !== 768) throw new ModelError("This FLUX model isn't supported. Only FLUX.1 schnell and dev text-to-image models are.");
    const variant = has(`${prefix}guidance_in.`) ? "flux-dev" : "flux-schnell";
    const complete = has("text_encoders.t5xxl.") && has("text_encoders.clip_l.") && has("vae.decoder.");
    return { role: prefix && complete ? "checkpoint" : "flux", family: "flux", variant, diffusion: bytes(`${prefix}double_blocks.`) + bytes(`${prefix}single_blocks.`) };
  }
  const part = (role: FluxPart): Description => ({ role, family: "flux", variant: "flux-schnell", diffusion: 0 });
  if (width("text_model.embeddings.token_embedding.weight") === 768 && has("text_model.encoder.layers.11.") && !has("text_model.encoder.layers.12.") && !has("vision_model.")) return part("clip_l");
  if (width("shared.weight") === 4096 && has("encoder.block.23.")) return part("t5xxl");
  if (width("decoder.conv_in.weight") === 16 && has("decoder.up.3.")) return part("vae");

  const unet = "model.diffusion_model.";
  if (!has(`${unet}input_blocks.`)) throw new ModelError(`This is ${incomplete(names, has)}. It isn't a complete model, so it can't be used on its own.`);
  if (width(`${unet}input_blocks.0.0.weight`) !== 4) throw new ModelError("This is an inpainting or editing model. Choose a text-to-image checkpoint.");
  if (names.some((each) => each.includes(".time_stack."))) throw new ModelError("This is a video model. Choose a text-to-image checkpoint.");
  if (width(`${unet}input_blocks.4.1.transformer_blocks.0.attn2.to_k.weight`) === 1280) throw new ModelError("This is the SDXL refiner, which only finishes another model's images. Choose the base model.");
  if (!has("first_stage_model.decoder.")) throw new ModelError("This checkpoint has no image decoder (VAE). Choose a complete, single-file checkpoint.");

  const context = (block: string) => width(`${unet}input_blocks.${block}.1.transformer_blocks.0.attn2.to_k.weight`);
  const family = context("1") === 768 && has("cond_stage_model.transformer.") ? "sd1" : context("4") === 2048 && has("conditioner.embedders.0.") && has("conditioner.embedders.1.") ? "sdxl" : null;
  if (context("1") === 1024) throw new ModelError("Stable Diffusion 2.x isn't supported by this app yet.");
  if (!family) throw new ModelError("This kind of model isn't supported. Use a complete Stable Diffusion 1.x or SDXL checkpoint.");
  if (metadata["modelspec.prediction_type"] === "v" || "v_pred" in tensors) throw new ModelError("This model uses v-prediction, which isn't supported yet.");

  // Playground v2.5 looks like SDXL, but removes noise in another way, which would only give noise here.
  if ("edm_mean" in tensors || "edm_vpred.sigma_max" in tensors) throw new ModelError("This model uses EDM sampling, as Playground v2.5 does, which isn't supported yet.");
  if (/v[-_ ]?pred/i.test(name)) throw new ModelError("This model uses v-prediction, which isn't supported yet.");
  if (family === "sdxl" && has(`${unet}input_blocks.7.1.`) && !has(`${unet}middle_block.1.`)) throw new ModelError("This is a cut-down SDXL model, such as SSD-1B, which isn't supported.");

  const architecture = String(metadata["modelspec.architecture"] ?? "");
  const variant: Variant =
    /turbo/i.test(architecture) || ("denoiser.sigmas" in tensors && !/playground/i.test(name))
      ? "turbo"
      : has(`${unet}time_embed.cond_proj.`) || /(^|[^a-z])lcm([^a-z]|$)/i.test(name)
        ? "lcm"
        : /lightning|hyper[-_ ]?sd/i.test(name)
          ? "lightning"
          : /turbo/i.test(name)
            ? "turbo-merge"
            : "standard";
  return { role: "checkpoint", family, variant, diffusion: bytes(unet) };
}

function incomplete(names: string[], has: (prefix: string) => boolean) {
  if (names.some((name) => /(^|[._])lora[_.]/i.test(name))) return "a LoRA adapter";
  if (has("control_model.") || has("controlnet_")) return "a ControlNet";
  if (has("down_blocks.") || has("transformer_blocks.")) return "one part of a Diffusers folder";
  if (has("decoder.")) return "a VAE";
  if (has("text_model.") || has("encoder.block.")) return "a text encoder";
  return "a part or an add-on";
}
