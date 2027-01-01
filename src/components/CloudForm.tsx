import { useEffect, useState } from "react";
import { KIND_LABEL, startingValues, type CloudField, type CloudKind, type CloudRequest, type CloudTool, type CloudValue, type CloudValues } from "@/lib/cloud/tools";
import type { JobInput } from "@/lib/jobs";
import { FilePicker } from "./FilePicker";
import { FIELD } from "./library/shared";
import { Presets } from "./Presets";
import { PromptTools } from "./PromptTools";

export interface CloudDraft extends CloudRequest {
  prompt: string;
}

interface Props {
  kinds: CloudKind[];
  draft: CloudDraft | null;
  liveSetup: string | null;
  busy: boolean;
  onDraft: (draft: CloudDraft) => void;
  onGenerate: (input: JobInput, count: number) => void;
  /** Models of the user's own computer, instead of the cloud's. */
  own?: CloudTool[];
}

const loaded = new Map<string, CloudTool[]>();

/** Every cloud model has its own settings, so this form is built from the catalogue. */
export function CloudForm({ kinds, draft: saved, liveSetup, busy, onDraft, onGenerate, own }: Props) {
  const wanted = kinds.join(",");
  const [found, setTools] = useState<CloudTool[]>(loaded.get(wanted) ?? []);
  const tools = own ?? found;
  const mine = own !== undefined;
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(1);
  const [problem, setProblem] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);

  useEffect(() => {
    if (mine || loaded.has(wanted)) return;
    void fetch(`/api/cloud/tools?kinds=${wanted}`).then((response) => (response.ok ? response.json() : Promise.reject())).then((found: CloudTool[]) => {
      loaded.set(wanted, found);
      setTools(found);
    }).catch(() => setFailed(true));
  }, [wanted, mine]);
  useEffect(() => {
    if (!mine && liveSetup === null) void fetch("/api/cloud/account").then((response) => (response.ok ? response.json() : null)).then((answer: { balance: number } | null) => answer && setBalance(answer.balance), () => undefined);
  }, [liveSetup, mine]);

  // Until something is changed, the form shows the first model.
  const tool = tools.find(({ id }) => id === saved?.tool) ?? tools[0] ?? null;
  const kind = tool?.kind ?? kinds[0];
  const draft: CloudDraft | null = saved?.tool === tool?.id ? saved : tool && { tool: tool.id, values: startingValues(tool), files: {}, prompt: saved?.prompt ?? "" };
  const shown = tools.filter((tool) => tool.kind === kind && `${tool.name} ${tool.provider} ${tool.description ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const groups = Map.groupBy(shown, ({ provider }) => provider);

  const choose = (next: CloudTool | undefined) => {
    if (!next) return;
    // What also fits the next model is kept: the prompt, shared settings and files.
    const values = startingValues(next);
    for (const { key, type, options, min = -Infinity, max = Infinity } of next.fields) {
      const now = draft?.values[key];
      if (now === undefined || type === "list") continue;
      if (type === "choice" ? options!.includes(now as string) : type === "number" ? typeof now === "number" && now >= min && now <= max : typeof now === (type === "switch" ? "boolean" : "string")) values[key] = now;
    }
    const files = Object.fromEntries(next.media.flatMap(({ key, type, max }) => {
      const before = tool?.media.find((slot) => slot.key === key && slot.type === type) ?? tool?.media.find((slot) => slot.type === type);
      const ids = (before && draft?.files[before.key]) ?? [];
      return ids.length > 0 && next.media.find((slot) => slot.type === type)?.key === key ? [[key, ids.slice(0, max)]] : [];
    }));
    onDraft({ tool: next.id, values, files, prompt: draft?.prompt ?? "" });
    setProblem(null);
  };

  if (failed) return <p role="alert" className="text-clay">The list of cloud models couldn’t be read. Reload the page.</p>;
  if (!draft || !tool) return <p className="text-soft">Reading the list of cloud models.</p>;

  const set = (change: Partial<CloudDraft>) => {
    onDraft({ ...draft, ...change });
    setProblem(null);
  };
  const setValue = (key: string, value: CloudValue | undefined) => {
    const values = { ...draft.values };
    if (value === undefined) delete values[key];
    else values[key] = value;
    set({ values });
  };
  const generate = () => {
    const missing = tool.media.find(({ key, required }) => required && !draft.files[key]?.length);
    if (tool.prompt.required && !draft.prompt.trim()) return setProblem("Write a prompt first.");
    if (missing) return setProblem(`Choose a file for “${missing.label}”.`);
    const empty = tool.fields.find(({ key, required }) => required && (draft.values[key] === undefined || draft.values[key] === ""));
    if (empty) return setProblem(`Fill in “${empty.label}”.`);
    const files = Object.fromEntries(Object.entries(draft.files).filter(([, ids]) => ids.length > 0));
    const ratio = draft.values.aspect_ratio;
    onGenerate({ mode: mine ? "local" : "live", model: tool.id, prompt: tool.prompt.shown ? draft.prompt.trim() : "", aspectRatio: typeof ratio === "string" ? ratio : "", cloud: { tool: tool.id, values: draft.values, files } }, count);
  };
  const main = tool.fields.filter(({ key, required }) => required || ["aspect_ratio", "duration", "resolution", "quality"].includes(key));
  const rest = tool.fields.filter((field) => !main.includes(field));

  return (
    <form aria-label={mine ? "Wan2GP settings" : "Cloud settings"} className="flex flex-col gap-5" noValidate onSubmit={(event) => {
      event.preventDefault();
      generate();
    }}>
      {kinds.length > 1 && (
        <label className="text-sm font-semibold">
          What to make
          <select className={`${FIELD} mt-1 font-normal`} value={kind} onChange={({ target }) => {
            const next = target.value as CloudKind;
            setSearch("");
            choose(tools.find((each) => each.kind === next));
          }}>
            {kinds.map((each) => <option key={each} value={each}>{KIND_LABEL[each]}</option>)}
          </select>
        </label>
      )}
      <div>
        <label className="text-sm font-semibold">
          Find a model
          <input type="search" className={`${FIELD} mt-1 font-normal`} placeholder="Name, maker or purpose" value={search} onChange={({ target }) => setSearch(target.value)} />
        </label>
        <label className="mt-3 block text-sm font-semibold">
          Model <span className="font-normal text-soft">({shown.length})</span>
          <select className={`${FIELD} mt-1 font-normal`} value={shown.includes(tool) ? tool.id : ""} onChange={({ target }) => choose(tools.find(({ id }) => id === target.value))}>
            {!shown.includes(tool) && <option value="">{shown.length === 0 ? "Nothing found" : "Choose a model…"}</option>}
            {[...groups].map(([provider, list]) => (
              <optgroup key={provider} label={provider}>
                {list.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        {tool.description && <p className="mt-1.5 text-sm leading-relaxed text-soft">{tool.description}</p>}
      </div>

      {tool.media.map((slot) => <FilePicker key={`${tool.id}:${slot.key}`} label={slot.label} type={slot.type} max={slot.max} required={slot.required} ids={draft.files[slot.key] ?? []} onChange={(ids) => set({ files: { ...draft.files, [slot.key]: ids } })} />)}

      {tool.prompt.shown && (
        <>
          <label className="font-display text-lg font-semibold">
            {tool.kind === "audio" ? "Text" : "Prompt"} {!tool.prompt.required && <span className="font-sans text-sm font-normal text-soft">(optional)</span>}
            <textarea rows={5} maxLength={5000} className="mt-1 block max-h-72 min-h-28 w-full resize-y rounded-tile border border-edge bg-card p-3 font-sans text-base leading-relaxed font-normal" value={draft.prompt} onChange={({ target }) => set({ prompt: target.value })} onKeyDown={(event) => {
              if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              if (!busy && liveSetup === null) generate();
            }} />
          </label>
          {tool.kind !== "audio" && <PromptTools prompt={draft.prompt} onChange={(prompt) => set({ prompt })} />}
        </>
      )}

      {main.length > 0 && <div className="grid grid-cols-2 gap-3">{main.map((field) => <Setting key={`${tool.id}:${field.key}`} field={field} value={draft.values[field.key]} onChange={(value) => setValue(field.key, value)} />)}</div>}
      {rest.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">More settings</summary>
          <div className="mt-3 grid grid-cols-2 gap-3">{rest.map((field) => <Setting key={`${tool.id}:${field.key}`} field={field} value={draft.values[field.key]} onChange={(value) => setValue(field.key, value)} />)}</div>
        </details>
      )}
      <Presets kind={`${mine ? "wan2gp" : "cloud"}-${kinds[0]}`} value={{ tool: draft.tool, values: draft.values, prompt: draft.prompt }} onUse={(saved) => {
        const next = tools.find(({ id }) => id === (saved as CloudDraft).tool);
        if (!next) return setProblem("That preset’s model isn’t in the catalogue anymore.");
        setSearch("");
        onDraft({ ...(saved as CloudDraft), files: draft.tool === next.id ? draft.files : {} });
      }} />

      <div>
        <label className="flex items-center justify-between gap-3 text-sm font-semibold">
          How many
          <select className="min-h-10 rounded-tile border border-edge bg-card px-3 font-normal" value={count} onChange={({ target }) => setCount(Number(target.value))}>
            {[1, 2, 3, 4].map((each) => <option key={each}>{each}</option>)}
          </select>
        </label>
        {problem && <p role="alert" className="mt-3 text-sm font-medium text-clay">{problem}</p>}
        <button type="submit" disabled={busy || liveSetup !== null} className="btn btn-main mt-3 min-h-12 w-full text-base">
          {busy ? "Sending…" : mine ? (count > 1 ? `Generate ${count}` : "Generate") : count > 1 ? `Generate ${count} (uses credits for each)` : "Generate (uses credits)"}
        </button>
        <p className="mt-1.5 text-sm text-soft">
          {mine ? "Made by Wan2GP. It costs nothing, but a video can take many minutes." : liveSetup ?? `Your prompt and files are sent to MuAPI, which charges your account.${balance === null ? "" : ` It has ${balance.toLocaleString("en")} left.`}`}
        </p>
      </div>
    </form>
  );
}

export function Setting({ field, value, onChange }: { field: CloudField; value: CloudValue | undefined; onChange: (value: CloudValue | undefined) => void }) {
  const { key, type, label, help, options, min, max, step, required } = field;
  if (type === "list") return <ListSetting field={field} value={Array.isArray(value) ? value : []} onChange={(next) => onChange(next.length > 0 ? next : undefined)} />;
  if (type === "switch") {
    return (
      <label className="col-span-2 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 size-4 accent-cobalt" checked={value === true} onChange={({ target }) => onChange(target.checked)} />
        <span><span className="font-semibold">{label}</span>{help && <span className="block text-soft">{help}</span>}</span>
      </label>
    );
  }
  const long = type === "text" && /prompt|lyrics|script|scene|context|description/i.test(key);
  return (
    <label className={`text-sm font-semibold ${long ? "col-span-2" : ""}`} title={help}>
      {label}{required && type === "text" && " (needed)"}
      {type === "choice" ? (
        <select className={`${FIELD} mt-1 font-normal`} value={String(value ?? "")} onChange={({ target }) => onChange(options!.find((each) => String(each) === target.value))}>
          {value === undefined && <option value="">Default</option>}
          {options!.map((each) => <option key={each} value={each}>{String(each).replaceAll("_", " ")}</option>)}
        </select>
      ) : type === "number" ? (
        <input type="number" className={`${FIELD} mt-1 font-normal invalid:border-clay`} min={min} max={max} step={step ?? "any"} placeholder="Default" value={typeof value === "number" ? value : ""} onChange={({ target }) => onChange(target.value === "" ? undefined : Number(target.value))} />
      ) : long ? (
        <textarea rows={3} maxLength={5000} className={`${FIELD} mt-1 block py-2 font-normal`} value={String(value ?? "")} onChange={({ target }) => onChange(target.value || undefined)} />
      ) : (
        <input type="text" maxLength={5000} className={`${FIELD} mt-1 font-normal`} value={String(value ?? "")} onChange={({ target }) => onChange(target.value || undefined)} />
      )}
    </label>
  );
}

function ListSetting({ field, value, onChange }: { field: CloudField; value: CloudValue[]; onChange: (value: CloudValue[]) => void }) {
  const change = (at: number, next: CloudValue | undefined) => onChange(value.map((each, index) => (index === at ? (next ?? "") : each)));
  return (
    <fieldset className="col-span-2 rounded-tile border border-line p-3">
      <legend className="px-1 text-sm font-semibold">{field.label}</legend>
      {field.help && <p className="mb-2 text-sm text-soft">{field.help}</p>}
      {value.map((each, at) => (
        <div key={at} className="mb-3 grid grid-cols-2 gap-2 border-b border-line pb-3">
          {field.items!.map((item) => field.plain
            ? <Setting key={item.key} field={{ ...item, label: `${field.label} ${at + 1}` }} value={each} onChange={(next) => change(at, next)} />
            : <Setting key={item.key} field={item} value={(each as CloudValues)[item.key]} onChange={(next) => {
                const entry = { ...(each as CloudValues) };
                if (next === undefined) delete entry[item.key];
                else entry[item.key] = next;
                change(at, entry);
              }} />)}
          <button type="button" className="col-span-2 justify-self-start text-xs font-medium text-clay underline" onClick={() => onChange(value.filter((_, index) => index !== at))}>Remove {at + 1}</button>
        </div>
      ))}
      {value.length < (field.max ?? 50) && <button type="button" className="btn" onClick={() => onChange([...value, field.plain ? "" : Object.fromEntries(field.items!.flatMap(({ key, default: start }) => (start === undefined ? [] : [[key, start]])))])}>Add</button>}
    </fieldset>
  );
}
