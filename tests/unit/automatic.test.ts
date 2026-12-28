import { expect, it } from "vitest";
import { automatic, type Person } from "../../src/lib/automatic";
import type { LocalModel } from "../../src/lib/models";

const sha = (digit: string) => digit.repeat(64);
const model = (id: string, name: string, family: string) => ({ id, name, family, path: `/models/${name}.safetensors`, available: true, variant: "standard" }) as unknown as LocalModel;
const models = [model("m1", "sd_xl_base_1.0", "sdxl"), model("m2", "old", "sd1")];
const person = (digit: string, name: string, words: string[], strength = 0.8) => ({ id: name, name, lora: { sha256: sha(digit), name, family: "sdxl", words, strength, version: null, trained: false } }) as unknown as Person;
const used = (each: Person, strength: number) => ({ sha256: each.lora.sha256, name: each.name, strength, modelId: null, versionId: null, versionName: null });
const ana = person("a", "ana", ["anaword"]);
const eva = person("b", "eva", ["evaword"]);

it("sets everything for one woman, with the strength that was chosen", () => {
  const { input, note } = automatic([ana], [used(ana, 0.65)], models)!;
  expect(input).toMatchObject({ mode: "local", model: "m1", settings: { loras: [{ sha256: sha("a"), strength: 0.65 }] } });
  expect(input.prompt).toMatch(/^anaword, /);
  expect(input.settings!.negativePrompt).not.toBe("");
  expect(note).toBeNull();
});

it("keeps several women apart as well as it can, and says that faces can mix", () => {
  const { input, note } = automatic([ana, eva], [used(ana, 1), used(eva, 1)], models)!;
  expect(input.prompt).toMatch(/two distinct adult women.*on the left anaword; on the right evaword/);
  expect(input.settings!.loras!.map(({ strength }) => strength)).toEqual([0.75, 0.75]);
  expect(input.settings!.negativePrompt).not.toMatch(/duplicate person/i); // two people are wanted
  expect(input.woman).toBeUndefined();
  expect(note).toMatch(/faces can mix/);
});

it("adds the words of a style once, and gives up without a person or a checkpoint", () => {
  expect(automatic([ana], [used(ana, 0.8)], models, null, ["neon", "anaword"])!.input.prompt).toMatch(/^neon, anaword, /);
  expect(automatic([], [], models)).toBeNull();
  expect(automatic([ana], [used(ana, 0.8)], [models[1]])).toBeNull();
});
