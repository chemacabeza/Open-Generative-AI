import { useState } from "react";
import type { LocalModel } from "@/lib/models";
import { configure, triggersOf, type Woman, type WomanPrefs } from "@/lib/women";
import { CoverButton } from "../library/CoverButton";
import { FIELD } from "../library/shared";
import type { PreviewLibrary } from "../library/usePreviews";
import { Dialog } from "../photos/dialogs";
import { ModelSelect } from "./Advanced";
import { Portrait } from "./Portraits";
import type { WomenAct } from "./useWomen";

interface Props {
  woman: Woman;
  prefs: WomanPrefs;
  models: readonly LocalModel[];
  pictures: PreviewLibrary;
  actFor: (tell: (problem: string | null) => void) => WomenAct;
  onPrefs: (change: Partial<WomanPrefs>) => void;
  onGallery: () => void;
  onRemove: () => void;
  onClose: () => void;
}

export function EditWoman({ woman, prefs, models, pictures, actFor, onPrefs, onGallery, onRemove, onClose }: Props) {
  const [name, setName] = useState(woman.name);
  const [problem, setProblem] = useState<string | null>(null);
  const setup = configure(woman, prefs, models);
  const act = actFor(setProblem);
  return (
    <Dialog title={`Edit ${woman.name}`} onClose={onClose}>
      {(close) => (
        <form className="mt-4 grid gap-4" onSubmit={(event) => {
          event.preventDefault();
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
            </div>
          </div>
          {setup && (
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
