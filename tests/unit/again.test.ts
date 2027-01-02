import { describe, expect, it } from "vitest";
import { againWith, sameAgain } from "@/lib/again";
import type { JobView } from "@/lib/jobs";
import { EMPTY_MIX } from "@/lib/mixer";
import { DEFAULT_LOCAL_SETTINGS, localModelInfo, type Family, type LocalModel, type Variant } from "@/lib/models";

const model = (id: string, family: Family = "sdxl", variant: Variant = "standard", available = true): LocalModel => ({ id, name: id, path: `/${id}`, family, variant, size: 1, sha256: null, source: null, available });
const lora = (sha256: string) => ({ sha256, name: sha256, strength: 0.7, modelId: null, versionId: null, versionName: null });
const person = (sha256: string) => ({ lora: sha256, name: sha256, prompt: "p", face: "f", extras: [] });
const job = (settings: object = {}) => ({ id: "1", mode: "local", model: "real", prompt: "three women", aspectRatio: "16:9", status: "failed", settings: { ...DEFAULT_LOCAL_SETTINGS, steps: 30, guidance: 6, seed: 2223152487, ...settings } }) as unknown as JobView;
const real = model("real"), art = model("art");
const several = { loras: [lora("a"), lora("b")], people: [person("a"), person("b")], mixer: EMPTY_MIX };
const known = ["a", "b"].map((sha256) => ({ sha256, family: "sdxl" as Family }));
const other = (to: LocalModel, settings?: object, was: LocalModel | null = real) => againWith(job(settings), was ? localModelInfo(was) : undefined, localModelInfo(to), to, known);

describe("making a picture again", () => {
  it("never repeats the seed of a scene that didn't work, and keeps everything else", () => {
    const again = sameAgain(job(several));
    expect(again).toMatchObject({ mode: "local", model: "real", prompt: "three women", aspectRatio: "16:9", settings: { steps: 30, seed: null, people: several.people } });
    expect(again).not.toHaveProperty("id");
  });

  it("keeps the seed of a picture without several people, which failed for another reason", () => {
    expect(sameAgain(job()).settings!.seed).toBe(2223152487);
    expect(sameAgain(job({ loras: [lora("a")], people: [person("a")] })).settings!.seed).toBe(2223152487);
  });

  it("uses exactly the model that was chosen", () => {
    const next = other(art, several)!;
    expect(next).toMatchObject({ model: "art", settings: { steps: 30, guidance: 6, seed: null, mixer: { model: "art" } } });
  });

  it("gives another kind of model its own steps, guidance and sampler", () => {
    expect(other(model("fast", "sdxl", "lightning"), several)).toMatchObject({ model: "fast", settings: { steps: 8, guidance: 1, sampler: "euler", mixer: { model: "fast", steps: null, guidance: null } } });
  });

  it("offers nothing that can't work: another family's LoRAs, a missing file, or the same model", () => {
    expect(other(model("old", "sd1"), several)).toBeNull();
    const square = { ...job(), aspectRatio: "1:1" }; // without LoRAs any model with that shape will do
    expect(againWith(square, localModelInfo(real), localModelInfo(model("old", "sd1")), model("old", "sd1"), known)).toMatchObject({ model: "old" });
    expect(other(model("old", "sd1"))).toBeNull(); // it has no 16:9
    expect(other(model("gone", "sdxl", "standard", false))).toBeNull();
    expect(other(real)).toBeNull();
    expect(other(art, { loras: [lora("unknown")] })).toBeNull();
    // What counts is what the LoRAs are made for, also when the model of the image is gone.
    expect(other(art, several, null)).toMatchObject({ model: "art", settings: { steps: 20 } });
    expect(other(model("flux", "flux", "flux-dev"), several, null)).toBeNull();
  });
});
