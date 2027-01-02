import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JobInput, JobView } from "@/lib/jobs";
import {
  ACCESSORIES, buildMix, EMPTY_MIX, EXAMPLES, expectedTime, EXPRESSIONS, followed, freeze, HAIRSTYLES, isPersonal, kindByName, lookOf, mixFrom, mixName, mixOf, movePerson, named, placeOf, POSES, QUICK, randomMix, readMix, recommend, review, KIND_OF, SCENE_CARDS, SCENE_TRIES,
  SLOTS, slotOf, surprise, thaw, withExtra, withLook, withoutPerson, withPerson, withSaved, type Built, type Combination, type Kind, type MixCharacter, type MixContext, type MixState, type Parts, type Slot,
} from "@/lib/mixer";
import { LORA_LIMITS, PRESETS, sizesFor, type CatalogView, type LocalState } from "@/lib/models";
import { LOOKS } from "@/lib/looks";
import { TESTED } from "@/lib/tested";
import { DEFAULT_STRENGTH, isCreated, type Woman } from "@/lib/women";
import type { Confirmation } from "../ConfirmDialog";
import { describe, type Shown } from "../library/describe";
import { FIELD } from "../library/shared";
import type { PreviewLibrary } from "../library/usePreviews";
import { Dialog } from "../photos/dialogs";
import { addWoman, takeMix, type ToMix } from "../useRoute";
import { Portrait } from "../women/Portraits";
import { imageOf } from "../women/Stage";
import { useWomen } from "../women/useWomen";
import { Boxes, Looks } from "./Boxes";
import { Chooser, nameOfLora, type OtherLora } from "./Chooser";
import { Combinations } from "./Combinations";
import { Library, type Shelf } from "./Library";
import { Offers } from "./Offers";
import { Output } from "./Output";
import { Cards, Choice, Drop, type Dragged } from "./parts";
import { useOffers } from "./useOffers";
import { useShelf } from "./useShelf";

const LAST = "azulejo.mix", TECHNICAL = "azulejo.mixer.technical";
const minutes = (seconds: number) => (seconds < 90 ? `${Math.max(5, Math.round(seconds / 5) * 5)} seconds` : `${Math.round(seconds / 60)} minutes`);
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
  /** Keeps a picture that doesn't show everybody who was asked for. */
  onAccept: (job: JobView) => void;
  onDelete: (job: JobView) => void;
  onConfirm: (request: Confirmation) => void;
  onLocal: (state: LocalState) => void;
}
type Open = { what: "offers"; slot: Slot | null } | { what: "scene" } | { what: "gallery"; slot: Slot; at: number | null } | { what: "save"; job: JobView | null } | null;

/** Two photographs, a scene, one button. Everything else is filled in, and can be changed. */
export function LoraMixer({ local, catalog, pictures, jobs, busy, recent, onGenerate, onCancel, onEdit, onAccept, onDelete, onConfirm, onLocal }: Props) {
  const [notice, setNotice] = useState<string | null>(null);
  const { state } = useWomen(setNotice);
  const [mix, setMix] = useState<MixState>(() => {
    try {
      return readMix(JSON.parse(localStorage.getItem(LAST) ?? "null"));
    } catch {
      return EMPTY_MIX; // the server, or a browser that keeps nothing
    }
  });
  const [technical, setTechnical] = useState(() => { try { return localStorage.getItem(TECHNICAL) === "on"; } catch { return false; } });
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
  const shelfOf = useShelf(setNotice);
  /** New files are in the library as soon as they are installed. */
  const refresh = useCallback(() => {
    void fetch("/api/local", { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<LocalState>) : null), () => null).then((next) => next && onLocal(next));
  }, [onLocal]);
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
  const women = useMemo(() => (state?.women ?? []).filter(({ id, loras }) => !isCreated(id) || loras.length > 0).map((woman) => {
    const known = new Set(woman.loras.map(({ sha256 }) => sha256));
    const more = woman.loras.length === 0 ? [] : all.filter(({ sha256, model }) => model && woman.id === `civitai-${model.id}` && !known.has(sha256));
    return more.length === 0 ? woman : { ...woman, loras: [...woman.loras, ...more.map(({ sha256, name, family, allWords }) => ({ ...woman.loras[0], sha256, name, family, words: allWords, strength: DEFAULT_STRENGTH, origin: "added" as const, why: "Recognized as the same person. The studio’s usual strength." }))] };
  }), [state, all]);
  // A published style has a name too, so a name alone doesn't make somebody a character.
  const { offers, ...shop } = useOffers(setNotice, refresh);
  const others = useMemo(() => {
    const theirs = new Set(women.flatMap(({ loras }) => loras.map(({ sha256 }) => sha256)));
    const listed = new Map(offers?.items.map((each) => [each.sha256, each]));
    return all.filter(({ sha256 }) => !theirs.has(sha256)).map((lora): OtherLora => {
      const offer = listed.get(lora.sha256);
      const guess = kindByName([lora.name, lora.published].join(" "), lora.allWords);
      // The box of a LoRA from the reviewed list is known, whatever its name says.
      if (offer) return { lora: { ...lora, published: offer.title, advised: lora.advised ?? offer.strength, allWords: offer.words }, kind: offer.slot === "other" && slotOf(guess) === "other" ? guess : KIND_OF[offer.slot] };
      return { lora, kind: pictures.previews?.shelf?.[lora.sha256] || lora.kin ? "characters" : guess };
    });
  }, [all, women, pictures.previews, offers]);
  const kind = useCallback((sha256: string) => others.find(({ lora }) => lora.sha256 === sha256)?.kind ?? "other", [others]);
  const context = useMemo<MixContext>(() => ({ women, models: local.models, extras: others.map(({ lora }) => ({ sha256: lora.sha256, name: lora.person ?? nameOfLora(lora), family: lora.family, words: lora.allWords, strength: local.loraPrefs.strengths[lora.sha256] ?? TESTED.find(({ sha256 }) => sha256 === lora.sha256)?.strength ?? lora.advised })) }), [women, local, others]);
  const mixed = useMemo(() => buildMix(mix, context), [mix, context]);
  const built = mixed.built;
  const advice = useMemo(() => (built ? review(mix, built, context) : []), [mix, built, context]);
  const mine = useMemo(() => jobs.filter(({ settings }) => settings?.mixer), [jobs]);
  const job = mine.find(({ id }) => id === shown) ?? mine[0] ?? null;
  /** What the user's own prompt was last in step with, while nobody is selected. */
  const [basis, setBasis] = useState<Parts | null>(null);
  /** Changes the mix. The user's own prompt keeps what it says about everything else. */
  const edit = (next: MixState) => {
    if (built) setBasis(built.parts);
    setMix(followed(mix, next, context, basis));
  };
  const change = (part: Partial<MixState>) => edit({ ...mix, ...part });
  const person = (id: string, part: Partial<MixCharacter>) => change({ people: mix.people.map((each) => (each.id === id ? { ...each, ...part } : each)) });
  const recents = useMemo(() => {
    const all = mine.flatMap(({ settings }) => settings!.mixer ?? []);
    const list = (pick: (each: MixState) => readonly string[]) => [...new Set(all.flatMap(pick))].filter((each) => each && each !== "auto").slice(0, 24);
    return { clothing: list((each) => (each.people ?? []).map(({ clothing }) => clothing)), photography: list((each) => [each.photo]), background: list((each) => [each.background]), lighting: list((each) => [each.lighting]), pose: list((each) => (each.people ?? []).map(({ pose }) => pose)), accessories: list((each) => (each.people ?? []).map(({ accessory }) => accessory)), other: list((each) => (each.extras ?? []).map(({ sha256 }) => sha256)) };
  }, [mine]);
  /** The latest photograph that was made at one of the user's own places. */
  const pictureOf = (place: string) => { const found = mine.find((each) => each.status === "completed" && each.settings?.mixer?.background === place); return found ? imageOf(found) : null; };
  const love = async (sha256: string, on: boolean) => {
    const response = await fetch("/api/local/loras", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ favorite: [sha256], on }) }).catch(() => null);
    if (response?.ok) onLocal((await response.json()) as LocalState);
    else setNotice("The favorite couldn’t be saved. Try again in a moment.");
  };
  const nameOf = (id: string) => women.find((each) => each.id === id)?.name ?? "Someone who isn’t here";
  const load = (next: MixState, say: string | null = null, seats = 1) => {
    setMix(next);
    setBasis(null);
    setSeats(Math.max(seats, next.people.length));
    setTarget(null);
    setEditing(null);
    setNotice(say);
    top.current?.scrollIntoView({ block: "start" });
  };

  /** People who aren't in Women Studio yet can't take a place. The user adds them. */
  const loadLoras = (loras: Parameters<typeof mixFrom>[0], say: string | null = null, model: string | null = null) => {
    const next = { ...mixFrom(loras, women, kind), model };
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
    else if ("loras" in want) {
      // The model chosen there comes along. Where it can't work with these LoRAs, the mixer says so instead of taking another.
      const from = want.model ? local.models.find(({ id }) => id === want.model) : undefined;
      loadLoras(want.loras, from ? `The model is ${from.name}, as in Image Generation.` : null, from?.id ?? null);
    }
    else void fetch(`/api/jobs/${want.job}`, { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<JobView>) : null), () => null).then((found) => {
      const next = found && mixOf(found, women, kind);
      if (next) load(thaw(next, { prompt: found.prompt, negative: found.settings!.negativePrompt }, context), "This is the mix of that picture, with its LoRAs, settings and seed.");
      else setNotice("That picture has no LoRA settings that could be opened here.");
    });
  });

  const put = (id: string, at: number) => {
    const seat = mix.people.findIndex((each) => each.id === id);
    if (seat >= 0 && at < mix.people.length) return edit(movePerson(mix, seat, at));
    if (seat >= 0) return setNotice(`${nameOf(id)} is in the mix already. Choose someone else.`);
    const next = withPerson(mix, id, at);
    if (next === mix) return setNotice(`Up to ${LORA_LIMITS.count} LoRAs work together. Remove one first.`);
    setNotice(null);
    edit(next);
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
    edit(next);
    setTarget(null);
  };
  const drop = (place: number | Slot) => (what: Dragged) => {
    if ("woman" in what) put(what.woman, typeof place === "number" ? place : mix.people.length);
    else if (typeof place === "number") add(what.lora, slotOf(kind(what.lora)));
    else add(what.lora, place);
  };
  const clickWoman = (woman: Woman) => {
    if (typeof target === "number") return put(woman.id, target);
    if (mix.people.some(({ id }) => id === woman.id)) return edit(withoutPerson(mix, woman.id));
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
    const stay = mix.people.slice(0, people);
    change({ people: stay, extras: mix.extras.filter((extra) => extra.person === null || stay.some(({ id }) => id === extra.person)), ...(scene && { scene, background: "auto" }) });
    setShelf(show === "women" || others.some((each) => each.kind === show) ? show : "all");
    setOpen(open && (open !== "clothing" || mix.people.length > 0) ? { what: "gallery", slot: open, at: 0 } : null);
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
  const look = (id: string) => {
    edit(withLook(mix, id));
    if ((LOOKS[id].people ?? 1) <= mix.people.length) return setNotice(null);
    setSeats((now) => Math.max(now, LOOKS[id].people ?? 1));
    if (LOOKS[id].people === 2) aim(mix.people.length, "women");
    setNotice(LOOKS[id].people === 2 ? (mix.people.length === 1 ? "Now click the photograph of the second woman." : "Click the photographs of two women.") : "The preset is set. Now click a woman’s photograph.");
  };
  const advise = () => {
    if (mix.people.length === 0) return setNotice("Select a woman’s photograph first. Then the studio finds what suits her.");
    const { state: next, why } = recommend(mix, context, TESTED);
    edit(next);
    setNotice(why.length > 0 ? `Recommended: ${why.join(", ")}. What you had chosen yourself stays.` : "Everything is chosen already, and it goes together.");
  };
  const last = mine.find(({ status }) => status === "completed") ?? null;
  const reuse = (each: JobView, seed: boolean) => { const next = mixOf(each, women, kind); if (next) load(thaw({ ...next, seed: seed ? next.seed : null }, { prompt: each.prompt, negative: each.settings!.negativePrompt }, context), seed ? "These are the settings of that picture, with its seed." : "These are the settings of your last picture. The next one will be a new variation of it."); };
  const generate = () => built && !busy && (setShown(null), onGenerate(built.input));
  const again = (each: JobView) => {
    if (busy || !each.settings) return;
    setShown(null);
    onGenerate({ mode: each.mode, model: each.model, prompt: each.prompt, aspectRatio: each.aspectRatio, settings: { ...each.settings, seed: null } });
  };
  /** A photograph that was made with exactly these choices. */
  const lastOf = (state: MixState) => { const same = JSON.stringify({ ...state, seed: null }); return mine.find((each) => each.status === "completed" && JSON.stringify({ ...readMix(each.settings!.mixer), seed: null }) === same); };
  const store = async (name: string, from: JobView | null) => {
    const source = from ? mixOf(from, women, kind) : mix;
    // The picture keeps the name of its model, also when that one is gone. The mixer says so when the look is opened.
    const whole = source && (buildMix(source, context).built ?? (from && buildMix({ ...source, model: null }, context).built));
    if (!source || !whole) {
      setNotice("This can’t be saved as it is: a character or a LoRA in it isn’t here anymore.");
      return false;
    }
    const exact = from?.settings?.loras ? { ...source, people: source.people.map((each, at) => ({ ...each, lora: whole.people[at].lora.sha256, strength: from.settings!.loras!.find(({ sha256 }) => sha256 === whole.people[at].lora.sha256)?.strength ?? each.strength })) } : source;
    const done = await act("save", { ...(editing && !from && { id: editing }), name, mix: { ...freeze(exact, whole, from?.settings?.seed ?? source.seed), ...(from?.settings && { model: from.model, steps: from.settings.steps, guidance: from.settings.guidance, sampler: from.settings.sampler ?? null }) }, prompt: from?.prompt ?? whole.prompt, negative: from?.settings?.negativePrompt ?? whole.settings.negativePrompt, modelName: from?.modelName ?? whole.model.name, people: whole.people.map((each) => each.name), job: (from ?? lastOf(mix))?.id });
    if (done) setEditing(null);
    return done !== null;
  };

  if (!state) return <p role="status" className="p-6 text-soft">{notice ?? "Looking for the women in your LoRA library."}</p>;

  const takes = built ? expectedTime(built, mine) : null;
  const places = Math.max(seats, mix.people.length, 1);
  const names = built?.people.map(({ name }) => name).join(" and ") ?? "";
  const small = "btn min-h-9 rounded-lg px-2.5 text-sm";
  const why = mix.people.length === 0 ? "Select one or two women. Everything else is set by itself." : mixed.problem;

  return (
    <>
      <div ref={top} className="mb-4 flex flex-wrap items-end justify-between gap-3 scroll-mt-4">
        <div>
          <h2 className="font-display text-3xl font-semibold">LoRA Mixer</h2>
          <p className="mt-1 text-soft">Click a photograph, choose what you like by its picture, then press Generate Image. The rest is set by itself.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {offers && <button type="button" className="btn rounded-xl border-cobalt text-cobalt" onClick={() => setOpen({ what: "offers", slot: null })}>{shop.active ? "Installing LoRAs…" : "Get more LoRAs"}</button>}
        </div>
      </div>
      <Looks chosen={lookOf(mix)} saved={saved} onLook={look} onSaved={(each) => (mix.people.length === 0 ? load(thaw(each.mix, each, context), `“${each.name}” is loaded with everybody in it.`) : (edit(withSaved(mix, each.mix)), setNotice(`The look of “${each.name}” is set for ${mix.people.map(({ id }) => nameOf(id)).join(" and ")}.`)))} onScenes={() => setOpen({ what: "scene" })} />
      <details className="mb-4">
        <summary className="flex min-h-10 w-fit cursor-pointer items-center font-medium text-cobalt">Examples and quick starts</summary>
        <div className="flex flex-wrap gap-2 pt-1" role="group" aria-label="Quick start">
          <button type="button" className="btn rounded-full px-4" disabled={women.length < 2} onClick={() => load(randomMix(women))}>Random Combination</button>
          {EXAMPLES.map((each) => <button key={each.title} type="button" className="btn rounded-full border-cobalt px-4 text-cobalt" onClick={() => example(each)}>{each.names.join(" and ")} — {each.title}</button>)}
          {QUICK.map((each) => <button key={each.label} type="button" className="btn rounded-full px-4" onClick={() => quick(each)}>{each.label}</button>)}
        </div>
      </details>
      {notice && <p role="alert" className="mb-4 rounded-xl border border-line bg-wash px-4 py-3">{notice}</p>}

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[18rem_minmax(0,1fr)_22rem]">
        <div className="min-w-0 xl:sticky xl:top-4 xl:h-[calc(100vh-2rem)] xl:*:h-full">
          <Library
            women={women} others={others} favorites={local.loraPrefs.favorites} recent={recent} people={mix.people.map(({ id }) => id)} extras={mix.extras.map(({ sha256 }) => sha256)}
            versions={Object.fromEntries(mix.people.map(({ id, lora }) => [id, lora]))} shelf={shelf} query={query} onShelf={setShelf} onQuery={setQuery} onWoman={clickWoman} onLora={clickLora}
            onVersion={(woman, lora) => { const next = mix.people.some(({ id }) => id === woman.id) ? mix : withPerson(mix, woman.id); edit({ ...next, people: next.people.map((each) => (each.id === woman.id ? { ...each, lora, strength: null } : each)) }); }}
            technical={technical}
            hint={typeof target === "number" ? `Click whom you want as Character ${target + 1}.` : target ? `Click a LoRA for “${SLOTS[target]}”.` : null}
          />
        </div>

        <section aria-label="Selected combination" className="grid min-w-0 gap-4">
          <h3 className="font-display text-xl font-semibold">1. Characters</h3>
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
                  <div className="grid grid-cols-1 gap-2.5 p-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className={small} aria-label={`Replace ${nameOf(each.id)}`} onClick={() => aim(at, "women")}>Replace</button>
                      <button type="button" className={small} aria-label={`Remove ${nameOf(each.id)}`} onClick={() => edit(withoutPerson(mix, each.id))}>Remove</button>
                      <button type="button" className={small} aria-label={`Choose clothing for ${nameOf(each.id)}`} onClick={() => setOpen({ what: "gallery", slot: "clothing", at })}>Clothing…</button>
                    </div>
                    <p className="text-sm leading-snug"><span className="text-soft">Wears </span>{its?.clothing ?? "what suits the scene"}{its?.accessory && `, with ${its.accessory}`}</p>
                    <label className="flex flex-wrap items-center gap-x-2 text-sm">
                      <span className="text-soft">Strength</span>
                      <input type="range" className="w-16 min-w-0 flex-1 accent-cobalt" aria-label={`Strength of ${nameOf(each.id)}`} min={LORA_LIMITS.strength[0]} max={1.5} step={LORA_LIMITS.step} value={its?.strength ?? each.strength ?? 0.7} onChange={({ target }) => person(each.id, { strength: target.valueAsNumber })} />
                      <output className="tabular-nums">{(its?.strength ?? each.strength ?? 0.7).toFixed(2)}</output>
                      {each.strength === null ? <span className="text-xs text-soft">Automatic</span> : <button type="button" className="text-xs text-cobalt underline underline-offset-4" onClick={() => person(each.id, { strength: null })}>Automatic</button>}
                    </label>
                    <details>
                      <summary className="flex min-h-9 w-fit cursor-pointer items-center text-sm font-medium text-cobalt">Hair, expression, pose, accessory, position</summary>
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <Choice label={`Hairstyle of ${nameOf(each.id)}`} all={HAIRSTYLES} value={each.hair} automatic="Her own" onChange={(hair) => person(each.id, { hair })} />
                        <Choice label={`Expression of ${nameOf(each.id)}`} all={EXPRESSIONS} value={each.expression} automatic="Natural" onChange={(expression) => person(each.id, { expression })} />
                        <Choice label={`Pose of ${nameOf(each.id)}`} all={POSES} value={each.pose} automatic="From the scene" onChange={(pose) => person(each.id, { pose })} />
                        <Choice label={`Accessory of ${nameOf(each.id)}`} all={ACCESSORIES} value={each.accessory} automatic="None" onChange={(accessory) => person(each.id, { accessory })} />
                        {mix.people.length > 1 && (
                          <label className="text-sm"><span className="text-soft">Position</span>
                            <select aria-label={`Position of ${nameOf(each.id)}`} className={`${FIELD} mt-0.5 rounded-lg px-2`} value={at} onChange={({ target }) => edit(movePerson(mix, at, Number(target.value)))}>
                              {mix.people.map((_, place) => <option key={place} value={place}>{placeOf(place, mix.people.length).replace(/^(?:on|in) the /, "").replace(/^./, (letter) => letter.toUpperCase())}</option>)}
                            </select>
                          </label>
                        )}
                        {technical && woman && its && <p className="col-span-2 text-xs break-words text-soft">{its.lora.name}. {its.lora.why}</p>}
                      </div>
                    </details>
                  </div>
                </Drop>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn rounded-xl" disabled={mix.people.length < 2} onClick={() => edit(movePerson(mix, 0, mix.people.length - 1))}>Swap Positions</button>
            <button type="button" className="btn rounded-xl" disabled={mix.people.length + mix.extras.length >= LORA_LIMITS.count} onClick={() => { const at = Math.max(places, mix.people.length + 1); setSeats(mix.people.length < places ? places : at); aim(mix.people.length, "women"); }}>Add Another Character</button>
          </div>

          {mix.people.length > 1 && <Several />}

          <h3 className="mt-2 font-display text-xl font-semibold">2–8. The photograph</h3>
          <Boxes mix={mix} built={built} loras={others} shelf={shelfOf} target={target} nameOf={nameOf} pictureOf={pictureOf} onOpen={(slot) => (isPersonal(slot) && mix.people.length === 0 ? setNotice("Select a woman’s photograph first. Then you can choose this for her.") : setOpen({ what: "gallery", slot, at: 0 }))} onChange={change} onDrop={drop} />
          {mix.extras.length > 0 && (
            <ul aria-label="LoRAs in this picture" className="divide-y divide-line rounded-2xl border border-line bg-card px-4">
              {mix.extras.map((extra) => {
                const lora = all.find(({ sha256 }) => sha256 === extra.sha256);
                const strength = built?.settings.loras?.find(({ sha256 }) => sha256 === extra.sha256)?.strength ?? extra.strength ?? 0.7;
                const name = lora ? nameOfLora(lora) : "A missing LoRA";
                return (
                  <li key={extra.sha256} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
                    <span className="min-w-40 flex-1"><span className="block font-semibold break-words">{name}</span><span className="text-soft">{SLOTS[extra.slot]}, recommended {(context.extras.find(({ sha256 }) => sha256 === extra.sha256)?.strength ?? DEFAULT_STRENGTH).toFixed(2)}</span>{technical && lora && <span className="block text-xs break-all text-soft">{lora.name}</span>}</span>
                    <label className="flex min-w-48 flex-1 items-center gap-2"><input type="range" className="min-w-0 flex-1 accent-cobalt" aria-label={`Strength of ${name}`} min={LORA_LIMITS.strength[0]} max={1.5} step={LORA_LIMITS.step} value={strength} onChange={({ target }) => change({ extras: mix.extras.map((each) => (each === extra ? { ...each, strength: target.valueAsNumber } : each)) })} /><output className="tabular-nums">{strength.toFixed(2)}</output></label>
                    {mix.people.length > 1 && (
                      <select aria-label={`For whom: ${name}`} className="min-h-9 rounded-lg border border-edge bg-card px-2" value={extra.person ?? ""} onChange={({ target }) => change({ extras: mix.extras.map((each) => (each === extra ? { ...each, person: target.value || null } : each)) })}>
                        <option value="">Everybody</option>
                        {mix.people.map(({ id }) => <option key={id} value={id}>Only {nameOf(id)}</option>)}
                      </select>
                    )}
                    <button type="button" className={small} aria-label={`Remove ${name}`} onClick={() => change({ extras: mix.extras.filter((each) => each !== extra) })}>Remove</button>
                  </li>
                );
              })}
            </ul>
          )}

          {(advice.length > 0 || (mixed.fix && mix.people.length > 0)) && (
            <section aria-label="Do these go together?" className="grid gap-2 rounded-2xl border border-line bg-card p-4">
              <h4 className="font-semibold">Do these go together?</h4>
              <ul className="grid gap-2">
                {[...(mixed.problem && mixed.fix ? [{ id: "problem", tone: "warning" as const, text: mixed.problem, fix: mixed.fix }] : []), ...advice].map(({ id, tone, text, fix }) => (
                  <li key={id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-3 py-2.5 text-sm ${tone === "warning" ? "bg-clay-wash" : "bg-wash"}`}>
                    <span className="min-w-0 flex-1 basis-60 leading-relaxed"><span className="font-semibold">{tone === "warning" ? "Please check. " : "Good to know. "}</span>{text}</span>
                    {fix && <button type="button" className={small} onClick={() => edit(fix.state)}>{fix.label}</button>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {technical && <div className="rounded-2xl border border-line bg-card p-4">
            <label htmlFor="mix-prompt" className="font-semibold">Prompt</label>
            <span className="ml-2 text-sm text-soft">{mix.prompt === null ? "Written by itself from your choices" : "Your own text. New choices only replace the words that belong to them."}</span>
            <textarea id="mix-prompt" ref={text} rows={6} maxLength={2000} className={`${FIELD} mt-2 rounded-xl py-2 text-sm leading-relaxed`} placeholder="Select somebody, and the prompt is written here." value={mix.prompt ?? built?.automatic ?? ""} onChange={({ target }) => change({ prompt: target.value || null })} />
            {mix.prompt !== null && built?.settings.people && <p className="mt-1 text-sm text-soft">This text makes the scene. Each woman’s own pass still uses her choices above.</p>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button type="button" className={small} disabled={!built} onClick={() => change({ prompt: null })}>Generate Prompt</button>
              <button type="button" aria-pressed={mix.improved} className={`${small} ${mix.improved ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} disabled={!built} title="Adds words for fine detail and light. Nothing leaves this computer." onClick={() => change({ improved: !mix.improved })}>Improve Prompt Locally</button>
              <button type="button" className={small} disabled={!built} onClick={() => text.current?.focus()}>Edit Prompt</button>
              <button type="button" className={small} disabled={!built} onClick={() => void navigator.clipboard.writeText(built!.prompt).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)), () => setNotice("The browser blocked copying. Select the text to copy it yourself."))}>{copied ? "Copied" : "Copy Prompt"}</button>
              <button type="button" className={small} onClick={() => change({ prompt: null, negative: null, improved: false })}>Reset Prompt</button>
            </div>
          </div>}
          {technical && built && <Advanced mix={mix} built={built} onChange={change} />}
        </section>

        <div className="grid min-w-0 gap-4 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
          <div className="grid gap-2.5 rounded-2xl border border-line bg-card p-3 max-lg:sticky max-lg:bottom-2 max-lg:z-10 max-xl:order-first max-lg:order-none max-lg:shadow-lg">
            {mix.people.length > 0 && (
              <div role="group" aria-label="Quality" className="grid grid-cols-2 gap-1.5">
                {([["high", "High Quality"], ["fast", "Fast"]] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={mix.mode === id} className={`btn rounded-xl px-2 ${mix.mode === id ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => change({ mode: id })}>{label}</button>)}
              </div>
            )}
            <h3 className="font-display text-xl font-semibold">9. Generate</h3>
            <button type="button" className="btn btn-main min-h-14 rounded-xl text-lg" disabled={!built || busy} aria-describedby="mix-why" onClick={generate}>Generate Image</button>
            <p id="mix-why" className={`text-sm leading-relaxed ${mixed.problem && mix.people.length > 0 ? "font-medium text-clay" : "text-soft"}`}>{why ?? built?.notes.join(" ") ?? ""}{!why && built?.notes.length === 0 && "Made on this computer, with everything set by itself."}{takes !== null && ` Takes about ${minutes(takes)}.`}</p>
          </div>
          <div role="group" aria-label="Combination" className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-card p-3 *:rounded-xl *:px-2 *:leading-tight">
            <button type="button" className="btn" disabled={women.length === 0} onClick={() => (mix.people.length === 0 ? load(surprise(randomMix(women)), "Two women and a look that suits them. Nothing is made until you press Generate Image.") : (setNotice(null), edit(surprise(mix))))}>Surprise Me</button>
            <button type="button" className="btn" onClick={advise}>Recommend Combination</button>
            <button type="button" className="btn" disabled={!built} onClick={() => setOpen({ what: "save", job: null })}>{editing ? "Save Changes" : "Save Combination"}</button>
            <button type="button" className="btn" onClick={() => load(EMPTY_MIX, null, 2)}>Reset Combination</button>
            <button type="button" className="btn col-span-2" disabled={!last} onClick={() => last && reuse(last, false)}>Reuse Previous Settings</button>
            <label className="col-span-2 flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-cobalt" checked={technical} onChange={({ target }) => { setTechnical(target.checked); try { localStorage.setItem(TECHNICAL, target.checked ? "on" : "off"); } catch {} }} />Show technical details</label>
          </div>
          <Output
            job={job} jobs={mine} busy={busy} model={built?.model.name ?? null} names={names} technical={technical} onShow={setShown} onCancel={onCancel} onAgain={again} onEdit={onEdit} onAccept={onAccept} onDelete={onDelete}
            onSave={(each) => setOpen({ what: "save", job: each })}
            onReuse={(each) => reuse(each, true)}
          />
        </div>
      </div>

      <Combinations
        all={saved} older={local.loraPrefs.mixes} women={women} editing={editing} act={act}
        onUse={(each) => load(thaw(each.mix, each, context), `“${each.name}” is loaded with every setting.`)}
        onEdit={(each) => (load(thaw(each.mix, each, context), `You are editing “${each.name}”. Press Save Changes when you are done.`), setEditing(each.id))}
        onOlder={(old) => loadLoras(old.loras, `“${old.name}” is loaded.`)}
        onRemove={(each) => onConfirm({ title: `Remove “${each.name}”?`, body: "Only the saved combination is removed. Its LoRA files and photographs stay.", action: "Remove", risky: true, onConfirm: () => void act("remove", { id: each.id }) })}
      />

      {open?.what === "scene" && <Dialog wide title="Choose a scene" onClose={() => setOpen(null)}>{(close) => <Sheet close={close}><Cards name="Scenes" folder="scene" all={SCENE_CARDS} chosen={mix.background === "auto" ? mix.scene : ""} automatic="What suits them" onChoose={(id) => (change({ scene: id, background: "auto" }), close())} /></Sheet>}</Dialog>}
      {open?.what === "gallery" && <Chooser slot={open.slot} at={open.at} mix={mix} context={context} loras={others.filter(({ kind }) => kind !== "characters")} loved={local.loraPrefs.favorites} shelf={shelfOf} recent={recents} pictureOf={pictureOf} onLove={(sha256, on) => void love(sha256, on)} onApply={edit} onDiscover={offers ? (slot) => setOpen({ what: "offers", slot }) : null} onClose={() => setOpen((now) => (now?.what === "gallery" ? null : now))} />}
      {open?.what === "offers" && offers && <Offers view={offers} active={shop.active} working={shop.working} start={open.slot} problem={notice} onApprove={shop.approve} onControl={shop.control} onClose={() => setOpen(null)} />}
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

const Several = () => (
  <details className="rounded-2xl border border-line bg-card px-4 py-2 text-sm leading-relaxed">
    <summary className="flex min-h-9 cursor-pointer items-center font-medium text-cobalt">How several women stay themselves</summary>
    <div className="grid gap-2 pb-2">
      <p>With High Quality, the studio first makes the scene with as many women as you selected. Then it paints each one on her own, with only her LoRA, her clothes and her pose, and finally each face again. So nobody’s face reaches anybody else.</p>
      <p>What it can’t promise: the pose follows the scene, so sitting next to standing or people who hold each other often doesn’t come out as chosen. Height and figure come mostly from the scene. Hair can touch and mix where two women stand very close. With three or four women the faces are smaller and look less alike, and above four only Fast is possible, in which faces do mix.</p>
      <p>If somebody doesn’t look like herself, press Generate Image again, or raise her strength a little.</p>
    </div>
  </details>
);
const Sheet = ({ close, children }: { close: () => void; children: React.ReactNode }) => <div className="mt-4 grid gap-4">{children}<button type="button" className="btn justify-self-end rounded-xl" onClick={close}>Close</button></div>;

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
        {settings.people && settings.people.length > 1 && <label className="col-span-2 md:col-span-3">Number of people
          <select className={field} value={mix.tries ?? ""} onChange={({ target }) => onChange({ tries: number(target.value) })}>
            <option value="">Strict — up to {SCENE_TRIES.usual} scenes until everybody is in it</option>
            <option value={SCENE_TRIES.most}>Very strict — up to {SCENE_TRIES.most} scenes</option>
            <option value={1}>Quick — one scene, whatever it shows</option>
          </select>
        </label>}
        <label>Seed<input type="number" min={0} max={4294967295} className={field} placeholder="Random" value={mix.seed ?? ""} onChange={({ target }) => { const seed = number(target.value); if (seed === null || (Number.isInteger(seed) && seed >= 0 && seed <= 4294967295)) onChange({ seed }); }} /></label>
        <label className="col-span-2 md:col-span-3">Avoid<textarea rows={3} maxLength={2000} className={`${field} py-2`} value={settings.negativePrompt} onChange={({ target }) => onChange({ negative: target.value })} /></label>
        <p className="col-span-2 leading-relaxed text-soft md:col-span-3">Needs about {gb(built.memory)} of graphics memory. If another program uses it, or the card is busy, the picture waits for its turn. Nothing is ever sent to a cloud service from here.</p>
      </div>
    </details>
  );
}
