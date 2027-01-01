/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useState, type ReactNode } from "react";
import type { JobView } from "@/lib/jobs";
import { CHOICES, isCurrent, type Look, type Scene, type Woman, type WomanPrefs } from "@/lib/women";
import { FIELD } from "../library/shared";
import { Dialog } from "../photos/dialogs";
import { imageOf } from "./Stage";

type What = "clothing" | "location" | "pose" | "expression";
const LABEL: Record<What, string> = { clothing: "Change Clothing", location: "Change Location", pose: "Change Pose", expression: "Change Expression" };
const EXAMPLE: Record<What, string> = { clothing: "a green silk blouse and black trousers", location: "in a small bookshop in Triana", pose: "leaning against a wall with folded arms", expression: "laughing with closed eyes" };

interface Props {
  woman: Woman;
  prefs: WomanPrefs;
  photographs: readonly JobView[];
  /** Why no picture can be started now. */
  blocked: boolean;
  onKeep: (keep: boolean) => void;
  /** One more picture of her, with this changed. */
  onPhotograph: (change: { look: Look; scene: Scene | null } | null) => void;
  /** A new profile picture that doesn't begin with the last one. */
  onAnew: () => void;
  onProfilePicture: (job: JobView) => void;
  /** One more button, below Generate Another Photo. */
  children?: ReactNode;
}

/** More pictures of the same invented woman. Her profile is only read here, never changed. */
export function Same({ woman, prefs, photographs, blocked, onKeep, onPhotograph, onAnew, onProfilePicture, children }: Props) {
  const [open, setOpen] = useState<What | "picture" | null>(null);
  const finished = photographs.filter(({ status }) => status === "completed");
  const { portrait } = woman;
  const current = isCurrent(woman);
  const button = "btn rounded-xl px-2";
  return (
    <section aria-label="Same character" className="grid grid-cols-1 gap-3 rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center gap-3">
        {woman.cover && <img src={woman.cover} alt="" className="h-20 w-15 shrink-0 rounded-lg object-cover object-top" />}
        <div className="min-w-0">
          <label className="flex cursor-pointer items-center gap-2.5 font-semibold">
            <input type="checkbox" role="switch" className="size-5 shrink-0 accent-cobalt" checked={prefs.keep} onChange={({ target }) => onKeep(target.checked)} />
            Keep Same Character
          </label>
          <p className="mt-1 text-sm leading-snug text-soft">
            {!prefs.keep ? "New pictures follow her profile, but her face may differ." : !portrait ? "It begins with her first picture." : current ? "New pictures begin with the face of her profile picture." : "Her profile was changed after this picture was made, so new ones follow the profile."}
          </p>
        </div>
      </div>
      {portrait && !current && <button type="button" className={button} disabled={blocked} onClick={onAnew}>Generate New Profile Picture</button>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={`${button} col-span-2 border-cobalt text-cobalt`} disabled={blocked} onClick={() => onPhotograph(null)}>Generate Another Photo</button>
        {children}
        {(Object.keys(LABEL) as What[]).map((what) => <button key={what} type="button" className={button} onClick={() => setOpen(what)}>{LABEL[what]}</button>)}
        <button type="button" className={`${button} col-span-2`} disabled={finished.length === 0} onClick={() => setOpen("picture")}>Choose Profile Picture</button>
      </div>
      {open === "picture" && (
        <Dialog wide title="Choose Profile Picture" onClose={() => setOpen(null)}>
          {(close) => (
            <>
              <p className="mt-2 text-sm text-soft">It is shown on her card, and new pictures keep this face. Her profile stays as it is.</p>
              <ul aria-label={`Pictures of ${woman.name}`} className="mt-3 grid max-h-[60vh] grid-cols-3 gap-3 overflow-y-auto p-1 sm:grid-cols-5">
                {finished.map((job, at) => (
                  <li key={job.id}>
                    <button type="button" aria-label={`Use picture ${at + 1} as her profile picture`} aria-pressed={job.id === portrait?.job} className={`block w-full overflow-hidden rounded-xl border-2 transition hover:border-cobalt ${job.id === portrait?.job ? "border-cobalt" : "border-line"}`} onClick={() => (onProfilePicture(job), close())}>
                      <img src={imageOf(job)} alt="" loading="lazy" className="aspect-[3/4] w-full object-cover object-top" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Dialog>
      )}
      {open && open !== "picture" && (
        <Dialog title={LABEL[open]} onClose={() => setOpen(null)}>
          {(close) => <Changes what={open} prefs={prefs} blocked={blocked} onPhotograph={(change) => (onPhotograph(change), close())} />}
        </Dialog>
      )}
    </section>
  );
}

function Changes({ what, prefs, blocked, onPhotograph }: { what: What; prefs: WomanPrefs; blocked: boolean; onPhotograph: (change: { look: Look; scene: Scene | null }) => void }) {
  const [chosen, setChosen] = useState(prefs.look[what]);
  const [own, setOwn] = useState(prefs.look[what] === "auto" ? (prefs.scene?.[what] ?? "") : "");
  const text = own.trim();
  const { [what]: was, ...rest } = prefs.scene ?? {};
  void was;
  const scene = text ? { ...rest, [what]: text } : rest;
  return (
    <form className="mt-2 grid gap-4" onSubmit={(event) => (event.preventDefault(), onPhotograph({ look: { ...prefs.look, [what]: text ? "auto" : chosen }, scene: Object.keys(scene).length > 0 ? scene : null }))}>
      <p className="text-sm text-soft">Everything else about the picture stays, and so does her profile.</p>
      <div className="grid grid-cols-2 gap-2">
        {Object.entries(CHOICES[what]).map(([key, { label }]) => <button key={key} type="button" aria-pressed={!text && chosen === key} className={`btn rounded-xl px-3 ${!text && chosen === key ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => (setChosen(key), setOwn(""))}>{label}</button>)}
      </div>
      <label className="text-sm font-semibold">Or in your own words<input className={`${FIELD} mt-1 rounded-xl font-normal`} maxLength={200} placeholder={`Such as: ${EXAMPLE[what]}`} value={own} onChange={({ target }) => setOwn(target.value)} /></label>
      <button type="submit" className="btn btn-main min-h-12 rounded-xl" disabled={blocked || (!text && chosen === "auto")}>Generate Photo</button>
    </form>
  );
}
