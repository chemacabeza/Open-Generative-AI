import type { MediaType } from "../cloud/tools";
import { inspectImage } from "./image";

export interface MediaInfo {
  type: MediaType;
  mime: string;
  ext: string;
  width: number | null;
  height: number | null;
}

const starts = (bytes: Buffer, text: string, at = 0) => bytes.toString("latin1", at, at + text.length) === text;

/** Identifies a file by its bytes, never by its name or headers. Returns null if it isn't one we handle. */
export function inspectMedia(bytes: Buffer): MediaInfo | null {
  const image = inspectImage(bytes);
  if (image) return { type: "image", ...image };
  const kind = moving(bytes);
  return kind && { ...kind, width: null, height: null };
}

function moving(b: Buffer): Pick<MediaInfo, "type" | "mime" | "ext"> | null {
  if (b.length < 64) return null;
  if (starts(b, "ftyp", 4)) {
    const brand = b.toString("latin1", 8, 12);
    if (/^(avif|avis|heic|heix|mif1)$/.test(brand)) return null; // pictures in the same container
    if (/^M4[AB] $/.test(brand)) return { type: "audio", mime: "audio/mp4", ext: "m4a" };
    return brand === "qt  " ? { type: "video", mime: "video/quicktime", ext: "mov" } : { type: "video", mime: "video/mp4", ext: "mp4" };
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3 && b.subarray(0, 64).includes("webm")) return { type: "video", mime: "video/webm", ext: "webm" };
  if (starts(b, "RIFF") && starts(b, "WAVE", 8)) return { type: "audio", mime: "audio/wav", ext: "wav" };
  if (starts(b, "OggS")) return { type: "audio", mime: "audio/ogg", ext: "ogg" };
  if (starts(b, "fLaC")) return { type: "audio", mime: "audio/flac", ext: "flac" };
  // An MP3 starts with a tag, or with a frame whose version, layer, bitrate and rate are all valid.
  if (starts(b, "ID3") || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2 && b[2] >> 4 !== 0xf && b[2] >> 4 !== 0 && ((b[2] >> 2) & 3) !== 3)) return { type: "audio", mime: "audio/mpeg", ext: "mp3" };
  return null;
}
