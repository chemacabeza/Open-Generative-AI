/* eslint-disable @next/next/no-img-element -- small pictures that come with the app, or the user's own */
import { useState, type ReactNode } from "react";
import { ACCESSORIES, COLORS, DIRECTIONS, FABRICS, FOCUS, LENSES, LIGHTS, NO_TUNING, OUTFITS, PHOTOGRAPHY, PLACES, POSES, TUNES, type Tune } from "@/lib/looks";
import { buildMix, EMPHASIS, isPersonal, KIND_LABEL, KIND_OF, PERSONAL, partnerOf, placeOf, slotOf, suggested, withExtra, type Built, type Kind, type MixContext, type MixState, type Slot } from "@/lib/mixer";
import { FAMILY_LABEL, LORA_LIMITS } from "@/lib/models";
import { pictureUrl, type PreviewGallery } from "@/lib/previews";
import { DEFAULT_STRENGTH } from "@/lib/women";
import type { Shown } from "../library/describe";
import { FIELD } from "../library/shared";
import { LoraPicture } from "../LoraPicture";
import { Dialog } from "../photos/dialogs";
import { FullScreen, type FullPicture } from "../women/FullScreen";
import { Heart } from "./parts";
import type { MixerShelf } from "./useShelf";

export type OtherLora = { lora: Shown; kind: Kind };
/** A name that can be read. The file keeps its own, which is shown with the technical details. */
export const nameOfLora = (lora: Shown) => lora.published ?? (sentence(lora.label.replace(/\.safetensors$/i, "").replace(/[_-]+/g, " ").replace(/\b(sdxl|xl|sd ?1\.?5|lora|loha|v1(\.0)?)\b/gi, " ").replace(/\s+/g, " ").trim()) || lora.label);
type Catalog = Record<string, { label: string; group: string }>;
/** What each gallery shows, and which of the pictures that come with the app. */
export const GALLERY: Record<Exclude<Slot, "other">, { title: string; folder: string; all: Catalog; own: string }> = {
  clothing: { title: "Choose clothing", folder: "outfit", all: OUTFITS, own: "a long green velvet coat with gold buttons" },
  photography: { title: "Choose a photography style", folder: "photo", all: PHOTOGRAPHY, own: "dreamy pastel photograph on expired film" },
  background: { title: "Choose a background", folder: "place", all: PLACES, own: "in a small bookshop in Lisbon" },
  lighting: { title: "Choose the lighting", folder: "light", all: LIGHTS, own: "light of a fireplace" },
  pose: { title: "Choose a pose", folder: "pose", all: POSES, own: "kneeling to tie her shoe" },
  accessories: { title: "Choose accessories", folder: "accessory", all: ACCESSORIES, own: "a red leather belt" },
};
/** Categories of the additional LoRAs, in the order they are offered. */
const KINDS: Kind[] = ["clothing", "hair", "makeup", "accessories", "photography", "poses", "expressions", "style", "background", "architecture", "lighting", "details", "realism", "effects", "other"];

interface Props {
  slot: Slot;
  /** Whose clothes, by the place in the picture. */
  at: number | null;
  mix: MixState;
  context: MixContext;
  loras: readonly OtherLora[];
  /** SHA-256 of favorite files. */
  loved: readonly string[];
  shelf: MixerShelf;
  /** Used before, the latest first. */
  recent: Readonly<Record<Slot, readonly string[]>>;
  /** The latest photograph that was made at one of the user's own places. */
  pictureOf: (text: string) => string | null;
  onLove: (sha256: string, on: boolean) => void;
  onApply: (mix: MixState) => void;
  /** Opens the proposed LoRAs of a box. */
  onDiscover: ((slot: Slot) => void) | null;
  onClose: () => void;
}

/** A gallery. Nothing changes until "Apply selection". */
export function Chooser({ slot, at, mix, context, loras, loved, shelf, recent, pictureOf, onLove, onApply, onDiscover, onClose }: Props) {
  const [draft, setDraft] = useState(mix);
  const [who, setWho] = useState<number | null>(mix.people.length > 1 ? at : 0);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  const [full, setFull] = useState<{ title: string; pictures: FullPicture[] } | null>(null);
  const built = buildMix(draft, context).built;
  const family = built?.model.family ?? "sdxl";
  const gallery = slot === "other" ? null : GALLERY[slot];
  const wearer = who === null ? null : draft.people[who];
  const personal = isPersonal(slot) ? PERSONAL[slot] : null;
  const chosen = personal ? (wearer ?? draft.people[0])?.[personal] ?? "auto" : slot === "photography" ? draft.photo : slot === "background" ? draft.background : slot === "lighting" ? draft.lighting : "";
  const partner = (id: string) => partnerOf(slot, id, loras.filter(({ lora }) => lora.family === family).map(({ lora }) => ({ sha256: lora.sha256, name: nameOfLora(lora) })));

  const set = (part: Partial<MixState>) => setDraft((now) => ({ ...now, ...part }));
  const dress = (part: Partial<MixState["people"][number]>) => set({ people: draft.people.map((each, seat) => (who === null || seat === who ? { ...each, ...part } : each)) });
  const choose = (id: string) => {
    setSaid(null);
    let next = draft;
    if (personal) next = { ...draft, people: draft.people.map((each, seat) => (who === null || seat === who ? { ...each, [personal]: id, ...(slot === "clothing" && { color: null, fabric: null }) } : each)) };
    else if (slot === "photography") next = { ...draft, photo: id };
    // A place of its own replaces the place of a scene. A simple backdrop goes behind it.
    else if (slot === "background") next = { ...draft, background: id, ...((PLACES[id] ? PLACES[id].place : id !== "auto") && { scene: "auto" }) };
    else if (slot === "lighting") next = { ...draft, lighting: id };
    // An installed LoRA for exactly this look comes with it, and goes with it.
    const [before, now] = [partner(chosen), partner(id)];
    if (before && before !== now) next = { ...next, extras: next.extras.filter(({ sha256 }) => sha256 !== before) };
    if (now && !next.extras.some((extra) => extra.slot === slot)) next = withExtra(next, now, slot);
    setDraft(next);
  };
  const toggle = (sha256: string, kind: Kind) => {
    setSaid(null);
    if (draft.extras.some((each) => each.sha256 === sha256)) return set({ extras: draft.extras.filter((each) => each.sha256 !== sha256) });
    const next = withExtra(draft, sha256, slot === "other" ? "other" : slotOf(kind), personal && draft.people.length > 1 ? (wearer?.id ?? null) : null);
    if (next === draft) return setSaid(`Up to ${LORA_LIMITS.count} LoRAs work together, characters included. Remove one first.`);
    setDraft(next);
  };

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const cards = gallery ? [
    ...Object.entries(gallery.all).map(([id, { label, group }]) => ({ id, label, group, picture: `/mixer/${gallery.folder}-${id}.webp` as string | null, saved: null as string | null })),
    ...(slot === "background" ? shelf.places.map(({ id, name, text }) => ({ id: text, label: name, group: "My places", picture: pictureOf(text), saved: id })) : []),
  ] : [];
  const key = (id: string) => `${slot}:${id}`.slice(0, 80);
  const ideas: readonly string[] = slot === "other" ? [] : suggested(draft)[slot];
  const mine = loras.filter(({ kind }) => slot === "other" || slotOf(kind) === slot);
  const groups = gallery ? [...new Set(cards.map(({ group }) => group))] : KINDS.filter((kind) => kind !== "other" || loras.some((each) => each.kind === "other")).map((kind) => KIND_LABEL[kind]);
  const special: Record<string, string> = { all: "All", ...(gallery && { ideas: "Suggested" }), favorites: "Favorites", recent: "Recently used", ...(gallery && { loras: "Installed LoRAs" }) };
  const list = filter === "ideas" ? ideas : filter === "recent" ? recent[slot] : null;
  const shownCards = (list ? list.flatMap((id) => cards.find((each) => each.id === id) ?? []) : cards.filter(({ id, group }) => filter === "all" || filter === group || (filter === "favorites" && shelf.favorites.has(key(id))))).filter(({ label, group }) => matches(`${label} ${group}`));
  const shownLoras = mine.filter(({ lora, kind }) => (filter === "all" || filter === "loras" || (!gallery && filter === KIND_LABEL[kind]) || (filter === "favorites" && loved.includes(lora.sha256)) || (filter === "recent" && recent[slot].includes(lora.sha256))) && matches([nameOfLora(lora), KIND_LABEL[kind], ...lora.allWords].join(" ")));
  const own = gallery !== null && chosen !== "auto" && !cards.some(({ id }) => id === chosen);
  const label = (id: string) => (id === "auto" ? (slot === "accessories" ? "None" : "Automatic") : cards.find((each) => each.id === id)?.label ?? id);
  const count = draft.extras.filter((extra) => slot === "other" || extra.slot === slot).length;
  const summary = personal ? draft.people.map((each) => `${context.women.find(({ id }) => id === each.id)?.name ?? "She"}: ${label(each[personal])}`).join(", ") : slot === "other" ? "" : label(chosen);
  const grid = personal ? "grid-cols-2 sm:grid-cols-4 lg:grid-cols-5" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4";
  const card = (each: (typeof cards)[number]) => (
    <Card key={each.id} label={each.label} picture={each.picture} tall={personal !== null} on={chosen === each.id} type={partner(each.id) ? "Combined preset" : "Prompt preset"} loved={shelf.favorites.has(key(each.id))} onLove={() => void shelf.favor(key(each.id))} onChoose={() => choose(each.id)}>
      {each.saved && <button type="button" className="px-2.5 pb-2 text-left text-sm text-cobalt underline underline-offset-4" onClick={() => void shelf.removePlace(each.saved!)}>Remove place</button>}
    </Card>
  );

  const pictures = async (lora: Shown) => {
    const found = lora.model && (await fetch(`/api/previews/gallery?model=${lora.model.id}`, { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<PreviewGallery>) : null), () => null));
    const here = found?.pictures.filter((each) => each.here !== null) ?? [];
    if (here.length === 0) return setSaid(`There are no example pictures of ${nameOfLora(lora)} on this computer.`);
    setFull({ title: nameOfLora(lora), pictures: here.map((each) => ({ id: String(each.id), src: pictureUrl(lora.model!.id, each), alt: `Example of ${nameOfLora(lora)}` })) });
  };

  return (
    <Dialog wide="full" title={gallery?.title ?? "Add LoRAs"} onClose={onClose}>
      {(close) => (
        <div className="mt-3 grid gap-4">
          {personal && draft.people.length > 1 && (
            <div role="group" aria-label={`Whose ${personal}`} className="flex flex-wrap gap-1.5">
              {[...draft.people.map((_, seat) => seat), null].map((seat) => {
                const name = seat === null ? "Everyone" : (context.women.find(({ id }) => id === draft.people[seat].id)?.name ?? `Character ${seat + 1}`);
                return <button key={seat ?? "all"} type="button" aria-pressed={who === seat} aria-label={name} className={`btn rounded-xl ${who === seat ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setWho(seat)}>{name}{seat !== null && <span className="ml-1 text-sm font-normal text-soft">{placeOf(seat, draft.people.length)}</span>}</button>;
              })}
            </div>
          )}
          <div className="grid gap-2">
            <input type="search" aria-label="Search the gallery" placeholder="Search" className={`${FIELD} rounded-xl`} value={query} onChange={({ target }) => setQuery(target.value)} />
            <div role="group" aria-label="Categories" className="flex flex-wrap gap-1.5">
              {[...Object.entries(special), ...groups.map((group) => [group, group])].map(([id, name]) => <button key={id} type="button" aria-pressed={filter === id} className={`btn min-h-9 rounded-full px-3 text-sm ${filter === id ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setFilter(id)}>{name}</button>)}
              {onDiscover && <button type="button" className="btn min-h-9 rounded-full border-cobalt px-3 text-sm text-cobalt" onClick={() => onDiscover(slot)}>Discover more</button>}
            </div>
          </div>

          <div className={`grid items-start gap-5 ${gallery ? "lg:grid-cols-[minmax(0,1fr)_20rem]" : ""}`}>
          <div className="grid min-w-0 gap-4">
          {gallery && filter === "all" && words.length === 0 && (
            <button type="button" aria-pressed={chosen === "auto"} aria-label={slot === "accessories" ? "No accessory" : "Automatic"} className={`rounded-xl border px-4 py-3 text-left hover:border-cobalt ${chosen === "auto" ? "border-cobalt bg-wash ring-2 ring-cobalt" : "border-line"}`} onClick={() => choose("auto")}>
              <span className="block font-semibold">{slot === "accessories" ? "No accessory" : "Automatic"}</span>
              <span className="block text-sm text-soft">{(chosen === "auto" && built && nowOf(slot, built)) || "Suits the people, the place and your other choices."}</span>
            </button>
          )}
          {gallery && (filter !== "loras" || own) && (
            <>
              {filter === "all" && words.length === 0 ? (
                <>
                  {own && <ul aria-label="Your own" className={`grid gap-3 ${grid}`}><Card label={chosen} picture={slot === "background" ? pictureOf(chosen) : null} tall={personal !== null} on type="Your own words" onChoose={() => undefined} /></ul>}
                  {groups.map((group) => (
                    <section key={group} aria-label={group}>
                      <h3 className="mb-2 font-display text-lg font-semibold">{group}</h3>
                      <ul className={`grid gap-3 ${grid}`}>{cards.filter((each) => each.group === group).map(card)}</ul>
                    </section>
                  ))}
                </>
              ) : <ul aria-label={special[filter] ?? filter} className={`grid gap-3 ${grid}`}>{shownCards.map(card)}</ul>}
            </>
          )}

          {(slot === "other" || shownLoras.length > 0 || filter === "loras") && (
            <section aria-label="Installed LoRAs">
              {gallery && <h3 className="mb-2 font-display text-lg font-semibold">Installed LoRAs</h3>}
              {shownLoras.length === 0 ? <p className="rounded-xl bg-wash p-4 text-sm leading-relaxed">{words.length > 0 ? "No LoRA has that name." : `No LoRA for ${(gallery ? KIND_LABEL[KIND_OF[slot]] : (special[filter] ?? filter)).toLowerCase()} is installed. ${gallery ? "Every choice above works without one, through the prompt." : "You can add one under LoRA Manager. Nothing is downloaded by itself."}`}</p> : (
                <ul className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${gallery ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}>
                  {shownLoras.map(({ lora, kind }) => {
                    const extra = draft.extras.find(({ sha256 }) => sha256 === lora.sha256);
                    const name = nameOfLora(lora), recommended = lora.advised ?? DEFAULT_STRENGTH, usual = context.extras.find(({ sha256 }) => sha256 === lora.sha256)?.strength ?? DEFAULT_STRENGTH, fits = lora.family === family, love = loved.includes(lora.sha256);
                    return (
                      <li key={lora.sha256} aria-label={name} className={`relative flex flex-col overflow-hidden rounded-xl border bg-card ${extra ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
                        <LoraPicture lora={lora} note className={`aspect-[4/3] w-full ${fits ? "" : "opacity-50"}`} />
                        <Heart label={name} on={love} onClick={() => onLove(lora.sha256, !love)} />
                        <div className="grid flex-1 content-start gap-1.5 p-3 text-sm">
                          <p className="font-semibold break-words">{name}</p>
                          <p className="text-soft">{KIND_LABEL[kind]}, for {FAMILY_LABEL[lora.family]}</p>
                          <p className="text-soft">Recommended strength {recommended.toFixed(2)}{lora.advised === null && " (the studio’s usual)"}</p>
                          {extra && (
                            <label className="flex items-center gap-2">
                              <input type="range" className="min-w-0 flex-1 accent-cobalt" aria-label={`Strength of ${name}`} min={LORA_LIMITS.strength[0]} max={1.5} step={LORA_LIMITS.step} value={extra.strength ?? usual} onChange={({ target }) => set({ extras: draft.extras.map((each) => (each === extra ? { ...each, strength: target.valueAsNumber } : each)) })} />
                              <output className="tabular-nums">{(extra.strength ?? usual).toFixed(2)}</output>
                            </label>
                          )}
                          {!fits && <p className="font-medium text-clay">Doesn’t work with {FAMILY_LABEL[family]}, which this picture uses.</p>}
                          <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                            <button type="button" className={`btn min-h-9 rounded-lg px-3 ${extra ? "" : "btn-main"}`} disabled={!fits && !extra} aria-label={`${extra ? "Remove" : "Add"} ${name}`} onClick={() => toggle(lora.sha256, kind)}>{extra ? "Remove" : "Add"}</button>
                            {lora.model && <button type="button" className="btn min-h-9 rounded-lg px-3" aria-label={`Example pictures of ${name}`} onClick={() => void pictures(lora)}>Pictures</button>}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
          {gallery && filter !== "all" && filter !== "loras" && shownCards.length + shownLoras.length === 0 && <p className="rounded-xl bg-wash p-4 text-sm">{words.length > 0 ? "Nothing here has that name. You can describe it in your own words below." : filter === "favorites" ? "Mark a card with its heart, and it is here next time." : "What you use in a photograph is here next time."}</p>}

          </div>
          {gallery && <aside className="grid gap-4 lg:sticky lg:top-0">
          {slot === "clothing" && <Clothes person={wearer ?? draft.people[0]} everyone={who === null} onChange={dress} />}
          {slot === "photography" && <Camera draft={draft} lens={built?.lens ?? null} onChange={set} />}
          {slot === "lighting" && <Lamps draft={draft} onChange={set} />}
          {slot !== "other" && chosen !== "auto" && (
            <label className={PANEL}><span className="flex justify-between gap-2 font-semibold">How strongly<output className="font-normal tabular-nums">{Math.round(draft.emphasis[slot] * 100)}%</output></span>
              <input type="range" className="w-full accent-cobalt" aria-label="How strongly" min={EMPHASIS[0]} max={EMPHASIS[1]} step={0.05} value={draft.emphasis[slot]} onChange={({ target }) => set({ emphasis: { ...draft.emphasis, [slot]: target.valueAsNumber } })} />
              <span className="text-sm text-soft">100% suits nearly every picture.</span>
            </label>
          )}
          {gallery && <Own key={`${slot}-${who}`} example={gallery.own} value={own ? chosen : ""} onUse={choose} onSave={slot === "background" ? shelf.addPlace : null} />}
          <p className="text-sm text-soft">The pictures are examples that were made on this computer, with somebody who doesn’t exist. Real places can look different.</p>
          </aside>}
          </div>
          {full && <FullScreen title={full.title} pictures={full.pictures} start={full.pictures[0].id} onClose={() => setFull(null)} />}

          <div className="sticky -bottom-5 z-20 -mx-5 -mb-5 flex flex-wrap items-center gap-2 border-t border-line bg-card px-5 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
            <p role="status" className="mr-auto min-w-0 text-sm break-words">{said ?? <>{gallery && <><span className="text-soft">Selected </span><span className="font-semibold">{summary}</span></>}{(count > 0 || !gallery) && ` ${gallery ? "+ " : ""}${count} LoRA${count === 1 ? "" : "s"}${gallery ? "" : " selected"}`}</>}</p>
            <button type="button" className="btn rounded-xl" onClick={close}>Cancel</button>
            <button type="button" className="btn btn-main rounded-xl px-5" onClick={() => (onApply(draft), close())}>Apply selection</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Card({ label, picture, tall, on, type, loved, onLove, onChoose, children }: { label: string; picture: string | null; tall: boolean; on: boolean; type: string; loved?: boolean; onLove?: () => void; onChoose: () => void; children?: ReactNode }) {
  const shape = tall ? "aspect-[3/4]" : "aspect-[4/3]";
  return (
    <li className={`group relative flex flex-col overflow-hidden rounded-xl border bg-card transition duration-200 hover:border-cobalt ${on ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
      <button type="button" aria-pressed={on} aria-label={label} className="flex flex-1 flex-col text-left" onClick={onChoose}>
        {picture ? <img src={picture} alt="" loading="lazy" decoding="async" className={`${shape} w-full bg-wash object-cover object-top`} /> : <span aria-hidden className={`motif ${shape} flex items-center justify-center bg-wash bg-size-[48px_48px]`}><span className="rounded-tile bg-card px-3 py-1.5 text-center text-sm">{type}</span></span>}
        <span className="block px-2.5 pt-2 pb-2.5"><span className="block text-sm leading-tight font-semibold break-words">{label}</span>{picture && <span className="mt-0.5 block text-xs text-soft">{type}</span>}</span>
      </button>
      {onLove && <Heart label={label} on={loved === true} onClick={onLove} />}
      {children}
    </li>
  );
}

/** What Automatic stands for right now. */
function nowOf(slot: Slot, built: Built): string {
  const camera = [LENSES[built.lens].label, ...built.focus.map((each) => FOCUS[each].label.toLowerCase())].join(", ");
  return `Now: ${slot === "clothing" ? built.people.map(({ name, clothing }) => `${name}, ${clothing}`).join("; ") : slot === "photography" ? `${built.photo.label}, ${camera}` : slot === "background" ? built.scene.label : slot === "pose" ? "what suits the scene" : slot === "accessories" ? "none" : built.light}`;
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const PANEL = "grid gap-3 rounded-xl border border-line p-4";
const chip = (on: boolean) => `btn min-h-9 rounded-lg px-3 text-sm ${on ? "border-cobalt bg-wash text-cobalt-deep" : ""}`;

function Clothes({ person, everyone, onChange }: { person: MixState["people"][number] | undefined; everyone: boolean; onChange: (part: { color?: string | null; fabric?: string | null }) => void }) {
  if (!person) return null;
  const outfit = OUTFITS[person.clothing];
  if (person.clothing === "auto") return <p className="text-sm text-soft">Choose an outfit, and you can also choose its color and fabric.</p>;
  return (
    <fieldset className={PANEL}>
      <legend className="px-1 font-semibold">Color and fabric{everyone && ", for everyone"}</legend>
      <div role="group" aria-label="Color" className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={person.color === null} className={chip(person.color === null)} onClick={() => onChange({ color: null })}>{outfit?.color ? `As shown (${outfit.color})` : "Any color"}</button>
        {Object.entries(COLORS).map(([name, code]) => <button key={name} type="button" aria-pressed={person.color === name} aria-label={name} title={name} className={`size-9 rounded-full border-2 ${person.color === name ? "border-cobalt ring-2 ring-cobalt" : "border-edge"}`} style={{ backgroundColor: code }} onClick={() => onChange({ color: name })} />)}
      </div>
      {person.color && <p className="text-sm">Color: <span className="font-semibold">{person.color}</span></p>}
      <div role="group" aria-label="Fabric" className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={person.fabric === null} className={chip(person.fabric === null)} onClick={() => onChange({ fabric: null })}>{outfit?.fabric ? `As shown (${outfit.fabric})` : "Any fabric"}</button>
        {FABRICS.map((name) => <button key={name} type="button" aria-pressed={person.fabric === name} className={chip(person.fabric === name)} onClick={() => onChange({ fabric: name })}>{name}</button>)}
      </div>
    </fieldset>
  );
}

function Camera({ draft, lens, onChange }: { draft: MixState; lens: string | null; onChange: (part: Partial<MixState>) => void }) {
  const flip = (id: string) => {
    const now = draft.focus ?? [];
    const next = now.includes(id) ? now.filter((each) => each !== id) : [...now.filter((each) => (id === "deep" ? false : each !== "deep")), id];
    onChange({ focus: next.length > 0 ? next : null });
  };
  return (
    <fieldset className={PANEL}>
      <legend className="px-1 font-semibold">Camera (optional)</legend>
      <div role="group" aria-label="Lens" className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={draft.lens === "auto"} className={chip(draft.lens === "auto")} onClick={() => onChange({ lens: "auto" })}>Automatic{lens && draft.lens === "auto" && ` (${lens}mm)`}</button>
        {Object.entries(LENSES).map(([id, { label }]) => <button key={id} type="button" aria-pressed={draft.lens === id} className={chip(draft.lens === id)} onClick={() => onChange({ lens: id })}>{label}</button>)}
      </div>
      <div role="group" aria-label="Focus" className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={draft.focus === null} className={chip(draft.focus === null)} onClick={() => onChange({ focus: null })}>Automatic</button>
        {Object.entries(FOCUS).map(([id, { label }]) => <button key={id} type="button" aria-pressed={draft.focus?.includes(id) ?? false} className={chip(draft.focus?.includes(id) ?? false)} onClick={() => flip(id)}>{label}</button>)}
      </div>
    </fieldset>
  );
}

const LEVEL = ["Much less", "Less", "Automatic", "More", "Much more"];
function Lamps({ draft, onChange }: { draft: MixState; onChange: (part: Partial<MixState>) => void }) {
  return (
    <fieldset className={PANEL}>
      <legend className="px-1 font-semibold">Fine adjustments (optional)</legend>
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-1">
        {(Object.keys(TUNES) as Tune[]).map((tune) => (
          <label key={tune} className="text-sm"><span className="flex justify-between gap-2"><span>{TUNES[tune].label}</span><span className="text-soft">{LEVEL[draft.tuning[tune] + 2]}</span></span>
            <input type="range" className="w-full accent-cobalt" aria-label={TUNES[tune].label} aria-valuetext={LEVEL[draft.tuning[tune] + 2]} min={-2} max={2} step={1} value={draft.tuning[tune]} onChange={({ target }) => onChange({ tuning: { ...draft.tuning, [tune]: target.valueAsNumber } })} />
          </label>
        ))}
        <label className="text-sm">Light direction
          <select className={`${FIELD} mt-0.5 rounded-lg px-2`} value={draft.direction} onChange={({ target }) => onChange({ direction: target.value })}><option value="auto">Automatic</option>{Object.entries(DIRECTIONS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}</select>
        </label>
      </div>
      <button type="button" className="justify-self-start text-sm text-cobalt underline underline-offset-4" onClick={() => onChange({ tuning: NO_TUNING, direction: "auto" })}>Reset adjustments</button>
    </fieldset>
  );
}

function Own({ example, value, onUse, onSave }: { example: string; value: string; onUse: (text: string) => void; onSave: ((name: string, text: string) => Promise<boolean>) | null }) {
  const [text, setText] = useState(value);
  const [saved, setSaved] = useState(false);
  const words = text.trim();
  return (
    <fieldset className={PANEL}>
      <legend className="px-1 font-semibold">{onSave ? "Another place (optional)" : "In your own words (optional)"}</legend>
      <div className="flex flex-wrap gap-2">
        <input aria-label={onSave ? "Another place" : "In your own words"} maxLength={200} placeholder={example} className={`${FIELD} min-w-48 flex-1 rounded-lg`} value={text} onChange={({ target }) => (setText(target.value), setSaved(false))} />
        <button type="button" className="btn rounded-lg" disabled={!words} onClick={() => onUse(words)}>Use these words</button>
        {onSave && <button type="button" className="btn rounded-lg" disabled={!words || saved} onClick={() => void onSave(words.replace(/^(at|in|on) (the |an? )?/i, "").replace(/^./, (letter) => letter.toUpperCase()).slice(0, 80), words).then((done) => done && (setSaved(true), onUse(words)))}>{saved ? "Saved" : "Save as a new place"}</button>}
      </div>
    </fieldset>
  );
}
