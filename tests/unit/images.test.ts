import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderArtwork } from "@/lib/server/artwork";
import { inspectImage } from "@/lib/server/image";
import { downloadImage, isPrivateAddress } from "@/lib/server/providers/download";
import { ImageStorage } from "@/lib/server/storage";
import { FAKE_PNG } from "../support/fakeMuapi";

describe("demo artwork", () => {
  it("is a real PNG in the requested shape, the same every time", () => {
    const first = renderArtwork("A cobalt sun above terracotta hills", "16:9");
    expect(inspectImage(first)).toMatchObject({ mime: "image/png", width: 1280, height: 720 });
    expect(first.equals(renderArtwork("A cobalt sun above terracotta hills", "16:9"))).toBe(true);
    expect(first.equals(renderArtwork("A quiet kitchen", "16:9"))).toBe(false);
    expect(first.includes("Not AI output")).toBe(true);
  }, 30_000);
});

describe("image inspection", () => {
  it("reads JPEG and WebP sizes", () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 6, 0, 8, 1, 1, 0x11, 0, 0xff, 0xd9]);
    expect(inspectImage(jpeg)).toMatchObject({ mime: "image/jpeg", width: 8, height: 6 });
    const webp = Buffer.alloc(30);
    webp.write("RIFF", 0);
    webp.writeUInt32LE(22, 4);
    webp.write("WEBPVP8X", 8);
    webp.writeUIntLE(7, 24, 3);
    webp.writeUIntLE(5, 27, 3);
    expect(inspectImage(webp)).toMatchObject({ mime: "image/webp", width: 8, height: 6 });
  });

  it("refuses web pages, SVG and cut-off files", () => {
    expect(inspectImage(Buffer.from("<html>not an image at all, just a page of text</html>"))).toBeNull();
    expect(inspectImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'))).toBeNull();
    expect(inspectImage(FAKE_PNG.subarray(0, -10))).toBeNull();
    expect(inspectImage(Buffer.alloc(0))).toBeNull();
  });
});

describe("downloads", () => {
  it("recognizes private addresses", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "192.168.1.5", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    expect(isPrivateAddress("1.1.1.1")).toBe(false);
    expect(isPrivateAddress("2606:4700::1111")).toBe(false);
  });

  it.each(["http://example.com/a.png", "https://127.0.0.1/a.png", "https://[::1]/a.png", "file:///etc/passwd", "https://u:p@1.1.1.1/", "nonsense"])(
    "refuses %s",
    async (link) => {
      await expect(downloadImage(link, null)).rejects.toThrow(/refused/);
    },
  );
});

describe("storage", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "azulejo-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("replaces the same file when a save is repeated", () => {
    const storage = new ImageStorage(dir);
    const id = randomUUID();
    storage.save(id, "png", Buffer.from("half"));
    const name = storage.save(id, "png", FAKE_PNG);
    expect(readdirSync(path.join(dir, "images"))).toEqual([name]);
    expect(readFileSync(storage.resolve(name)).equals(FAKE_PNG)).toBe(true);
  });

  it("never leaves the image folder", () => {
    const storage = new ImageStorage(dir);
    for (const name of ["../azulejo.db", "/etc/passwd", "a.png", `${randomUUID()}.svg`, `../${randomUUID()}.png`]) {
      expect(() => storage.resolve(name), name).toThrow();
    }
  });

  it("clears only old temporary files", () => {
    const storage = new ImageStorage(dir);
    const old = path.join(dir, "images", ".old.tmp");
    writeFileSync(old, "x");
    writeFileSync(path.join(dir, "images", ".new.tmp"), "x");
    utimesSync(old, new Date(0), new Date(0));
    storage.removeStaleTemps(Date.now());
    expect(readdirSync(path.join(dir, "images"))).toEqual([".new.tmp"]);
  });
});
