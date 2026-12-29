import { useState } from "react";
import { APERTURE_EFFECT, buildNanoBananaPrompt, CAMERA_MAP, ENHANCE_TAGS, FOCAL_PERSPECTIVE, LENS_MAP, QUICK_PROMPTS } from "@/lib/cloud/catalog/promptUtils";
import { FIELD } from "./library/shared";

const GROUPS = { quality: "Quality", lighting: "Light", mood: "Mood", style: "Style" } as const;

/** Builds up a prompt from phrases. It works offline: nothing is sent to a language model. */
export function PromptTools({ prompt, onChange }: { prompt: string; onChange: (prompt: string) => void }) {
  const [camera, setCamera] = useState(Object.keys(CAMERA_MAP)[0]);
  const [lens, setLens] = useState(Object.keys(LENS_MAP)[0]);
  const [focal, setFocal] = useState(35);
  const [aperture, setAperture] = useState("f/4");
  const has = (phrase: string) => prompt.toLowerCase().includes(phrase.toLowerCase());
  const choice = (label: string, value: string | number, options: (string | number)[], set: (value: string) => void) => (
    <label className="text-sm font-semibold">
      {label}
      <select className={`${FIELD} mt-1 font-normal`} value={value} onChange={({ target }) => set(target.value)}>
        {options.map((each) => <option key={each}>{each}</option>)}
      </select>
    </label>
  );
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold">Improve the prompt</summary>
      <div className="mt-3 grid gap-3">
        <label className="text-sm font-semibold">
          Start from
          <select className={`${FIELD} mt-1 font-normal`} value="" onChange={({ target }) => target.value && onChange(QUICK_PROMPTS[Number(target.value)].prompt)}>
            <option value="">Choose a subject…</option>
            {QUICK_PROMPTS.map(({ label }, at) => <option key={label} value={at}>{label}</option>)}
          </select>
        </label>
        {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((group) => (
          <fieldset key={group}>
            <legend className="text-sm font-semibold">{GROUPS[group]}</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {ENHANCE_TAGS[group].map((tag) => (
                <button key={tag} type="button" disabled={has(tag)} className="rounded-tile border border-edge bg-card px-2 py-1 text-xs hover:border-cobalt hover:text-cobalt disabled:border-line disabled:text-soft" onClick={() => onChange([prompt.trimEnd(), tag].filter(Boolean).join(", "))}>
                  {tag}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="text-sm font-semibold">Camera</legend>
          {choice("Body", camera, Object.keys(CAMERA_MAP), setCamera)}
          {choice("Lens", lens, Object.keys(LENS_MAP), setLens)}
          {choice("Focal length (mm)", focal, Object.keys(FOCAL_PERSPECTIVE), (value) => setFocal(Number(value)))}
          {choice("Aperture", aperture, Object.keys(APERTURE_EFFECT), setAperture)}
          <button type="button" className="btn col-span-2" disabled={!prompt.trim() || has("shot on a ")} onClick={() => onChange(buildNanoBananaPrompt(prompt.trim(), camera, lens, focal, aperture))}>
            Add this camera to the prompt
          </button>
        </fieldset>
      </div>
    </details>
  );
}
