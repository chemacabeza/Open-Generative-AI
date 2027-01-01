import { useState } from "react";
import { nationalityOf } from "@/lib/countries";
import { flagsOf, linesOf, optionOf, originOf, resolved, stature, TRAIT_LABEL, TRAIT_NAMES } from "@/lib/profile";
import { filterWomen, NO_FILTER } from "@/lib/womenFilter";
import { describeLook, isCreated, type Candidate, type Woman } from "@/lib/women";
import { Fact, Facts, FIELD, plural } from "../../library/shared";
import { Dialog } from "../../photos/dialogs";
import { FirstPicture, Portrait } from "../Portraits";
import type { WomenAct } from "../useWomen";
import { Filters } from "./Filters";

interface Props {
  women: readonly Woman[];
  removed: readonly { id: string; name: string }[];
  candidates: readonly Candidate[];
  act: WomenAct;
  making: ReadonlySet<string>;
  /** Why no picture can be started now. */
  blocked: boolean;
  /** Makes a picture of her with what is set already. */
  onQuick: (woman: Woman) => void;
  onPhotograph: (woman: Woman) => void;
  onEdit: (woman: Woman) => void;
  onCopy: (woman: Woman) => void;
  onRemove: (woman: Woman) => void;
  onNew: () => void;
}

/** Everybody from "Create a Woman", as large cards. */
export function Saved({ women, removed, candidates, act, making, blocked, onQuick, onPhotograph, onEdit, onCopy, onRemove, onNew }: Props) {
  const [filter, setFilter] = useState(NO_FILTER);
  const [open, setOpen] = useState<string | null>(null);
  const mine = women.filter(({ id }) => isCreated(id));
  const shown = filterWomen(mine, filter);
  const one = mine.find(({ id }) => id === open);
  return (
    <section aria-label="Saved Characters" className="grid gap-4">
      {mine.length > 0 && (
        <div className="grid gap-3 rounded-2xl border border-line bg-card p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" aria-label="Search saved characters" placeholder="Search by name or place" className={`${FIELD} max-w-md flex-1 rounded-xl`} value={filter.text} onChange={({ target }) => setFilter({ ...filter, text: target.value })} />
            <button type="button" aria-pressed={filter.favorites} aria-label="Only favorite characters" className={`btn rounded-xl text-lg ${filter.favorites ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setFilter({ ...filter, favorites: !filter.favorites })}>{filter.favorites ? "♥" : "♡"}</button>
            <p role="status" className="text-sm text-soft">{shown.length === mine.length ? plural(mine.length, "character") : `${shown.length} of ${plural(mine.length, "character")}`}</p>
            <button type="button" className="btn btn-main ml-auto rounded-xl" onClick={onNew}>+ Create a Woman</button>
          </div>
          <Filters wide women={mine} filter={filter} onFilter={setFilter} />
        </div>
      )}
      {mine.length === 0 ? (
        <div className="grid justify-items-center gap-4 rounded-2xl bg-wash px-6 py-16 text-center">
          <p className="font-display text-2xl font-semibold">Nobody is saved yet</p>
          <p className="max-w-[52ch] leading-relaxed">Choose a nationality, an age, a height and where she is from. Everything else is filled in, and she waits here with her pictures.</p>
          <button type="button" className="btn btn-main min-h-12 rounded-xl px-6" onClick={onNew}>Create a Woman</button>
        </div>
      ) : shown.length === 0 && <p className="rounded-2xl bg-wash p-6">Nobody fits all of these filters. Take one away to see more.</p>}
      <ul aria-label="Characters" className="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,46%),1fr))] gap-4 max-sm:gap-2.5">
        {shown.map((woman) => {
          const { profile } = woman;
          return (
            <li key={woman.id} aria-label={woman.name} className="group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-card transition duration-200 hover:border-cobalt motion-safe:hover:-translate-y-0.5">
              <button type="button" aria-label={`Open the profile of ${woman.name}`} className="relative block overflow-hidden text-left" onClick={() => setOpen(woman.id)}>
                <Portrait plain woman={woman} className="aspect-[3/4] w-full transition duration-300 motion-safe:group-hover:scale-105" />
                <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent px-3.5 pt-14 pb-3 text-white">
                  <span className="flex items-center gap-2 font-display text-2xl leading-tight font-semibold"><span className="line-clamp-2 min-w-0 break-words">{woman.name}</span>{profile && <span className="text-xl">{flagsOf(profile)}</span>}</span>
                  {linesOf(woman).map((line) => <span key={line} className="block text-sm leading-snug">{line}</span>)}
                </span>
              </button>
              <FirstPicture woman={woman} making={making.has(woman.id)} blocked={blocked} onQuick={onQuick} className="absolute inset-x-6 top-14 max-sm:inset-x-3" />
              <button type="button" aria-pressed={woman.favorite} aria-label={`Favorite: ${woman.name}`} className={`absolute top-2 right-2 flex size-10 items-center justify-center rounded-full bg-black/45 text-xl transition hover:bg-black/70 ${woman.favorite ? "text-[#ff8ba0]" : "text-white"}`} onClick={() => void act("favorite", { id: woman.id, on: !woman.favorite })}>{woman.favorite ? "♥" : "♡"}</button>
              <p className="px-3.5 pt-2.5 text-sm text-soft">{plural(woman.images, "picture")}{woman.loras.length > 0 ? ` · ${plural(woman.loras.length, "LoRA")}` : ""}</p>
              <div className="mt-auto grid grid-cols-2 gap-2 p-3">
                <button type="button" aria-label={`Generate Image: ${woman.name}`} className="btn btn-main col-span-2 rounded-xl" disabled={blocked || woman.problem !== null} onClick={() => onQuick(woman)}>Generate Image</button>
                <button type="button" aria-label={`View gallery: ${woman.name}`} className="btn col-span-2 rounded-xl" onClick={() => onPhotograph(woman)}>Gallery</button>
                <button type="button" aria-label={`Edit ${woman.name}`} className="btn rounded-xl px-2" onClick={() => onEdit(woman)}>Edit</button>
                <button type="button" aria-label={`Profile of ${woman.name}`} className="btn rounded-xl px-2" onClick={() => setOpen(woman.id)}>Profile</button>
              </div>
            </li>
          );
        })}
      </ul>
      {removed.length > 0 && (
        <details className="text-sm">
          <summary className="w-fit cursor-pointer font-medium text-soft">Removed characters ({removed.length})</summary>
          <ul aria-label="Removed characters" className="mt-2 flex flex-wrap gap-2">{removed.map(({ id, name }) => <li key={id}><button type="button" className="btn rounded-xl" onClick={() => void act("restore", { id })}>Bring back {name}</button></li>)}</ul>
        </details>
      )}
      {one && <Sheet woman={one} candidates={candidates} act={act} onClose={() => setOpen(null)} onEdit={() => onEdit(one)} onPhotograph={() => onPhotograph(one)} onCopy={() => onCopy(one)} onRemove={() => onRemove(one)} />}
    </section>
  );
}

/** Everything that is known about her, in one place. */
function Sheet({ woman, candidates, act, onClose, onEdit, onPhotograph, onCopy, onRemove }: { woman: Woman; candidates: readonly Candidate[]; act: WomenAct; onClose: () => void; onEdit: () => void; onPhotograph: () => void; onCopy: () => void; onRemove: () => void }) {
  const [lora, setLora] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { profile } = woman;
  const found = profile && resolved(profile);
  const origin = profile ? originOf(profile) : "";
  return (
    <Dialog wide title={woman.name} onClose={onClose}>
      {(close) => (
        <div className="mt-4 grid gap-5 sm:grid-cols-[14rem_minmax(0,1fr)]">
          <div className="grid content-start gap-2">
            <Portrait woman={woman} className="aspect-[3/4] w-full rounded-xl" />
            <button type="button" className="btn btn-main rounded-xl" onClick={() => (close(), onPhotograph())}>Photograph her</button>
            <button type="button" className="btn rounded-xl" onClick={() => (close(), onEdit())}>Edit</button>
            <button type="button" className="btn rounded-xl" onClick={() => (close(), onCopy())}>Start another from her</button>
            <button type="button" className="btn btn-risk rounded-xl" onClick={() => (close(), onRemove())}>Remove</button>
          </div>
          <div className="min-w-0">
            {profile && (
              <Facts>
                {profile.nationalities.length > 0 && <Fact name="Nationality">{flagsOf(profile)} {profile.nationalities.map(nationalityOf).join(", ")}</Fact>}
                {origin && <Fact name="Origin">{origin}</Fact>}
                {profile.age && <Fact name="Age">{profile.age}</Fact>}
                {profile.height && <Fact name="Height">{profile.height} cm, {stature(profile.height)}</Fact>}
                {profile.occupation && <Fact name="Occupation">{profile.occupation}</Fact>}
                {TRAIT_NAMES.map((trait) => found?.[trait] && <Fact key={trait} name={TRAIT_LABEL[trait]}>{optionOf(trait, found[trait])?.label}{profile.traits[trait] === "auto" ? " (automatic)" : ""}</Fact>)}
                <Fact name="Pictures">{woman.images}</Fact>
                {woman.looks.length > 0 && <Fact name="Favorite settings">{woman.looks.map(describeLook).join("; ")}</Fact>}
                <Fact name="Character ID"><code className="text-xs break-all select-all">{woman.id}</code></Fact>
              </Facts>
            )}
            <div className="mt-5 rounded-xl bg-wash p-3.5 text-sm leading-relaxed">
              <h3 className="font-semibold">Her LoRA</h3>
              {woman.loras.length > 0 ? (
                <>
                  <p>{woman.loras.map(({ name }) => name).join(", ")}</p>
                  <button type="button" className="btn mt-2 rounded-xl" onClick={() => void act("unlink", { id: woman.id })}>Stop using it</button>
                </>
              ) : (
                <>
                  <p>She works without one. Her face can then differ a little from picture to picture. If you ever train a LoRA of her, choose it here.</p>
                  {candidates.length > 0 && (
                    <form className="mt-2 grid gap-2" onSubmit={(event) => (event.preventDefault(), void act("link", { id: woman.id, sha256: lora, confirmed }).then((done) => done && setLora("")))}>
                      <select aria-label="LoRA that shows her" className={`${FIELD} rounded-xl`} value={lora} onChange={({ target }) => setLora(target.value)}>
                        <option value="">Choose a LoRA…</option>
                        {candidates.map(({ sha256, name }) => <option key={sha256} value={sha256}>{name}</option>)}
                      </select>
                      {lora && <><label className="flex items-start gap-2"><input type="checkbox" className="mt-1 size-4 shrink-0 accent-cobalt" checked={confirmed} onChange={({ target }) => setConfirmed(target.checked)} /><span>It shows an adult, and I may use this LoRA.</span></label><button type="submit" className="btn rounded-xl" disabled={!confirmed}>Use this LoRA for her</button></>}
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
