import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linksIn } from "../../src/lib/photos";
import { openDb, type Db } from "../../src/lib/server/db";
import { Photos } from "../../src/lib/server/photos/photos";
import { encodePng } from "../../src/lib/server/png";
import { Training } from "../../src/lib/server/training/training";
import { FakeGoogle, zip } from "../support/fakeGoogle";

const png = (tone: number) => encodePng(90, 120, new Uint8Array(90 * 120 * 3).fill(tone));
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const pack = (files: Parameters<typeof zip>[0]) => zip(files, crc32, deflateRawSync);
const LORA = "a".repeat(64);
let root: string;
let db: Db;
let google: FakeGoogle;
let training: Training;
let photos: Photos;

const folder = (...parts: string[]) => path.join(root, "Google-Photos", ...parts);
function start() {
  db = openDb(path.join(root, "data"));
  photos = new Photos({ db, folder: folder(), data: path.join(root, "data"), training: () => training, hasLora: (sha256) => sha256 === LORA, google: google.url, wait: [0, 5] });
}
async function until<T>(get: () => T, good: (value: T) => boolean) {
  for (let at = 0; at < 500; at++) {
    if (good(get())) return get();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("It never happened");
}
const idle = () => until(() => photos.view(), ({ task }) => task === null);
const give = (bytes: Buffer, name = "one.png", album: string | null = null) => photos.receive(new Blob([new Uint8Array(bytes)]).stream(), { name, album, upload: randomUUID(), at: 0, last: true });
const originals = () => readdirSync(folder("Originals"), { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map(({ name }) => name).sort();
const problem = async (work: () => unknown) => {
  try {
    await work();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("It worked");
};
async function connect() {
  photos.google.setClient("123-abc.apps.googleusercontent.com", "GOCSPX-notarealsecret");
  const { searchParams } = new URL(photos.google.begin("http://localhost:4321/api/photos/google/callback"));
  await photos.google.finish(searchParams.get("state"), "code-1", null);
  return searchParams;
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo photos "));
  google = await new FakeGoogle().start();
  mkdirSync(path.join(root, "training"));
  training = new Training({ folder: path.join(root, "training"), scripts: path.resolve("training"), loraFolder: path.join(root, "loras"), base: path.join(root, "base"), local: null });
  start();
});
afterEach(async () => {
  await photos.close();
  await training.close();
  db.close();
  google.stop();
  rmSync(root, { recursive: true, force: true });
});

describe("links", () => {
  it("finds every different Google Photos link in a text, and nothing else", () => {
    const text = "1. https://photos.app.goo.gl/AbCdEfGh12345678, again https://photos.app.goo.gl/AbCdEfGh12345678\n(https://photos.google.com/share/AF1QipAbcdefgh123?key=abcDEF123) http://photos.app.goo.gl/AbCdEfGh1234567x https://photos.app.goo.gl.evil.example/AbCdEfGh12345678 https://evil.example/https";
    expect(linksIn(text)).toEqual({ links: ["https://photos.app.goo.gl/AbCdEfGh12345678", "https://photos.google.com/share/AF1QipAbcdefgh123?key=abcDEF123"], repeated: 1 });
  });

  it("keeps each link once, with the title and cover that Google shows, and says which ones don't open", async () => {
    const links = [google.link("Album1Album1", { title: 'Studio:Ana & "Friends" · Dec 1 – 5 📸', cover: png(1) }), google.link("Private1Private1", { answer: "sign-in" }), google.link("Gone1Gone1Gone1", { answer: "gone" }), google.link("Else1Else1Else1", { answer: "elsewhere" })];
    expect(photos.addLinks(links.join("\n") + links[0])).toEqual({ added: 4, known: 1 });
    const { albums } = await idle();
    expect(albums.map(({ name, state, description }) => [name, state, description])).toEqual([['Studio: Ana & "Friends"', "open", "Dec 1 – 5"], ["Google Photos link", "sign-in", ""], ["Google Photos link", "gone", ""], ["Google Photos link", "gone", ""]]);
    expect(readFileSync(photos.file(null, false, albums[0].id))).toEqual(png(1));
    expect(photos.addLinks(links.join(" "))).toEqual({ added: 0, known: 4 });
    expect(google.requests.some(({ path }) => path.startsWith("evil.example") || path.startsWith("accounts.google.com"))).toBe(false);
    expect(google.requests.every(({ authorization }) => authorization === undefined)).toBe(true);
    expect(await problem(() => photos.addLinks("https://evil.example/album"))).toMatch(/no Google Photos link/);
  });

  it("tries again after a short failure, and keeps what it knew when Google stays away", async () => {
    google.failures = 1;
    photos.addLinks(google.link("Album1Album1", { title: "First", cover: png(1) }));
    expect((await idle()).albums[0]).toMatchObject({ name: "First", state: "open" });
    google.failures = 1000;
    photos.check();
    const { albums, problems } = await idle();
    expect(albums[0]).toMatchObject({ name: "First", state: "open" });
    expect(problems.join(" ")).toMatch(/error 503.*1 of 1 links couldn't be checked/);
    google.failures = 0;
  });

  it("takes over a file of links once, and never writes them to the log", async () => {
    mkdirSync(folder("Metadata"), { recursive: true });
    writeFileSync(folder("Metadata/links-to-import.txt"), google.link("Album1Album1", { title: "First" }));
    await photos.tick();
    await photos.tick();
    expect((await idle()).albums).toHaveLength(1);
    expect(readdirSync(folder("Metadata")).sort()).toEqual(["library.json", "links-imported.txt"]);
  });

  it("keeps names, favorites, covers and LoRAs through a restart, and forgets an album without its pictures", async () => {
    photos.addLinks(google.link("Album1Album1", { title: "First", cover: png(1) }));
    const { id } = (await idle()).albums[0];
    await give(png(2), "one.png", id);
    photos.update(id, { name: "My name", description: "Notes", favorite: true, lora: LORA, cover: hash(png(2)) });
    expect(await problem(() => photos.update(id, { lora: "b".repeat(64) }))).toMatch(/isn't on this computer/);
    const before = photos.view();
    db.close();
    start();
    expect(photos.view().albums).toEqual(before.albums);
    expect(photos.byLora()).toEqual({ [LORA]: id });
    photos.check();
    expect((await idle()).albums[0]).toMatchObject({ name: "My name", title: "First", ownCover: true });
    // Another studio with an empty library, on the same folder.
    const known = photos.view();
    db.close();
    rmSync(path.join(root, "data"), { recursive: true });
    start();
    await photos.tick();
    expect(photos.view()).toMatchObject({ albums: known.albums, images: known.images });
    const asked = google.requests.length;
    photos.remove(id);
    expect(photos.view()).toMatchObject({ albums: [], images: [{ name: "one.png" }] });
    expect(originals()).toHaveLength(1);
    expect(google.requests).toHaveLength(asked);
  });
});

describe("pictures", () => {
  it("stores the same content once, unchanged, whatever its name or album", async () => {
    photos.addLinks(google.link("Album1Album1", { title: "First" }));
    const { id } = (await idle()).albums[0];
    expect(await give(png(1), "a.png")).toEqual({ added: 1, duplicates: 0, skipped: [] });
    expect(await give(png(1), "b.png", id)).toEqual({ added: 0, duplicates: 1, skipped: [] });
    const { images, albums } = photos.view();
    expect(images).toMatchObject([{ sha256: hash(png(1)), name: "a.png", width: 90, height: 120, origin: "file" }]);
    expect(albums[0].images).toEqual([images[0].sha256]);
    expect(originals()).toEqual([`${images[0].sha256}.png`]);
    expect(readFileSync(photos.pathOf(images[0].sha256))).toEqual(png(1));
    // The album's folder holds a second name of the same file.
    expect(statSync(photos.pathOf(images[0].sha256)).nlink).toBe(2);
    expect(statSync(photos.pathOf(images[0].sha256)).mode & 0o077).toBe(0);
  });

  it("gives a linked LoRA the name and photographs of its album, and nobody else", async () => {
    photos.addLinks([google.link("Album1Album1", { title: "Example: Hana", cover: png(3) }), google.link("Album2Album2", { title: "Example: Hana" })].join(" "));
    const { id } = (await idle()).albums.find(({ cover }) => cover)!;
    await give(png(1), "a.png", id);
    await give(png(2), "elsewhere.png");
    expect([photos.shelf(), photos.references()]).toEqual([{}, []]);
    photos.update(id, { lora: LORA });
    expect(photos.shelf()).toEqual({ [LORA]: { album: id, name: "Hana", photos: 1, cover: expect.stringContaining("/api/photos/file?") } });
    expect(photos.references()).toMatchObject([{ sha256: hash(png(1)), lora: LORA, name: "Hana", width: 90, height: 120, file: photos.pathOf(hash(png(1))) }]);
  });

  it("reads a ZIP file, and says what it leaves out and why", async () => {
    const damaged = pack([{ name: "x.png", bytes: png(9) }]);
    damaged[100] ^= 1;
    const result = await give(pack([{ name: "Album/one.png", bytes: png(1) }, { name: "Album/two.png", bytes: png(2), deflate: true }, { name: "../../three.png", bytes: png(1) }, { name: "clip.mp4", bytes: Buffer.from("x") }, { name: "phone.HEIC", bytes: Buffer.from("x") }, { name: "locked.png", bytes: png(3), locked: true }, { name: "fake.png", bytes: Buffer.from("<html>") }]), "album.zip");
    expect(result).toMatchObject({ added: 2, duplicates: 1 });
    expect(result!.skipped.map(({ name }) => name)).toEqual(["clip.mp4", "phone.HEIC", "locked.png", "fake.png"]);
    expect(result!.skipped.map(({ reason }) => reason).join(" ")).toMatch(/video.*HEIC.*password.*complete PNG/);
    expect((await give(damaged, "damaged.zip"))!.skipped).toEqual([{ name: "x.png", reason: "it is damaged" }]);
    expect(await problem(() => give(pack([{ name: "x.png", bytes: png(9) }]).subarray(0, 300), "cut.zip"))).toMatch(/incomplete/);
    expect(originals()).toHaveLength(2);
    expect(existsSync(path.join(root, "three.png"))).toBe(false);
  });

  it("puts a large file together from its parts, and refuses a part in the wrong place", async () => {
    const [bytes, upload] = [pack([{ name: "one.png", bytes: png(1) }]), randomUUID()];
    const part = (from: number, to: number, last: boolean) => photos.receive(new Blob([new Uint8Array(bytes.subarray(from, to))]).stream(), { name: "x.zip", album: null, upload, at: from, last });
    expect(await part(0, 50, false)).toBeNull();
    expect(await problem(() => part(70, 90, false))).toMatch(/part of the file is missing/);
    expect(await part(50, bytes.length, true)).toMatchObject({ added: 1 });
    expect(await problem(() => photos.receive(new Blob(["x"]).stream(), { name: "x", album: null, upload: "../../x", at: 0, last: true }))).toMatch(/Choose a file/);
  });

  it("marks favorites and references, and deletes only its own copies", async () => {
    await give(png(1));
    await give(png(2));
    const [one, two] = [hash(png(1)), hash(png(2))];
    photos.mark([one, two], "favorite", true);
    photos.mark([one], "reference", true);
    expect(readdirSync(folder("Favorites"))).toHaveLength(2);
    expect(readdirSync(folder("Reference-Images"))).toHaveLength(1);
    const dataset = photos.dataset({ images: [one], name: "Ana", subject: "woman", rights: true });
    photos.delete([one]);
    expect(photos.view().images.map(({ sha256 }) => sha256)).toEqual([two]);
    expect([readdirSync(folder("Favorites")), readdirSync(folder("Reference-Images"))].map(({ length }) => length)).toEqual([1, 0]);
    expect(training.datasets().find(({ id }) => id === dataset)).toMatchObject({ images: 1 });
    expect(await problem(() => photos.file("../../etc/passwd", false, null))).toMatch(/isn't in your library/);
  });

  it("makes separate datasets that nobody has approved, and only after the user confirms their rights", async () => {
    await give(png(1));
    await give(png(2));
    const [one, two] = [hash(png(1)), hash(png(2))];
    expect(await problem(() => photos.dataset({ images: [one], name: "Ana", subject: "woman" }))).toMatch(/you may use/);
    const first = photos.dataset({ images: [one], name: "Ana", subject: "woman", rights: true });
    const second = photos.dataset({ images: [two], name: "Bea", subject: "woman", rights: true });
    photos.dataset({ images: [one, two], dataset: first, rights: true });
    expect(photos.view().datasets).toEqual(expect.arrayContaining([expect.objectContaining({ id: first, images: 2, approved: false }), expect.objectContaining({ id: second, images: 1, approved: false })]));
    expect((await training.view()).jobs).toEqual([]);
  });
});

describe("the official picker", () => {
  it("connects with a one-time code, keeps the permission private, and never shows it", async () => {
    const query = await connect();
    expect(query.get("scope")).toBe("https://www.googleapis.com/auth/photospicker.mediaitems.readonly");
    const [sent] = google.tokenRequests;
    expect(createHash("sha256").update(sent.get("code_verifier")!).digest("base64url")).toBe(query.get("code_challenge"));
    expect(statSync(path.join(root, "data/google-photos.json")).mode & 0o777).toBe(0o600);
    expect(photos.view().google).toEqual({ configured: true, state: "connected", picking: null });
    expect(JSON.stringify(photos.view())).not.toMatch(/refresh-1|access-1|GOCSPX/);
    expect(await problem(() => photos.google.finish(query.get("state"), "code-1", null))).toMatch(/too old/);
    await photos.google.disconnect(false);
    expect(photos.view().google).toEqual({ configured: true, state: "off", picking: null });
    expect(google.tokenRequests.at(-1)!.get("token")).toBe("refresh-1");
  });

  it("refuses a sign-in that wasn't started here, or without the permission", async () => {
    photos.google.setClient("123-abc.apps.googleusercontent.com", "GOCSPX-notarealsecret");
    const state = () => new URL(photos.google.begin("http://localhost:4321/x")).searchParams.get("state");
    state();
    expect(await problem(() => photos.google.finish("other", "code-1", null))).toMatch(/wasn't started here/);
    expect(await problem(() => photos.google.finish(state(), null, "access_denied"))).toMatch(/didn't allow/);
    google.scope = "openid";
    expect(await problem(() => photos.google.finish(state(), "code-1", null))).toMatch(/permission/);
    expect(photos.view().google.state).toBe("off");
  });

  it("imports what the user picked, once, and asks for a personal LoRA before training with it", async () => {
    await connect();
    photos.addLinks(google.link("Album1Album1", { title: "First" }));
    const { id } = (await idle()).albums[0];
    google.picked = [{ name: "one.png", bytes: png(1) }, { name: "clip.mp4", type: "VIDEO", bytes: Buffer.from("x") }, { name: "phone.heic", bytes: Buffer.from("heic"), jpeg: png(2) }, { name: "same.png", bytes: png(1) }];
    expect(await photos.pick(id)).toBe("https://photos.google.com/picker/session-1/autoclose");
    google.done = true;
    const later = Date.now;
    try {
      Date.now = () => later() + 10_000;
      await photos.tick();
    } finally {
      Date.now = later;
    }
    const { result, images, albums } = await until(() => photos.view(), ({ result, task }) => result !== null && task === null);
    expect(result).toEqual({ added: 2, duplicates: 1, skipped: [{ name: "clip.mp4", reason: "it is a video" }] });
    expect(albums[0].images).toHaveLength(2);
    expect(images.every(({ origin }) => origin === "picker")).toBe(true);
    expect(google.requests.some(({ method, path }) => method === "DELETE" && path.endsWith("sessions/session-1"))).toBe(true);
    const chosen = { images: [hash(png(1))], name: "Ana", subject: "woman", rights: true };
    expect(await problem(() => photos.dataset(chosen))).toMatch(/stays personal/);
    expect(photos.dataset({ ...chosen, personal: true })).toBeTruthy();
    // The user's own copy of the same picture isn't bound to that rule.
    await give(png(2));
    expect(photos.view().images.find(({ sha256 }) => sha256 === hash(png(2)))!.origin).toBe("file");
  });

  it("asks to connect again when Google ended the permission", async () => {
    await connect();
    db.close();
    start(); // the short-lived permission is only in memory
    google.ended = true;
    expect(await problem(() => photos.pick(null))).toMatch(/Reconnect account/);
    expect(photos.view().google.state).toBe("reconnect");
  });
});
