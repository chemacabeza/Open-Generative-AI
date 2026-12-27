/* eslint-disable @next/next/no-img-element -- the user's own files */
import type { TrainingState } from "@/lib/training";

/** Sends one action. False means that it wasn't done, and the reason is on the page. */
export type Act = (action: string, body?: object) => Promise<(TrainingState & { created?: string }) | null>;

export const picture = (dataset: string, name: string) => `/api/training/file?dataset=${encodeURIComponent(dataset)}&name=${encodeURIComponent(name)}`;

export function minutes(value: number) {
  if (value < 1) return "less than a minute";
  if (value < 90) return `about ${Math.round(value)} min`;
  return `about ${(value / 60).toLocaleString("en", { maximumFractionDigits: 1 })} h`;
}

export function Rights({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 leading-relaxed">
      <input type="checkbox" className="mt-1.5 size-4 shrink-0 accent-cobalt" checked={checked} onChange={({ target }) => onChange(target.checked)} />
      <span>I made these pictures or may use them for training. Anyone real who is shown is an adult and has agreed.</span>
    </label>
  );
}

export const Shot = ({ src, alt, className = "" }: { src: string; alt: string; className?: string }) => <img src={src} alt={alt} loading="lazy" decoding="async" className={`rounded-tile border border-line bg-[#f1e9d8] object-contain ${className}`} />;
