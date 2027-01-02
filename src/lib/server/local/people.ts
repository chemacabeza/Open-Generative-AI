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
/**
 * How much a scene may move away from a drawn layout, by the try. Words don't make a model count, but a layout does: with
 * 0.9 it was mostly ignored, with 0.8 all scenes of a test had the right number of people, and with 0.7 the background stayed flat.
 */
export const LAYOUT_CHANGE = [0.8, 0.75] as const;
/** A face this much smaller than the smallest one that is wanted belongs to somebody in the background. */
const BEHIND = 0.7;
/** And so does one this much smaller than the largest. Friends at different distances are still closer in size. */
const FAR = 0.35;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Everybody whom the picture shows, from left to right, without who passes by far behind. `spots` are the largest of them, as many as wanted. */
export function shown<F extends Box>(faces: readonly F[], count: number): { all: F[]; spots: number[] } {
  const large = faces.filter(({ height }) => height >= FAR * Math.max(...faces.map((face) => face.height))).sort((a, b) => b.width * b.height - a.width * a.height);
  // One face more of about the same size is another person in the picture.
  const all = large.filter(({ height }, at) => at < count || height > large[count - 1].height * BEHIND);
  const wanted = new Set(all.slice(0, count));
  all.sort((a, b) => a.left - b.left);
  return { all, spots: all.flatMap((face, at) => (wanted.has(face) ? [at] : [])) };
}

/** The faces from left to right. Null when there aren't as many as wanted. */
export function inOrder(faces: readonly Box[], count: number): Box[] | null {
  const { all } = shown(faces, count);
  return all.length === count ? all : null;
}

/**
 * The colors of a scene from top to bottom, without the people in it. One color for each row: out of a shadow or a dark
 * spot between two women, models make somebody else.
 */
async function scenery(scene: Buffer, people: readonly Box[], [width, height]: Size) {
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(scene).resize(Math.round(width / 24), Math.round(height / 24), { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const scale = width / info.width;
  const columns = Array.from({ length: info.width }, (_, column) => column);
  const free = columns.filter((column) => people.every((face) => Math.abs((column + 0.5) * scale - face.left - face.width / 2) > face.width * 1.8));
  const from = free.length > 0 ? free : columns;
  const rows = Buffer.alloc(info.height * 3);
  for (let row = 0; row < info.height; row++) for (let color = 0; color < 3; color++) rows[row * 3 + color] = Math.round(from.reduce((sum, column) => sum + data[(row * info.width + column) * 3 + color], 0) / from.length);
  return [rows, { raw: { width: 1, height: info.height, channels: 3 as const } }] as const;
}

const CLOTHES = ["#463e3c", "#3e485c", "#968c82", "#5f4646"];
/**
 * A drawing of as many people as wanted, side by side, for a scene to start from. Their size follows the picture that
 * was made before, so that people who were shown from head to toe stay that far away. The colors around them
 * are behind the drawing: on plain gray, some models left the whole background gray.
 */
export async function layout(count: number, [width, height]: Size, seen: readonly Box[] = [], before: Buffer | null = null): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const sizes = seen.map((face) => face.height).sort((a, b) => a - b);
  const usual = sizes.length > 0 ? sizes[Math.floor(sizes.length / 2)] : height * 0.17;
  const room = (width * 0.9) / count; // for the shoulders of each
  const face = Math.min(clamp(usual, height * 0.08, height * 0.2), room / 2.5);
  const figures = Array.from({ length: count }, (_, at) => {
    const x = width / 2 + (at - (count - 1) / 2) * Math.min(room, face * 4);
    const y = Math.max(height * 0.13, (height - face * 8.2) / 2) + (at % 2) * face * 0.12;
    const clothes = CLOTHES[at % CLOTHES.length];
    return `<rect x="${x - face * 1.1}" y="${y + face * 1.4}" width="${face * 2.2}" height="${face * 3.2}" rx="${face * 0.6}" fill="${clothes}"/>
      <rect x="${x - face * 0.85}" y="${y + face * 3.6}" width="${face * 1.7}" height="${face * 3.9}" rx="${face * 0.3}" fill="${clothes}"/>
      <ellipse cx="${x}" cy="${y + face * 0.62}" rx="${face * 0.62}" ry="${face * 0.88}" fill="#3c2d26"/>
      <rect x="${x - face * 0.2}" y="${y + face * 0.9}" width="${face * 0.4}" height="${face * 0.7}" fill="#c8a08c"/>
      <ellipse cx="${x}" cy="${y + face * 0.56}" rx="${face * 0.39}" ry="${face * 0.56}" fill="#d6ac96"/>`;
  });
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${before ? "" : `<rect width="100%" height="100%" fill="#969694"/><rect y="${height * 0.72}" width="100%" height="28%" fill="#787673"/>`}${figures.join("")}</svg>`;
  const soft = sharp(Buffer.from(drawing)).blur(6);
  if (!before) return soft.removeAlpha().png({ compressionLevel: 1 }).toBuffer();
  const colors = await sharp(...(await scenery(before, seen, [width, height]))).resize(width, height, { fit: "fill", kernel: "cubic" }).png({ compressionLevel: 1 }).toBuffer();
  return sharp(colors).composite([{ input: await soft.png().toBuffer() }]).removeAlpha().png({ compressionLevel: 1 }).toBuffer();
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
/** The second try for a body that lost its place. The closer it stays to the scene, the less it can move. */
export const GENTLE_CHANGE = 0.7;
/** Clothes need much change to get their color. Far away, that much would also change the proportions of her body. */
export const bodyChange = (face: Box, [, height]: Size) => (face.height > height * 0.14 ? BODY_CHANGE : BODY_CHANGE - 0.1);
/** Whether she is so close to the camera that an upright part would cut off her shoulders. */
export const isClose = (face: Box, [, height]: Size) => face.width * 4.4 > height * (2 / 3);
/**
 * How far a woman who was painted again is from her place: 0 when her face is as large as before and where it was, and
 * 1 at the limit of what still fits with the others. Infinity when her face isn't found.
 */
export function misplaced(faces: readonly Box[], face: Box, part: Box, [width]: Size): number {
  const scale = width / part.width, tall = face.height * scale;
  const x = (face.left + face.width / 2 - part.left) * scale, y = (face.top + face.height / 2 - part.top) * scale;
  return Math.min(...faces.map((each) => Math.max(Math.abs(Math.log(each.height / tall)) / Math.log(1.35), Math.hypot(each.left + each.width / 2 - x, each.top + each.height / 2 - y) / (tall * 0.6))), Infinity);
}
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
