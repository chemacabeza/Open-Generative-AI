/* eslint-disable @next/next/no-img-element -- pictures that come with the page */
import { useRef, useState, type ReactNode } from "react";
import { countryOf, flagOf, nationalityOf, placeName, plain, searchCountries } from "@/lib/countries";
import { canRenew, everything, fill, fillFrom, FORM_LOOKS, fromNationality, PLACE, ready, renew, type Draft } from "@/lib/draft";
import type { JobView } from "@/lib/jobs";
import type { LocalModel } from "@/lib/models";
import { ACCESSORIES, AGE, flagsOf, HEIGHT, HEIGHT_TYPED, optionOf, resolved, stature, TRAIT_LABEL, TRAIT_NAMES, type Profile, type Trait } from "@/lib/profile";
import { BACKGROUND, CAMERA, CLOTHING, configure, EXPRESSION, LIGHTING, STYLES, type Extra, type WomanPrefs } from "@/lib/women";
import { FIELD } from "../../library/shared";
import { Stage } from "../Stage";
import { useHistory } from "../useWomen";
import { Combo } from "./Combo";
import { cities, countryOptions, regions, Slider } from "./fields";
import { choiceOptions, traitOptions } from "./pictures";
import { Lock, type TileOption } from "./Tiles";

const LOOKS: Trait[] = ["hair", "length", "eyes", "skin", "body", "hairstyle"];

interface DetailsProps {
  /** Null where her name is asked for elsewhere. */
  name: { value: string; note: string | null; onChange: (name: string) => void } | null;
  profile: Profile;
  expression: string;
  /** What "Automatic" means for her. */
  automatic?: string;
  /** What the random buttons leave alone. Null where there are none. */
  marks?: { locks: readonly string[]; edited: readonly string[]; onLock: (field: string) => void } | null;
  onNationality?: (code: string) => void;
  onProfile: (next: Partial<Profile>) => void;
  onExpression: (expression: string) => void;
}

/** Who she is and how she looks, as one plain form. For somebody new, and for everybody who is here already. */
export function Details({ name, profile, expression, automatic = "Automatic", marks = null, onNationality = (code) => onProfile({ nationalities: [code] }), onProfile, onExpression }: DetailsProps) {
  const home = countryOf(profile.country ?? profile.nationalities[0] ?? "");
  const title = (text: string, field: string, optional = false) => (
    <span className={`flex items-center gap-1.5 text-sm font-semibold ${marks ? "min-h-9" : "mb-1"}`}>
      {text}{optional && !marks && <span className="font-normal text-soft"> (optional)</span>}
      {marks && (
        <>
          <Lock on={marks.locks.includes(field)} label={text} onToggle={() => marks.onLock(field)} />
          {marks.edited.includes(field) && !marks.locks.includes(field) && <span className="text-xs font-normal text-soft" title="You filled this in. The random buttons keep it. Lock and unlock it to let it change again.">yours</span>}
        </>
      )}
    </span>
  );
  const legend = "mb-2 font-display text-lg font-semibold";
  const nationality = (
    <div>
      {title("Nationality", "nationality")}
      <Combo label="Nationality" value={profile.nationalities.map((code) => `${flagOf(code)} ${nationalityOf(code)}`.trim()).join(", ")} placeholder="Search, such as Spanish" search={(text) => searchCountries(text).map(({ code, people, name: country }) => ({ key: code, label: people, hint: country, flag: flagOf(code) }))}
        onChoose={onNationality} onOwn={onNationality} onClear={() => onProfile({ nationalities: [] })} />
    </div>
  );
  return (
    <div className="grid min-w-0 gap-6">
      <fieldset className="min-w-0">
        <legend className={legend}>Personal information</legend>
        <div className="grid gap-x-5 gap-y-3 md:grid-cols-2">
          {nationality}
          {name && (
            <div>
              {title("Name", "name")}
              <input maxLength={60} autoComplete="off" aria-label="Name" className={`${FIELD} min-h-12 rounded-xl`} placeholder="Filled in from her nationality" value={name.value} onChange={({ target }) => name.onChange(target.value)} />
              {name.note && <span className="mt-1 block text-sm text-soft">{name.note}</span>}
            </div>
          )}
          <Slider label="Age" unit="years" lock={title("Age", "age")} range={AGE} typed={AGE} value={profile.age} start={30} said={profile.age === null ? "Not set" : `${profile.age} years`} onChange={(age) => onProfile({ age })} />
          <Slider label="Height" unit="cm" lock={title("Height", "height")} range={HEIGHT} typed={HEIGHT_TYPED} value={profile.height} start={168} said={profile.height === null ? "Not set" : `${profile.height} cm · ${stature(profile.height)}`} onChange={(height) => onProfile({ height })} />
          <div>
            {title("Country of origin", "country")}
            <Combo label="Country of origin" value={profile.country ? `${flagOf(profile.country)} ${placeName(profile.country)}`.trim() : ""} placeholder="Search, such as Spain" search={(text) => countryOptions(text, () => "")}
              onChoose={(country) => onProfile(country === profile.country ? {} : { country, region: "", city: "" })} onOwn={(country) => onProfile({ country, region: "", city: "" })} onClear={() => onProfile({ country: null, region: "", city: "" })} />
          </div>
          <div>
            {title("Region of origin", "region", true)}
            <Combo label="Region of origin" value={profile.region} placeholder="Such as Andalusia" search={(text) => regions(home, text)} onChoose={(region) => onProfile({ region })} onOwn={(region) => onProfile({ region })} onClear={() => onProfile({ region: "" })} />
          </div>
          <div>
            {title("City of origin", "city", true)}
            <Combo label="City of origin" value={profile.city} placeholder="Such as Seville" search={(text) => cities(home?.code, text)} onChoose={(key) => { const [country, city, region] = key.split("|"); onProfile({ country, city, region }); }} onOwn={(city) => onProfile({ city })} onClear={() => onProfile({ city: "" })} />
          </div>
        </div>
      </fieldset>
      <fieldset className="min-w-0">
        <legend className={legend}>Physical appearance{!marks && <span className="font-sans text-sm font-normal text-soft"> (optional)</span>}</legend>
        <div className="grid gap-x-5 gap-y-3 md:grid-cols-2">
          {LOOKS.map((trait) => <Pick key={trait} title={title(TRAIT_LABEL[trait], trait)} label={TRAIT_LABEL[trait]} automatic={automatic} options={traitOptions(trait)} value={profile.traits[trait]} onChange={(key) => onProfile({ traits: { ...profile.traits, [trait]: key } })} />)}
          <Pick title={title("Facial expression", "expression")} label="Facial expression" automatic="Automatic" options={choiceOptions("expression")} value={expression} onChange={onExpression} />
        </div>
      </fieldset>
    </div>
  );
}

/** One list, with the picture of what is chosen beside it. */
function Pick({ title, label, automatic, options, value, onChange }: { title: ReactNode; label: string; automatic: string; options: TileOption[]; value: string; onChange: (key: string) => void }) {
  const chosen = options.find(({ key }) => key === value);
  return (
    <div className="flex min-w-0 items-end gap-3">
      {chosen?.picture ? <img src={chosen.picture} alt="" className="h-18 w-14 shrink-0 rounded-lg bg-mat object-cover object-top" /> : <span aria-hidden className="motif h-18 w-14 shrink-0 rounded-lg bg-wash opacity-70" />}
      <div className="min-w-0 flex-1">
        {title}
        <select aria-label={label} className={`${FIELD} min-h-12 rounded-xl`} value={value} onChange={({ target }) => onChange(target.value)}>
          <option value="auto">{automatic}</option>
          {options.map((each) => <option key={each.key} value={each.key}>{each.label}</option>)}
        </select>
      </div>
    </div>
  );
}

interface Props {
  draft: Draft;
  /** She is in the studio already, so nothing about her is replaced unless a button says so. */
  editing?: boolean;
  names: readonly string[];
  models: readonly LocalModel[];
  extras: readonly Extra[];
  jobs: JobView[];
  busy: boolean;
  /** Why no picture can be made now. */
  cannot: string | null;
  /** What becomes of the newest draft, so that no change is lost to an earlier one. */
  onDraft: (change: (now: Draft) => Draft) => void;
  onPreview: (draft: Draft, prefs: WomanPrefs) => void;
  /** Saves her with this picture as her photograph, and may begin another one. */
  onSave: (draft: Draft, photo: string | null, photographNow: boolean, tell: (problem: string | null) => void) => Promise<boolean>;
  onReset: () => void;
  /** The same woman in "Create a Woman", with every choice. */
  onMore: () => void;
  onCancelJob: (job: JobView) => void;
  onRetry: (job: JobView) => void;
  onRecheck: (job: JobView) => void;
  onClose: () => void;
}

/** "Create from Details": her nationality is enough. It fills in everything else, and all of it can be changed. */
export function DetailsForm({ draft, editing = false, names, models, extras, jobs, busy, cannot, onDraft, onPreview, onSave, onReset, onMore, onCancelJob, onRetry, onRecheck, onClose }: Props) {
  const [start] = useState(draft);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const side = useRef<HTMLElement>(null);
  const { name, profile, prefs, locks, edited } = draft;
  const { look } = prefs;
  const setup = configure({ id: draft.id, loras: [], profile }, prefs, models, extras);
  const { jobs: photographs, total, more } = useHistory(draft.id, jobs);
  const job = photographs.find(({ id }) => id === shown) ?? photographs[0] ?? null;
  const around = { extras, taken: names };
  const change = (next: Parameters<typeof fill>[1]) => onDraft((now) => fill(now, next, around));
  const stopped = busy || saving || cannot !== null || !setup;
  const chosen = profile.nationalities.length > 0;
  const save = async (photographNow: boolean) => {
    if (saving) return;
    setSaving(true);
    const whole = editing && name.trim() ? draft : ready(draft, around);
    const photo = editing ? null : (job?.status === "completed" ? job : photographs.find(({ status }) => status === "completed"))?.id ?? null;
    if (await onSave(whole, photo, photographNow, setProblem)) onClose();
    else setSaving(false);
  };
  const button = "btn rounded-xl px-3 max-md:px-1.5";
  const twice = name.trim() !== "" && name.trim() !== (editing ? start.name : "") && names.some((each) => plain(each) === plain(name.trim()));
  const only: [string, readonly string[]][] = [["Appearance", FORM_LOOKS], ["Name", ["name"]], ["Age", ["age"]], ["Height", ["height"]], ["Location", PLACE]];
  // Her looks include what this form doesn't ask, such as her lips and eyebrows.
  const wide = (what: string, fields: readonly string[]) => (what === "Appearance" ? [...fields, "face", "brows", "lips", "makeup", "accessories"] : fields);

  const found = resolved(profile);
  const facts: [string, string][] = [
    ["Nationality", `${flagsOf({ ...profile, country: null })} ${profile.nationalities.map(nationalityOf).join(", ")}`.trim()],
    ["Age", profile.age ? `${profile.age} years` : ""], ["Height", profile.height ? `${profile.height} cm` : ""],
    ["Country", profile.country ? placeName(profile.country) : ""], ["Region", profile.region], ["City", profile.city],
  ];
  const looks: [string, string][] = [
    ...TRAIT_NAMES.map((trait): [string, string] => [TRAIT_LABEL[trait], optionOf(trait, found[trait] ?? "")?.label ?? ""]),
    ["Expression", (EXPRESSION as Record<string, { label: string }>)[look.expression]?.label ?? ""],
    ["Accessories", profile.accessories.map((each) => ACCESSORIES[each].label).join(", ")],
  ];
  const label = (all: Record<string, { label: string }>, key: string) => (key === "auto" ? "" : (all[key]?.label ?? ""));
  const photograph: [string, string][] = [["Style", label(STYLES, look.style)], ["Clothing", label(CLOTHING, look.clothing)], ["Lighting", label(LIGHTING, look.lighting)], ["Camera", label(CAMERA, look.camera)], ["Background", label(BACKGROUND, look.background)], ["Size", setup?.size.join(" × ") ?? ""]];
  const list = (heading: string, all: [string, string][]) => all.some(([, value]) => value) && (
    <section>
      <h4 className="mb-1 text-sm font-semibold">{heading}</h4>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm leading-tight">{all.map(([key, value]) => value && <div key={key} className="min-w-0"><dt className="text-xs text-soft">{key}</dt><dd className="break-words">{value}</dd></div>)}</dl>
    </section>
  );
  return (
    <div className="grid min-w-0 gap-4">
      {editing ? <p className="text-soft">Change what you like. Nothing is kept before you save.</p> : <p className="text-soft">Choose her nationality, and everything else is filled in. Change whatever you like, then press Save and Generate Image.</p>}
      <div role="group" aria-label="Fill in by itself" className="grid min-w-0 gap-2 rounded-2xl border border-line bg-paper p-3 max-md:p-2">
        <div className="flex min-w-0 gap-2 overflow-x-auto *:shrink-0 md:flex-wrap">
          <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={saving || !chosen} title="Name and place from her nationality, and anything that is still open" onClick={() => onDraft((now) => fillFrom(now, around))}>Auto-fill from Nationality</button>
          {!editing && (
            <>
              <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={saving || !chosen} title="Somebody else with the same nationality" onClick={() => onDraft((now) => fromNationality(now, around))}>Generate Another Woman</button>
              <button type="button" className={button} disabled={saving} title="Another nationality too, unless you lock it" onClick={() => onDraft((now) => everything(now, around))}>Randomize Everything</button>
            </>
          )}
          <button type="button" className={button} disabled={saving} onClick={() => (setProblem(null), onReset())}>Reset Form</button>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto *:shrink-0 md:flex-wrap">
          {only.map(([what, fields]) => {
            const all = wide(what, fields);
            const can = canRenew(draft, fields);
            return <button key={what} type="button" disabled={saving || !can || (what === "Location" && !chosen && !profile.country)} title={can ? undefined : "It is locked"} className="min-h-9 rounded-full border border-edge px-3 text-sm transition hover:border-cobalt hover:bg-wash hover:text-cobalt disabled:pointer-events-none disabled:opacity-45" onClick={() => onDraft((now) => renew(now, all, around))}>Randomize {what}</button>;
          })}
        </div>
      </div>
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <Details
          name={{ value: name, note: twice ? "You already have a woman with this name. Both can stay." : null, onChange: (next) => change({ name: next }) }}
          profile={profile} expression={look.expression}
          marks={{ locks, edited, onLock: (field) => onDraft((now) => (now.locks.includes(field) ? { ...now, locks: now.locks.filter((each) => each !== field), edited: now.edited.filter((each) => each !== field) } : { ...now, locks: [...now.locks, field] })) }}
          onNationality={(code) => onDraft((now) => { const next = fill(now, { profile: { nationalities: [code] } }, around); return editing ? next : ready(fromNationality(next, around), around); })}
          onProfile={(next) => change({ profile: next })} onExpression={(expression) => change({ expression })}
        />
        <aside ref={side} aria-label="Her preview" className="grid min-w-0 gap-4 rounded-2xl border border-line bg-paper p-4 lg:sticky lg:top-0 lg:max-h-[calc(100vh-9rem)] lg:overflow-y-auto">
          {(job || busy) && (
            <Stage
              compact woman={{ id: draft.id, name: name.trim() || "Your character", cover: null }} job={job} jobs={photographs} total={total} busy={busy} reference={null} hint="Her picture appears here."
              onShow={setShown} onMore={more} onCancel={onCancelJob} onRetry={onRetry} onRecheck={onRecheck} actions={() => null}
            />
          )}
          <div role="group" aria-label="Character preview" className="grid gap-4">
            <div>
              <p className="flex items-start gap-2 font-display text-2xl leading-tight font-semibold"><span className="min-w-0 break-words">{name.trim() || "No name yet"}</span><span>{flagsOf(profile)}</span></p>
              {!chosen && <p className="mt-1 text-sm leading-relaxed text-soft">Choose her nationality, and she appears here.</p>}
            </div>
            {list("Who she is", facts)}
            {chosen && list("How she looks", looks)}
            {chosen && list("Her photograph", photograph)}
            {chosen && setup && (
              <section>
                <h4 className="mb-1 text-sm font-semibold">Image prompt</h4>
                <p data-testid="image-prompt" className="max-h-44 overflow-y-auto rounded-xl bg-wash p-3 text-xs leading-relaxed select-text">{setup.prompt}</p>
              </section>
            )}
          </div>
          {cannot ? <p className="text-sm leading-relaxed text-clay">{cannot}</p> : setup ? <p className="text-xs leading-relaxed text-soft">Made on this computer with {setup.model.name}. Height is approximate.</p> : <p className="text-sm leading-relaxed text-clay">There is no model on this computer that can photograph her. You can still save her.</p>}
          <button type="button" className="justify-self-start text-left text-sm font-medium text-cobalt underline underline-offset-4" onClick={() => (onMore(), onClose())}>More looks, clothes and places</button>
        </aside>
      </div>
      {problem && <p role="alert" className="rounded-xl bg-clay-wash px-3 py-2 text-sm">{problem}</p>}
      <div className="sticky -bottom-5 z-10 -mx-5 -mb-5 grid grid-cols-3 gap-2 border-t border-line bg-card px-5 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 md:flex md:flex-wrap md:items-center">
        <button type="button" className="btn btn-main min-h-12 rounded-xl px-5 max-md:col-span-3" disabled={stopped} onClick={() => void save(true)}>{saving ? "Saving…" : "Save and Generate Image"}</button>
        <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={saving} onClick={() => void save(false)}>{editing ? "Save Changes" : "Save Woman"}</button>
        <button type="button" className={button} disabled={stopped} title="A quicker picture, to see her before you save" onClick={() => { setShown(null); onPreview(draft, { ...prefs, quality: "draft", steps: null }); if (window.innerWidth < 1024) side.current?.scrollIntoView({ behavior: "smooth", block: "start" }); else side.current?.scrollTo({ top: 0 }); }}>Generate Preview</button>
        <button type="button" className={`${button} md:ml-auto`} disabled={saving} onClick={() => (onDraft(() => start), onClose())}>Cancel</button>
      </div>
    </div>
  );
}
