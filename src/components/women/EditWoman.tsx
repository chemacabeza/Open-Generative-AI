import { useState } from "react";
import { edit } from "@/lib/draft";
import type { LocalModel } from "@/lib/models";
import { NEW_PROFILE } from "@/lib/profile";
import { configure, triggersOf, type Extra, type Woman, type WomanPrefs } from "@/lib/women";
import { CoverButton } from "../library/CoverButton";
import { FIELD } from "../library/shared";
import type { PreviewLibrary } from "../library/usePreviews";
import { Dialog } from "../photos/dialogs";
import { ModelSelect } from "./Advanced";
import { Portrait } from "./Portraits";
import { Details } from "./create/DetailsForm";
import type { WomenAct } from "./useWomen";

interface Props {
  woman: Woman;
  prefs: WomanPrefs;
  models: readonly LocalModel[];
  extras: readonly Extra[];
  pictures: PreviewLibrary;
  actFor: (tell: (problem: string | null) => void) => WomenAct;
  onPrefs: (change: Partial<WomanPrefs>) => void;
  onGallery: () => void;
  /** Opens everything that can be written down about her. */
  onProfile: () => void;
  onRemove: () => void;
  onClose: () => void;
}

export function EditWoman({ woman, prefs, models, extras, pictures, actFor, onPrefs, onGallery, onProfile, onRemove, onClose }: Props) {
  const [name, setName] = useState(woman.name);
  const [problem, setProblem] = useState<string | null>(null);
  const [profile, setProfile] = useState(woman.profile ?? NEW_PROFILE);
  const [expression, setExpression] = useState(prefs.look.expression);
  const setup = configure(woman, prefs, models);
  const act = actFor(setProblem);
  return (
    <Dialog wide title={`Edit ${woman.name}`} onClose={onClose}>
      {(close) => (
        <form className="mt-4 grid gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (JSON.stringify(profile) !== JSON.stringify(woman.profile ?? NEW_PROFILE) || expression !== prefs.look.expression) {
            // A text of the user's own gets the changes too.
            const next = edit({ id: woman.id, name, profile: woman.profile ?? NEW_PROFILE, prefs, locks: [], edited: [] }, { profile, prefs: { look: { ...prefs.look, expression } } }, setup?.lora?.words ?? [], extras).prefs;
            return void act("save-profile", { id: woman.id, name, profile, prefs: next, photo: null }).then((done) => done && (onPrefs(next), close()));
          }
          if (name.trim() === woman.name) return close();
          void act("rename", { id: woman.id, name }).then((next) => next && close());
        }}>
          <div className="flex gap-4">
            <Portrait woman={woman} className="h-40 w-30 shrink-0 rounded-xl" />
            <div className="grid flex-1 content-start gap-2">
              <label className="text-sm font-semibold">
                Name
                <input required maxLength={60} className={`${FIELD} mt-1 rounded-xl font-normal`} value={name} onChange={({ target }) => setName(target.value)} />
              </label>
              {woman.loras[0] && <CoverButton sha256={woman.loras[0].sha256} act={pictures.actFor(setProblem)} label="Choose her cover from this computer" className="btn rounded-xl" onDone={setProblem}>Choose a cover…</CoverButton>}
              {(woman.gallery || (woman.album?.photos ?? 0) > 0) && <button type="button" className="btn rounded-xl" onClick={() => (close(), onGallery())}>Pick one from her gallery</button>}
              <button type="button" className="btn rounded-xl" onClick={() => (close(), onProfile())}>All looks and photography…</button>
            </div>
          </div>
          {!profile.age && !profile.country && woman.about && <p className="-mb-1 rounded-xl bg-wash px-3 py-2 text-sm">Her LoRA’s page says: {woman.about}. What you fill in here comes first, and is also written into her pictures.</p>}
          <Details name={null} profile={profile} expression={expression} automatic="As in her LoRA" onProfile={(next) => setProfile({ ...profile, ...next })} onExpression={setExpression} />
          <p className="text-sm text-soft">Her LoRA shows how she looks. Only what you choose here is added to her pictures.</p>
          {setup?.lora && (
            <>
              <ModelSelect models={setup.models} model={setup.model} chosen={prefs.model} onChange={(model) => onPrefs({ model, ratio: null, steps: null, guidance: null, sampler: null })} />
              <label className="text-sm font-semibold">
                LoRA strength: {setup.strength.toFixed(2)}
                <input type="range" min={0.05} max={1.5} step={0.05} className="mt-2 block w-full accent-cobalt" value={setup.strength} onChange={({ target }) => onPrefs({ strength: target.valueAsNumber })} />
                <span className="mt-1 flex items-center justify-between gap-2 font-normal text-soft">
                  {setup.lora.why}
                  {prefs.strength !== null && <button type="button" className="shrink-0 text-cobalt underline underline-offset-4" onClick={() => onPrefs({ strength: null })}>Automatic</button>}
                </span>
              </label>
              <p className="text-sm break-all text-soft">File: {setup.lora.name}. {triggersOf(setup.lora).length > 0 ? `Trigger words: ${triggersOf(setup.lora).join(", ")}.` : "It has no published trigger words."}{setup.lora.hair ? ` From her photographs: ${setup.lora.hair}.` : ""}</p>
            </>
          )}
          {(problem ?? woman.problem) && <p role="alert" className="rounded-xl bg-clay-wash px-3 py-2 text-sm">{problem ?? woman.problem}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-main rounded-xl">Save</button>
            <button type="button" className="btn rounded-xl" onClick={close}>Close</button>
            <button type="button" className="btn btn-risk ml-auto rounded-xl" onClick={() => (close(), onRemove())}>Remove from Women Studio</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
