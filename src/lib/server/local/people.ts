/** Several people in one picture: where each one is, which part is painted again for her, and how it goes back in. */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
type Size = readonly [width: number, height: number];

/** How much a pass may change. Each person gets her clothes, hair and shape. Then a light pass over everything joins them with what is behind them, and each face gets its LoRA at full detail. */
export const BODY_CHANGE = 0.9;
export const JOIN_CHANGE = 0.35;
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
/** Clothes need much change to get their color. Far away, that much would also change the proportions of her body. */
export const bodyChange = (face: Box, [, height]: Size) => (face.height > height * 0.14 ? BODY_CHANGE : BODY_CHANGE - 0.1);
/** Whether she is so close to the camera that an upright part would cut off her shoulders. */
export const isClose = (face: Box, [, height]: Size) => face.width * 4.4 > height * (2 / 3);
/** Her face with her hair. */
export function headOf(faces: readonly Box[], at: number, size: Size, target: Size): Box {
  const face = faces[at];
  const side = Math.max(face.width, face.height) * 2.4;
  return around(face.left + face.width / 2, face.top + face.height / 2 - side * 0.48, side, target, size);
}

const smooth = (value: number) => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };

/**
 * Where she is in a part of the picture, from 0 to 255 for each of its pixels: her hair and face, or all of her with room for her arms and clothes.
 * What is behind her stays as it is, and so do her neighbors.
 */
export function maskOf(part: Box, faces: readonly Box[], at: number, [width, height]: Size, what: "body" | "face"): Buffer {
  const [low, high] = borders(faces, at, width);
  const face = faces[at];
  const [middle, center, chin] = [face.left + face.width / 2, face.top + face.height * 0.42, face.top + face.height];
  const soft = face.width * 0.35;
  const between = Math.max(6, face.width * 0.22);
  const [headWide, headTall] = [face.width * 1.55, face.height * 1.25];
  const mask = Buffer.alloc(part.width * part.height);
  // How far inside of her outline a point is, in pixels.
  const inside = (x: number, y: number) => {
    const distance = Math.abs(x - middle);
    const head = (1 - Math.hypot(distance / headWide, (y - center) / headTall)) * Math.min(headWide, headTall);
    if (what === "face") return head;
    const down = (y - chin) / face.height; // her shoulders begin a little below her chin, and her arms and skirt need more
    const body = down < -0.4 ? -soft : Math.min(face.width * (1.45 + 0.8 * clamp((down + 0.4) / 2.6, 0, 1)) - distance, (down + 0.4) * face.height);
    return Math.max(head, body);
  };
  // Where the part ends inside the picture, it fades out before its edge.
  const fade = part.width * 0.1;
  const edge = (from: number, distance: number) => (from <= 0 ? 1 : smooth(distance / fade));
  for (let row = 0; row < part.height; row++) for (let column = 0; column < part.width; column++) {
    const x = part.left + column;
    const own = smooth(inside(x, part.top + row) / soft + 0.5)
      * edge(part.left, column) * edge(width - part.left - part.width, part.width - 1 - column) * edge(part.top, row) * edge(height - part.top - part.height, part.height - 1 - row)
      * (low > 0 ? smooth((x - low + between) / (2 * between)) : 1) * (high < width ? smooth((high + between - x) / (2 * between)) : 1);
    mask[row * part.width + column] = Math.round(255 * own);
  }
  return mask;
}

/** The mask as a picture for the engine. White may change, and it is a little larger than what goes into the picture. */
export async function maskFile(mask: Buffer, part: Box, [width, height]: Size): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  return sharp(Buffer.from(mask.map((value) => (value > 12 ? 255 : 0))), { raw: { width: part.width, height: part.height, channels: 1 } }).resize(width, height, { fit: "fill", kernel: "nearest" }).png({ compressionLevel: 1 }).toBuffer();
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
