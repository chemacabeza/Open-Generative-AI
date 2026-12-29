/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { STYLES, type StyleId } from "@/lib/women";

/** Colors of a small scene: the sky or wall above and below, the figure, and what stands behind it. */
const SCENES: Record<StyleId, [top: string, bottom: string, figure: string, behind: "none" | "sun" | "city" | "sea" | "lamps" | "arches" | "leaves" | "moon"]> = {
  auto: ["#e6eaf6", "#b9c5ea", "#1f3f9e", "none"],
  hyperrealistic: ["#d8d2c8", "#8f8577", "#3a2f2a", "none"],
  professional: ["#c9d1de", "#7d8aa3", "#26324d", "lamps"],
  instagram: ["#ffe3d3", "#f2a48c", "#8a3b55", "sun"],
  fashion: ["#efe7f3", "#a890b8", "#2b1838", "lamps"],
  evening: ["#2b2140", "#6d3f5c", "#f0c9a0", "moon"],
  casual: ["#dff0ea", "#93c4b4", "#27584d", "leaves"],
  business: ["#dbe3ea", "#8ea3b5", "#1f2c3a", "city"],
  cinematic: ["#0f3440", "#c0713a", "#1a1a1f", "sun"],
  luxury: ["#f3e6c8", "#b8914a", "#3d2a14", "arches"],
  beach: ["#cdeefa", "#f0dcae", "#a5533a", "sea"],
  travel: ["#cfe6fb", "#e3b27c", "#7b3a22", "arches"],
  fitness: ["#e7f3c8", "#7fae3c", "#20320f", "city"],
  natural: ["#f1f4e2", "#bccf9b", "#6b4a35", "leaves"],
  "black-white": ["#f2f2f2", "#6a6a6a", "#161616", "none"],
  "full-body": ["#ece5dc", "#b9a68f", "#4a3426", "none"],
  studio: ["#f5f5f7", "#bfc3cc", "#333845", "lamps"],
  "golden-hour": ["#ffd98a", "#e2833c", "#5a2a16", "sun"],
};

/** Stands in until there is a photograph in that style. */
export function Scene({ id }: { id: StyleId }) {
  const [top, bottom, figure, behind] = SCENES[id];
  const whole = id === "full-body" || id === "fashion";
  return (
    <svg viewBox="0 0 60 72" preserveAspectRatio="xMidYMid slice" className="size-full" aria-hidden data-scene>
      <defs>
        <linearGradient id={`scene-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={top} />
          <stop offset="1" stopColor={bottom} />
        </linearGradient>
      </defs>
      <rect width="60" height="72" fill={`url(#scene-${id})`} />
      {behind === "sun" && <circle cx="44" cy="20" r="9" fill="#fff3cf" opacity=".85" />}
      {behind === "moon" && <><circle cx="46" cy="13" r="5" fill="#f7ecd0" /><g fill="#f7d58a" opacity=".7"><circle cx="9" cy="42" r="2" /><circle cx="16" cy="36" r="1.4" /><circle cx="51" cy="40" r="2.2" /><circle cx="44" cy="34" r="1.3" /></g></>}
      {behind === "city" && <path d="M0 72V38h9v-9h8v14h7V24h8v20h8V33h9v8h11v31z" fill="#fff" opacity=".35" />}
      {behind === "sea" && <><path d="M0 40h60v12H0z" fill="#59b6cf" opacity=".8" /><path d="M0 52q7.5-3 15 0t15 0 15 0 15 0v3H0z" fill="#fff" opacity=".8" /></>}
      {behind === "arches" && <g fill="none" stroke="#fff" strokeWidth="2.5" opacity=".55"><path d="M-6 72V36a9 9 0 0 1 18 0v36M12 72V36a9 9 0 0 1 18 0v36M30 72V36a9 9 0 0 1 18 0v36M48 72V36a9 9 0 0 1 18 0v36" /></g>}
      {behind === "lamps" && <g fill="#fff" opacity=".75"><path d="M3 8l12 4-3 12L1 20z" /><path d="M57 8l-12 4 3 12 11-4z" /></g>}
      {behind === "leaves" && <g fill="#4f8a5b" opacity=".45"><ellipse cx="6" cy="16" rx="11" ry="6" transform="rotate(35 6 16)" /><ellipse cx="56" cy="24" rx="12" ry="6" transform="rotate(-40 56 24)" /><ellipse cx="52" cy="6" rx="10" ry="5" transform="rotate(20 52 6)" /></g>}
      {whole ? (
        <g fill={figure}><path d="M26 15q0-6 4.5-6t4.5 6q0 5 1.5 8h-12q1.5-3 1.5-8z" /><path d="M25 23h11l2 14-3 2 5 22H21l5-22-3-2z" /><path d="M27 61h2.5v8H27zM32 61h2.5v8H32z" /></g>
      ) : (
        <g fill={figure}><path d="M20 34q-3-19 10-19t10 19q1 8 4 11H16q3-3 4-11z" opacity=".75" /><ellipse cx="30" cy="30" rx="6.5" ry="8.5" fill={top} opacity=".9" /><path d="M8 72q1-19 17-22h10q16 3 17 22z" /></g>
      )}
    </svg>
  );
}

/** One card per style. The picture is the newest one of hers in that style, or a drawing before there is any. */
export function StyleCards({ chosen, examples, onChoose }: { chosen: StyleId; examples: Partial<Record<StyleId, string>>; onChoose: (id: StyleId) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold">Style</legend>
      <div className="mt-2 grid max-h-[21rem] grid-cols-3 gap-2 overflow-y-auto p-1 max-xl:grid-cols-4 max-sm:grid-cols-3">
        {(Object.keys(STYLES) as StyleId[]).map((id) => (
          <label key={id} className="group relative block overflow-hidden rounded-xl border border-line bg-card transition duration-200 hover:border-cobalt has-checked:border-cobalt has-checked:ring-2 has-checked:ring-cobalt motion-safe:hover:-translate-y-0.5">
            <input type="radio" name="women-style" className="sr-only" checked={chosen === id} onChange={() => onChoose(id)} />
            <span className="block aspect-[5/6] overflow-hidden">
              {examples[id] ? <img src={examples[id]} alt="" loading="lazy" decoding="async" className="size-full object-cover object-top" /> : <Scene id={id} />}
            </span>
            <span className="flex min-h-9 items-center justify-center px-1 py-1 text-center text-xs leading-tight font-medium group-has-checked:bg-cobalt group-has-checked:text-on-cobalt">{STYLES[id].label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
