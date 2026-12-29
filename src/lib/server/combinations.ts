import { randomUUID } from "node:crypto";
import { readMix, type Combination } from "../mixer";
import type { Db } from "./db";
import { KnownError } from "./errors";

interface Row {
  id: string;
  name: string;
  mix: string;
  about: string;
  job: string | null;
  favorite: number;
  created_at: number;
  updated_at: number;
}
type About = Pick<Combination, "prompt" | "negative" | "modelName" | "people">;

const MOST = 500;
const text = (value: unknown, limit: number) => (typeof value === "string" ? value.slice(0, limit) : "");

/** Mixes that the user saved. They name LoRA files, and removing one never touches a file. */
export class Combinations {
  constructor(private readonly options: { db: Db; /** Whether the picture of a job is there. */ picture: (job: string) => boolean; now?: () => number }) {}

  view(): Combination[] {
    return (this.options.db.prepare("SELECT * FROM combinations ORDER BY favorite DESC, updated_at DESC, rowid DESC").all() as Row[]).map(({ id, name, mix, about, job, favorite, created_at, updated_at }) => ({
      id, name, mix: readMix(JSON.parse(mix)), ...(JSON.parse(about) as About), favorite: favorite === 1,
      picture: job && this.options.picture(job) ? `/api/jobs/${job}/image` : null, createdAt: created_at, updatedAt: updated_at,
    }));
  }

  /** A new one, or a changed one when it says which. */
  save({ id, name, mix, prompt, negative, modelName, people, job }: Record<string, unknown>): string {
    const value = readMix(mix);
    if (value.people.length + value.extras.length === 0) throw new KnownError("Select somebody first.");
    const about: About = { prompt: text(prompt, 2000), negative: text(negative, 2000), modelName: text(modelName, 200), people: Array.isArray(people) ? people.slice(0, 8).map((each) => text(each, 60)) : [] };
    const picture = typeof job === "string" && this.options.picture(job) ? job : null;
    const now = this.now();
    if (id !== undefined && id !== null) {
      const row = this.row(id);
      this.options.db.prepare("UPDATE combinations SET name = ?, mix = ?, about = ?, job = coalesce(?, job), updated_at = ? WHERE id = ?").run(this.titled(name, row.id), JSON.stringify(value), JSON.stringify(about), picture, now, row.id);
      return row.id;
    }
    return this.insert(this.titled(name), JSON.stringify(value), JSON.stringify(about), picture);
  }

  rename(id: unknown, name: unknown) {
    const row = this.row(id);
    this.options.db.prepare("UPDATE combinations SET name = ?, updated_at = ? WHERE id = ?").run(this.titled(name, row.id), this.now(), row.id);
  }

  duplicate(id: unknown): string {
    const { name, mix, about, job } = this.row(id);
    const taken = new Set(this.view().map((each) => each.name.toLowerCase()));
    let next = "";
    for (let at = 1; !next || taken.has(next.toLowerCase()); at++) next = `${name.slice(0, 68)} (copy${at > 1 ? ` ${at}` : ""})`;
    return this.insert(next, mix, about, job);
  }

  favorite(id: unknown, on: unknown) {
    this.options.db.prepare("UPDATE combinations SET favorite = ? WHERE id = ?").run(on === true ? 1 : 0, this.row(id).id);
  }

  remove(id: unknown) {
    this.options.db.prepare("DELETE FROM combinations WHERE id = ?").run(this.row(id).id);
  }

  private insert(name: string, mix: string, about: string, job: string | null): string {
    const { n } = this.options.db.prepare("SELECT count(*) AS n FROM combinations").get() as { n: number };
    if (n >= MOST) throw new KnownError("There are too many combinations. Remove some first.");
    const id = randomUUID();
    this.options.db.prepare("INSERT INTO combinations (id, name, mix, about, job, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, name, mix, about, job, this.now(), this.now());
    return id;
  }

  private now() {
    return (this.options.now ?? Date.now)();
  }

  private row(id: unknown): Row {
    const row = typeof id === "string" ? (this.options.db.prepare("SELECT * FROM combinations WHERE id = ?").get(id) as Row | undefined) : undefined;
    if (!row) throw new KnownError("That combination doesn't exist anymore.", 404);
    return row;
  }

  /** A name that no other one has. */
  private titled(name: unknown, own: string | null = null): string {
    const title = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
    if (!title || title.length > 80) throw new KnownError("Give the combination a name of up to 80 characters.");
    const other = (this.options.db.prepare("SELECT id, name FROM combinations").all() as Pick<Row, "id" | "name">[]).find((each) => each.id !== own && each.name.toLowerCase() === title.toLowerCase());
    if (other) throw new KnownError("Another combination has that name. Choose a different one.", 409);
    return title;
  }
}
