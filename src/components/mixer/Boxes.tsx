/* eslint-disable @next/next/no-img-element -- small pictures that come with the app, or the user's own */
import { useState, type ReactNode } from "react";
import { ACCESSORIES, clothesOf, LIGHTS, LOOKS, MOOD_OUTFITS, OLD_OUTFITS, OUTFITS, PHOTOGRAPHY, PLACES, POSES } from "@/lib/looks";
import { EMPHASIS, SCENE_CARDS, SLOTS, type Built, type Combination, type MixState, type SceneId, type Slot } from "@/lib/mixer";
import { LoraPicture } from "../LoraPicture";
import { nameOfLora, type OtherLora } from "./Chooser";
import { Drop, type Dragged } from "./parts";
import type { MixerShelf } from "./useShelf";

const idOf = <T,>(all: Record<string, T>, is: (each: T) => boolean) => Object.keys(all).find((id) => is(all[id])) ?? null;
const picture = (folder: string, id: string | null) => (id === null ? null : `/mixer/${folder}-${id}.webp`);
/** The outfit behind words that the studio chose. */
const outfitOf = (text: string) => Object.values(MOOD_OUTFITS).flat().find(({ clothing, color }) => clothesOf(clothing, color) === text)?.clothing ?? null;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

interface Props {
  mix: MixState;
  built: Built | null;
  loras: readonly OtherLora[];
  shelf: MixerShelf;
  target: number | Slot | null;
  nameOf: (id: string) => string;
  pictureOf: (text: string) => string | null;
  onOpen: (slot: Slot) => void;
  onChange: (part: Partial<MixState>) => void;
  onDrop: (slot: Slot) => (what: Dragged) => void;
}

/** The boxes: what is chosen, as a picture. Each opens its gallery. */
export function Boxes({ mix, built, loras, shelf, target, nameOf, pictureOf, onOpen, onChange, onDrop }: Props) {
  const nobody = <span aria-hidden className="motif size-full bg-size-[48px_48px]" />;
  const image = (src: string | null, faint: boolean) => (src ? <img key={src} src={src} alt="" className={`size-full object-cover object-top ${faint ? "opacity-70" : ""}`} /> : nobody);
  const looks = (slot: Slot): { chosen: boolean; name: ReactNode; show: ReactNode } => {
    if (slot === "clothing") {
      const all = mix.people.map((each, at) => {
        const auto = each.clothing === "auto", id = auto ? (built ? outfitOf(built.people[at].clothing) : null) : each.clothing;
        const src = id !== null && (Object.hasOwn(OUTFITS, id) || Object.hasOwn(OLD_OUTFITS, id)) ? picture("outfit", id) : null;
        const label = auto ? "Automatic" : [each.color, (OUTFITS[each.clothing] ?? OLD_OUTFITS[each.clothing])?.label ?? each.clothing].filter(Boolean).join(", ");
        return { id: each.id, auto, label, src };
      });
      const auto = all.every((each) => each.auto);
      return { chosen: !auto, name: auto ? "Automatic" : all.map(({ id, label }) => <span key={id} className="line-clamp-2">{mix.people.length > 1 && <span className="font-normal">{nameOf(id)}: </span>}{label}</span>), show: all.length === 0 ? nobody : all.map(({ id, src, auto }) => <span key={id} className="flex h-full min-w-0 flex-1 items-center justify-center overflow-hidden">{image(src, auto)}</span>) };
    }
    if (slot === "pose" || slot === "accessories") {
      const [key, folder, texts, none] = slot === "pose" ? (["pose", "pose", POSES, "Automatic: suits the scene"] as const) : (["accessory", "accessory", ACCESSORIES, "None"] as const);
      const all = mix.people.map((each) => ({ id: each.id, chosen: each[key] !== "auto", src: Object.hasOwn(texts, each[key]) ? picture(folder, each[key]) : null, label: each[key] === "auto" ? (slot === "pose" ? "Automatic" : "None") : (texts[each[key]]?.label ?? sentence(each[key])) }));
      if (!all.some(({ chosen }) => chosen)) return { chosen: false, name: none, show: slot === "pose" ? image("/mixer/pose-standing.webp", true) : nobody };
      return { chosen: true, name: all.map(({ id, label }) => <span key={id} className="line-clamp-2">{all.length > 1 && <span className="font-normal">{nameOf(id)}: </span>}{label}</span>), show: all.map(({ id, src }) => <span key={id} className="flex h-full min-w-0 flex-1 items-center justify-center overflow-hidden">{image(src, false)}</span>) };
    }
    if (slot === "photography") { const id = mix.photo === "auto" ? (built ? idOf(PHOTOGRAPHY, (each) => each === built.photo) : null) : Object.hasOwn(PHOTOGRAPHY, mix.photo) ? mix.photo : null; return { chosen: mix.photo !== "auto", name: mix.photo === "auto" ? `Automatic${built ? `: ${built.photo.label}` : ""}` : (PHOTOGRAPHY[mix.photo]?.label ?? mix.photo), show: image(picture("photo", id), mix.photo === "auto") }; }
    if (slot === "lighting") { const id = mix.lighting === "auto" ? (built ? idOf(LIGHTS, ({ text }) => text === built.light) : null) : Object.hasOwn(LIGHTS, mix.lighting) ? mix.lighting : null; return { chosen: mix.lighting !== "auto", name: mix.lighting === "auto" ? `Automatic${built ? `: ${built.light}` : ""}` : (LIGHTS[mix.lighting]?.label ?? sentence(mix.lighting)), show: image(picture("light", id), mix.lighting === "auto") }; }
    if (slot === "background") {
      const scene = mix.scene === "auto" ? null : (mix.scene as SceneId), place = PLACES[mix.background];
      if (mix.background === "auto") return { chosen: scene !== null, name: scene ? SCENE_CARDS[scene].label : `Automatic${built ? `: ${built.scene.label}` : ""}`, show: image(picture("scene", scene ?? (built ? idOf(SCENE_CARDS, (each) => each === built.scene) : null)), scene === null) };
      return { chosen: true, name: `${place?.label ?? shelf.places.find(({ text }) => text === mix.background)?.name ?? mix.background}${scene ? `, ${SCENE_CARDS[scene].label}` : ""}`, show: image(place ? picture("place", mix.background) : pictureOf(mix.background), false) };
    }
    return { chosen: false, name: "Automatic: none needed", show: nobody };
  };
  const automatic: Record<Slot, Partial<MixState>> = {
    clothing: { people: mix.people.map((each) => ({ ...each, clothing: "auto", color: null, fabric: null })) }, photography: { photo: "auto", lens: "auto", focus: null },
    background: { background: "auto", scene: "auto" }, lighting: { lighting: "auto", tuning: { brightness: 0, contrast: 0, warmth: 0, shadows: 0, backdrop: 0 }, direction: "auto" }, other: {},
    pose: { people: mix.people.map((each) => ({ ...each, pose: "auto" })) }, accessories: { people: mix.people.map((each) => ({ ...each, accessory: "auto" })) },
  };
  return (
    <div role="group" aria-label="The photograph" className="grid auto-rows-fr grid-cols-1 gap-3 min-[26rem]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4">
      {(Object.keys(SLOTS) as Slot[]).map((slot, at) => {
        const here = mix.extras.filter((extra) => extra.slot === slot).map(({ sha256 }) => loras.find(({ lora }) => lora.sha256 === sha256)?.lora ?? null);
        const { chosen, name, show } = looks(slot);
        const small = "btn min-h-9 rounded-lg px-1 text-sm";
        const isAuto = slot === "other" ? here.length === 0 : !chosen;
        return (
          <Drop key={slot} label={SLOTS[slot]} onDrop={onDrop(slot)} className={`flex flex-col overflow-hidden rounded-2xl border bg-card ${target === slot ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
            <button type="button" aria-label={`Open the gallery: ${SLOTS[slot]}`} className="group relative block aspect-[4/3] w-full overflow-hidden bg-wash text-cobalt-deep" onClick={() => onOpen(slot)}>
              <span className="flex size-full items-center justify-center gap-px transition duration-300 motion-safe:group-hover:scale-105">
                {here.length > 0 && !chosen ? here.slice(0, 3).map((lora, n) => (lora ? <LoraPicture key={lora.sha256} lora={lora} note className="h-full min-w-0 flex-1" /> : <span key={n}>Missing</span>)) : show}
              </span>
              <span aria-hidden className="absolute top-2 left-2 flex size-8 items-center justify-center rounded-full bg-cobalt font-semibold text-on-cobalt shadow">{at + 2}</span>
              {here.length > 0 && chosen && <span className="absolute right-2 bottom-2 flex gap-1">{here.map((lora) => lora && <LoraPicture key={lora.sha256} lora={lora} className="size-12 rounded-lg border-2 border-card" />)}</span>}
            </button>
            <div className="flex flex-1 flex-col gap-2 p-3">
              <div className="min-w-0">
                <p className="text-sm text-soft">{SLOTS[slot]}{slot === "other" && " (optional)"}</p>
                <div className="line-clamp-4 leading-snug font-semibold break-words" data-chosen>{here.length > 0 && !chosen ? here.map((lora) => (lora ? nameOfLora(lora) : "A missing LoRA")).join(", ") : name}</div>
                {(chosen || here.length > 0) && <p className="mt-1 w-fit rounded-tile bg-wash px-2 py-0.5 text-xs text-cobalt-deep">{here.length === 0 ? "Prompt preset" : chosen ? "Combined preset" : "Installed LoRA"}</p>}
              </div>
              {chosen && slot !== "other" && (
                <label className="flex items-center gap-2 text-xs"><span className="text-soft">Strength</span>
                  <input type="range" className="min-w-0 flex-1 accent-cobalt" aria-label={`How strongly: ${SLOTS[slot]}`} min={EMPHASIS[0]} max={EMPHASIS[1]} step={0.05} value={mix.emphasis[slot]} onChange={({ target }) => onChange({ emphasis: { ...mix.emphasis, [slot]: target.valueAsNumber } })} />
                  <output className="tabular-nums">{Math.round(mix.emphasis[slot] * 100)}%</output>
                </label>
              )}
              <div className="mt-auto grid grid-cols-2 gap-1.5">
                <button type="button" className={small} aria-label={`Change ${SLOTS[slot]}`} onClick={() => onOpen(slot)}>{slot === "other" ? "Add" : "Change"}</button>
                <button type="button" className={small} aria-label={`Clear ${SLOTS[slot]}`} title="Takes away the choice and its LoRAs" disabled={isAuto && here.length === 0} onClick={() => onChange({ ...automatic[slot], ...(slot !== "other" && { emphasis: { ...mix.emphasis, [slot]: 1 } }), extras: mix.extras.filter((extra) => extra.slot !== slot) })}>Remove</button>
                <button type="button" aria-pressed={isAuto} className={`${small} col-span-2 ${isAuto ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} aria-label={`Automatic ${SLOTS[slot]}`} onClick={() => onChange(slot === "other" ? { extras: mix.extras.filter((extra) => extra.slot !== slot) } : automatic[slot])}>Automatic</button>
              </div>
            </div>
          </Drop>
        );
      })}
    </div>
  );
}

const FIRST = 12;
const card = (on: boolean) => `group relative block aspect-[4/3] w-full overflow-hidden rounded-2xl border bg-wash text-left ${on ? "border-cobalt ring-2 ring-cobalt" : "border-line hover:border-cobalt"}`;
const caption = "absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 to-transparent px-3 pt-10 pb-2.5 font-display leading-tight font-semibold text-white";

/** Presets, each with one click: those that come with the app, and what the user saved. */
export function Looks({ chosen, saved, onLook, onSaved, onScenes }: { chosen: string | null; saved: readonly Combination[]; onLook: (id: string) => void; onSaved: (each: Combination) => void; onScenes: () => void }) {
  const [all, setAll] = useState(false);
  const looks = Object.entries(LOOKS);
  return (
    <section aria-labelledby="looks" className="mb-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 id="looks" className="font-display text-xl font-semibold">Presets</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn rounded-xl" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${looks.length} presets`}</button>
          <button type="button" className="btn rounded-xl" onClick={onScenes}>More scenes…</button>
        </div>
      </div>
      <ul aria-label="Presets" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {looks.filter(([id], at) => all || at < FIRST || id === chosen).map(([id, { title }]) => (
          <li key={id}>
            <button type="button" aria-pressed={chosen === id} className={card(chosen === id)} onClick={() => onLook(id)}>
              <img src={`/mixer/look-${id}.webp`} alt="" loading="lazy" className="size-full object-cover object-top transition duration-300 motion-safe:group-hover:scale-105" />
              <span className={caption}>{title}</span>
            </button>
          </li>
        ))}
      </ul>
      {saved.length > 0 && (
        <>
          <h4 className="mt-4 mb-2 font-semibold">Your own presets <span className="font-normal text-soft">for whoever you selected</span></h4>
          <ul aria-label="Your own presets" className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {(all ? saved : saved.slice(0, 8)).map((each) => (
              <li key={each.id}>
                <button type="button" aria-label={`Use the look of ${each.name}`} className={card(false)} onClick={() => onSaved(each)}>
                  {each.picture ? <img src={each.picture} alt="" loading="lazy" className="size-full object-cover object-top" /> : <span aria-hidden className="motif block size-full bg-size-[48px_48px]" />}
                  <span className={`${caption} text-sm`}><span className="line-clamp-2">{each.name}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
