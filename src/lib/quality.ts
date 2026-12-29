/** How good a photograph is as the picture of a person. Measured on this computer, once per content. */
export interface Quality {
  width: number;
  height: number;
  /** Faces that can be seen. */
  faces: number;
  /** The largest one: left, top, width and height as parts of the picture. */
  box: [number, number, number, number] | null;
  /** How sure the detector is, from 0 to 1. Hands, glasses and shadows over a face lower it. */
  sure: number;
  /** 0 looks into the camera, 1 is a profile. */
  turn: number;
  /** Detail in the face, or in the whole picture without one. */
  sharp: number;
  /** Mean brightness of the same part, from 0 to 255, and how much it varies. */
  light: number;
  contrast: number;
  /** The same for two versions of one picture, such as a smaller copy. */
  print: string;
}

export interface Judgement {
  /** 0 to 100. */
  score: number;
  /** What could be better, in plain words. */
  notes: string[];
}

/** What the vision model saw may add to it. */
export interface Seen {
  expression: string;
  accessories: string;
}

const SHARP = 60;
const range = (value: number) => Math.min(1, Math.max(0, value));

export function judge(quality: Quality, seen: Seen | null = null): Judgement {
  const { width, height, faces, box, sure, turn, sharp, light, contrast } = quality;
  const notes: string[] = [];
  let score = 100;
  const minus = (points: number, note?: string) => {
    score -= points;
    if (note && points >= 8) notes.push(note);
  };
  if (Math.min(width, height) < 700) minus(16, "Small");
  if (width > height) minus(8, "Wide instead of upright");
  minus(30 * range(1 - sharp / SHARP) ** 0.7, "Blurry");
  if (light < 80) minus(26 * range((80 - light) / 45), "Dark");
  else if (light > 205) minus(20 * range((light - 205) / 35), "Too bright");
  if (contrast < 22) minus(8, "Flat light");
  if (!box) minus(45, "No face can be seen");
  else {
    const [left, top, across, down] = box;
    if (faces > 1) minus(30, "Shows more than one person");
    // A portrait: the face is a fifth to a half of the height.
    if (down < 0.2) minus(28 * range((0.2 - down) / 0.13), "The face is small");
    else if (down > 0.55) minus(20 * range((down - 0.55) / 0.25), "Cropped tightly");
    if (left < 0.01 || top < 0.005 || left + across > 0.99 || top + down > 0.995) minus(26, "The face is cut off");
    minus(12 * range(Math.abs(left + across / 2 - 0.5) / 0.35));
    minus(22 * range((turn - 0.25) / 0.6), "Looks away");
    minus(60 * range(0.92 - sure), "Something covers the face");
  }
  if (seen) {
    if (/closed eyes|eyes (?:are |gently |softly )*closed/i.test(seen.expression)) minus(12, "Eyes closed");
    if (/sunglasses|mask|veil/i.test(seen.accessories)) minus(14, "Something covers the face");
    if (!/smil|soft|gentle|relaxed|calm|warm|natural/i.test(seen.expression)) minus(3);
  }
  return { score: Math.round(Math.max(0, score)), notes: [...new Set(notes)] };
}

/** Two pictures are versions of the same one when at most this many of 64 bits differ. */
const SAME = 5;
export function alike(a: string, b: string): boolean {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  for (; bits > 0n; bits &= bits - 1n) if (++count > SAME) return false;
  return true;
}
