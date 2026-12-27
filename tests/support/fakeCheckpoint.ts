import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const SD1: Record<string, number[]> = {
  "model.diffusion_model.input_blocks.0.0.weight": [320, 4, 3, 3],
  "model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight": [320, 768],
  "cond_stage_model.transformer.text_model.embeddings.position_ids": [1, 77],
  "first_stage_model.decoder.conv_in.weight": [1],
};
const SDXL: Record<string, number[]> = {
  "model.diffusion_model.input_blocks.0.0.weight": [320, 4, 3, 3],
  "model.diffusion_model.input_blocks.4.1.transformer_blocks.0.attn2.to_k.weight": [640, 2048],
  "conditioner.embedders.0.transformer.weight": [1],
  "conditioner.embedders.1.model.weight": [1],
  "first_stage_model.decoder.conv_in.weight": [1],
};
export const TENSORS = { sd1: SD1, sdxl: SDXL };

/** The start of a file with these tensors, and how large all of it is. */
export function checkpointHead(tensors: Record<string, number[]>) {
  let at = 0;
  const header = Buffer.from(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(tensors).map(([name, shape]) => {
          const start = at;
          at += 2 * shape.reduce((product, side) => product * side, 1);
          return [name, { dtype: "F16", shape, data_offsets: [start, at] }];
        }),
      ),
    ),
  );
  const length = Buffer.alloc(8);
  length.writeBigUInt64LE(BigInt(header.length));
  const head = Buffer.concat([length, header]);
  return { head, size: head.length + at };
}

/** A file with a real checkpoint's structure and no weights. It passes the studio's check, and a real engine rejects it. */
export function fakeCheckpoint(file: string, tensors: Record<string, number[]> = SD1, missing = 0) {
  const { head, size } = checkpointHead(tensors);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, Buffer.concat([head, Buffer.alloc(size - head.length - missing)]));
  return file;
}
