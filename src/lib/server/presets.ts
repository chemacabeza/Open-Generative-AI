import { randomUUID } from "node:crypto";
import type { Db } from "./db";
import { ValidationError } from "./validation";

const MAX_SIZE = 40_000;
const MAX_COUNT = 200;

/** Form settings saved under a name. They are only checked when an image is asked for, like anything else from the form. */
export class Presets {
  constructor(private readonly db: Db) {}

  list(kind: unknown) {
    const rows = this.db.prepare("SELECT id, name, value FROM presets WHERE kind = ? ORDER BY name COLLATE NOCASE").all(this.kind(kind)) as { id: string; name: string; value: string }[];
    return rows.map((row) => ({ ...row, value: JSON.parse(row.value) as unknown }));
  }

  save(kind: unknown, name: unknown, value: unknown) {
    const at = this.kind(kind);
    if (typeof name !== "string" || !name.trim() || name.trim().length > 80) throw new ValidationError("Give the preset a name of up to 80 characters.");
    const text = typeof value === "object" && value !== null ? JSON.stringify(value) : "";
    if (!text || text.length > MAX_SIZE) throw new ValidationError("These settings can't be saved as a preset.");
    if (this.list(at).some((each) => each.name.toLowerCase() === name.trim().toLowerCase())) throw new ValidationError("There is already a preset with that name.");
    if (this.list(at).length >= MAX_COUNT) throw new ValidationError(`Delete a preset first. There is room for ${MAX_COUNT}.`);
    this.db.prepare("INSERT INTO presets (id, kind, name, value, created_at) VALUES (?, ?, ?, ?, ?)").run(randomUUID(), at, name.trim(), text, Date.now());
    return this.list(at);
  }

  remove(kind: unknown, id: unknown) {
    this.db.prepare("DELETE FROM presets WHERE id = ? AND kind = ?").run(String(id), this.kind(kind));
    return this.list(kind);
  }

  private kind(kind: unknown) {
    if (typeof kind !== "string" || !/^[a-z-]{1,80}$/.test(kind)) throw new ValidationError("That kind of preset doesn't exist.");
    return kind;
  }
}
