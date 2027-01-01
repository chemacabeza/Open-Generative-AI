import { AGE, HEIGHT } from "@/lib/profile";
import { filterChoices, filtersSet, NO_FILTER, type WomenFilter } from "@/lib/womenFilter";
import type { Woman } from "@/lib/women";
import { FIELD } from "../../library/shared";

/** From and to, as two sliders that can't pass each other. */
function Range({ label, unit, all, value, onChange }: { label: string; unit: string; all: readonly [number, number]; value: readonly [number, number]; onChange: (value: readonly [number, number]) => void }) {
  const [low, high] = value;
  const any = low <= all[0] && high >= all[1];
  return (
    <fieldset className="text-sm">
      <legend className="font-semibold">{label}: <span className="font-normal text-soft">{any ? "Any" : `${low} to ${high}${unit}`}</span></legend>
      <div className="mt-1 grid grid-cols-2 gap-3">
        <input type="range" aria-label={`${label} from`} min={all[0]} max={all[1]} className="w-full accent-cobalt" value={low} onChange={({ target }) => onChange([Math.min(target.valueAsNumber, high), high])} />
        <input type="range" aria-label={`${label} to`} min={all[0]} max={all[1]} className="w-full accent-cobalt" value={high} onChange={({ target }) => onChange([low, Math.max(target.valueAsNumber, low)])} />
      </div>
    </fieldset>
  );
}

/** Every filter that isn't always in view. Lists only offer what somebody has. */
export function Filters({ women, filter, onFilter, wide }: { women: readonly Woman[]; filter: WomenFilter; onFilter: (filter: WomenFilter) => void; wide?: boolean }) {
  const choices = filterChoices(women);
  const count = filtersSet(filter);
  const select = (label: string, key: "nationality" | "country" | "city" | "hair" | "eyes" | "body") => (
    <label className="text-sm font-semibold">
      {label}
      <select aria-label={`Filter by ${label.toLowerCase()}`} className={`${FIELD} mt-1 rounded-xl font-normal`} value={filter[key]} disabled={choices[key].length === 0} onChange={({ target }) => onFilter({ ...filter, [key]: target.value })}>
        <option value="">{choices[key].length === 0 ? "Not known yet" : "Any"}</option>
        {choices[key].map((each) => <option key={each.key} value={each.key}>{each.label}</option>)}
      </select>
    </label>
  );
  return (
    <details className="rounded-xl border border-line px-3 open:pb-3">
      <summary className="flex min-h-10 cursor-pointer items-center justify-between gap-2 text-sm font-semibold">Filters{count > 0 && <span className="rounded-full bg-cobalt px-2 py-0.5 text-xs text-on-cobalt">{count} on</span>}</summary>
      <div className={`grid gap-3 ${wide ? "sm:grid-cols-3 xl:grid-cols-5" : "max-h-[45vh] grid-cols-2 overflow-y-auto pr-1"}`}>
        {select("Nationality", "nationality")}
        {select("Country of origin", "country")}
        {select("City", "city")}
        {select("Hair color", "hair")}
        {select("Eye color", "eyes")}
        {select("Body type", "body")}
        <label className="text-sm font-semibold">
          LoRAs
          <select aria-label="Filter by LoRAs" className={`${FIELD} mt-1 rounded-xl font-normal`} value={filter.lora} onChange={({ target }) => onFilter({ ...filter, lora: target.value as WomenFilter["lora"] })}>
            <option value="">Any</option><option value="with">Has her own LoRA</option><option value="without">Without a LoRA</option>
          </select>
        </label>
        <div className={wide ? "" : "col-span-2"}><Range label="Age" unit="" all={AGE} value={filter.age} onChange={(age) => onFilter({ ...filter, age })} /></div>
        <div className={wide ? "" : "col-span-2"}><Range label="Height" unit=" cm" all={HEIGHT} value={filter.height} onChange={(height) => onFilter({ ...filter, height })} /></div>
        {count > 0 && <button type="button" className={`btn self-end rounded-xl ${wide ? "" : "col-span-2"}`} onClick={() => onFilter({ ...NO_FILTER, text: filter.text, favorites: filter.favorites })}>Clear the filters</button>}
      </div>
    </details>
  );
}
