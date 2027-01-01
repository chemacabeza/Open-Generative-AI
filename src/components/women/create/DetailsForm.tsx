/* eslint-disable @next/next/no-img-element -- pictures that come with the page */
import { useRef, useState, type ReactNode } from "react";
import { countryOf, flagOf, nationalityOf, placeName, plain, searchCountries } from "@/lib/countries";
import { BODY_DETAILS, DETAIL_HINT, DETAIL_LABEL, DETAIL_NAMES, detailOf, DETAILS, FACE_DETAILS, HAIR_DETAILS, SKIN_DETAILS, type Detail } from "@/lib/details";
import { APPEARANCE, canRenew, conflicts, everything, fill, fillFrom, fromNationality, HAIRDO, MOOD, PLACE, readSeed, ready, renew, surpriseMe, type Draft } from "@/lib/draft";
import { isPending, type JobView } from "@/lib/jobs";
import { languageOptions } from "@/lib/languages";
import { LOCAL_LIMITS, type LocalModel } from "@/lib/models";
import { ACCESSORIES, AGE, flagsOf, HEIGHT, HEIGHT_TYPED, joinName, MOST_ACCESSORIES, MOST_PERSONALITY, nameParts, OCCUPATIONS, optionOf, PERSONALITY, resolved, stature, TRAIT_LABEL, TRAIT_NAMES, type Accessory, type Personality, type Profile, type Trait } from "@/lib/profile";
import { change as changePrefs, CHOICE_LABEL, CHOICES, configure, STYLES, type Choice, type Extra, type Look, type StyleId, type WomanPrefs } from "@/lib/women";
import { faceOf } from "@/lib/wording";
import { FIELD } from "../../library/shared";
import { Advanced } from "../Advanced";
import { imageOf, Stage } from "../Stage";
import { useHistory } from "../useWomen";
import { Combo } from "./Combo";
import { cities, countryOptions, regions, Slider } from "./fields";
import { choiceOptions, traitOptions } from "./pictures";
import { Cards, Chips, Compare, Hint, PromptPanel, Section, Swatches } from "./parts";
import { Lock, type TileOption } from "./Tiles";

/** What decides the photograph, and not the woman. */
const SCENE: readonly Choice[] = ["clothing", "location", "background", "pose", "camera", "angle", "lighting"];
const detailOptions = (detail: Detail): TileOption[] => Object.entries(DETAILS[detail] as Record<string, { label: string; dot?: string }>).map(([key, { label, dot }]) => ({ key, label, picture: null, ...(dot && { dot }) }));

interface DetailsProps {
  /** Null where her name is asked for elsewhere. */
  name: { value: string; note: string | null; onChange: (name: string, given: string | null) => void } | null;
  profile: Profile;
  look: Look;
  /** What "Automatic" means for her. */
  automatic?: string;
  /** What the random buttons leave alone. Null where there are none. */
  marks?: { locks: readonly string[]; edited: readonly string[]; onLock: (field: string) => void } | null;
  onNationality?: (code: string) => void;
  /** `picked` is the trait that was clicked. */
  onProfile: (next: Partial<Profile>, picked?: Trait) => void;
  onLook: (next: Partial<Look>) => void;
}

/** Who she is and how she looks, as one plain form. For somebody new, and for everybody who is here already. */
export function Details({ name, profile, look, automatic = "Automatic", marks = null, onNationality = (code) => onProfile({ nationalities: [code] }), onProfile, onLook }: DetailsProps) {
  // On a phone, one part after the other is opened.
  const [wide] = useState(() => window.innerWidth >= 768);
  const home = countryOf(profile.country ?? profile.nationalities[0] ?? "");
  const wrong = conflicts(profile);
  const title = (text: string, field: string, hint?: string) => (
    <span className={`flex items-center gap-1.5 text-sm font-semibold ${marks ? "min-h-9" : "mb-1"}`}>
      {text}
      {hint && <Hint about={text}>{hint}</Hint>}
      {marks && (
        <>
          <Lock on={marks.locks.includes(field)} label={text} onToggle={() => marks.onLock(field)} />
          {marks.edited.includes(field) && !marks.locks.includes(field) && <span className="text-xs font-normal text-soft" title="You filled this in. The random buttons keep it. Lock and unlock it to let it change again.">yours</span>}
        </>
      )}
    </span>
  );
  const trait = (each: Trait) => ({ label: TRAIT_LABEL[each], title: title(TRAIT_LABEL[each], each), automatic, options: traitOptions(each), value: profile.traits[each], onChange: (key: string) => onProfile({ traits: { ...profile.traits, [each]: key } }, each) });
  const warn = (field: string) => wrong[field] && <p className="mt-1 text-xs leading-snug text-clay">{wrong[field]}</p>;
  const detail = (each: Detail) => (
    <div key={each} className="min-w-0">
      {title(DETAIL_LABEL[each], each, DETAIL_HINT[each])}
      <select aria-label={DETAIL_LABEL[each]} className={`${FIELD} min-h-11 rounded-xl`} value={profile.details[each]} onChange={({ target }) => onProfile({ details: { ...profile.details, [each]: target.value } })}>
        <option value="auto">{marks ? "Automatic" : "Not said"}</option>
        {detailOptions(each).map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
      </select>
      {warn(each)}
    </div>
  );
  const mood = (choice: "gaze" | "head") => (
    <div key={choice} className="min-w-0">
      {title(CHOICE_LABEL[choice], choice)}
      <select aria-label={CHOICE_LABEL[choice]} className={`${FIELD} min-h-11 rounded-xl`} value={look[choice]} onChange={({ target }) => onLook({ [choice]: target.value })}>
        <option value="auto">Automatic</option>
        {Object.entries(CHOICES[choice]).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </div>
  );
  const parts = name && nameParts(name.value, profile);
  const own = (label: string, value: string, placeholder: string, onChange: (text: string) => void) => (
    <div>
      {title(label, "name")}
      <input maxLength={60} autoComplete="off" aria-label={label} className={`${FIELD} min-h-12 rounded-xl`} placeholder={placeholder} value={value} onChange={({ target }) => onChange(target.value)} />
    </div>
  );
  const pair = "grid min-w-0 gap-x-5 gap-y-4 md:grid-cols-2";
  const three = "grid min-w-0 gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-3";
  return (
    <div className="grid min-w-0 gap-4">
      <Section title="Identity and Origin">
        <div className={pair}>
          <div>
            {title("Nationality", "nationality")}
            <Combo label="Nationality" value={profile.nationalities.map((code) => `${flagOf(code)} ${nationalityOf(code)}`.trim()).join(", ")} placeholder="Search, such as Spanish" search={(text) => searchCountries(text).map(({ code, people, name: country }) => ({ key: code, label: people, hint: country, flag: flagOf(code) }))}
              onChoose={onNationality} onOwn={onNationality} onClear={() => onProfile({ nationalities: [] })} />
          </div>
          <div>
            {title("Native language", "language")}
            <Combo label="Native language" value={profile.language} placeholder="Such as Spanish" search={(text) => languageOptions(profile.nationalities[0]).filter(({ language }) => plain(language).includes(plain(text.trim()))).map(({ language, hint }) => ({ key: language, label: language, hint }))}
              onChoose={(language) => onProfile({ language })} onOwn={(language) => onProfile({ language })} onClear={() => onProfile({ language: "" })} />
          </div>
          {name && parts && (
            <>
              {own("First name", parts.first, "From her nationality", (first) => name.onChange(joinName(first, parts.last, profile), first))}
              {own("Last name", parts.last, "From her nationality", (last) => name.onChange(joinName(parts.first, last, profile), parts.first))}
              <div className="md:col-span-2">
                {own("Full name", name.value, "Filled in from her nationality", (whole) => name.onChange(whole, null))}
                {name.note && <span className="mt-1 block text-sm text-soft">{name.note}</span>}
              </div>
            </>
          )}
          <div>
            {title("Country of origin", "country")}
            <Combo label="Country of origin" value={profile.country ? `${flagOf(profile.country)} ${placeName(profile.country)}`.trim() : ""} placeholder="Search, such as Spain" search={(text) => countryOptions(text, () => "")}
              onChoose={(country) => onProfile(country === profile.country ? {} : { country, region: "", city: "" })} onOwn={(country) => onProfile({ country, region: "", city: "" })} onClear={() => onProfile({ country: null, region: "", city: "" })} />
          </div>
          <div>
            {title("Region of origin", "region", "Region, state or province. The cities below follow it.")}
            <Combo label="Region of origin" value={profile.region} placeholder="Such as Andalusia" search={(text) => regions(home, text)} onChoose={(region) => onProfile({ region })} onOwn={(region) => onProfile({ region })} onClear={() => onProfile({ region: "" })} />
          </div>
          <div>
            {title("City of origin", "city")}
            <Combo label="City of origin" value={profile.city} placeholder="Such as Seville" search={(text) => cities(home?.code, text, profile.region)} onChoose={(key) => { const [country, city, region] = key.split("|"); onProfile({ country, city, region }); }} onOwn={(city) => onProfile({ city })} onClear={() => onProfile({ city: "" })} />
          </div>
        </div>
      </Section>

      <Section title="Physical Characteristics" start={wide} note={marks && "How she looks is chosen by chance, and never by where she is from."}>
        <div className={pair}>
          <Slider label="Age" unit="years" lock={title("Age", "age")} range={AGE} typed={AGE} value={profile.age} start={30} said={profile.age === null ? "Not set" : `${profile.age} years`} onChange={(age) => onProfile({ age })} />
          <Slider label="Height" unit="cm" lock={title("Height", "height")} range={HEIGHT} typed={HEIGHT_TYPED} value={profile.height} start={168} said={profile.height === null ? "Not set" : `${profile.height} cm · ${stature(profile.height)}`} onChange={(height) => onProfile({ height })} />
        </div>
        <div className={three}><Pick {...trait("body")} />{BODY_DETAILS.map(detail)}</div>
      </Section>

      <Section title="Face and Eyes" start={wide}>
        <Swatches {...trait("eyes")} />
        <div className={three}>{(["face", "brows", "lips"] as const).map((each) => <Pick key={each} {...trait(each)} />)}{FACE_DETAILS.map(detail)}</div>
      </Section>

      <Section title="Hair" start={wide}>
        <Swatches {...trait("hair")} />
        <div className="min-w-0"><Cards {...trait("hairstyle")} />{warn("hairstyle")}</div>
        <div className={three}><Pick {...trait("length")} />{HAIR_DETAILS.map(detail)}</div>
      </Section>

      <Section title="Skin and Complexion" start={wide}>
        <Swatches {...trait("skin")} />
        <div className={three}>{SKIN_DETAILS.map(detail)}<Pick {...trait("makeup")} /></div>
      </Section>

      <Section title="Expression and Personality" start={wide}>
        <Cards label="Facial expression" title={title("Facial expression", "expression")} automatic="Automatic" options={choiceOptions("expression")} value={look.expression} onChange={(expression) => onLook({ expression })} />
        <div className={pair}>{mood("gaze")}{mood("head")}</div>
        <Chips label="Personality" title={title("Personality", "personality", "Up to three. It shows in her expression and the way she holds herself.")} options={Object.entries(PERSONALITY).map(([key, { label }]) => ({ key, label }))} chosen={profile.personality} most={MOST_PERSONALITY} onChange={(keys) => onProfile({ personality: keys as Personality[] })} />
        <div className={pair}>
          <div>
            {title("Occupation", "occupation")}
            <Combo label="Occupation" value={profile.occupation} placeholder="Optional" search={(text) => OCCUPATIONS.filter((each) => plain(each).includes(plain(text.trim()))).map((each) => ({ key: each, label: each }))} onChoose={(occupation) => onProfile({ occupation })} onOwn={(occupation) => onProfile({ occupation })} onClear={() => onProfile({ occupation: "" })} />
          </div>
        </div>
        <Chips label="Accessories" title={title("Accessories", "accessories")} options={Object.entries(ACCESSORIES).map(([key, { label }]) => ({ key, label }))} chosen={profile.accessories} most={MOST_ACCESSORIES} onChange={(keys) => onProfile({ accessories: keys as Accessory[] })} />
      </Section>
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
        <select aria-label={label} className={`${FIELD} min-h-11 rounded-xl`} value={value} onChange={({ target }) => onChange(target.value)}>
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
  device: string;
  busy: boolean;
  /** Why no picture can be made now. */
  cannot: string | null;
  /** What becomes of the newest draft, so that no change is lost to an earlier one. */
  onDraft: (change: (now: Draft) => Draft) => void;
  onPreview: (draft: Draft, prefs: WomanPrefs, times: number) => void;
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
export function DetailsForm({ draft, editing = false, names, models, extras, jobs, device, busy, cannot, onDraft, onPreview, onSave, onReset, onMore, onCancelJob, onRetry, onRecheck, onClose }: Props) {
  const [start] = useState(draft);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  /** The picture that the user chose to be her. */
  const [face, setFace] = useState<string | null>(null);
  /** Side by side as they were when it was opened, so that none moves while one is chosen. */
  const [comparing, setComparing] = useState<JobView[] | null>(null);
  /** What the last picture showed, for "Regenerate Image". */
  const [last, setLast] = useState<Partial<Look> | null>(null);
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
  const finished = photographs.filter(({ status, media }) => status === "completed" && media === "image");
  const who = faceOf(profile);
  /** Whether a picture shows her as she is described now. */
  const shows = (each: JobView | null) => each?.status === "completed" && each.settings?.face?.who === who;
  /** A button that makes somebody else of her. Pictures of the last one stay in the history, and don't become hers. */
  const reinvent = (make: (now: Draft) => Draft) => {
    const pictured = !editing && photographs.length > 0;
    const uuid = crypto.randomUUID();
    if (pictured) setFace(null);
    onDraft((now) => { const next = make(now); return pictured && faceOf(next.profile) !== faceOf(now.profile) ? { ...next, id: `created-${uuid}` } : next; });
  };
  const save = async (photographNow: boolean) => {
    if (saving) return;
    setSaving(true);
    const whole = editing ? (name.trim() ? draft : renew(draft, ["name"], around)) : ready(draft, around);
    const photo = face ?? (editing ? null : (shows(job) ? job : (finished.find(shows) ?? (job?.status === "completed" ? job : finished[0])))?.id ?? null);
    if (await onSave(whole, photo, photographNow, setProblem)) onClose();
    else setSaving(false);
  };
  const button = "btn rounded-xl px-3 max-md:px-1.5";
  const twice = name.trim() !== "" && name.trim() !== (editing ? start.name : "") && names.some((each) => plain(each) === plain(name.trim()));
  const only: [string, readonly string[]][] = [["Name", ["name"]], ["Location", PLACE], ["Appearance", APPEARANCE], ["Hairstyle", HAIRDO], ["Expression", MOOD], ["Age", ["age"]], ["Height", ["height"]]];
  const waiting = photographs.filter(({ status }) => isPending(status) && status !== "submitting");
  const dress = (next: Partial<WomanPrefs>) => onDraft((now) => {
    const { look: looks, improved, scene, extras: more, custom, ...others } = next;
    const worked = { ...(looks && { look: looks }), ...(improved !== undefined && { improved }), ...(scene !== undefined && { scene }), ...(more !== undefined && { extras: more }), ...(custom !== undefined && { custom }) };
    return { ...now, prefs: { ...changePrefs(now.prefs, [], worked, { profile: now.profile, extras, invented: true, family: setup?.model.family }), ...others } };
  });
  /** One picture or several, seen in a certain way. The choices in the form stay as they are. */
  const picture = (seen: Partial<Look>, times = 1, part: Partial<WomanPrefs> = {}) => {
    setShown(null);
    setLast(seen);
    onPreview(draft, { ...changePrefs(prefs, [], { look: { ...look, ...seen } }, { profile, extras, invented: true, family: setup?.model.family }), ...part }, times);
    if (window.innerWidth < 1024) side.current?.scrollIntoView({ behavior: "smooth", block: "start" }); else side.current?.scrollTo({ top: 0 });
  };

  const found = resolved(profile);
  const facts: [string, string][] = [
    ["Nationality", `${flagsOf({ ...profile, country: null })} ${profile.nationalities.map(nationalityOf).join(", ")}`.trim()],
    ["Age", profile.age ? `${profile.age} years` : ""], ["Height", profile.height ? `${profile.height} cm` : ""],
    ["Country", profile.country ? placeName(profile.country) : ""], ["Region", profile.region], ["City", profile.city], ["Native language", profile.language],
  ];
  const looks: [string, string][] = [
    ...TRAIT_NAMES.map((trait): [string, string] => [TRAIT_LABEL[trait], optionOf(trait, found[trait] ?? "")?.label ?? ""]),
    ...DETAIL_NAMES.map((each): [string, string] => [DETAIL_LABEL[each], detailOf(each, profile.details[each])?.label ?? ""]),
    ...(["expression", "gaze", "head"] as const).map((each): [string, string] => [CHOICE_LABEL[each], (CHOICES[each] as Record<string, { label: string }>)[look[each]]?.label ?? ""]),
    ["Personality", profile.personality.map((each) => PERSONALITY[each].label).join(", ")], ["Occupation", profile.occupation],
    ["Accessories", profile.accessories.map((each) => ACCESSORIES[each].label).join(", ")],
  ];
  const photograph: [string, string][] = [["Style", look.style === "auto" ? "" : STYLES[look.style].label], ...SCENE.map((each): [string, string] => [CHOICE_LABEL[each], (CHOICES[each] as Record<string, { label: string }>)[look[each]]?.label ?? ""]), ["Size", setup?.size.join(" × ") ?? ""]];
  const list = (heading: string, all: [string, string][]) => all.some(([, value]) => value) && (
    <section>
      <h4 className="mb-1 text-sm font-semibold">{heading}</h4>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm leading-tight">{all.map(([key, value]) => value && <div key={key} className="min-w-0"><dt className="text-xs text-soft">{key}</dt><dd className="break-words">{value}</dd></div>)}</dl>
    </section>
  );
  const quick = "min-h-9 rounded-full border border-edge px-3 text-sm transition hover:border-cobalt hover:bg-wash hover:text-cobalt disabled:pointer-events-none disabled:opacity-45";
  return (
    <div className="grid min-w-0 gap-4">
      {editing ? <p className="text-soft">Change what you like. Nothing is kept before you save.</p> : <p className="text-soft">Choose her nationality, and everything else is filled in. Change whatever you like, then press Save and Generate.</p>}
      <div role="group" aria-label="Fill in by itself" className="grid min-w-0 gap-2 rounded-2xl border border-line bg-paper p-3 max-md:p-2">
        <div className="flex min-w-0 gap-2 overflow-x-auto *:shrink-0 md:flex-wrap">
          <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={saving || !chosen} title={editing ? "Fills in what is still open, and a name and a place. What you changed stays." : "Somebody new with this nationality. What you changed or locked stays."} onClick={() => reinvent((now) => (editing ? fillFrom : fromNationality)(now, around))}>Generate Complete Profile</button>
          {!editing && (
            <>
              <button type="button" className={button} disabled={saving} title="Another nationality too, unless you lock it" onClick={() => reinvent((now) => everything(now, around))}>Randomize All</button>
              <button type="button" className={button} disabled={saving} title="Somebody else altogether, in other clothes, another place and another light" onClick={() => reinvent((now) => surpriseMe(now, around))}>Surprise Me</button>
            </>
          )}
          <button type="button" className={button} disabled={saving} title={editing ? "As she was when you opened this" : "Begins again, also with what you locked or changed"} onClick={() => (setProblem(null), setFace(null), setLast(null), onReset())}>Reset Form</button>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto *:shrink-0 md:flex-wrap">
          {only.map(([what, fields]) => {
            const can = canRenew(draft, fields);
            return <button key={what} type="button" disabled={saving || !can || (what === "Location" && !chosen && !profile.country)} title={can ? undefined : "It is locked"} className={quick} onClick={() => reinvent((now) => renew(now, fields, around))}>Randomize {what}</button>;
          })}
        </div>
      </div>
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="grid min-w-0 gap-4">
          <Details
            name={{ value: name, note: twice ? "You already have a woman with this name. Both can stay." : null, onChange: (next, given) => change({ name: next.slice(0, 60), profile: { given } }) }}
            profile={profile} look={look}
            marks={{ locks, edited, onLock: (field) => onDraft((now) => (now.locks.includes(field) ? { ...now, locks: now.locks.filter((each) => each !== field), edited: now.edited.filter((each) => each !== field) } : { ...now, locks: [...now.locks, field] })) }}
            onNationality={(code) => reinvent((now) => { const next = fill(now, { profile: { nationalities: [code] } }, around); return editing ? next : ready(fromNationality(next, around), around); })}
            onProfile={(next, picked) => change({ profile: next, picked })} onLook={(next) => change({ look: next })}
          />
          {setup && (
            <Advanced plain negative={false} loras={[]} prefs={prefs} setup={setup} device={device} working={jobs.some(({ mode, status }) => mode === "local" && isPending(status))} onChange={dress}>
              <label className="flex items-start gap-2.5 text-sm leading-relaxed">
                <input type="checkbox" className="mt-1 size-4 shrink-0 accent-cobalt" checked={prefs.keep} onChange={({ target }) => dress({ keep: target.checked })} />
                <span><strong className="font-semibold">Keep the same face</strong> in every picture of her. It begins with her first picture, or with the one you select.</span>
              </label>
              <label className="flex items-start gap-2.5 text-sm leading-relaxed">
                <input type="checkbox" className="mt-1 size-4 shrink-0 accent-cobalt" checked={profile.context} onChange={({ target }) => change({ profile: { context: target.checked } })} />
                <span>Mention her nationality and origin in the prompt.</span>
              </label>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                <label className="text-sm font-semibold">Photography style
                  <select aria-label="Photography style" className={`${FIELD} mt-1 rounded-xl font-normal`} value={look.style} onChange={({ target }) => change({ look: { style: target.value as StyleId } })}>{Object.entries(STYLES).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select>
                </label>
                {SCENE.map((choice) => (
                  <label key={choice} className="text-sm font-semibold">{CHOICE_LABEL[choice]}
                    <select aria-label={CHOICE_LABEL[choice]} className={`${FIELD} mt-1 rounded-xl font-normal`} value={look[choice]} onChange={({ target }) => change({ look: { [choice]: target.value } })}><option value="auto">Automatic</option>{Object.entries(CHOICES[choice]).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select>
                  </label>
                ))}
              </div>
              <label className="max-w-sm text-sm font-semibold">Seed for suggestions
                <input type="number" min={0} max={LOCAL_LIMITS.seed[1]} placeholder="None: new suggestions every time" className={`${FIELD} mt-1 rounded-xl font-normal`} value={draft.seed ?? ""} onChange={({ target }) => { const seed = target.value === "" ? null : readSeed(target.valueAsNumber); onDraft((now) => ({ ...now, seed })); }} />
                <span className="mt-1 block font-normal text-soft">With a number, each button always suggests the same woman.</span>
              </label>
            </Advanced>
          )}
        </div>
        <aside ref={side} aria-label="Image Preview" className="grid min-w-0 gap-4 rounded-2xl border border-line bg-paper p-4 lg:sticky lg:top-0 lg:max-h-[calc(100vh-9rem)] lg:overflow-y-auto">
          <h3 className="font-display text-lg font-semibold">Image Preview</h3>
          {job || busy ? (
            <Stage
              compact woman={{ id: draft.id, name: name.trim() || "Your character", cover: null }} job={job} jobs={photographs} total={total} busy={busy} reference={null} hint="Her picture appears here." chosen={face}
              onShow={setShown} onMore={more} onCancel={onCancelJob} onRetry={onRetry} onRecheck={onRecheck}
              actions={(fullScreen) => job?.status === "completed" && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" aria-pressed={face === job.id} className={`${button} ${face === job.id ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setFace(face === job.id ? null : job.id)}>{face === job.id ? "✓ Profile Image" : "Select Profile Image"}</button>
                  <button type="button" className={button} onClick={fullScreen}>Full Screen</button>
                  <a className={button} href={`${imageOf(job)}?download`} download>Download</a>
                </div>
              )}
            />
          ) : <div className="motif flex h-44 items-end justify-center rounded-2xl bg-wash p-4"><p className="rounded-xl bg-card/95 px-3 py-2 text-center text-sm">Her picture appears here. Nothing is made before you ask for it.</p></div>}
          <div role="group" aria-label="Make pictures" className="grid grid-cols-2 gap-2">
            <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={stopped} onClick={() => picture({ camera: "professional" })}>Generate Portrait</button>
            <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={stopped} onClick={() => picture({ camera: "full-body" })}>Generate Full Body</button>
            <button type="button" className={button} disabled={stopped} title="Four pictures of the same woman" onClick={() => picture(last ?? {}, 4, { seed: null })}>Generate 4 Variations</button>
            <button type="button" className={button} disabled={stopped || photographs.length === 0} title="The last one once more, with other chances" onClick={() => picture(last ?? { camera: photographs[0]?.woman?.look.camera ?? "auto" }, 1, { seed: null })}>Regenerate Image</button>
            <button type="button" className={button} disabled={finished.length < 2} onClick={() => setComparing(finished.toSorted((a, b) => b.createdAt - a.createdAt).slice(0, 4))}>Compare Variations</button>
            <button type="button" className={button} disabled={waiting.length === 0} title="Stops every picture of her that isn’t finished" onClick={() => waiting.forEach(onCancelJob)}>Cancel Generation</button>
          </div>
          {cannot ? <p className="text-sm leading-relaxed text-clay">{cannot}</p> : setup ? <p className="text-xs leading-relaxed text-soft">Made on this computer with {setup.model.name}, never with a paid service. Height is approximate.</p> : <p className="text-sm leading-relaxed text-clay">There is no model on this computer that can photograph her. You can still save her.</p>}
          {chosen && setup && <PromptPanel prefs={prefs} setup={setup} onChange={dress} />}
          <div role="group" aria-label="Character preview" className="grid gap-4">
            <div>
              <p className="flex items-start gap-2 font-display text-2xl leading-tight font-semibold"><span className="min-w-0 break-words">{name.trim() || "No name yet"}</span><span>{flagsOf(profile)}</span></p>
              {!chosen && <p className="mt-1 text-sm leading-relaxed text-soft">Choose her nationality, and she appears here.</p>}
            </div>
            {list("Who she is", facts)}
            {chosen && list("How she looks", looks)}
            {chosen && list("Her photograph", photograph)}
          </div>
          <button type="button" className="justify-self-start text-left text-sm font-medium text-cobalt underline underline-offset-4" onClick={() => (onMore(), onClose())}>Choose clothes and places by picture</button>
        </aside>
      </div>
      {problem && <p role="alert" className="rounded-xl bg-clay-wash px-3 py-2 text-sm">{problem}</p>}
      <div className="sticky -bottom-5 z-10 -mx-5 -mb-5 grid grid-cols-3 gap-2 border-t border-line bg-card px-5 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 md:flex md:flex-wrap md:items-center">
        <button type="button" className="btn btn-main min-h-12 rounded-xl px-5 max-md:col-span-3" disabled={stopped} onClick={() => void save(true)}>{saving ? "Saving…" : "Save and Generate"}</button>
        <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={saving} onClick={() => void save(false)}>{editing ? "Save Changes" : "Save Woman"}</button>
        <button type="button" className={button} disabled={stopped} title="A quicker picture, to see her before you save" onClick={() => picture({}, 1, { quality: "draft", steps: null })}>Generate Preview</button>
        <button type="button" className={`${button} md:ml-auto`} disabled={saving} onClick={() => (onDraft(() => start), onClose())}>Cancel</button>
      </div>
      {comparing && <Compare name={name.trim() || "your character"} pictures={comparing} chosen={face} onChoose={setFace} onClose={() => setComparing(null)} />}
    </div>
  );
}
