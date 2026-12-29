import { encodePng } from "./png";

/*
 * Procedural artwork for Demo mode. The same prompt and shape always give the
 * same picture. It reads a few color and landscape words; it is not AI.
 */

type Rgb = readonly [number, number, number];

const SIZES: Record<string, readonly [number, number]> = {
  "1:1": [1024, 1024],
  "4:3": [1152, 864],
  "3:4": [864, 1152],
  "3:2": [1200, 800],
  "2:3": [800, 1200],
  "16:9": [1280, 720],
  "9:16": [720, 1280],
};

const COLORS: Record<string, Rgb> = {
  cobalt: [34, 68, 168], blue: [48, 92, 176], navy: [24, 38, 88], indigo: [58, 56, 140], turquoise: [58, 158, 164],
  teal: [30, 118, 122], green: [74, 124, 84], olive: [122, 124, 62], sage: [150, 168, 136], terracotta: [196, 98, 64],
  red: [186, 58, 46], rust: [164, 78, 44], orange: [222, 128, 54], ochre: [212, 156, 62], gold: [220, 172, 72],
  yellow: [236, 194, 84], pink: [224, 150, 150], rose: [204, 112, 120], purple: [112, 72, 136], violet: [122, 90, 160],
  black: [34, 34, 42], charcoal: [58, 58, 66], gray: [142, 142, 144], grey: [142, 142, 144], ivory: [245, 236, 216],
  cream: [246, 232, 200], white: [248, 245, 238],
};

const PALETTES: readonly (readonly Rgb[])[] = [
  [COLORS.cobalt, COLORS.ivory, COLORS.ochre, COLORS.terracotta],
  [COLORS.teal, COLORS.cream, COLORS.rust, COLORS.navy],
  [COLORS.indigo, COLORS.white, COLORS.rose, COLORS.gold],
  [COLORS.green, COLORS.ivory, COLORS.orange, COLORS.cobalt],
];

const SCENE = /\b(sun|moon|hills?|mountains?|sky|sea|ocean|desert|landscape|valley|dunes?|horizon|sunset|sunrise)\b/;

export function renderArtwork(prompt: string, aspectRatio: string): Buffer {
  const size = SIZES[aspectRatio];
  if (!size) throw new Error(`Unsupported aspect ratio: ${aspectRatio}`);
  const [width, height] = size;
  const text = prompt.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const seed = hash(text);
  const paint = SCENE.test(text) ? landscape(text, seed, width, height) : tiles(text, seed, width, height);

  const pixels = new Uint8Array(width * height * 3);
  const paper: Rgb = [250, 245, 233];
  const margin = Math.round(Math.min(width, height) * 0.045);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // A slightly wandering edge, as if pressed from a carved block.
      const wobble = (noise(x / 38, y / 38, seed + 9) - 0.5) * 7;
      const edge = Math.min(x, y, width - 1 - x, height - 1 - y) - margin + wobble;
      let color = paper;
      const ink = clamp(edge);
      if (ink > 0) {
        const speck = grain(x, y, seed);
        const patch = noise(x / 90, y / 90, seed + 3);
        // Where the ink is thin, paper shows through in small flecks.
        const worn = speck > 0.985 - patch * 0.05 ? 0.55 : 0;
        const inked = shade(paint(x, y), (patch - 0.5) * 0.1 + (speck - 0.5) * 0.035);
        color = mix(paper, inked, ink * (1 - worn));
      }
      const at = (y * width + x) * 3;
      pixels[at] = color[0];
      pixels[at + 1] = color[1];
      pixels[at + 2] = color[2];
    }
  }
  return encodePng(width, height, pixels, {
    Software: "Open Generative AI",
    Comment: "Demo artwork drawn by a local program. Not AI output.",
  });
}

type Paint = (x: number, y: number) => Rgb;

function landscape(text: string, seed: number, width: number, height: number): Paint {
  const random = generator(seed);
  const palette = PALETTES[seed % PALETTES.length];
  const night = /\b(moon|night|midnight)\b/.test(text);
  const sky = colorOf(text, ["sky", "background"]) ?? (night ? COLORS.navy : palette[1]);
  const disc = colorOf(text, ["sun", "moon", "sunset", "sunrise"]) ?? (night ? COLORS.cream : palette[2]);
  const land = colorOf(text, ["hills?", "mountains?", "valley", "dunes?", "desert", "land"]) ?? palette[3];
  const water = /\b(sea|ocean)\b/.test(text) ? (colorOf(text, ["sea", "ocean"]) ?? COLORS.teal) : null;

  const unit = Math.min(width, height);
  const sunX = width * (0.34 + random() * 0.32);
  const sunY = height * (0.3 + random() * 0.08);
  const radius = unit * (0.15 + random() * 0.035);
  const rays = 28 + 4 * Math.floor(random() * 4);
  const ridges = Array.from({ length: 4 }, (_, i) => ({
    base: height * (0.56 + i * 0.115),
    waves: Array.from({ length: 3 }, (_, k) => ({
      size: unit * (0.07 / (k + 1)) * (0.6 + random() * 0.7),
      length: ((k + 1) * (1.1 + random() * 0.9) * Math.PI * 2) / Math.max(width, unit * 1.2),
      phase: random() * Math.PI * 2,
    })),
    color: i === 3 && water ? water : shade(land, 0.24 - i * 0.15),
    spacing: unit * (0.021 + i * 0.004),
  }));

  return (x, y) => {
    const dx = x - sunX;
    const dy = y - sunY;
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);

    // Short carved strokes radiate from the disc and fade into the sky.
    const stroke = Math.abs(((((angle / (Math.PI * 2)) * rays) % 1) + 1) % 1 - 0.5) * ((Math.PI * 2) / rays) * distance;
    const reach = clamp((distance - radius * 1.42) / 2) * clamp((radius * (2.5 + 0.35 * Math.cos(angle * rays * 0.5)) - distance) / 2);
    let color = mix(sky, disc, clamp(unit * 0.0045 - stroke + 0.5) * reach * 0.8);
    color = mix(color, disc, clamp(1.2 - Math.abs(distance - radius * 1.2) + unit * 0.0035));
    color = mix(color, disc, clamp(radius - distance + 0.5));
    if (distance < radius) {
      // An eight-petal tile rosette cut into the disc.
      const petal = radius * (0.5 + 0.24 * Math.abs(Math.cos(angle * 4)));
      color = mix(color, sky, clamp(1 - Math.abs(distance - petal) + unit * 0.0022) * 0.85);
      color = mix(color, sky, clamp(radius * 0.13 - distance + 0.5) * 0.85);
    }

    for (const ridge of ridges) {
      let top = ridge.base;
      for (const wave of ridge.waves) top += wave.size * Math.sin(x * wave.length + wave.phase);
      const depth = y - top;
      if (depth < -1) continue;
      const cover = clamp(depth + 0.5);
      const line = Math.abs((depth % ridge.spacing) - ridge.spacing / 2);
      const thickness = 0.7 + 1.5 * noise(x / 46, y / 14, seed + 21);
      const carved = clamp(thickness - line + 0.5) * clamp(depth / ridge.spacing) * clamp(1.15 - depth / (height * 0.2));
      color = mix(color, mix(ridge.color, sky, carved * 0.62), cover);
      color = mix(color, sky, clamp(2 - Math.abs(depth - 1)) * 0.9);
    }
    return color;
  };
}

function tiles(text: string, seed: number, width: number, height: number): Paint {
  const random = generator(seed);
  const named = [...text.matchAll(/\b[a-z]+\b/g)].map(([word]) => COLORS[word]).filter(Boolean);
  const palette = [...new Set([...named, ...PALETTES[seed % PALETTES.length]])];
  const light = palette.reduce((a, b) => (luminance(b) > luminance(a) ? b : a));
  const [main, accent, spare] = palette.filter((color) => color !== light);
  const size = Math.min(width, height) / (4 + Math.floor(random() * 3));
  const offsetX = (width % size) / 2;
  const offsetY = (height % size) / 2;
  const petals = 4 * (1 + Math.floor(random() * 2));
  const corner = 0.3 + random() * 0.16;
  const bloom = 0.3 + random() * 0.1;
  const diamond = 0.1 + random() * 0.08;

  return (x, y) => {
    const tx = (x - offsetX) / size;
    const ty = (y - offsetY) / size;
    const column = Math.floor(tx);
    const row = Math.floor(ty);
    const u = tx - column - 0.5;
    const v = ty - row - 0.5;
    const swap = (column + row) % 2 !== 0;
    const edge = (value: number) => clamp(value * size + 0.5);

    const distance = Math.hypot(u, v);
    const angle = Math.atan2(v, u);
    const toCorner = Math.hypot(0.5 - Math.abs(u), 0.5 - Math.abs(v));

    let color: Rgb = light;
    color = mix(color, swap ? accent : main, edge(corner - toCorner));
    color = mix(color, light, edge(corner - 0.06 - toCorner));
    color = mix(color, main, edge(corner - 0.11 - toCorner));
    const flower = bloom * (0.62 + 0.38 * Math.abs(Math.cos((angle * petals) / 2)));
    color = mix(color, swap ? main : accent, edge(flower - distance));
    color = mix(color, light, edge(0.012 - Math.abs(distance - flower * 0.72)));
    color = mix(color, spare ?? light, edge(diamond - (Math.abs(u) + Math.abs(v))));

    const grout = Math.min(0.5 - Math.abs(u), 0.5 - Math.abs(v));
    color = shade(color, (grain(column, row, seed + 5) - 0.5) * 0.12);
    return mix(color, shade(light, -0.16), edge(0.008 - grout));
  };
}

/** Finds "<color> [one word] <noun>", as in "terracotta rolling hills". */
function colorOf(text: string, nouns: string[]): Rgb | null {
  const names = Object.keys(COLORS).join("|");
  const match = new RegExp(`\\b(${names})\\s+(?:[a-z-]+\\s+)?(?:${nouns.join("|")})\\b`).exec(text);
  return match ? COLORS[match[1]] : null;
}

const clamp = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);
const luminance = ([r, g, b]: Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;

const mix = (a: Rgb, b: Rgb, amount: number): Rgb =>
  amount <= 0 ? a : amount >= 1 ? b : [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount];

const shade = (color: Rgb, amount: number): Rgb => (amount >= 0 ? mix(color, [255, 252, 244], amount) : mix(color, [18, 20, 34], -amount));

function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function generator(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A repeatable random number from 0 to 1 for a grid point. */
function grain(x: number, y: number, seed: number) {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, y: number, seed: number) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const top = grain(x0, y0, seed) * (1 - sx) + grain(x0 + 1, y0, seed) * sx;
  const bottom = grain(x0, y0 + 1, seed) * (1 - sx) + grain(x0 + 1, y0 + 1, seed) * sx;
  return top * (1 - sy) + bottom * sy;
}
