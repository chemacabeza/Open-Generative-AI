import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JobInput, JobView } from "@/lib/jobs";
import {
  BACKGROUNDS, buildMix, EMPTY_MIX, EXAMPLES, EXPRESSIONS, freeze, HAIRSTYLES, kindByName, LIGHTS, mixFrom, mixName, mixOf, movePerson, named, OUTFITS, PHOTOGRAPHY, placeOf, POSES, QUICK, randomMix, readMix, SCENE_CARDS,
  SLOTS, slotOf, withExtra, withoutPerson, withPerson, type Built, type Combination, type Kind, type MixCharacter, type MixState, type SceneId, type Slot,
} from "@/lib/mixer";
import { LORA_LIMITS, PRESETS, sizesFor, type CatalogView, type LocalState } from "@/lib/models";
import { DEFAULT_STRENGTH, type Woman } from "@/lib/women";
import type { Confirmation } from "../ConfirmDialog";
import { describe, type Shown } from "../library/describe";
import { FIELD } from "../library/shared";
import type { PreviewLibrary } from "../library/usePreviews";
import { LoraPicture } from "../LoraPicture";
import { Dialog } from "../photos/dialogs";
import { addWoman, takeMix, type ToMix } from "../useRoute";
import { Portrait } from "../women/Portraits";
import { useWomen } from "../women/useWomen";
import { Combinations } from "./Combinations";
import { Library, type Shelf } from "./Library";
import { Output } from "./Output";
import { Cards, Choice, Drop, type Dragged } from "./parts";

const LAST = "azulejo.mix";
const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

interface Props {
  local: LocalState;
  catalog: CatalogView | null;
  pictures: PreviewLibrary;
  jobs: JobView[];
  busy: boolean;
  recent: readonly string[];
  onGenerate: (input: JobInput) => void;
  onCancel: (job: JobView) => void;
  onEdit: (job: JobView) => void;
  onDelete: (job: JobView) => void;
  onConfirm: (request: Confirmation) => void;
}
type Open = { what: "scene" | "photo" } | { what: "clothing"; at: number } | { what: "save"; job: JobView | null } | null;

/** Two photographs, a scene, one button. Everything else is filled in, and can be changed. */
export function LoraMixer({ local, catalog, pictures, jobs, busy, recent, onGenerate, onCancel, onEdit, onDelete, onConfirm }: Props) {
  const [notice, setNotice] = useState<string | null>(null);
  const { state } = useWomen(setNotice);
  const [mix, setMix] = useState<MixState>(() => {
    try {
      return readMix(JSON.parse(localStorage.getItem(LAST) ?? "null"));
    } catch {
      return EMPTY_MIX; // the server, or a browser that keeps nothing
    }
  });
  const [seats, setSeats] = useState(2);
  /** Whose place the next click in the library fills. */
  const [target, setTarget] = useState<number | Slot | null>(null);
  const [shelf, setShelf] = useState<Shelf>("women");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Open>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [saved, setSaved] = useState<Combination[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(LAST, JSON.stringify(mix));
    } catch {} // it is only a convenience
  }, [mix]);
  useEffect(() => {
    void fetch("/api/combinations", { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<{ combinations: Combination[] }>) : null)).then((next) => next && setSaved(next.combinations), () => undefined);
  }, []);
  const act = useCallback(async (action: string, body: object): Promise<{ id?: string } | null> => {
    setNotice(null);
    const response = await fetch("/api/combinations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as { combinations?: Combination[]; id?: string; error?: string } | null;
    if (response?.ok && answer?.combinations) {
      setSaved(answer.combinations);
      return answer;
    }
    setNotice(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
    return null;
  }, []);

  const all = useMemo(() => describe(local.loras, catalog, pictures.previews), [local.loras, catalog, pictures.previews]);
  // Files that were recognized as the same person are more versions of her, not somebody else.
  const women = useMemo(() => (state?.women ?? []).map((woman) => {
    const known = new Set(woman.loras.map(({ sha256 }) => sha256));
    const more = woman.loras.length === 0 ? [] : all.filter(({ sha256, model }) => model && woman.id === `civitai-${model.id}` && !known.has(sha256));
    return more.length === 0 ? woman : { ...woman, loras: [...woman.loras, ...more.map(({ sha256, name, family, allWords }) => ({ ...woman.loras[0], sha256, name, family, words: allWords, strength: DEFAULT_STRENGTH, origin: "added" as const, why: "Recognized as the same person. The studio’s usual strength." }))] };
  }), [state, all]);
  // A published style has a name too, so a name alone doesn't make somebody a character.
  const others = useMemo(() => {
    const theirs = new Set(women.flatMap(({ loras }) => loras.map(({ sha256 }) => sha256)));
    return all.filter(({ sha256 }) => !theirs.has(sha256)).map((lora) => ({ lora, kind: (pictures.previews?.shelf?.[lora.sha256] || lora.kin ? "characters" : kindByName([lora.name, lora.published].join(" "))) as Kind }));
  }, [all, women, pictures.previews]);
  const kind = useCallback((sha256: string) => others.find(({ lora }) => lora.sha256 === sha256)?.kind ?? "other", [others]);
  const mixed = useMemo(() => buildMix(mix, { women, models: local.models, extras: others.map(({ lora }) => ({ sha256: lora.sha256, name: lora.person ?? lora.label, family: lora.family, words: lora.allWords, strength: local.loraPrefs.strengths[lora.sha256] ?? lora.advised })) }), [mix, women, local, others]);
  const built = mixed.built;
  const mine = useMemo(() => jobs.filter(({ settings }) => settings?.mixer), [jobs]);
  const job = mine.find(({ id }) => id === shown) ?? mine[0] ?? null;
  const change = (part: Partial<MixState>) => setMix((now) => ({ ...now, ...part }));
  const person = (id: string, part: Partial<MixCharacter>) => setMix((now) => ({ ...now, people: now.people.map((each) => (each.id === id ? { ...each, ...part } : each)) }));
  const nameOf = (id: string) => women.find((each) => each.id === id)?.name ?? "Someone who isn’t here";
  const load = (next: MixState, say: string | null = null, seats = 1) => {
    setMix(next);
    setSeats(Math.max(seats, next.people.length));
    setTarget(null);
    setEditing(null);
    setNotice(say);
    top.current?.scrollIntoView({ block: "start" });
  };

  /** People who aren't in Women Studio yet can't take a place. The user adds them. */
  const loadLoras = (loras: Parameters<typeof mixFrom>[0], say: string | null = null) => {
    const next = mixFrom(loras, women, kind);
    const unknown = next.extras.filter(({ sha256 }) => kind(sha256) === "characters").map(({ sha256 }) => all.find((each) => each.sha256 === sha256)?.person ?? "Somebody");
    load({ ...next, extras: next.extras.filter(({ sha256 }) => kind(sha256) !== "characters") }, unknown.length > 0 ? `${unknown.join(" and ")}: not in Women Studio yet. Click the photograph in the library to add her.` : say);
    if (unknown.length > 0) setShelf("characters");
  };

  // Something that was opened here from another section. It waits until the women are known.
  const asked = useRef<ToMix | null>(null);
  useEffect(() => {
    asked.current ??= takeMix();
    const want = asked.current;
    if (!want || !state) return;
    asked.current = null;
    if ("woman" in want) load(withPerson(EMPTY_MIX, want.woman), "Now click the second woman’s photograph, or generate her alone.", 2);
    else if ("loras" in want) loadLoras(want.loras);
    else void fetch(`/api/jobs/${want.job}`, { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<JobView>) : null), () => null).then((found) => {
      const next = found && mixOf(found, women, kind);
      if (next) load(next, "This is the mix of that picture, with its LoRAs, settings and seed.");
      else setNotice("That picture has no LoRA settings that could be opened here.");
    });
  });

  const put = (id: string, at: number) => {
    const seat = mix.people.findIndex((each) => each.id === id);
    if (seat >= 0 && at < mix.people.length) return setMix(movePerson(mix, seat, at));
    if (seat >= 0) return setNotice(`${nameOf(id)} is in the mix already. Choose someone else.`);
    const next = withPerson(mix, id, at);
    if (next === mix) return setNotice(`Up to ${LORA_LIMITS.count} LoRAs work together. Remove one first.`);
    setNotice(null);
    setMix(next);
    setSeats((now) => Math.max(now, next.people.length));
    setTarget(null);
  };
  const add = (sha256: string, slot: Slot) => {
    if (kind(sha256) === "characters") {
      const lora = all.find((each) => each.sha256 === sha256)!;
      return onConfirm({ title: `Add ${lora.person ?? lora.name} to Women Studio first`, body: "Only you can confirm that she is an adult and that you may use her LoRA. It takes one tick, and then she can be used here.", action: "Open Women Studio", onConfirm: () => addWoman(sha256) });
    }
    const next = withExtra(mix, sha256, slot);
    if (next === mix) return setNotice(`Up to ${LORA_LIMITS.count} LoRAs work together. Remove one first.`);
    setNotice(null);
    setMix(next);
    setTarget(null);
  };
  const drop = (place: number | Slot) => (what: Dragged) => {
    if ("woman" in what) put(what.woman, typeof place === "number" ? place : mix.people.length);
    else if (typeof place === "number") add(what.lora, slotOf(kind(what.lora)));
    else add(what.lora, place);
  };
  const clickWoman = (woman: Woman) => {
    if (typeof target === "number") return put(woman.id, target);
    if (mix.people.some(({ id }) => id === woman.id)) return setMix(withoutPerson(mix, woman.id));
    put(woman.id, mix.people.length);
  };
  const clickLora = (lora: Shown, its: Kind) => {
    if (mix.extras.some(({ sha256 }) => sha256 === lora.sha256)) return change({ extras: mix.extras.filter(({ sha256 }) => sha256 !== lora.sha256) });
    add(lora.sha256, typeof target === "string" ? target : slotOf(its));
  };
  const aim = (place: number | Slot, show: Shelf) => {
    setTarget(place);
    setShelf(show);
    setQuery("");
  };
  const quick = ({ people, show, scene, open }: (typeof QUICK)[number]) => {
    setSeats(people);
    setMix((now) => ({ ...now, people: now.people.slice(0, people), ...(scene && { scene }) }));
    setShelf(show === "women" || others.some((each) => each.kind === show) ? show : "all");
    setOpen(open === "clothing" ? (mix.people.length > 0 ? { what: "clothing", at: 0 } : null) : open ? { what: open } : null);
    setNotice(mix.people.length >= people ? null : people === 2 ? "Click the photographs of two women." : "Click a woman’s photograph.");
  };
  const example = ({ names, scene }: (typeof EXAMPLES)[number]) => {
    const found = names.map((name) => ({ name, all: named(name, women) }));
    const next = found.reduce<MixState>((now, { all }) => (all.length === 1 ? withPerson(now, all[0].id) : now), { ...EMPTY_MIX, scene });
    const unclear = found.find(({ all }) => all.length !== 1);
    load(next, null, 2);
    if (!unclear) return;
    setQuery(unclear.name);
    setShelf("all");
    setNotice(found.filter(({ all }) => all.length !== 1).map(({ name, all }) => (all.length > 1 ? `There are ${all.length} women named ${name}. Click the one you mean.` : `${name} isn’t in Women Studio yet. Click the photograph in the library to add her.`)).join(" "));
  };
  const generate = () => built && !busy && (setShown(null), onGenerate(built.input));
  const again = (each: JobView) => {
    if (busy || !each.settings) return;
    setShown(null);
    onGenerate({ mode: each.mode, model: each.model, prompt: each.prompt, aspectRatio: each.aspectRatio, settings: { ...each.settings, seed: null } });
  };
  const store = async (name: string, from: JobView | null) => {
    const source = from ? mixOf(from, women, kind) : mix;
    const whole = source && buildMix(source, { women, models: local.models, extras: others.map(({ lora }) => ({ sha256: lora.sha256, name: lora.person ?? lora.label, family: lora.family, words: lora.allWords, strength: lora.advised })) }).built;
    if (!source || !whole) return false;
    const exact = from?.settings?.loras ? { ...source, people: source.people.map((each, at) => ({ ...each, lora: whole.people[at].lora.sha256, strength: from.settings!.loras!.find(({ sha256 }) => sha256 === whole.people[at].lora.sha256)?.strength ?? each.strength })) } : source;
    const done = await act("save", { ...(editing && !from && { id: editing }), name, mix: freeze(exact, whole, from?.settings?.seed ?? source.seed), prompt: from?.prompt ?? whole.prompt, negative: whole.settings.negativePrompt, modelName: from?.modelName ?? whole.model.name, people: whole.people.map((each) => each.name), job: from?.id });
    if (done) setEditing(null);
    return done !== null;
  };

  if (!state) return <p role="status" className="p-6 text-soft">{notice ?? "Looking for the women in your LoRA library."}</p>;

  const places = Math.max(seats, mix.people.length, 1);
  const names = built?.people.map(({ name }) => name).join(" and ") ?? "";
  const small = "btn min-h-9 rounded-lg px-2.5 text-sm";
  const scene = mix.scene === "auto" ? null : SCENE_CARDS[mix.scene as SceneId];
  const why = mix.people.length === 0 ? "Select one or two women. Everything else is set by itself." : mixed.problem;

  return (
    <>
      <div ref={top} className="mb-4 flex flex-wrap items-end justify-between gap-3 scroll-mt-4">
        <div>
          <h2 className="font-display text-3xl font-semibold">LoRA Mixer</h2>
          <p className="mt-1 text-soft">Click two photographs, choose a scene if you like, then press Generate Image.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn rounded-xl" disabled={women.length < 2} onClick={() => load(randomMix(women))}>Random Combination</button>
          <button type="button" className="btn rounded-xl" onClick={() => load(EMPTY_MIX, null, 2)}>Reset Settings</button>
        </div>
      </div>
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Quick start">
        {EXAMPLES.map((each) => <button key={each.title} type="button" className="btn shrink-0 rounded-full border-cobalt px-4 text-cobalt" onClick={() => example(each)}>{each.names.join(" and ")} — {each.title}</button>)}
        {QUICK.map((each) => <button key={each.label} type="button" className="btn shrink-0 rounded-full px-4" onClick={() => quick(each)}>{each.label}</button>)}
      </div>
      {notice && <p role="alert" className="mb-4 rounded-xl border border-line bg-wash px-4 py-3">{notice}</p>}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[18rem_minmax(0,1fr)_22rem]">
        <div className="min-w-0 xl:sticky xl:top-4 xl:h-[calc(100vh-2rem)] xl:*:h-full">
          <Library
            women={women} others={others} favorites={local.loraPrefs.favorites} recent={recent} people={mix.people.map(({ id }) => id)} extras={mix.extras.map(({ sha256 }) => sha256)}
            versions={Object.fromEntries(mix.people.map(({ id, lora }) => [id, lora]))} shelf={shelf} query={query} onShelf={setShelf} onQuery={setQuery} onWoman={clickWoman} onLora={clickLora}
            onVersion={(woman, lora) => setMix((now) => { const next = now.people.some(({ id }) => id === woman.id) ? now : withPerson(now, woman.id); return { ...next, people: next.people.map((each) => (each.id === woman.id ? { ...each, lora, strength: null } : each)) }; })}
            hint={typeof target === "number" ? `Click whom you want as Character ${target + 1}.` : target ? `Click a LoRA for “${SLOTS[target]}”.` : null}
          />
        </div>

        <section aria-label="Selected combination" className="grid min-w-0 gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Array.from({ length: places }, (_, at) => {
              const each = mix.people[at];
              const woman = each && women.find(({ id }) => id === each.id);
              const its = built?.people[at];
              if (!each) return (
                <Drop key={`free-${at}`} label={`Character ${at + 1}`} onDrop={drop(at)} className="rounded-2xl">
                  <button type="button" className={`flex min-h-72 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center ${at === mix.people.length ? "border-cobalt" : "border-edge"}`} onClick={() => aim(at, "women")}>
                    <span className="font-display text-xl font-semibold">Character {at + 1}</span>
                    <span className="text-sm text-soft">Click a photograph in the library, or drop it here.</span>
                  </button>
                </Drop>
              );
              return (
                <Drop key={each.id} label={`Character ${at + 1}`} onDrop={drop(at)} className={`overflow-hidden rounded-2xl border bg-card ${target === at ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
                  <div className="relative">
                    {woman ? <Portrait woman={woman} className="aspect-[4/5] max-h-96 w-full" /> : <div className="flex aspect-[4/5] max-h-96 items-center justify-center bg-mat px-4 text-center text-sm">She isn’t in Women Studio anymore.</div>}
                    <p className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent px-4 pt-12 pb-3 text-white">
                      <span className="block font-display text-2xl leading-tight font-semibold">{nameOf(each.id)}</span>
                      <span className="block text-sm">Character {at + 1}{mix.people.length > 1 && `, ${placeOf(at, mix.people.length)}`}</span>
                    </p>
                  </div>
                  <div className="grid gap-2.5 p-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className={small} aria-label={`Replace ${nameOf(each.id)}`} onClick={() => aim(at, "women")}>Replace</button>
                      <button type="button" className={small} aria-label={`Remove ${nameOf(each.id)}`} onClick={() => setMix(withoutPerson(mix, each.id))}>Remove</button>
                      <button type="button" className={small} aria-label={`Choose clothing for ${nameOf(each.id)}`} onClick={() => setOpen({ what: "clothing", at })}>Clothing…</button>
                    </div>
                    <p className="text-sm leading-snug"><span className="text-soft">Wears </span>{its?.clothing ?? "what suits the scene"}</p>
                    <label className="flex items-center gap-2 text-sm">
                      <span className="text-soft">Strength</span>
                      <input type="range" className="min-w-0 flex-1 accent-cobalt" aria-label={`Strength of ${nameOf(each.id)}`} min={LORA_LIMITS.strength[0]} max={1.5} step={LORA_LIMITS.step} value={its?.strength ?? each.strength ?? 0.7} onChange={({ target }) => person(each.id, { strength: target.valueAsNumber })} />
                      <output className="tabular-nums">{(its?.strength ?? each.strength ?? 0.7).toFixed(2)}</output>
                      {each.strength === null ? <span className="text-xs text-soft">Automatic</span> : <button type="button" className="text-xs text-cobalt underline underline-offset-4" onClick={() => person(each.id, { strength: null })}>Automatic</button>}
                    </label>
                    <details>
                      <summary className="flex min-h-9 w-fit cursor-pointer items-center text-sm font-medium text-cobalt">Hair, expression, pose, position</summary>
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <Choice label={`Clothing of ${nameOf(each.id)}`} all={OUTFITS} value={each.clothing} automatic="From the scene" onChange={(clothing) => person(each.id, { clothing })} />
                        <Choice label={`Hairstyle of ${nameOf(each.id)}`} all={HAIRSTYLES} value={each.hair} automatic="Her own" onChange={(hair) => person(each.id, { hair })} />
                        <Choice label={`Expression of ${nameOf(each.id)}`} all={EXPRESSIONS} value={each.expression} automatic="Natural" onChange={(expression) => person(each.id, { expression })} />
                        <Choice label={`Pose of ${nameOf(each.id)}`} all={POSES} value={each.pose} automatic="From the scene" onChange={(pose) => person(each.id, { pose })} />
                        {mix.people.length > 1 && (
                          <label className="text-sm"><span className="text-soft">Position</span>
                            <select aria-label={`Position of ${nameOf(each.id)}`} className={`${FIELD} mt-0.5 rounded-lg px-2`} value={at} onChange={({ target }) => setMix(movePerson(mix, at, Number(target.value)))}>
                              {mix.people.map((_, place) => <option key={place} value={place}>{placeOf(place, mix.people.length).replace(/^(?:on|in) the /, "").replace(/^./, (letter) => letter.toUpperCase())}</option>)}
                            </select>
                          </label>
                        )}
                        {woman && its && <p className="col-span-2 text-xs break-words text-soft">{its.lora.name}. {its.lora.why}</p>}
                      </div>
                    </details>
                  </div>
                </Drop>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn rounded-xl" disabled={mix.people.length < 2} onClick={() => setMix(movePerson(mix, 0, mix.people.length - 1))}>Swap Positions</button>
            <button type="button" className="btn rounded-xl" disabled={mix.people.length + mix.extras.length >= LORA_LIMITS.count} onClick={() => { const at = Math.max(places, mix.people.length + 1); setSeats(mix.people.length < places ? places : at); aim(mix.people.length, "women"); }}>Add Another Character</button>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <button type="button" aria-label="Choose a scene" className="flex flex-col overflow-hidden rounded-2xl border border-line bg-card text-left hover:border-cobalt" onClick={() => setOpen({ what: "scene" })}><Tile folder="scene" id={mix.scene} /><Label title="Scene" value={scene?.label ?? `Automatic${built ? `: ${built.scene.label}` : ""}`} /></button>
            <button type="button" aria-label="Choose a photography style" className="flex flex-col overflow-hidden rounded-2xl border border-line bg-card text-left hover:border-cobalt" onClick={() => setOpen({ what: "photo" })}><Tile folder="photo" id={mix.photo} /><Label title="Photography" value={mix.photo === "auto" ? "From the scene" : PHOTOGRAPHY[mix.photo as keyof typeof PHOTOGRAPHY].label} /></button>
            <div className="grid content-start gap-2 rounded-2xl border border-line bg-card p-3 max-md:col-span-2">
              <Choice label="Background" all={BACKGROUNDS} value={mix.background} automatic="From the scene" onChange={(background) => change({ background })} />
              <Choice label="Lighting" all={LIGHTS} value={mix.lighting} automatic="From the scene" onChange={(lighting) => change({ lighting })} />
            </div>
          </div>

          <div role="group" aria-label="LoRAs for the whole picture" className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-5">
            {(Object.keys(SLOTS) as Slot[]).map((slot) => {
              const here = mix.extras.filter((extra) => extra.slot === slot);
              return (
                <Drop key={slot} label={SLOTS[slot]} onDrop={drop(slot)} className={`rounded-xl border bg-card p-2.5 text-sm ${target === slot ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
                  <p className="font-semibold">{SLOTS[slot]}</p>
                  {here.map((extra) => {
                    const lora = all.find(({ sha256 }) => sha256 === extra.sha256);
                    const strength = built?.settings.loras?.find(({ sha256 }) => sha256 === extra.sha256)?.strength ?? extra.strength ?? 0.7;
                    const name = lora?.published ?? lora?.label ?? "A missing LoRA";
                    return (
                      <div key={extra.sha256} className="mt-2 grid gap-1">
                        {lora && <LoraPicture lora={lora} className="aspect-[4/3] w-full rounded-lg" />}
                        <span className="truncate" title={name}>{name}</span>
                        <input type="range" className="w-full accent-cobalt" aria-label={`Strength of ${name}`} min={LORA_LIMITS.strength[0]} max={1.5} step={LORA_LIMITS.step} value={strength} onChange={({ target }) => change({ extras: mix.extras.map((each) => (each === extra ? { ...each, strength: target.valueAsNumber } : each)) })} />
                        {mix.people.length > 1 && (
                          <select aria-label={`For whom: ${name}`} className="min-h-8 w-full rounded-lg border border-edge bg-card px-1" value={extra.person ?? ""} onChange={({ target }) => change({ extras: mix.extras.map((each) => (each === extra ? { ...each, person: target.value || null } : each)) })}>
                            <option value="">Everybody</option>
                            {mix.people.map(({ id }) => <option key={id} value={id}>Only {nameOf(id)}</option>)}
                          </select>
                        )}
                        <button type="button" className="justify-self-start text-cobalt underline underline-offset-4" aria-label={`Remove ${name}`} onClick={() => change({ extras: mix.extras.filter((each) => each !== extra) })}>Remove</button>
                      </div>
                    );
                  })}
                  {(here.length === 0 || slot === "other") && <button type="button" className="mt-1.5 min-h-12 w-full rounded-lg border border-dashed border-edge text-soft hover:border-cobalt" aria-label={`Add a LoRA to ${SLOTS[slot]}`} onClick={() => aim(slot, others.some(({ kind }) => slotOf(kind) === slot && kind === (slot as string)) ? (slot as Shelf) : "all")}>+ LoRA</button>}
                </Drop>
              );
            })}
          </div>

          <div className="rounded-2xl border border-line bg-card p-4">
            <label htmlFor="mix-prompt" className="font-semibold">Prompt</label>
            <span className="ml-2 text-sm text-soft">{mix.prompt === null ? "Written by itself from your choices" : "Your own text. The choices above no longer change it."}</span>
            <textarea id="mix-prompt" ref={text} rows={6} maxLength={2000} className={`${FIELD} mt-2 rounded-xl py-2 text-sm leading-relaxed`} placeholder="Select somebody, and the prompt is written here." value={mix.prompt ?? built?.automatic ?? ""} onChange={({ target }) => change({ prompt: target.value || null })} />
            {mix.prompt !== null && built?.settings.people && <p className="mt-1 text-sm text-soft">This text makes the scene. Each woman’s own pass still uses her choices above.</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" className={small} disabled={!built} onClick={() => change({ prompt: null })}>Generate Prompt</button>
              <button type="button" aria-pressed={mix.improved} className={`${small} ${mix.improved ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} disabled={!built} title="Adds words for fine detail and light. Nothing leaves this computer." onClick={() => change({ improved: !mix.improved, prompt: null })}>Improve Prompt Locally</button>
              <button type="button" className={small} disabled={!built} onClick={() => text.current?.focus()}>Edit Prompt</button>
              <button type="button" className={small} disabled={!built} onClick={() => void navigator.clipboard.writeText(built!.prompt).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)), () => setNotice("The browser blocked copying. Select the text to copy it yourself."))}>{copied ? "Copied" : "Copy Prompt"}</button>
              <button type="button" className={small} onClick={() => change({ prompt: null, negative: null, improved: false })}>Reset Prompt</button>
            </div>
          </div>
          {built && <Advanced mix={mix} built={built} onChange={change} />}
        </section>

        <div className="grid min-w-0 gap-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
          <div className="grid gap-2.5 rounded-2xl border border-line bg-card p-3 max-lg:sticky max-lg:bottom-2 max-lg:z-10 max-xl:order-first max-lg:order-none max-lg:shadow-lg">
            {mix.people.length > 0 && (
              <div role="group" aria-label="Quality" className="grid grid-cols-2 gap-1.5">
                {([["high", "High Quality"], ["fast", "Fast"]] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={mix.mode === id} className={`btn rounded-xl px-2 ${mix.mode === id ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => change({ mode: id })}>{label}</button>)}
              </div>
            )}
            <button type="button" className="btn btn-main min-h-14 rounded-xl text-lg" disabled={!built || busy} aria-describedby="mix-why" onClick={generate}>Generate Image</button>
            <p id="mix-why" className={`text-sm leading-relaxed ${mixed.problem && mix.people.length > 0 ? "font-medium text-clay" : "text-soft"}`}>{why ?? built?.notes.join(" ") ?? ""}{!why && built?.notes.length === 0 && "Made on this computer, with everything set by itself."}</p>
            <button type="button" className="btn rounded-xl max-lg:hidden" disabled={!built} onClick={() => setOpen({ what: "save", job: null })}>{editing ? "Save Changes" : "Save Combination"}</button>
          </div>
          <Output
            job={job} jobs={mine} busy={busy} model={built?.model.name ?? null} names={names} onShow={setShown} onCancel={onCancel} onAgain={again} onEdit={onEdit} onDelete={onDelete}
            onSave={(each) => setOpen({ what: "save", job: each })}
            onReuse={(each) => { const next = mixOf(each, women, kind); if (next) load(next, "These are the settings of that picture, with its seed."); }}
          />
        </div>
      </div>

      <Combinations
        all={saved} older={local.loraPrefs.mixes} women={women} editing={editing} act={act}
        onUse={(each) => load(each.mix, `“${each.name}” is loaded with every setting.`)}
        onEdit={(each) => (load(each.mix, `You are editing “${each.name}”. Press Save Changes when you are done.`), setEditing(each.id))}
        onOlder={(old) => loadLoras(old.loras, `“${old.name}” is loaded.`)}
        onRemove={(each) => onConfirm({ title: `Remove “${each.name}”?`, body: "Only the saved combination is removed. Its LoRA files and photographs stay.", action: "Remove", risky: true, onConfirm: () => void act("remove", { id: each.id }) })}
      />

      {open?.what === "scene" && <Dialog wide title="Choose a scene" onClose={() => setOpen(null)}>{(close) => <Sheet close={close}><Cards name="Scenes" folder="scene" all={SCENE_CARDS} chosen={mix.scene} automatic="What suits them" onChoose={(id) => (change({ scene: id }), close())} /></Sheet>}</Dialog>}
      {open?.what === "photo" && <Dialog wide title="Choose a photography style" onClose={() => setOpen(null)}>{(close) => <Sheet close={close}><Cards name="Photography styles" folder="photo" all={PHOTOGRAPHY} chosen={mix.photo} automatic="From the scene" onChoose={(id) => (change({ photo: id }), close())} /></Sheet>}</Dialog>}
      {open?.what === "clothing" && mix.people[open.at] && <Dialog wide title={`What ${nameOf(mix.people[open.at].id)} wears`} onClose={() => setOpen(null)}>{(close) => <Sheet close={close}><Cards name="Clothing" folder="outfit" all={OUTFITS} chosen={mix.people[open.at].clothing} automatic="From the scene" onChoose={(clothing) => (person(mix.people[open.at].id, { clothing }), close())} /></Sheet>}</Dialog>}
      {open?.what === "save" && (
        <Dialog title={editing && !open.job ? "Save changes" : "Save combination"} onClose={() => setOpen(null)}>
          {(close) => (
            <form className="mt-4 grid gap-3" onSubmit={(event) => {
              event.preventDefault();
              void store(String(new FormData(event.currentTarget).get("name")), open.job).then((done) => done && close());
            }}>
              <label className="text-sm font-semibold">Name<input name="name" required autoFocus maxLength={80} className={`${FIELD} mt-1 rounded-xl font-normal`} defaultValue={(editing && !open.job && saved.find(({ id }) => id === editing)?.name) || (built ? mixName(built).slice(0, 80) : "")} /></label>
              <p className="text-sm text-soft">It keeps the characters, their exact LoRA versions and strengths, clothes, scene, model, prompt{open.job ? ", the picture and its seed" : ""} and all settings.</p>
              {notice && <p role="alert" className="rounded-xl bg-clay-wash px-3 py-2 text-sm">{notice}</p>}
              <div className="flex gap-2"><button type="submit" className="btn btn-main rounded-xl">Save</button><button type="button" className="btn rounded-xl" onClick={close}>Close</button></div>
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}

const Sheet = ({ close, children }: { close: () => void; children: React.ReactNode }) => <div className="mt-4 grid gap-4">{children}<button type="button" className="btn justify-self-end rounded-xl" onClick={close}>Close</button></div>;
/* eslint-disable-next-line @next/next/no-img-element -- a small picture that comes with the app */
const Tile = ({ folder, id }: { folder: string; id: string }) => (id === "auto" ? <span className="flex aspect-[16/9] w-full items-center justify-center bg-wash text-sm text-cobalt-deep">Automatic</span> : <img src={`/mixer/${folder}-${id}.webp`} alt="" className="aspect-[16/9] w-full bg-wash object-cover object-top" />);
const Label = ({ title, value }: { title: string; value: string }) => <span className="block p-3"><span className="block text-sm text-soft">{title}</span><span className="block font-semibold">{value}</span></span>;

function Advanced({ mix, built, onChange }: { mix: MixState; built: Built; onChange: (part: Partial<MixState>) => void }) {
  const { settings, model } = built;
  const field = `${FIELD} mt-0.5 rounded-lg px-2`;
  const number = (value: string) => (value.trim() === "" || !Number.isFinite(Number(value)) ? null : Number(value));
  return (
    <details className="rounded-2xl border border-line bg-card p-4">
      <summary className="cursor-pointer font-semibold">Advanced Settings</summary>
      <div className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-3">
        <label className="col-span-2">Checkpoint
          <select className={field} value={mix.model ?? ""} onChange={({ target }) => onChange({ model: target.value || null, steps: null, guidance: null, sampler: null })}>
            <option value="">Automatic — {built.models[0].name}</option>
            {built.models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label>Size
          <select className={field} value={mix.ratio ?? ""} onChange={({ target }) => onChange({ ratio: target.value || null })}>
            <option value="">Automatic — {built.size.join(" × ")}</option>
            {Object.entries(sizesFor(model.family, model.variant)).map(([id, size]) => <option key={id} value={id}>{id}, {size.join(" × ")}</option>)}
          </select>
        </label>
        <label>Steps<input type="number" min={1} max={60} className={field} value={settings.steps} onChange={({ target }) => { const steps = number(target.value); if (steps === null || (Number.isInteger(steps) && steps >= 1 && steps <= 60)) onChange({ steps }); }} /></label>
        <label>Guidance (CFG)<input type="number" min={1} max={20} step={0.5} className={field} value={settings.guidance} onChange={({ target }) => { const guidance = number(target.value); if (guidance === null || (guidance >= 1 && guidance <= 20)) onChange({ guidance }); }} /></label>
        <label>Sampler
          <select className={field} value={settings.sampler} onChange={({ target }) => onChange({ sampler: target.value })}>{PRESETS[model.variant].samplers.map((each) => <option key={each}>{each}</option>)}</select>
        </label>
        <label>Seed<input type="number" min={0} max={4294967295} className={field} placeholder="Random" value={mix.seed ?? ""} onChange={({ target }) => { const seed = number(target.value); if (seed === null || (Number.isInteger(seed) && seed >= 0 && seed <= 4294967295)) onChange({ seed }); }} /></label>
        <label className="col-span-2 md:col-span-3">Avoid<textarea rows={3} maxLength={2000} className={`${field} py-2`} value={settings.negativePrompt} onChange={({ target }) => onChange({ negative: target.value })} /></label>
        <p className="col-span-2 leading-relaxed text-soft md:col-span-3">Needs about {gb(built.memory)} of graphics memory. If another program uses it, or the card is busy, the picture waits for its turn. Nothing is ever sent to a cloud service from here.</p>
      </div>
    </details>
  );
}
