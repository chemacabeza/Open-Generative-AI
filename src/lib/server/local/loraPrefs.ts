import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LORA_LIMITS, LORA_SORTS, LORA_TILES, type AppliedLora, type LoraMix, type LoraPrefs, type LoraSort, type LoraTiles } from "../../models";
import { ModelError } from "./checkpoint";

const EMPTY: LoraPrefs = { view: "grid", tiles: "medium", sort: "name", favorites: [], mixes: [] };
const MAX_MIXES = 200;
const MAX_FAVORITES = 5000;
const SHA256 = /^[0-9a-f]{64}$/;

/** Favorites and mixes, in the user's own data folder. They name adapters by content, so files can move. */
export class LoraPreferences {
  private readonly file: string;
  private saved: LoraPrefs;

  constructor(folder: string) {
    this.file = path.join(folder, "lora-prefs.json");
    const { prefs, upgraded } = read(this.file);
    this.saved = prefs;
    try {
      if (upgraded) this.write(prefs);
    } catch {
      // The next change saves it.
    }
  }

  view() {
    return this.saved;
  }

  show(view: unknown) {
    if (view !== "grid" && view !== "list") throw new ModelError("Choose the grid or the list.");
    this.write({ ...this.saved, view });
  }

  resize(tiles: unknown) {
    if (typeof tiles !== "string" || !Object.hasOwn(LORA_TILES, tiles)) throw new ModelError("That size doesn't exist.");
    this.write({ ...this.saved, tiles: tiles as LoraTiles });
  }

  order(sort: unknown) {
    if (typeof sort !== "string" || !Object.hasOwn(LORA_SORTS, sort)) throw new ModelError("That order doesn't exist.");
    this.write({ ...this.saved, sort: sort as LoraSort });
  }

  favorite(sha256: unknown, on: unknown) {
    if (typeof sha256 !== "string" || !SHA256.test(sha256) || typeof on !== "boolean") throw new ModelError("That isn't a LoRA.");
    const rest = this.saved.favorites.filter((each) => each !== sha256);
    if (on && rest.length >= MAX_FAVORITES) throw new ModelError("There are too many favorites. Remove some first.");
    this.write({ ...this.saved, favorites: on ? [...rest, sha256] : rest });
  }

  /** Saves a mix, in place of one with the same name. */
  save(name: unknown, loras: AppliedLora[]) {
    const title = titleOf(name);
    if (loras.length === 0) throw new ModelError("Add a LoRA to the mix first.");
    const mixes = this.saved.mixes.filter((mix) => mix.name !== title);
    if (mixes.length >= MAX_MIXES) throw new ModelError("There are too many mixes. Delete some first.");
    this.write({ ...this.saved, mixes: inOrder([...mixes, { id: this.saved.mixes.find((mix) => mix.name === title)?.id ?? randomUUID(), name: title, loras }]) });
  }

  /** Only the name changes. */
  rename(id: unknown, name: unknown) {
    const mix = this.saved.mixes.find((each) => each.id === id);
    if (!mix) throw new ModelError("That mix doesn't exist anymore.");
    const title = titleOf(name);
    if (this.saved.mixes.some((each) => each !== mix && each.name.toLowerCase() === title.toLowerCase())) throw new ModelError("Another mix has that name.");
    this.write({ ...this.saved, mixes: inOrder(this.saved.mixes.map((each) => (each === mix ? { ...mix, name: title } : each))) });
  }

  remove(id: unknown) {
    this.write({ ...this.saved, mixes: this.saved.mixes.filter((mix) => mix.id !== id) });
  }

  private write(next: LoraPrefs) {
    try {
      writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600, flush: true });
      renameSync(`${this.file}.tmp`, this.file);
    } catch {
      throw new ModelError("That couldn't be saved, so nothing changed. Check that your disk has space and your data folder is writable.");
    }
    this.saved = next;
  }
}

function titleOf(name: unknown) {
  const title = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  if (!title || title.length > 80) throw new ModelError("Give the mix a name of up to 80 characters.");
  return title;
}
const inOrder = (mixes: LoraMix[]) => mixes.sort((a, b) => a.name.localeCompare(b.name));

const [LOW, HIGH] = LORA_LIMITS.strength;
const isLora = (each: Partial<AppliedLora> | null) => typeof each?.sha256 === "string" && SHA256.test(each.sha256) && typeof each.name === "string" && typeof each.strength === "number" && each.strength >= LOW && each.strength <= HIGH;
const isMix = (mix: Partial<LoraMix> | null) => typeof mix?.name === "string" && Array.isArray(mix.loras) && mix.loras.length > 0 && mix.loras.every(isLora);

/** Files from version 0.4.5 have no order, and mixes without an ID. */
function read(file: string): { prefs: LoraPrefs; upgraded: boolean } {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { prefs: EMPTY, upgraded: false };
  }
  try {
    const { view, tiles, sort, favorites, mixes } = JSON.parse(text) as Partial<LoraPrefs>;
    if (Array.isArray(favorites) && Array.isArray(mixes) && mixes.every(isMix)) {
      const prefs: LoraPrefs = {
        view: view === "list" ? "list" : "grid",
        tiles: tiles && Object.hasOwn(LORA_TILES, tiles) ? tiles : "medium",
        sort: sort && Object.hasOwn(LORA_SORTS, sort) ? sort : "name",
        favorites: favorites.filter((each) => typeof each === "string"),
        mixes: mixes.map((mix) => (typeof mix.id === "string" ? mix : { ...mix, id: randomUUID() })),
      };
      return { prefs, upgraded: mixes.some((mix) => typeof mix.id !== "string") };
    }
  } catch {}
  renameSync(file, `${file}.damaged`); // kept for inspection, never overwritten
  return { prefs: EMPTY, upgraded: false };
}
