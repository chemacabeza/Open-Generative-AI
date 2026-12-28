import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { crc32, inflateRawSync } from "node:zlib";
import { KnownError } from "../errors";

const MAX_ENTRIES = 20_000;

export interface ZipEntry {
  name: string;
  size: number;
  read: () => Buffer;
}

function unpack(bytes: Buffer, size: number) {
  try {
    return inflateRawSync(bytes, { maxOutputLength: Math.max(1, size) });
  } catch {
    return null;
  }
}

/** The files in a ZIP file, such as the one from “Download all” in Google Photos. Names are only shown, never used as paths. */
export function* zipEntries(file: string, limit: number): Generator<ZipEntry> {
  const fd = openSync(file, "r");
  try {
    const total = fstatSync(fd).size;
    const at = (start: number, length: number) => {
      const bytes = Buffer.alloc(length);
      if (start < 0 || readSync(fd, bytes, 0, length, start) !== length) throw new KnownError("That ZIP file is incomplete. Download it again.");
      return bytes;
    };
    const tail = at(Math.max(0, total - 66_000), Math.min(total, 66_000));
    const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0 || end + 22 > tail.length) throw new KnownError("That ZIP file is incomplete. Download it again.");
    let count = tail.readUInt16LE(end + 10);
    let size = tail.readUInt32LE(end + 12);
    let start = tail.readUInt32LE(end + 16);
    if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) {
      // A ZIP64 file keeps the real numbers in a record of its own.
      const locator = end - 20;
      if (locator < 0 || tail.readUInt32LE(locator) !== 0x07064b50) throw new KnownError("That ZIP file can't be read.");
      const record = at(Number(tail.readBigUInt64LE(locator + 8)), 56);
      if (record.readUInt32LE(0) !== 0x06064b50) throw new KnownError("That ZIP file can't be read.");
      count = Number(record.readBigUInt64LE(32));
      size = Number(record.readBigUInt64LE(40));
      start = Number(record.readBigUInt64LE(48));
    }
    if (count > MAX_ENTRIES || size > 64e6) throw new KnownError("That ZIP file has too many files.");
    const list = at(start, size);
    for (let here = 0, seen = 0; seen < count; seen++) {
      if (here + 46 > list.length || list.readUInt32LE(here) !== 0x02014b50) throw new KnownError("That ZIP file can't be read.");
      const flags = list.readUInt16LE(here + 8);
      const method = list.readUInt16LE(here + 10);
      const [names, extras, notes] = [28, 30, 32].map((offset) => list.readUInt16LE(here + offset));
      const sum = list.readUInt32LE(here + 16);
      let packed = list.readUInt32LE(here + 20);
      let full = list.readUInt32LE(here + 24);
      let place = list.readUInt32LE(here + 42);
      const name = list.toString("utf8", here + 46, here + 46 + names);
      for (let extra = here + 46 + names, stop = extra + extras; extra + 4 <= stop; extra += 4 + list.readUInt16LE(extra + 2)) {
        if (list.readUInt16LE(extra) !== 1) continue;
        let value = extra + 4;
        const next = () => Number(list.readBigUInt64LE((value += 8) - 8));
        if (full === 0xffffffff) full = next();
        if (packed === 0xffffffff) packed = next();
        if (place === 0xffffffff) place = next();
        break;
      }
      here += 46 + names + extras + notes;
      if (name.endsWith("/")) continue;
      yield {
        name: name.split("/").at(-1)!,
        size: full,
        read: () => {
          if (flags & 1) throw new KnownError("it is locked with a password");
          if (method !== 0 && method !== 8) throw new KnownError("it is packed in an unknown way");
          if (full > limit || packed > limit) throw new KnownError("it is too large");
          const head = at(place, 30);
          if (head.readUInt32LE(0) !== 0x04034b50) throw new KnownError("it is damaged");
          const bytes = at(place + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
          const whole = method === 0 ? bytes : unpack(bytes, full);
          if (whole?.length !== full || crc32(whole) !== sum) throw new KnownError("it is damaged");
          return whole;
        },
      };
    }
  } finally {
    closeSync(fd);
  }
}
