import { randomUUID } from "node:crypto";
import { openDb } from "../../src/lib/server/db";
import { ImageStorage } from "../../src/lib/server/storage";
import { FAKE_PNG } from "./fakeMuapi";

/** Writes a finished library the way the web version would. Returns the open database. */
export function makeLibrary(dataDir: string, count: number, png = FAKE_PNG) {
  const db = openDb(dataDir);
  const storage = new ImageStorage(dataDir);
  const insert = db.prepare(
    `INSERT INTO jobs (id, input_hash, mode, model, prompt, aspect_ratio, status, submissions, tracking_since, owner_pid, image_file, image_mime, width, height, created_at, completed_at)
     VALUES (?, 'x', 'demo', 'demo-print', ?, '4:3', 'completed', 1, 1, 1, ?, 'image/png', ?, ?, ?, 2)`,
  );
  const ids = Array.from({ length: count }, (_, index) => {
    const id = randomUUID();
    insert.run(id, `fixture ${index}`, storage.save(id, "png", png), png.readUInt32BE(16), png.readUInt32BE(20), index);
    return id;
  });
  return { db, ids };
}
