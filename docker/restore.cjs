/* Puts a backup back. run.sh stops the studio and saves the present state first. No image is ever deleted or replaced. */
const { constants, copyFileSync, cpSync, existsSync, readdirSync, renameSync, rmSync } = require("node:fs");
const path = require("node:path");
const Database = require("/app/server/node_modules/better-sqlite3");

const name = process.argv[2] ?? "";
const fail = (text) => {
  console.error(text);
  process.exit(1);
};
if (!/^azulejo-\d{8}-\d{6}$/.test(name)) fail("That isn't the name of a backup.");
const from = path.join("/backups", name);
if (!existsSync(path.join(from, "azulejo.db"))) fail(`There is no backup called ${name}.`);

const fresh = "/data/azulejo.db.restoring";
rmSync(fresh, { force: true });
copyFileSync(path.join(from, "azulejo.db"), fresh);
const copy = new Database(fresh);
if (copy.pragma("integrity_check", { simple: true }) !== "ok") {
  rmSync(fresh, { force: true });
  fail("The backup's database is damaged. Nothing was changed.");
}
const jobs = copy.prepare("SELECT count(*) AS n FROM jobs WHERE deleted_at IS NULL").get().n;
copy.close();
for (const each of [`${fresh}-wal`, `${fresh}-shm`]) rmSync(each, { force: true });

let images = 0;
for (const [source, target] of [["images", "/data/images"], ["uploads", "/data/uploads"]]) {
  if (!existsSync(path.join(from, source))) continue;
  for (const file of readdirSync(path.join(from, source))) {
    if (existsSync(path.join(target, file))) continue;
    cpSync(path.join(from, source, file), path.join(target, file), { recursive: true, mode: constants.COPYFILE_EXCL });
    images++;
  }
}
if (existsSync(path.join(from, "models"))) for (const file of readdirSync(path.join(from, "models"))) {
  if (!file.endsWith(".json")) continue;
  copyFileSync(path.join(from, "models", file), path.join("/data/models", `${file}.restoring`));
  renameSync(path.join("/data/models", `${file}.restoring`), path.join("/data/models", file));
}
// The old log belongs to the old database, and would be applied to the new one.
for (const each of ["/data/azulejo.db-wal", "/data/azulejo.db-shm"]) rmSync(each, { force: true });
renameSync(fresh, "/data/azulejo.db");
console.log(JSON.stringify({ name, jobs, images }));
