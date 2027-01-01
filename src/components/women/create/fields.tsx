import { COUNTRIES, flagOf, plain, searchCountries, type Country } from "@/lib/countries";
import { FIELD } from "../../library/shared";

export const countryOptions = (text: string, hint: (code: string) => string) => searchCountries(text).map(({ code, name }) => ({ key: code, label: name, hint: hint(code), flag: flagOf(code) }));
export const regions = (home: Country | undefined, text: string) => [...new Set((home?.cities ?? []).map(({ region }) => region).filter((region) => region && plain(region).includes(plain(text.trim()))))].map((region) => ({ key: region, label: region }));

/** Cities of her region first, then of her country. While typing, every city that begins like that. */
export function cities(code: string | undefined, text: string, region = "") {
  const wanted = plain(text.trim());
  const all = wanted ? COUNTRIES : COUNTRIES.filter((each) => each.code === code);
  return all.flatMap((each) => each.cities.filter(({ city }) => plain(city).startsWith(wanted)).map(({ city, region: its }) => ({ key: `${each.code}|${city}|${its}`, label: city, hint: [its, each.name].filter((part) => part && part !== city).join(", "), flag: flagOf(each.code), here: each.code === code ? (region && region === its ? 2 : 1) : 0 }))).sort((a, b) => b.here - a.here).slice(0, 40);
}

export function Slider({ label, unit, lock, range, typed, value, start, said, onChange }: { label: string; unit: string; lock: React.ReactNode; range: readonly [number, number]; typed: readonly [number, number]; value: number | null; start: number; said: string; onChange: (value: number | null) => void }) {
  return (
    <div>
      {lock}
      <div className="flex items-center gap-3">
        <input type="range" aria-label={`${label} slider`} aria-valuetext={said} min={range[0]} max={range[1]} className="h-10 min-w-0 flex-1 accent-cobalt" value={value ?? start} onChange={({ target }) => onChange(target.valueAsNumber)} />
        <input key={value} type="number" aria-label={label} min={typed[0]} max={typed[1]} className={`${FIELD} min-h-12 w-22! rounded-xl px-2 text-center text-lg font-semibold`} defaultValue={value ?? ""} placeholder="–"
          onBlur={({ target }) => { const next = Math.round(target.valueAsNumber); const kept = Number.isFinite(next) ? Math.min(typed[1], Math.max(typed[0], next)) : null; if (kept !== value) onChange(kept); else target.value = String(value ?? ""); }}
          onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
      </div>
      <p className="flex justify-between text-sm text-soft"><span>{said}</span><span>{range[0]} to {range[1]} {unit}</span></p>
    </div>
  );
}
