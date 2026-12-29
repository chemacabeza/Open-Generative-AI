/* eslint-disable @next/next/no-img-element -- small pictures that come with the app */
import { useState, type ReactNode } from "react";
import { FIELD } from "../library/shared";

/** What is dragged from the library to a place in the mix. */
export type Dragged = { woman: string } | { lora: string };
const TYPE = "application/x-azulejo";
export const dragged = (what: Dragged) => (event: React.DragEvent) => {
  event.dataTransfer.setData(TYPE, JSON.stringify(what));
  event.dataTransfer.effectAllowed = "copy";
};

/** A place that takes a card from the library. */
export function Drop({ label, className = "", onDrop, children }: { label: string; className?: string; onDrop: (what: Dragged) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      role="group" aria-label={label}
      className={`${className} ${over ? "ring-3 ring-cobalt" : ""}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(TYPE)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        const text = event.dataTransfer.getData(TYPE);
        setOver(false);
        if (!text) return;
        event.preventDefault();
        onDrop(JSON.parse(text) as Dragged);
      }}
    >
      {children}
    </div>
  );
}

/** Marks a card as a favorite. It lies on the card's picture. */
export const Heart = ({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) => <button type="button" aria-pressed={on} aria-label={`Favorite ${label}`} className={`absolute top-2 right-2 flex size-9 items-center justify-center rounded-full bg-black/55 text-lg leading-none ${on ? "text-white" : "text-white/80 hover:text-white"}`} onClick={onClick}><span aria-hidden>{on ? "♥" : "♡"}</span></button>;

/** Picture cards of which one is chosen. The first is automatic. */
export function Cards({ name, folder, all, chosen, automatic, onChoose, columns = "grid-cols-2 sm:grid-cols-3" }: { name: string; folder: string; all: Record<string, { label: string }>; chosen: string; automatic: string; onChoose: (id: string) => void; columns?: string }) {
  return (
    <ul aria-label={name} className={`grid gap-2 ${columns}`}>
      {[["auto", { label: "Automatic" }] as const, ...Object.entries(all)].map(([id, { label }]) => (
        <li key={id}>
          <button type="button" aria-pressed={chosen === id} className={`group block w-full overflow-hidden rounded-xl border bg-card text-left transition duration-200 hover:border-cobalt ${chosen === id ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`} onClick={() => onChoose(id)}>
            {id === "auto" ? <span className="flex aspect-[4/3] items-center justify-center bg-wash px-3 text-center text-sm text-cobalt-deep">{automatic}</span> : <img src={`/mixer/${folder}-${id}.webp`} alt="" loading="lazy" decoding="async" className="aspect-[4/3] w-full bg-wash object-cover object-top transition duration-300 motion-safe:group-hover:scale-105" />}
            <span className="block px-2.5 py-2 text-sm leading-tight font-medium">{label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One of several, or words of the user's own. */
export function Choice({ label, all, value, automatic, onChange }: { label: string; all: Record<string, { label: string }>; value: string; automatic: string; onChange: (value: string) => void }) {
  const own = value !== "auto" && !Object.hasOwn(all, value);
  const [writing, setWriting] = useState(false);
  return (
    <div className="min-w-0 text-sm">
      <label>
        <span className="text-soft">{label}</span>
        <select aria-label={label} className={`${FIELD} mt-0.5 min-w-0 rounded-lg px-2`} value={own || writing ? "own" : value} onChange={({ target }) => {
          setWriting(target.value === "own");
          if (target.value !== "own") onChange(target.value);
        }}>
          <option value="auto">{automatic}</option>
          {Object.entries(all).map(([id, each]) => <option key={id} value={id}>{each.label}</option>)}
          <option value="own">In my own words…</option>
        </select>
      </label>
      {(own || writing) && <input aria-label={`${label} in my own words`} maxLength={200} className={`${FIELD} mt-1 rounded-lg px-2`} placeholder="a red velvet dress" value={own ? value : ""} onChange={({ target }) => onChange(target.value || "auto")} />}
    </div>
  );
}
