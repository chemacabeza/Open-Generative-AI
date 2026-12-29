/* Writes a consistent copy of the database, images and settings to /backups, and checks it. */
const { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } = require("node:fs");
const path = require("node:path");
const Database = require("/app/server/node_modules/better-sqlite3");

(async () => {
  const name = `azulejo-${new Date().toISOString().replace(/\.\d+Z$/, "").replace(/[-:]/g, "").replace("T", "-")}`;
  const target = path.join("/backups", name);
  const unfinished = path.join("/backups", `.${name}.unfinished`);
  mkdirSync(unfinished, { mode: 0o700 });
  try {
    if (!existsSync("/data/azulejo.db")) throw new Error("There is no database yet. Start the studio once first.");
    const live = new Database("/data/azulejo.db", { fileMustExist: true });
    await live.backup(path.join(unfinished, "azulejo.db"));
    live.close();
    // Images are copied after the database, so every image it names is there.
    cpSync("/data/images", path.join(unfinished, "images"), { recursive: true, filter: (file) => !file.endsWith(".tmp") });
    if (existsSync("/data/uploads")) cpSync("/data/uploads", path.join(unfinished, "uploads"), { recursive: true, filter: (file) => !file.endsWith(".part") });
    for (const file of readdirSync("/data/models")) if (file.endsWith(".json")) cpSync(path.join("/data/models", file), path.join(unfinished, "models", file));

    const copy = new Database(path.join(unfinished, "azulejo.db"));
    if (copy.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("The copied database isn't intact.");
    const jobs = copy.prepare("SELECT count(*) AS n FROM jobs WHERE deleted_at IS NULL").get().n;
    const files = copy.prepare("SELECT image_file, extra_files FROM jobs WHERE deleted_at IS NULL AND image_file IS NOT NULL").all()
      .flatMap(({ image_file, extra_files }) => [image_file, ...(extra_files ? JSON.parse(extra_files).map(({ file }) => file) : [])]);
    copy.pragma("journal_mode = DELETE");
    copy.close();
    const missing = files.filter((file) => !existsSync(path.join(unfinished, "images", file)) && existsSync(path.join("/data/images", file)));
    if (missing.length > 0) throw new Error(`${missing.length} images weren't copied.`);
    renameSync(unfinished, target);
    console.log(JSON.stringify({ name, jobs, images: files.length }));
  } catch (error) {
    rmSync(unfinished, { recursive: true, force: true });
    throw error;
  }
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
