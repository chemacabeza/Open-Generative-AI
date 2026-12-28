/** Several people in one picture: where each one is, which part is painted again for her, and how it goes back in. */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
type Size = readonly [width: number, height: number];

/** How much a pass may change. The whole person keeps her pose and gets her clothes, hair and shape. Her face then gets her LoRA at full detail. */
export const BODY_CHANGE = 0.55;
export const FACE_CHANGE = 0.45;
/** A scene without the right number of faces is made again with another seed. */
export const SCENES = 3;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The faces from left to right. Null when there aren't as many as wanted. */
export function inOrder(faces: readonly Box[], count: number): Box[] | null {
  if (faces.length < count) return null;
  const large = [...faces].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, count + 1);
  // One face more of about the same size would be another person in the picture.
  if (large.length > count && large[count].height > large[count - 1].height * 0.6) return null;
  return large.slice(0, count).sort((a, b) => a.left - b.left);
}

/** Where faces are likely, for a computer without the face detector. */
export const expected = (count: number, [width, height]: Size): Box[] =>
  Array.from({ length: count }, (_, at) => { const side = Math.min(height * 0.18, (width / count) * 0.4); return { left: ((at + 0.5) / count) * width - side / 2, top: height * 0.2, width: side, height: side * 1.2 }; });

/** Half of the way to her neighbor on each side, or the picture's edge. */
function borders(faces: readonly Box[], at: number, width: number): [number, number] {
  const middle = ({ left, width }: Box) => left + width / 2;
  return [at === 0 ? 0 : (middle(faces[at - 1]) + middle(faces[at])) / 2, at === faces.length - 1 ? width : (middle(faces[at]) + middle(faces[at + 1])) / 2];
}

/** The largest part with the shape of `target` inside the picture, around a point. */
function around(x: number, y: number, height: number, target: Size, [width, all]: Size): Box {
  const shape = target[0] / target[1];
  const tall = Math.round(Math.min(height, all, width / shape));
  const wide = Math.round(tall * shape);
  return { left: Math.round(clamp(x - wide / 2, 0, width - wide)), top: Math.round(clamp(y, 0, all - tall)), width: wide, height: tall };
}

/** She, from above her head to as far down as fits. */
export function bodyOf(faces: readonly Box[], at: number, size: Size, target: Size): Box {
  const face = faces[at];
  return around(face.left + face.width / 2, face.top - face.height * 0.9, face.height * 8, target, size);
}
/** Her face with her hair. */
export function headOf(faces: readonly Box[], at: number, size: Size, target: Size): Box {
  const face = faces[at];
  const side = Math.max(face.width, face.height) * 2.4;
  return around(face.left + face.width / 2, face.top + face.height / 2 - side * 0.48, side, target, size);
}

const smooth = (value: number) => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };

/** How much of a painted part goes into the picture, for each of its pixels: all of her, nothing of her neighbors, and no visible edge. */
export function maskOf(part: Box, faces: readonly Box[], at: number, [width, height]: Size): Buffer {
  const [low, high] = borders(faces, at, width);
  const soft = Math.max(8, part.width * 0.09);
  const between = Math.max(6, faces[at].width * 0.22);
  const mask = Buffer.alloc(part.width * part.height);
  // An edge that is also the picture's needs no blending.
  const edge = (from: number, distance: number) => (from <= 0 ? 1 : smooth(distance / soft));
  const across = Array.from({ length: part.width }, (_, x) => {
    const inPicture = part.left + x;
    return edge(part.left, x) * edge(width - part.left - part.width, part.width - 1 - x)
      * (low > 0 ? smooth((inPicture - low + between) / (2 * between)) : 1) * (high < width ? smooth((high + between - inPicture) / (2 * between)) : 1);
  });
  for (let y = 0; y < part.height; y++) {
    const down = edge(part.top, y) * edge(height - part.top - part.height, part.height - 1 - y);
    for (let x = 0; x < part.width; x++) mask[y * part.width + x] = Math.round(255 * down * across[x]);
  }
  return mask;
}

/** The part, in the size the model works in. */
export async function cut(picture: Buffer, part: Box, [width, height]: Size): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  return sharp(picture).extract(part).resize(width, height, { fit: "fill", kernel: "lanczos3" }).removeAlpha().png({ compressionLevel: 1 }).toBuffer();
}

/** Puts a painted part back. What the mask leaves out isn't touched. */
export async function putBack(picture: Buffer, painted: Buffer, part: Box, mask: Buffer): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const small = await sharp(painted).resize(part.width, part.height, { fit: "fill", kernel: "lanczos3" }).removeAlpha().raw().toBuffer();
  const layer = await sharp(small, { raw: { width: part.width, height: part.height, channels: 3 } }).joinChannel(mask, { raw: { width: part.width, height: part.height, channels: 1 } }).png({ compressionLevel: 1 }).toBuffer();
  return sharp(picture).composite([{ input: layer, left: part.left, top: part.top }]).removeAlpha().png().toBuffer();
}
