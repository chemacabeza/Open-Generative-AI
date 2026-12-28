import { expect, it } from "vitest";
import { charactersOf, filtered, sortCharacters, versionFor } from "../../src/components/library/characters";
import { describe as describeLoras } from "../../src/components/library/describe";
import type { LocalLora } from "../../src/lib/models";
import type { PreviewState } from "../../src/lib/previews";
import { alike, judge, type Quality } from "../../src/lib/quality";

const sha = (digit: string) => digit.repeat(64);
const lora = (digit: string, name: string, more: Partial<LocalLora> = {}): LocalLora => ({ sha256: sha(digit), name, path: `/loras/${name}.safetensors`, copies: [], family: "sdxl", kind: "LoRA", size: 1, words: [], preview: false, modified: 1, ...more });
const model = (id: number, name: string, unique: number) => ({ id, name, unique, here: unique, images: unique, versions: [], strength: null, cover: null, url: "", creator: "me" });
const previews = {
  models: [model(1, "aaju", 15), model(2, "emma", 10), model(3, "emma", 12)],
  matches: { [sha("a")]: { model: 1, version: 1, by: "sha256" }, [sha("c")]: { model: 2, version: 2, by: "sha256" }, [sha("e")]: { model: 3, version: 3, by: "sha256" } },
  kin: { [sha("b")]: { model: 1, by: "training" }, [sha("d")]: { model: 2, by: "training" } },
  covers: {}, tested: { [sha("b")]: 0.7 }, likeness: { [sha("b")]: 0.76, [sha("d")]: 0.31 }, used: { [sha("e")]: 4 },
} as unknown as PreviewState;
const files = [lora("a", "aaju_lora"), lora("b", "aaju_sdxl_v1"), lora("c", "emma"), lora("d", "emma_sdxl_v1"), lora("e", "emma_lora", { family: "sd1" }), lora("f", "aaju")];
const all = charactersOf(describeLoras(files, null, previews));
const by = (key: string) => all.find((each) => each.key === key)!;

it("makes one card per person, and never joins two people because of a name", () => {
  expect(all.map(({ key, name, versions }) => [key, name, versions.length])).toEqual([["person-1", "Aaju", 2], ["person-2", "Emma", 2], ["person-3", "Emma 2", 1], [`lora-${sha("f")}`, "aaju", 1]]);
});

it("chooses the version by what was proven, the checkpoint and the user", () => {
  const pick = (key: string, family: "sdxl" | "sd1" | undefined = "sdxl", saved = {}) => versionFor(by(key), family, saved, previews);
  expect(pick("person-1")).toMatchObject({ lora: { name: "aaju_sdxl_v1", advised: 0.7 }, chosen: false });
  expect(pick("person-2").lora.name).toBe("emma"); // the training wasn't alike enough
  expect(pick("person-1", "sdxl", { "person-1": sha("a") })).toMatchObject({ lora: { name: "aaju_lora" }, chosen: true });
  expect(pick("person-1", "sdxl", { "person-1": sha("9") }).chosen).toBe(false); // that file is gone
  expect(pick("person-3").lora.name).toBe("emma_lora"); // the only one, though it needs another checkpoint
});

it("filters and sorts characters", () => {
  const lists = { favorites: [sha("a")], recent: [sha("e"), sha("b"), sha("a")], selected: [sha("d")] };
  const names = (filter: Parameters<typeof filtered>[1]) => filtered(all, filter, lists).map(({ key }) => key);
  expect(names("civitai")).toHaveLength(3);
  expect(names("trained")).toEqual(["person-1", "person-2"]);
  expect(names("favorites")).toEqual(["person-1"]);
  expect(names("recent")).toEqual(["person-3", "person-1"]);
  expect(names("selected")).toEqual(["person-2"]);
  const sorted = (sort: Parameters<typeof sortCharacters>[1]) => sortCharacters(all, sort, { previews, family: "sdxl", favorites: [] }).map(({ key }) => key);
  expect(sorted("used")[0]).toBe("person-3");
  expect(sorted("photographs").slice(0, 3)).toEqual(["person-1", "person-3", "person-2"]);
  expect(sorted("results")[0]).toBe("person-1");
  expect(sorted("recommended").at(-1)).toBe("person-3"); // it doesn't work with this checkpoint
});

const good: Quality = { width: 896, height: 1152, faces: 1, box: [0.35, 0.15, 0.3, 0.3], sure: 0.94, turn: 0.1, sharp: 200, light: 135, contrast: 45, print: "ff00ff00ff00ff00" };
it("prefers a clear, bright portrait of one person", () => {
  const best = judge(good);
  expect(best).toEqual({ score: 100, notes: [] });
  const worse: [Partial<Quality>, string][] = [[{ sharp: 4 }, "Blurry"], [{ light: 35 }, "Dark"], [{ faces: 2 }, "Shows more than one person"], [{ faces: 0, box: null }, "No face can be seen"], [{ box: [0.35, 0, 0.3, 0.3] }, "The face is cut off"], [{ width: 400, height: 500 }, "Small"], [{ turn: 0.9 }, "Looks away"]];
  for (const [change, note] of worse) {
    const { score, notes } = judge({ ...good, ...change });
    expect(score).toBeLessThan(best.score);
    expect(notes).toContain(note);
  }
  expect(judge(good, { expression: "gentle smile", accessories: "dark sunglasses" }).notes).toContain("Something covers the face");
});

it("recognizes a smaller copy of the same photograph", () => {
  expect(alike("ff00ff00ff00ff00", "ff00ff00ff00ff03")).toBe(true);
  expect(alike("ff00ff00ff00ff00", "00ff00ff00ff00ff")).toBe(false);
});
