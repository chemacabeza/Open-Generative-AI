/* eslint-disable @next/next/no-img-element -- pictures that come with the studio, and the user's own */
import { useEffect, useId, useState, type ReactNode } from "react";
import type { FooocusView } from "@/lib/fooocus";
import type { JobView } from "@/lib/jobs";
import { MAX_PROMPT_LENGTH } from "@/lib/models";
import type { Setup, WomanPrefs } from "@/lib/women";
import { FIELD } from "../../library/shared";
import { Dialog } from "../../photos/dialogs";
import { imageOf } from "../Stage";
import type { TileOption } from "./Tiles";

/** Explains a word where it stands. It works by mouse, touch and keyboard. */
export function Hint({ about, children }: { about: string; children: string }) {
  const id = useId();
  return (
    <span className="group relative inline-flex">
      <button type="button" aria-label={`About ${about}`} aria-describedby={id} className="flex size-5 items-center justify-center rounded-full border border-edge text-xs font-normal text-soft hover:border-cobalt hover:text-cobalt">?</button>
      <span id={id} role="tooltip" className="pointer-events-none invisible absolute bottom-full left-1/2 z-30 mb-1.5 w-52 -translate-x-1/3 rounded-lg bg-ink px-3 py-2 text-xs leading-snug font-normal text-card opacity-0 transition group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">{children}</span>
    </span>
  );
}

/** One part of the form, which can be folded away. */
export function Section({ title, note, start = true, children }: { title: string; note?: ReactNode; start?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <details aria-label={title} open={open} onToggle={({ currentTarget }) => setOpen(currentTarget.open)} className="group/section min-w-0 rounded-2xl border border-line bg-paper">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
        <h3 className="font-display text-lg font-semibold">{title}</h3>
        <span aria-hidden className="text-soft transition group-open/section:rotate-180">⌄</span>
      </summary>
      <div className="grid min-w-0 gap-5 px-4 pb-4">
        {note && <p className="-mt-1 text-sm leading-relaxed text-soft">{note}</p>}
        {children}
      </div>
    </details>
  );
}

interface Choosing {
  label: string;
  title: ReactNode;
  options: TileOption[];
  value: string;
  /** What to call it when nothing is chosen. Null where something always is. */
  automatic: string | null;
  onChange: (key: string) => void;
}
const ring = (on: boolean) => (on ? "border-cobalt ring-2 ring-cobalt" : "border-line hover:border-cobalt");

/** Colors, as they look. */
export function Swatches({ label, title, options, value, automatic, onChange }: Choosing) {
  const chosen = options.find(({ key }) => key === value);
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2">{title}<span className="text-sm text-soft">{chosen?.label ?? automatic}</span></div>
      <div role="group" aria-label={label} className="mt-1 flex flex-wrap gap-2">
        {automatic !== null && <button type="button" aria-pressed={!chosen} aria-label={`${label}: ${automatic}`} title={automatic} className={`flex size-10 items-center justify-center rounded-full border bg-card text-xs text-soft ${ring(!chosen)}`} onClick={() => onChange("auto")}>Auto</button>}
        {options.map(({ key, label: name, dot }) => (
          <button key={key} type="button" aria-pressed={key === value} aria-label={`${label}: ${name}`} title={name} className={`size-10 rounded-full border-2 p-0.5 transition motion-safe:hover:scale-105 ${ring(key === value)}`} onClick={() => onChange(key)}>
            <span aria-hidden className="block size-full rounded-full border border-edge" style={{ background: dot }} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Small cards with a picture of each option. */
export function Cards({ label, title, options, value, automatic, onChange }: Choosing) {
  const all = automatic === null ? options : [{ key: "auto", label: automatic, picture: null }, ...options];
  return (
    <div className="min-w-0">
      {title}
      <div role="group" aria-label={label} className="mt-1 grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-2">
        {all.map(({ key, label: name, picture }) => (
          <button key={key} type="button" aria-pressed={key === value} aria-label={`${label}: ${name}`} className={`relative flex flex-col overflow-hidden rounded-xl border bg-card transition ${ring(key === value)}`} onClick={() => onChange(key)}>
            {picture ? <img src={picture} alt="" loading="lazy" decoding="async" className="aspect-square w-full bg-mat object-cover object-top" /> : <span aria-hidden className="motif block aspect-square w-full bg-wash opacity-70" />}
            <span className="block w-full px-1.5 py-1 text-center text-xs leading-tight font-medium">{name}</span>
            {key === value && <span aria-hidden className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-cobalt text-xs text-on-cobalt">✓</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Several at once, up to a number. */
export function Chips({ label, title, options, chosen, most, onChange }: { label: string; title: ReactNode; options: { key: string; label: string }[]; chosen: readonly string[]; most: number; onChange: (keys: string[]) => void }) {
  return (
    <div className="min-w-0">
      {title}
      <div role="group" aria-label={label} className="mt-1 flex flex-wrap gap-2">
        {options.map(({ key, label: name }) => {
          const on = chosen.includes(key);
          return <button key={key} type="button" aria-pressed={on} disabled={!on && chosen.length >= most} className={`min-h-9 rounded-full border px-3.5 text-sm transition disabled:opacity-45 ${on ? "border-cobalt bg-cobalt text-on-cobalt" : "border-edge bg-card hover:border-cobalt hover:text-cobalt"}`} onClick={() => onChange(on ? chosen.filter((each) => each !== key) : [...chosen, key])}>{name}</button>;
        })}
      </div>
    </div>
  );
}

/** What the model is asked. It is written from the choices, and can be changed without losing touch with them. */
export function PromptPanel({ prefs, setup, onChange }: { prefs: WomanPrefs; setup: Setup; onChange: (change: Partial<WomanPrefs>) => void }) {
  const [said, setSaid] = useState<string | null>(null);
  const [fooocus, setFooocus] = useState<FooocusView | null>(null);
  useEffect(() => {
    let late = false;
    void fetch("/api/fooocus", { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<FooocusView>) : null)).then((view) => late || setFooocus(view), () => undefined);
    return () => { late = true; };
  }, []);
  const own = prefs.prompt !== null || prefs.negative !== null;
  const copy = (then: string) => navigator.clipboard?.writeText(setup.prompt).then(() => setSaid(then), () => setSaid("The browser didn’t allow copying. Select the text instead.")) ?? Promise.resolve(setSaid("Copying needs a secure address, such as localhost. Select the text instead."));
  const button = "btn rounded-xl px-3";
  const area = `${FIELD} mt-1 block rounded-xl py-2 text-sm leading-relaxed font-normal`;
  return (
    <section aria-label="Prompt" className="grid min-w-0 gap-3">
      <h4 className="font-display text-lg font-semibold">Prompt</h4>
      <label className="text-sm font-semibold">
        Positive prompt
        <textarea data-testid="image-prompt" aria-label="Positive prompt" rows={7} maxLength={MAX_PROMPT_LENGTH} className={area} value={prefs.prompt ?? setup.automatic} onChange={({ target }) => onChange({ prompt: target.value || null })} />
      </label>
      <p className="-mt-1 text-xs leading-relaxed text-soft">{prefs.prompt === null ? "Written from your choices. You can change it." : "Your own text. Later choices are still worked into it, and the rest stays."}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={prefs.improved} title="Adds details that make faces and skin look sharper. It works on this computer." className={`${button} ${prefs.improved ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => onChange({ improved: !prefs.improved })}>{prefs.improved ? "Prompt improved" : "Improve Prompt"}</button>
        <button type="button" className={button} onClick={() => void copy("The prompt is copied.")}>Copy Prompt</button>
        <button type="button" className={button} disabled={!own} title="Writes both prompts from your choices again" onClick={() => onChange({ prompt: null, negative: null })}>Restore Generated Prompt</button>
        {fooocus?.state === "running" && fooocus.url && <a className={button} href={fooocus.url} target="_blank" rel="noreferrer" title="Copies the prompt, and opens Fooocus to paste it there" onClick={() => void copy("The prompt is copied. Paste it into Fooocus.")}>Use in Fooocus</a>}
      </div>
      {said && <p role="status" className="text-sm text-soft">{said}</p>}
      <label className="text-sm font-semibold">
        Custom instructions
        <textarea aria-label="Custom instructions" rows={2} maxLength={500} placeholder="Such as: a yellow tram behind her, light rain" className={area} value={prefs.custom} onChange={({ target }) => onChange({ custom: target.value })} />
      </label>
      {setup.negative && (
        <label className="text-sm font-semibold">
          Negative prompt
          <textarea aria-label="Negative prompt" rows={3} maxLength={MAX_PROMPT_LENGTH} className={area} value={setup.settings.negativePrompt} onChange={({ target }) => onChange({ negative: target.value })} />
        </label>
      )}
    </section>
  );
}

/** The newest pictures of her side by side, to choose the one that is her. */
export function Compare({ name, pictures, chosen, onChoose, onClose }: { name: string; pictures: readonly JobView[]; chosen: string | null; onChoose: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog wide="full" title="Compare Variations" onClose={onClose}>
      {(close) => (
        <div className="mt-2 grid gap-4">
          <p className="text-sm text-soft">Choose the picture that is her. It becomes her profile picture when you save, and later pictures keep this face.</p>
          <ul aria-label={`Variations of ${name}`} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {pictures.map((job, at) => (
              <li key={job.id} className={`overflow-hidden rounded-xl border-2 bg-mat ${job.id === chosen ? "border-cobalt" : "border-line"}`}>
                <img src={imageOf(job)} alt={`Variation ${at + 1} of ${name}`} className="max-h-[62vh] w-full object-contain" />
                <button type="button" aria-label={`Select variation ${at + 1} as profile image`} aria-pressed={job.id === chosen} className={`min-h-11 w-full px-2 text-sm font-semibold ${job.id === chosen ? "bg-cobalt text-on-cobalt" : "bg-card text-cobalt hover:bg-wash"}`} onClick={() => onChoose(job.id)}>{job.id === chosen ? "✓ Profile image" : "Select Profile Image"}</button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-main justify-self-end rounded-xl px-6" onClick={close}>Done</button>
        </div>
      )}
    </Dialog>
  );
}
