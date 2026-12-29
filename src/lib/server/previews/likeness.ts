import { open, type FileHandle } from "node:fs/promises";
import { readHeader } from "../local/checkpoint";

/**
 * Tells whether two LoRAs were trained on the same person, from what they learned.
 *
 * A LoRA's weights are the product of two matrices, "up" and "down". Two trainings on pictures of one
 * person point in a similar direction there, even with other settings, and trainings on two people don't.
 * Whole matrices are too large to compare with each other, so each is reduced with the same fixed random
 * numbers first. In the library this was measured with, two files of one person then gave 0.29 to 0.45, and
 * files of two people at most 0.19.
 */
const SIDE = 64;
const LAYERS = 16;
const NEEDED = 8;
const ENOUGH = 0.24;
const CLEARLY = 1.5;

export type Sketch = Map<string, Float32Array>;

const HALF = (() => {
  let table: Float32Array | null = null;
  return () => {
    if (table) return table;
    table = new Float32Array(65536);
    for (let bits = 0; bits < 65536; bits++) {
      const [exponent, fraction] = [(bits >> 10) & 31, bits & 1023];
      const size = exponent === 0 ? fraction * 2 ** -24 : exponent === 31 ? 0 : (1 + fraction / 1024) * 2 ** (exponent - 15);
      table[bits] = bits & 0x8000 ? -size : size;
    }
    return table;
  };
})();

/** Always the same +1 and -1 for the same place. */
function signs(count: number, seed: number): Float32Array {
  const out = new Float32Array(count);
  let state = seed * 2654435761 || 1;
  for (let at = 0; at < count; at++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    out[at] = state & 0x10000 ? 1 : -1;
  }
  return out;
}

/** a is rows × inner, b is inner × columns. */
function times(a: Float32Array, b: Float32Array, rows: number, inner: number, columns: number): Float32Array {
  const out = new Float32Array(rows * columns);
  for (let row = 0; row < rows; row++) {
    for (let at = 0; at < inner; at++) {
      const factor = a[row * inner + at];
      if (factor === 0) continue;
      for (let column = 0; column < columns; column++) out[row * columns + column] += factor * b[at * columns + column];
    }
  }
  return out;
}

function numbers(bytes: Buffer, dtype: string): Float32Array | null {
  if (dtype === "F32") return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  if (dtype !== "F16" && dtype !== "BF16") return null;
  const table = HALF();
  const out = new Float32Array(bytes.length / 2);
  const cast = new DataView(new ArrayBuffer(4));
  for (let at = 0; at < out.length; at++) {
    const bits = bytes.readUInt16LE(at * 2);
    if (dtype === "F16") out[at] = table[bits];
    else {
      cast.setUint16(0, bits);
      out[at] = cast.getFloat32(0);
    }
  }
  return out;
}

/** What a LoRA learned about words, in a few numbers. Null when it is of a kind that can't be compared, or empty. */
export async function sketchOf(path: string): Promise<Sketch | null> {
  const { header } = readHeader(path);
  const { tensors } = header;
  const names = Object.keys(tensors).filter((name) => /attn2_to_[kv]\.lora_down\.weight$/.test(name) && tensors[name.replace("lora_down", "lora_up")]).sort();
  const step = Math.max(1, Math.floor(names.length / LAYERS));
  const chosen = names.filter((_, at) => at % step === 0).slice(0, LAYERS);
  if (chosen.length < NEEDED) return null;
  const sketch: Sketch = new Map();
  let file: FileHandle | null = null;
  try {
    file = await open(path);
    const start = Buffer.alloc(8);
    await file.read(start, 0, 8, 0);
    const base = 8 + Number(start.readBigUInt64LE());
    const read = async (name: string) => {
      const { dtype, data_offsets: [from, to] } = tensors[name];
      const bytes = Buffer.alloc(to - from);
      await file!.read(bytes, 0, bytes.length, base + from);
      return numbers(bytes, dtype);
    };
    let some = false;
    for (const [at, name] of chosen.entries()) {
      const other = name.replace("lora_down", "lora_up");
      const [down, up] = [await read(name), await read(other)];
      const [[rank, wide], [tall]] = [tensors[name].shape, tensors[other].shape];
      if (!down || !up || down.length !== rank * wide || up.length !== tall * rank) return null;
      const right = times(down, signs(wide * SIDE, 2 * at + 1), rank, wide, SIDE);
      const part = times(signs(SIDE * tall, 2 * at + 2), times(up, right, tall, rank, SIDE), SIDE, tall, SIDE);
      some ||= part.some((each) => each !== 0);
      sketch.set(`${name} ${wide} ${tall}`, part);
    }
    return some ? sketch : null;
  } finally {
    await file?.close();
  }
}

/** From -1 to 1. Null when they have too little in common to say anything. */
export function likeness(a: Sketch, b: Sketch): number | null {
  let [shared, both, first, second] = [0, 0, 0, 0];
  for (const [name, mine] of a) {
    const other = b.get(name);
    if (!other) continue;
    shared++;
    for (let at = 0; at < mine.length; at++) {
      both += mine[at] * other[at];
      first += mine[at] ** 2;
      second += other[at] ** 2;
    }
  }
  return shared < NEEDED || first === 0 || second === 0 ? null : both / Math.sqrt(first * second);
}

/** Whom a LoRA shows, among LoRAs whose person is known. Null when nobody is clearly closer than everyone else. */
export function closest(sketch: Sketch, known: readonly { model: number; sketch: Sketch }[]): number | null {
  const best = new Map<number, number>();
  for (const { model, sketch: other } of known) {
    const value = likeness(sketch, other);
    if (value !== null) best.set(model, Math.max(value, best.get(model) ?? -1));
  }
  const [first, second] = [...best].sort((a, b) => b[1] - a[1]);
  return first && first[1] >= ENOUGH && first[1] >= CLEARLY * (second?.[1] ?? 0) ? first[0] : null;
}
