/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useState } from "react";
import { PHOTOGRAPHY, PLACES } from "@/lib/looks";
import { SCENE_CARDS, type Combination, type SceneId } from "@/lib/mixer";
import type { LoraMix } from "@/lib/models";
import type { Woman } from "@/lib/women";
import { FIELD } from "../library/shared";
import { Portrait } from "../women/Portraits";

interface Props {
  all: readonly Combination[];
  /** Mixes that were saved in the LoRA Manager. They work here too. */
  older: readonly LoraMix[];
  women: readonly Woman[];
  editing: string | null;
  onUse: (each: Combination) => void;
  onEdit: (each: Combination) => void;
  onOlder: (mix: LoraMix) => void;
  act: (action: string, body: object) => Promise<unknown>;
  onRemove: (each: Combination) => void;
}

export function Combinations({ all, older, women, editing, onUse, onEdit, onOlder, act, onRemove }: Props) {
  const [naming, setNaming] = useState<string | null>(null);
  const button = "btn min-h-9 rounded-lg px-2 text-sm";
  return (
    <section aria-labelledby="combinations" className="mt-8">
      <h3 id="combinations" className="font-display text-2xl font-semibold">My Looks</h3>
      {all.length + older.length === 0 && <p className="mt-1 text-soft">Nothing saved yet. Press “Save Combination” to keep a look with all of its settings.</p>}
      <ul aria-label="My Looks" className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        {all.map((each) => {
          const faces = each.mix.people.flatMap(({ id }) => women.find((woman) => woman.id === id) ?? []);
          const scene = each.mix.background === "auto" ? SCENE_CARDS[each.mix.scene as SceneId]?.label : (PLACES[each.mix.background]?.label ?? each.mix.background), photo = PHOTOGRAPHY[each.mix.photo]?.label;
          return (
            <li key={each.id} aria-label={each.name} className={`flex flex-col overflow-hidden rounded-2xl border bg-card ${editing === each.id ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
              <button type="button" aria-label={`Open ${each.name}`} className="flex aspect-[3/2] overflow-hidden bg-mat" onClick={() => onUse(each)}>
                {each.picture ? <img src={each.picture} alt="" loading="lazy" className="size-full object-cover object-top" /> : faces.map((woman) => <Portrait key={woman.id} woman={woman} className="h-full min-w-0 flex-1" />)}
              </button>
              <div className="flex flex-1 flex-col gap-2 p-3">
                {naming === each.id ? (
                  <form className="flex gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    void act("rename", { id: each.id, name: String(new FormData(event.currentTarget).get("name")) }).then((done) => done && setNaming(null));
                  }}>
                    <input name="name" autoFocus required maxLength={80} aria-label="New name" defaultValue={each.name} className={`${FIELD} rounded-lg`} />
                    <button type="submit" className={button}>Save</button>
                  </form>
                ) : <p className="font-display text-lg leading-tight font-semibold break-words">{each.name}</p>}
                <p className="text-sm break-words text-soft">{[each.people.join(", "), scene, photo, each.modelName, each.mix.seed !== null && `seed ${each.mix.seed}`].filter(Boolean).join(" · ")}</p>
                <button type="button" className="btn btn-main mt-auto rounded-xl" aria-label={`Use combination ${each.name}`} onClick={() => onUse(each)}>Use Combination</button>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className={button} aria-label={`Edit ${each.name}`} onClick={() => onEdit(each)}>Edit</button>
                  <button type="button" className={button} aria-label={`Rename ${each.name}`} onClick={() => setNaming(naming === each.id ? null : each.id)}>Rename</button>
                  <button type="button" className={button} aria-label={`Duplicate ${each.name}`} onClick={() => void act("duplicate", { id: each.id })}>Duplicate</button>
                  <button type="button" aria-pressed={each.favorite} className={`${button} ${each.favorite ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} aria-label={`Favorite ${each.name}`} onClick={() => void act("favorite", { id: each.id, on: !each.favorite })}>{each.favorite ? "♥" : "♡"}</button>
                  <button type="button" className={`${button} btn-risk`} aria-label={`Remove ${each.name}`} onClick={() => onRemove(each)}>Remove</button>
                </div>
              </div>
            </li>
          );
        })}
        {older.map((mix) => (
          <li key={mix.id} aria-label={mix.name} className="flex flex-col gap-2 rounded-2xl border border-line bg-card p-3">
            <p className="font-display text-lg leading-tight font-semibold break-words">{mix.name}</p>
            <p className="text-sm break-words text-soft">Saved mix: {mix.loras.map(({ name, strength }) => `${name} ${strength.toFixed(2)}`).join(", ")}</p>
            <button type="button" className="btn btn-main mt-auto rounded-xl" aria-label={`Use combination ${mix.name}`} onClick={() => onOlder(mix)}>Use Combination</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
