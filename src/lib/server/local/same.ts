import type { Box } from "./people";

/** The same face in another picture: it is laid over the new one, where eyes, nose and mouth fit, and a light pass then paints it into the new light. No photograph is read for who somebody is, and nothing leaves this computer. */

type Point = readonly [x: number, y: number];
/** Right eye, left eye, tip of the nose and both corners of the mouth. */
export type Marks = readonly Point[];
export interface Face extends Box {
  marks: Marks;
}
interface Raw {
  data: Buffer;
  width: number;
  height: number;
}

/** Turning, scaling and moving `from` so that it lies on `to` as well as possible. As x' = ax - by + c, y' = bx + ay + d. */
export function fit(from: Marks, to: Marks): [a: number, b: number, c: number, d: number] {
  const middle = (all: Marks): Point => [all.reduce((sum, [x]) => sum + x, 0) / all.length, all.reduce((sum, [, y]) => sum + y, 0) / all.length];
  const [[fx, fy], [tx, ty]] = [middle(from), middle(to)];
  let [along, across, size] = [0, 0, 0];
  from.forEach(([x, y], at) => {
    const [px, py, qx, qy] = [x - fx, y - fy, to[at][0] - tx, to[at][1] - ty];
    along += px * qx + py * qy;
    across += px * qy - py * qx;
    size += px * px + py * py;
  });
  const [a, b] = [along / (size || 1), across / (size || 1)];
  return [a, b, tx - a * fx + b * fy, ty - b * fx - a * fy];
}

/** How far a head is turned to a side, from 0 for straight at the camera to 1. */
export const turnOf = ([right, left, nose]: Marks) => ((nose[0] - (right[0] + left[0]) / 2) / (Math.abs(left[0] - right[0]) / 2 || 1));
/** Two heads that look in too different directions don't fit on each other. */
export const fits = (one: Marks, other: Marks) => Math.abs(turnOf(one) - turnOf(other)) < 0.22;

const smooth = (value: number) => { const t = Math.min(1, Math.max(0, value)); return t * t * (3 - 2 * t); };
/** From her brows to her chin, without her hair. */
const inFace = ({ left, top, width, height }: Box, x: number, y: number) => 1 - Math.hypot((x - left - width / 2) / (width * 0.44), (y - top - height * 0.56) / (height * 0.44));

/** The average color of a face. */
function tone({ data, width, height }: Raw, face: Box): number[] {
  const sums = [0, 0, 0];
  let count = 0;
  for (let y = Math.max(0, Math.floor(face.top)); y < Math.min(height, face.top + face.height); y += 2) for (let x = Math.max(0, Math.floor(face.left)); x < Math.min(width, face.left + face.width); x += 2) {
    if (inFace(face, x, y) < 0.25) continue;
    count++;
    for (let color = 0; color < 3; color++) sums[color] += data[(y * width + x) * 3 + color];
  }
  return sums.map((sum) => sum / (count || 1));
}

/** `picture` with the face of `own`, in the light of the picture. */
export async function layOver(picture: Buffer, face: Face, own: Buffer, ownFace: Face): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const read = async (bytes: Buffer): Promise<Raw> => { const { data, info } = await sharp(bytes).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true }); return { data, width: info.width, height: info.height }; };
  const [to, from] = await Promise.all([read(picture), read(own)]);
  const [a, b, c, d] = fit(face.marks, ownFace.marks); // from a point of the new picture to the one it comes from
  const [is, was] = [tone(to, face), tone(from, ownFace)];
  const [top, bottom] = [Math.max(0, Math.floor(face.top - face.height * 0.1)), Math.min(to.height, Math.ceil(face.top + face.height * 1.15))];
  const [left, right] = [Math.max(0, Math.floor(face.left - face.width * 0.1)), Math.min(to.width, Math.ceil(face.left + face.width * 1.1))];
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const [u, v] = [a * x - b * y + c, b * x + a * y + d];
    // Only what is inside both faces, so that no strand of hair comes along.
    const share = smooth(Math.min(inFace(face, x, y), inFace(ownFace, u, v)) / 0.35);
    if (share === 0) continue;
    const [column, row] = [Math.floor(u), Math.floor(v)];
    if (column < 0 || row < 0 || column >= from.width - 1 || row >= from.height - 1) continue;
    const [h, k] = [u - column, v - row];
    for (let color = 0; color < 3; color++) {
      const at = (dx: number, dy: number) => from.data[((row + dy) * from.width + column + dx) * 3 + color];
      const value = (at(0, 0) * (1 - h) + at(1, 0) * h) * (1 - k) + (at(0, 1) * (1 - h) + at(1, 1) * h) * k;
      const lit = value + is[color] - was[color];
      const place = (y * to.width + x) * 3 + color;
      to.data[place] = Math.round(Math.min(255, Math.max(0, to.data[place] * (1 - share) + lit * share)));
    }
  }
  return sharp(to.data, { raw: { width: to.width, height: to.height, channels: 3 } }).png().toBuffer();
}
