import { useMemo, useState } from "react";
import { countryOf, flagOf, nationalityOf, placeName, plain, searchCountries } from "@/lib/countries";
import { complete, edit, mark, PLACE, randomWoman, type Draft } from "@/lib/draft";
import type { JobView } from "@/lib/jobs";
import { MAX_PROMPT_LENGTH, type LocalModel } from "@/lib/models";
import { AGE, flagsOf, HEIGHT, HEIGHT_TYPED, MOST_ACCESSORIES, MOST_PERSONALITY, OCCUPATIONS, optionOf, originOf, PERSONALITY, randomAppearance, resolved, stature, TRAIT_LABEL, TRAIT_NAMES, type Accessory, type Personality, type Profile, type Trait } from "@/lib/profile";
import { CHOICE_LABEL, CHOICES, configure, isCreated, replacedModel, STYLES, type Choice, type Extra, type Look, type StyleId, type Woman, type WomanPrefs } from "@/lib/women";
import { FIELD } from "../../library/shared";
import { Advanced } from "../Advanced";
import { imageOf, Stage } from "../Stage";
import { useHistory } from "../useWomen";
import { Combo } from "./Combo";
import { cities, countryOptions, regions, Slider } from "./fields";
import { accessoryOptions, choiceOptions, styleOptions, traitOptions } from "./pictures";
import { Lock, Tiles, type Tile } from "./Tiles";

interface Props {
  draft: Draft;
  /** Who she is in the studio, once she is saved. */
  saved: Woman | null;
  /** Something changed since she was saved. */
  changed: boolean;
  names: readonly string[];
  models: readonly LocalModel[];
  extras: readonly Extra[];
  jobs: JobView[];
  device: string;
  working: boolean;
  busy: boolean;
  /** Why no picture can be made now. */
  cannot: string | null;
  onDraft: (draft: Draft) => void;
  onGenerate: (draft: Draft, prefs: WomanPrefs) => void;
  /** Saves her with this picture as her photograph. */
  onSave: (draft: Draft, photo: string | null) => Promise<boolean>;
  onReset: () => void;
  onExample: () => void;
  /** Leaves someone who is being edited, for somebody new. */
  onNew: () => void;
  onOpen: (id: string) => void;
  onCancel: (job: JobView) => void;
  onRetry: (job: JobView) => void;
  onRecheck: (job: JobView) => void;
}

const card = "min-w-0 rounded-2xl border border-line bg-card p-4 sm:p-5";
const PICTURE: Choice[] = ["clothing", "background", "lighting", "pose", "location", "camera", "angle", "expression"];
const OWN: Partial<Record<Choice, string>> = { clothing: "a green silk blouse and black trousers", location: "in a small bookshop in Triana", background: "shelves full of old books" };

/** Who she is, how she looks and how she is photographed. Four choices are enough: the rest is filled in. */
export function Creator({ draft, saved, changed, names, models, extras, jobs, device, working, busy, cannot, onDraft, onGenerate, onSave, onReset, onExample, onNew, onOpen, onCancel, onRetry, onRecheck }: Props) {
  const [undo, setUndo] = useState<Draft | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [quality, setQuality] = useState<"preview" | "full">("full");
  const { name, profile, prefs, locks } = draft;
  const invented = isCreated(draft.id);
  const loras = useMemo(() => saved?.loras ?? [], [saved]);
  const setup = configure({ id: draft.id, loras, profile }, prefs, models, extras);
  const words = setup?.lora?.words ?? [];
  const { jobs: photographs, total, more } = useHistory(draft.id, jobs);
  const job = photographs.find(({ id }) => id === shown) ?? photographs[0] ?? null;
  const change = (next: Parameters<typeof edit>[1]) => onDraft(mark(draft, edit(draft, next, words, extras)));
  const about = (next: Partial<Profile>) => change({ profile: next });
  const dress = (next: Partial<Look>) => change({ prefs: { look: { ...prefs.look, ...next } } });
  const locksOf = (id: string) => (id === "origin" ? PLACE : [id]);
  const isLocked = (id: string) => locksOf(id).every((each) => locks.includes(each));
  const lock = (id: string) => onDraft({ ...draft, locks: isLocked(id) ? locks.filter((each) => !locksOf(id).includes(each)) : [...new Set([...locks, ...locksOf(id)])] });
  const leap = (next: Draft) => (setUndo(draft), onDraft(next));
  const stopped = busy || cannot !== null || !setup;
  const generate = (part: Partial<WomanPrefs>, kind: "preview" | "full") => {
    setQuality(kind);
    setShown(null);
    if (window.innerWidth < 1280) window.scrollTo({ top: 0, behavior: "smooth" }); // her picture is above the choices there
    onGenerate(draft, { ...prefs, ...(kind === "preview" && { quality: "draft" as const, steps: null }), ...part });
  };
  const save = async () => {
    const whole = name.trim() ? draft : complete(draft, undefined, words, extras);
    setSaving(true);
    await onSave(whole, (job?.status === "completed" ? job : photographs.find(({ status }) => status === "completed"))?.id ?? null);
    setSaving(false);
  };

  const found = resolved(profile);
  const home = countryOf(profile.country ?? profile.nationalities[0] ?? "");
  const twice = invented && !saved && name.trim() !== "" && names.some((each) => plain(each) === plain(name.trim()));
  const traits: Tile[] = [
    ...TRAIT_NAMES.map((trait): Tile => ({
      id: trait, label: TRAIT_LABEL[trait], options: traitOptions(trait), chosen: profile.traits[trait] === "auto" ? [] : [profile.traits[trait]],
      automatic: found[trait] && profile.traits[trait] === "auto" ? `Automatic: ${optionOf(trait, found[trait])?.label}` : loras.length > 0 ? "As in her LoRA" : "Automatic", stands: profile.traits[trait] === "auto" ? found[trait] : null,
    })),
    { id: "accessories", label: "Accessories", options: accessoryOptions(), chosen: profile.accessories, automatic: "None", many: MOST_ACCESSORIES },
    { id: "expression", label: "Facial expression", options: choiceOptions("expression"), chosen: prefs.look.expression === "auto" ? [] : [prefs.look.expression], automatic: "Automatic: Natural", stands: "natural" },
  ];
  const picture: Tile[] = [
    ...PICTURE.slice(0, 1).map(tileOf),
    { id: "style", label: "Photography style", options: styleOptions(), chosen: prefs.look.style === "auto" ? [] : [prefs.look.style], automatic: "Automatic" },
    ...PICTURE.slice(1).map(tileOf),
  ];
  function tileOf(choice: Choice): Tile {
    const own = prefs.scene?.[choice as "clothing"] ?? "";
    return {
      id: choice, label: CHOICE_LABEL[choice], options: choiceOptions(choice), chosen: prefs.look[choice] === "auto" ? [] : [prefs.look[choice]], automatic: "Automatic",
      ...(OWN[choice] && { own: { value: prefs.look[choice] === "auto" ? own : "", placeholder: `Such as: ${OWN[choice]}`, onChange: (text: string) => {
        const { [choice as "clothing"]: _, ...rest } = prefs.scene ?? {};
        void _;
        const scene = text.trim() ? { ...rest, [choice]: text } : rest;
        change({ prefs: { look: { ...prefs.look, [choice]: "auto" }, scene: Object.keys(scene).length > 0 ? scene : null } });
      } } }),
    };
  }
  const chooseTrait = (id: string, keys: string[]) => {
    if (id === "accessories") about({ accessories: keys as Accessory[] });
    else if (id === "expression") dress({ expression: keys[0] ?? "auto" });
    else about({ traits: { ...profile.traits, [id as Trait]: keys[0] ?? "auto" } });
  };
  const chooseLook = (id: string, keys: string[]) => (id === "style" ? dress({ style: (keys[0] ?? "auto") as StyleId }) : dress({ [id]: keys[0] ?? "auto" }));
  const chips = [
    ...TRAIT_NAMES.flatMap((trait) => (found[trait] ? [`${TRAIT_LABEL[trait]}: ${optionOf(trait, found[trait])?.label}`] : [])),
    ...(prefs.look.style === "auto" ? [] : [STYLES[prefs.look.style].label]),
    ...PICTURE.flatMap((choice) => (CHOICES[choice] as Record<string, { label: string }>)[prefs.look[choice]]?.label ?? []),
  ];
  const label = (text: string, id: string) => <span className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{text}</span><Lock on={isLocked(id)} label={text} onToggle={() => lock(id)} /></span>;
  const button = "btn rounded-xl px-3";
  const actions = (
    <>
      <button type="button" className="btn btn-main min-h-13 rounded-xl text-lg" disabled={stopped} onClick={() => generate({}, "full")}>{busy ? "Sending…" : "Generate Image"}</button>
      <button type="button" className={`${button} min-h-13`} disabled={stopped} title="The same woman with fewer steps, to see her sooner" onClick={() => generate({}, "preview")}>Generate Preview</button>
    </>
  );

  return (
    <div className="grid grid-cols-1 items-start gap-5 max-xl:pb-24 xl:grid-cols-[minmax(0,1fr)_25rem] 2xl:grid-cols-[minmax(0,1fr)_29rem]">
      <div className="grid min-w-0 gap-5">
        <div className="flex flex-wrap items-center gap-2">
          {invented && loras.length === 0 && (
            <>
              <button type="button" className={`${button} border-cobalt text-cobalt`} onClick={() => leap(randomWoman(draft, Math.random, words, extras))}>Random Woman</button>
              <button type="button" className={button} title="Fills in everything that is still open. It makes no picture." onClick={() => leap(complete(draft, Math.random, words, extras))}>Generate Character</button>
              <button type="button" className={button} onClick={() => leap(edit(draft, { profile: randomAppearance(profile, new Set(locks)) }, words, extras))}>Randomize Appearance</button>
            </>
          )}
          {!saved && <button type="button" className={button} onClick={() => (setUndo(draft), onExample())}>Example: Lucía</button>}
          <button type="button" className={button} onClick={() => (setUndo(draft), onReset())}>Reset</button>
          {undo && undo.id === draft.id && <button type="button" className="px-2 text-sm font-medium text-cobalt underline underline-offset-4" onClick={() => (onDraft(undo), setUndo(null))}>Undo</button>}
          {saved && <p className="flex flex-wrap items-center gap-2 rounded-xl bg-wash px-3 py-2 text-sm sm:ml-auto">You’re editing {saved.name}. <button type="button" className="font-medium text-cobalt underline underline-offset-4" onClick={onNew}>Create someone new</button></p>}
        </div>

        <section aria-label="Who she is" className={card}>
          <h3 className="font-display text-xl font-semibold">Who she is</h3>
          <p className="mt-1 text-sm text-soft">{loras.length > 0 ? "Her LoRA shows how she looks. Only what you choose here is added to her pictures." : "These are enough. Everything else is filled in by itself."}</p>
          <div className="mt-4 grid gap-x-5 gap-y-4 md:grid-cols-2">
            <div>
              {label("Nationality", "nationality")}
              <Combo several label="Nationality" value="" placeholder={profile.nationalities.length > 0 ? "Add another" : "Search, such as Spanish"} search={(text) => searchCountries(text).filter(({ code }) => !profile.nationalities.includes(code)).map(({ code, people, name: country }) => ({ key: code, label: people, hint: country, flag: flagOf(code) }))}
                onChoose={(code) => about({ nationalities: [...new Set([...profile.nationalities, code])].slice(0, 4) })} onOwn={(text) => about({ nationalities: [...new Set([...profile.nationalities, text])].slice(0, 4) })} />
              {profile.nationalities.length > 0 && (
                <ul aria-label="Nationalities" className="mt-2 flex flex-wrap gap-2">
                  {profile.nationalities.map((code) => (
                    <li key={code} className="flex items-center overflow-hidden rounded-full border border-cobalt bg-wash text-sm text-cobalt-deep">
                      <span className="py-1 pl-3">{flagOf(code)} {nationalityOf(code)}</span>
                      <button type="button" aria-label={`Remove ${nationalityOf(code)}`} className="px-2.5 py-1 hover:bg-clay-wash hover:text-clay" onClick={() => about({ nationalities: profile.nationalities.filter((each) => each !== code) })}>×</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              {label("Where she is from", "origin")}
              <Combo label="Country of origin" value={profile.country ? `${flagOf(profile.country)} ${placeName(profile.country)}`.trim() : ""} placeholder="Country" search={(text) => countryOptions(text, () => "")}
                onChoose={(country) => about(country === profile.country ? {} : { country, region: "", city: "" })} onOwn={(country) => about({ country })} onClear={() => about({ country: null, region: "", city: "" })} />
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Combo label="City of origin" value={profile.city} placeholder="City" search={(text) => cities(home?.code, text)} onChoose={(key) => { const [code, city, region] = key.split("|"); about({ country: code, city, region }); }} onOwn={(city) => about({ city })} onClear={() => about({ city: "" })} />
                <Combo label="Region of origin" value={profile.region} placeholder="Region" search={(text) => regions(home, text)} onChoose={(region) => about({ region })} onOwn={(region) => about({ region })} onClear={() => about({ region: "" })} />
              </div>
              {home && !profile.city && (
                <div aria-label={`Cities in ${home.name}`} role="group" className="mt-2 flex flex-wrap gap-1.5">
                  {home.cities.slice(0, 5).map(({ city, region }) => <button key={city} type="button" className="rounded-full border border-edge px-3 py-1 text-sm hover:border-cobalt hover:bg-wash hover:text-cobalt" onClick={() => about({ country: home.code, city, region })}>{city}</button>)}
                </div>
              )}
            </div>
            <Slider label="Age" unit="years" lock={label("Age", "age")} range={AGE} typed={AGE} value={profile.age} start={30} said={profile.age === null ? "Not set" : `${profile.age} years`} onChange={(age) => about({ age })} />
            <Slider label="Height" unit="cm" lock={label("Height", "height")} range={HEIGHT} typed={HEIGHT_TYPED} value={profile.height} start={168} said={profile.height === null ? "Not set" : `${profile.height} cm · ${stature(profile.height)}`} onChange={(height) => about({ height })} />
            <div>
              {label("Name", "name")}
              <input aria-label="Name" maxLength={60} autoComplete="off" className={`${FIELD} min-h-12 rounded-xl`} placeholder="Optional: chosen when you save" value={name} onChange={({ target }) => change({ name: target.value })} />
              {twice && <p className="mt-1 text-sm text-soft">You already have a woman with this name. Both can stay.</p>}
            </div>
            <div>
              {label("Occupation", "occupation")}
              <Combo label="Occupation" value={profile.occupation} placeholder="Optional" search={(text) => OCCUPATIONS.filter((each) => plain(each).includes(plain(text.trim()))).map((each) => ({ key: each, label: each }))} onChoose={(occupation) => about({ occupation })} onOwn={(occupation) => about({ occupation })} onClear={() => about({ occupation: "" })} />
            </div>
          </div>
          <div className="mt-4">
            {label("Personality", "personality")}
            <div role="group" aria-label="Personality" className="mt-1 flex flex-wrap gap-2">
              {(Object.keys(PERSONALITY) as Personality[]).map((key) => {
                const on = profile.personality.includes(key);
                return <button key={key} type="button" aria-pressed={on} disabled={!on && profile.personality.length >= MOST_PERSONALITY} className={`min-h-9 rounded-full border px-3.5 text-sm transition disabled:opacity-45 ${on ? "border-cobalt bg-cobalt text-on-cobalt" : "border-edge hover:border-cobalt hover:text-cobalt"}`} onClick={() => about({ personality: on ? profile.personality.filter((each) => each !== key) : [...profile.personality, key] })}>{PERSONALITY[key].label}</button>;
              })}
            </div>
          </div>
          <label className="mt-4 flex items-start gap-2.5 text-sm leading-relaxed">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-cobalt" checked={profile.context} onChange={({ target }) => about({ context: target.checked })} />
            <span>Mention her nationality and origin in the picture’s prompt. {invented && loras.length === 0 && <span className="text-soft">The studio never chooses her looks by where she is from.</span>}</span>
          </label>
        </section>

        <section aria-label="How she looks" className={card}>
          <h3 className="font-display text-xl font-semibold">How she looks</h3>
          <p className="mt-1 mb-3 text-sm text-soft">Leave anything on Automatic, or choose it by its picture. A lock keeps it when you use the random buttons.</p>
          <Tiles name="Appearance" tiles={traits} locks={locks} onLock={lock} onChoose={chooseTrait} />
        </section>

        <section aria-label="The photograph" className={card}>
          <h3 className="font-display text-xl font-semibold">The photograph</h3>
          <p className="mt-1 mb-3 text-sm text-soft">Clothes, place and light. All of it can stay on Automatic.</p>
          <Tiles name="Photography" tiles={picture} locks={locks} onLock={lock} onChoose={chooseLook} />
        </section>

        {setup && (
          <section aria-label="Prompt" className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xl font-semibold">Photography prompt</h3>
              {prefs.prompt !== null && <button type="button" className={button} onClick={() => change({ prefs: { prompt: null } })}>Use the automatic prompt</button>}
            </div>
            <p className="mt-1 text-sm text-soft">{prefs.prompt === null ? "Written from your choices. You can change it, and later choices are still worked in." : "Your own text. Later choices are still worked into it."}</p>
            <textarea aria-label="Photography prompt" rows={6} maxLength={MAX_PROMPT_LENGTH} className={`${FIELD} mt-3 block rounded-xl py-2.5 leading-relaxed`} value={prefs.prompt ?? setup.automatic} onChange={({ target }) => change({ prefs: { prompt: target.value || null } })} />
          </section>
        )}
        {setup && <Advanced key={draft.id} plain loras={loras} prefs={prefs} setup={setup} device={device} working={working} onChange={(next) => change({ prefs: next })} />}
      </div>

      <aside aria-label="Your character" className="grid min-w-0 gap-4 max-xl:order-first xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto xl:pb-1">
        <Stage
          compact woman={{ id: draft.id, name: name.trim() || "Your character", cover: saved?.cover ?? null }} job={job} jobs={photographs} total={total} busy={busy} reference={null} hint={cannot ?? "Choose where she is from, her age and her height. Then press Generate Preview."}
          onShow={setShown} onMore={more} onCancel={onCancel} onRetry={onRetry} onRecheck={onRecheck}
          actions={(fullScreen) => job?.status === "completed" && (
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={fullScreen}>Full Screen</button>
              <a className={button} href={`${imageOf(job)}?download`} download>Download Image</a>
            </div>
          )}
        />
        <div className={`${card} grid gap-3`}>
          <div className="grid grid-cols-2 gap-2 max-xl:hidden">{actions}</div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={button} disabled={stopped || photographs.length === 0} title="The same choices once more, with other chances" onClick={() => generate({ seed: null }, quality)}>Generate Another Version</button>
            <button type="button" className={`${button} border-cobalt text-cobalt`} disabled={saving || (saved !== null && !changed && job?.status !== "completed")} onClick={() => void save()}>{saving ? "Saving…" : saved ? "Save Changes" : "Save Character"}</button>
          </div>
          <div aria-label="Summary" role="group">
            <p className="flex items-center gap-2 font-display text-2xl leading-tight font-semibold"><span className="truncate">{name.trim() || "No name yet"}</span><span className="text-xl">{flagsOf(profile)}</span></p>
            <p className="mt-0.5 text-sm text-soft">{[profile.age && `${profile.age} years`, profile.height && `${profile.height} cm`, originOf(profile)].filter(Boolean).join(" · ") || "Nothing chosen yet"}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">{chips.map((each) => <li key={each} className="rounded-full bg-wash px-2.5 py-0.5 text-xs">{each}</li>)}</ul>
          </div>
          {saved && invented && job?.status === "completed" && <p className="text-xs text-soft">Saving also makes the picture above her photograph.</p>}
          {cannot && <p className="text-sm leading-relaxed text-clay">{cannot}</p>}
          {!cannot && replacedModel(prefs, setup) && <p className="text-sm leading-relaxed text-clay">{replacedModel(prefs, setup)}</p>}
          {!cannot && !setup && <p className="text-sm leading-relaxed text-clay">There is no model on this computer that can photograph her.</p>}
          {setup && <p className="text-xs leading-relaxed text-soft">Made on this computer with {setup.model.name}, {setup.size.join(" × ")}. {saved ? <button type="button" className="font-medium text-cobalt underline underline-offset-2" onClick={() => onOpen(saved.id)}>Open her in My Women</button> : photographs.length > 0 ? "Her pictures stay with her when you save." : ""}</p>}
        </div>
      </aside>
      <div className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-2 gap-2 border-t border-line bg-paper/95 p-3 xl:hidden">{actions}</div>
    </div>
  );
}
