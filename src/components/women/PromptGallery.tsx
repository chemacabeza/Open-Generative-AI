/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useDeferredValue, useMemo, useState } from "react";
import { MAX_PROMPT_LENGTH } from "@/lib/models";
import { ANALYSIS_LABEL, KINDS, matches, NO_FILTER, PRO_PRESETS, SOURCE_LABEL, type Filter, type Kind, type PresetId, type PromptCard, type VisionProgress } from "@/lib/prompts";
import type { Setup, Woman } from "@/lib/women";
import type { Confirmation } from "../ConfirmDialog";
import { FIELD, PageLink, plural } from "../library/shared";
import { Dialog } from "../photos/dialogs";
import { FullScreen } from "./FullScreen";
import { Portrait } from "./Portraits";
import { Scene } from "./StyleCards";
import type { PromptsAct } from "./usePrompts";
import { VisionPanel } from "./VisionPanel";

const PAGE = 36;
const OWN = "own";
const LOOK_PAGE = 10;
const SOURCES = { preset: SOURCE_LABEL.preset, unassigned: "Looks without a character here", original: SOURCE_LABEL.original, suggested: SOURCE_LABEL.suggested, edited: SOURCE_LABEL.edited, template: "My templates", made: "Photographs I made", none: "Prompt unavailable" };
const COLOR: Record<string, string> = { preset: "bg-wash text-ink", original: "bg-cobalt text-on-cobalt", suggested: "bg-wash text-cobalt-deep", edited: "bg-clay-wash text-clay" };
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export type Change = "woman" | "clothing" | "location" | "background" | "pose" | "expression" | "lighting";
export const CHANGE_LABEL: Record<Change, string> = { woman: "Change Woman", clothing: "Change Clothing", location: "Change Location", background: "Change Background", pose: "Change Pose", expression: "Change Expression", lighting: "Change Lighting" };

interface Props {
  cards: PromptCard[] | null;
  progress: VisionProgress | null;
  act: PromptsAct;
  women: readonly Woman[];
  selected: Woman | null;
  /** The user chose her, so a look must not bring another one. */
  chosen: boolean;
  /** Why no photograph can be started now. */
  blocked: boolean;
  /** What a photograph of her with this look would be made with. */
  setupOf: (card: PromptCard, woman: Woman) => Setup | null;
  onUse: (card: PromptCard, woman: Woman) => void;
  onSimilar: (card: PromptCard, woman: Woman) => void;
  onChange: (card: PromptCard, woman: Woman, what: Change) => void;
  onConfirm: (request: Confirmation) => void;
}

/** Photographs as starting points: each one with the words that make another like it. */
export function PromptGallery({ cards, progress, act, women, selected, chosen, blocked, setupOf, onUse, onSimilar, onChange, onConfirm }: Props) {
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [keep, setKeep] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [allLooks, setAllLooks] = useState(false);
  const [importing, setImporting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState<string | null>(null);
  const wanted = useDeferredValue(filter);
  const looks = useMemo(() => (cards ?? []).filter(({ profile }) => profile !== null), [cards]);
  const foundLooks = useMemo(() => looks.filter((card) => matches(card, wanted)), [looks, wanted]);
  const presets = useMemo(() => (cards ?? []).filter((card) => card.key.startsWith("preset-") && card.profile === null && matches(card, wanted)), [cards, wanted]);
  const rest = useMemo(() => (cards ?? []).filter(({ key }) => !key.startsWith("preset-")), [cards]);
  const found = useMemo(() => rest.filter((card) => matches(card, wanted)), [rest, wanted]);
  const counts = useMemo(() => {
    const all: Record<string, number> = {};
    for (const { kinds } of rest) for (const [kind, value] of Object.entries(kinds)) all[`${kind} ${value}`] = (all[`${kind} ${value}`] ?? 0) + 1;
    return all;
  }, [rest]);
  if (!cards || !progress) return <p role="status" className="p-6 text-soft">Opening the gallery.</p>;

  const change = (part: Partial<Filter>) => {
    setFilter({ ...filter, ...part });
    setLimit(PAGE);
  };
  // Whoever is selected stays. Only without a choice does a look bring its own woman.
  const target = (card: PromptCard) => (keep && keep !== OWN ? women.find(({ id }) => id === keep) : keep === "" && chosen ? selected : null) ?? women.find(({ id }) => id === card.woman?.id) ?? selected;
  const shown = found.slice(0, limit);
  const card = cards.find(({ key }) => key === open);
  const field = `${FIELD} rounded-xl`;
  const filtered = JSON.stringify(filter) !== JSON.stringify(NO_FILTER);

  const tile = (each: PromptCard) => {
    const woman = target(each);
    const usable = each.prompt !== null && woman !== null;
    const setup = usable ? setupOf(each, woman) : null;
    const preset = each.key.startsWith("preset-") ? (PRO_PRESETS[each.key.slice(7) as PresetId] ?? null) : null;
    const hers = each.profile !== null ? women.find(({ id }) => id === each.woman?.id) : undefined;
    return (
      <li key={each.key} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-card transition duration-200 hover:border-cobalt">
        <div className={`relative overflow-hidden bg-mat ${each.picture || each.profile === null ? "aspect-[3/4]" : "aspect-[4/3]"}`}>
          <button type="button" aria-label={each.picture ? `Full screen: ${each.title}` : `Details: ${each.title}`} className={`group size-full ${each.picture ? "cursor-zoom-in" : ""}`} onClick={() => (each.picture ? setFull(each.key) : setOpen(each.key))}>
            {each.picture ? <img src={each.picture} alt={`${each.title}${each.analysis ? `: ${each.analysis.clothing || each.analysis.shot}` : ""}`} loading="lazy" decoding="async" className="size-full object-cover object-top transition duration-300 motion-safe:group-hover:scale-105" /> : preset ? <Scene id={preset.drawing} /> : each.profile !== null ? (
              <span className="flex size-full flex-col items-center justify-center gap-3 bg-linear-to-b from-wash to-card px-4 text-center">
                {hers && <Portrait woman={hers} className="size-24 rounded-full text-3xl!" />}
                <span className="text-sm text-soft">{hers ? `Character reference: ${hers.name}` : `No character here has this ID (${each.profile})`}</span>
                <span className="text-xs text-soft">Its first photograph appears here</span>
              </span>
            ) : <span className="flex size-full items-center justify-center font-display text-5xl text-cobalt">{each.title.slice(0, 1)}</span>}
          </button>
        </div>
        <div className="flex flex-1 flex-col gap-2 p-3">
          <div className="min-w-0">
            <h4 className="truncate font-display text-xl leading-tight font-semibold">{each.title}</h4>
            {!preset && <p className="truncate text-sm text-soft">{each.profile !== null ? (each.woman ? `For ${each.woman.name}` : "Unassigned") : each.lora ? `LoRA: ${each.lora}` : "No LoRA here"}</p>}
          </div>
          <p className="flex flex-wrap gap-1.5 text-xs font-medium">
            <span className={`rounded-full px-2 py-0.5 ${COLOR[each.before ?? each.source ?? ""] ?? "bg-wash"}`}>{(each.before ?? each.source) ? SOURCE_LABEL[each.before ?? each.source!] : (each.problem ? "Prompt unavailable" : "Waiting to be read")}</span>
            {each.before && <span className={`rounded-full px-2 py-0.5 ${COLOR.edited}`}>{SOURCE_LABEL.edited}</span>}
            {each.profile !== null && each.settings.ratio && <span className="rounded-full border border-line px-2 py-0.5">{orientation(each.settings.ratio)}</span>}
            {each.kinds.style && <span className="rounded-full border border-line px-2 py-0.5">{sentence(each.kinds.style)}</span>}
          </p>
          <p className="line-clamp-3 flex-1 text-sm leading-relaxed text-soft">{each.prompt ?? (each.problem ? `Prompt unavailable. ${each.problem}` : "Prompt unavailable until the vision model has read it.")}</p>
          {setup && (
            <>
              {setup.negative && <p className="line-clamp-2 text-xs leading-relaxed text-soft" title={setup.settings.negativePrompt}><strong className="font-semibold text-ink">Avoids:</strong> {setup.settings.negativePrompt}</p>}
              <p className="text-xs leading-relaxed" aria-label="Recommended settings">{setup.size[0]} × {setup.size[1]}, {setup.settings.steps} steps, CFG {setup.settings.guidance}, LoRA {setup.strength.toFixed(2)}</p>
            </>
          )}
          <button type="button" className="btn btn-main min-h-11 rounded-xl px-2" disabled={!usable} title={woman ? `For ${woman.name}` : undefined} onClick={() => woman && onUse(each, woman)}>Use This Look</button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn rounded-xl px-1 text-sm" disabled={!usable || blocked || woman?.problem !== null} onClick={() => woman && onSimilar(each, woman)}>Generate Similar</button>
            <Copy text={each.prompt} />
            <button type="button" className="btn rounded-xl px-1 text-sm" onClick={() => setOpen(each.key)}>Edit Prompt</button>
            <button type="button" aria-pressed={each.favorite} className={`btn rounded-xl px-1 text-sm ${each.favorite ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => void act("favorite", { key: each.key, on: !each.favorite })}>{each.favorite ? "♥ Favorite" : "Add to Favorites"}</button>
          </div>
        </div>
      </li>
    );
  };
  const grid = "grid grid-cols-1 gap-4 min-[30rem]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5";
  const pictures = [...foundLooks, ...presets, ...found].filter(({ picture }) => picture);

  return (
    <div className="grid grid-cols-1 gap-5">
      <VisionPanel progress={progress} act={act} />
      <div className="grid gap-3 rounded-2xl border border-line bg-card p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <label className="text-sm font-semibold">Search<input type="search" aria-label="Search prompts" placeholder="Red dress, balcony, a name…" className={`${field} mt-1 font-normal`} value={filter.text} onChange={({ target }) => change({ text: target.value })} /></label>
          <label className="text-sm font-semibold">
            Who to photograph
            <select aria-label="Who to photograph" className={`${field} mt-1 font-normal`} value={keep} onChange={({ target }) => setKeep(target.value)}>
              <option value="">{chosen && selected ? `${selected.name}, who is selected now` : "The woman of each look"}</option>
              {chosen && <option value={OWN}>The woman of each look</option>}
              {women.filter(({ id }) => !chosen || id !== selected?.id).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <button type="button" aria-pressed={filter.favorites} className={`btn self-end rounded-xl ${filter.favorites ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => change({ favorites: !filter.favorites })}>{filter.favorites ? "♥" : "♡"} Favorites</button>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <select aria-label="Character" className={field} value={filter.woman} onChange={({ target }) => change({ woman: target.value })}>
            <option value="">Every woman</option>
            {women.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          {(Object.keys(KINDS) as Kind[]).map((kind) => (
            <select key={kind} aria-label={KINDS[kind].label} className={field} value={filter.kinds[kind] ?? ""} onChange={({ target }) => change({ kinds: { ...filter.kinds, [kind]: target.value || undefined } })}>
              <option value="">{KINDS[kind].label}: all</option>
              {KINDS[kind].all.filter((value) => counts[`${kind} ${value}`] || filter.kinds[kind] === value).map((value) => <option key={value} value={value}>{sentence(value)} ({counts[`${kind} ${value}`] ?? 0})</option>)}
            </select>
          ))}
          <select aria-label="Kind of prompt" className={field} value={filter.source} onChange={({ target }) => change({ source: target.value })}>
            <option value="">Every prompt</option>
            {Object.entries(SOURCES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>

      <section aria-label="Portrait Looks">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-2xl font-semibold">{looks.length > 0 ? `${foundLooks.length === looks.length ? "" : `${foundLooks.length} of `}${looks.length} Portrait Looks` : "Portrait Looks"}</h3>
          <button type="button" className="btn rounded-xl" onClick={() => setImporting(true)}>Import looks…</button>
        </div>
        {looks.length === 0 && <p className="rounded-2xl bg-wash p-5 leading-relaxed">Bring your own looks: a table with a Civitai model ID, a profile, a title, a shape and a prompt in each row.</p>}
        {foundLooks.length > 0 && <ul aria-label="Portrait looks" className={grid}>{foundLooks.slice(0, allLooks || filtered ? undefined : LOOK_PAGE).map(tile)}</ul>}
        {!filtered && foundLooks.length > LOOK_PAGE && <button type="button" className="btn mx-auto mt-5 block min-h-11 rounded-xl px-6" onClick={() => setAllLooks(!allLooks)}>{allLooks ? "Show fewer" : `Show all ${foundLooks.length} looks`}</button>}
      </section>
      {presets.length > 0 && (
        <section aria-label="Professional presets">
          <h3 className="mb-3 font-display text-2xl font-semibold">Professional presets</h3>
          <ul className={grid}>{presets.map(tile)}</ul>
        </section>
      )}
      <section aria-label="Photographs and prompts">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-display text-2xl font-semibold">Photographs and prompts</h3>
          <p role="status" className="text-sm text-soft">{found.length === rest.length ? plural(rest.length, "card") : `${found.length} of ${plural(rest.length, "card")}`}{filtered && <> · <button type="button" className="font-medium text-cobalt underline underline-offset-4" onClick={() => change(NO_FILTER)}>Show all</button></>}</p>
        </div>
        {shown.length === 0 ? <p className="rounded-2xl bg-wash p-6 leading-relaxed">{rest.length === 0 ? "There are no photographs yet. Import the pictures of your Civitai profile in the library first." : "Nothing fits these choices."}</p> : <ul aria-label="Reference photographs" className={grid}>{shown.map(tile)}</ul>}
        {found.length > limit && <button type="button" className="btn mx-auto mt-5 block min-h-11 rounded-xl px-6" onClick={() => setLimit(limit + PAGE)}>Show more</button>}
      </section>

      {importing && <ImportLooks act={act} onClose={() => setImporting(false)} />}
      {full && <FullScreen title="Reference photographs" pictures={pictures.map((each) => ({ id: each.key, src: each.picture!, alt: each.title }))} start={full} onClose={() => setFull(null)} />}
      {card && (
        <Details
          key={card.key} card={card} woman={target(card)} act={act} blocked={blocked}
          onUse={onUse} onSimilar={onSimilar} onChange={onChange}
          onOpen={(key) => setTimeout(() => setOpen(key))}
          onRemove={() => onConfirm({ title: `Delete the template “${card.title}”?`, body: "Only this template is deleted. Your photographs stay.", action: "Delete", risky: true, onConfirm: () => void act("remove", { key: card.key }) })}
          onClose={() => setOpen((now) => (now === card.key ? null : now))}
        />
      )}
    </div>
  );
}

/** "Portrait 4:5" */
function orientation(ratio: string) {
  const [width, height] = ratio.split(":").map(Number);
  return `${width === height ? "Square" : width > height ? "Landscape" : "Portrait"} ${ratio}`;
}

function ImportLooks({ act, onClose }: { act: PromptsAct; onClose: () => void }) {
  const [text, setText] = useState("");
  const [said, setSaid] = useState<string[]>([]);
  return (
    <Dialog wide title="Import looks" onClose={onClose}>
      {(close) => (
        <form className="mt-3 grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          void act("import", { text }).then((done) => {
            const told = done?.imported;
            if (told) setSaid([`${plural(told.added, "look")} added.${told.known > 0 ? ` ${plural(told.known, "look was", "looks were")} there already, and stayed as ${told.known === 1 ? "it is" : "they are"}.` : ""}`, ...told.problems.map((problem) => `Not imported: ${problem}`)]);
            else setSaid(["This couldn’t be imported. Each row needs a model ID, a profile, a title, a shape such as 4:5, and a prompt."]);
          });
        }}>
          <p className="text-sm leading-relaxed text-soft">Paste a table, or choose a text file with one. The columns are: Civitai model ID, profile, title, preferred shape, prompt. Importing the same table again adds nothing twice, and keeps your hearts and changes.</p>
          <textarea aria-label="Table of looks" rows={10} className={`${FIELD} block rounded-xl py-2 font-mono text-sm`} value={text} onChange={({ target }) => setText(target.value)} />
          <input type="file" aria-label="File with looks" accept=".md,.txt,.tsv,text/plain,text/markdown" onChange={({ target }) => void target.files?.[0]?.text().then(setText)} />
          <div role="status" className="text-sm">{said.map((line) => <p key={line}>{line}</p>)}</div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-main rounded-xl" disabled={!text.trim()}>Import</button>
            <button type="button" className="btn rounded-xl" onClick={close}>Close</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function Copy({ text }: { text: string | null }) {
  const [said, setSaid] = useState<string | null>(null);
  const copy = () => navigator.clipboard.writeText(text!).then(() => setSaid("Copied"), () => setSaid("Not allowed")).then(() => setTimeout(() => setSaid(null), 2000));
  return <button type="button" className="btn rounded-xl px-1 text-sm" disabled={text === null} onClick={() => void copy()}>{said ?? "Copy Prompt"}</button>;
}

function Details({ card, woman, act, blocked, onUse, onSimilar, onChange, onOpen, onRemove, onClose }: { card: PromptCard; woman: Woman | null; act: PromptsAct; onOpen: (key: string) => void; onRemove: () => void; onClose: () => void } & Pick<Props, "blocked" | "onUse" | "onSimilar" | "onChange">) {
  const [prompt, setPrompt] = useState(card.prompt ?? "");
  const [negative, setNegative] = useState(card.negative ?? "");
  const [name, setName] = useState(card.title);
  const [said, setSaid] = useState<string | null>(null);
  const template = card.key.startsWith("template-");
  const changed = prompt.trim() !== (card.prompt ?? "") || negative.trim() !== (card.negative ?? "");
  // What is in the fields counts, saved or not.
  const now: PromptCard = changed ? { ...card, prompt: prompt.trim(), negative: negative.trim() || null, source: "edited" } : card;
  const usable = prompt.trim() !== "" && woman !== null;
  const button = "btn rounded-xl px-2";
  const area = `${FIELD} mt-1 block rounded-xl py-2 font-normal leading-relaxed`;
  return (
    <Dialog wide title={card.title} onClose={onClose}>
      {(close) => {
        const leave = (run: () => void) => (run(), close());
        return (
          <div className="mt-4 grid gap-4">
            <div className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
              {card.picture && <img src={card.picture} alt={card.title} className="max-h-96 w-full rounded-xl bg-mat object-contain" />}
              <div className={`grid content-start gap-3 ${card.picture ? "" : "sm:col-span-2"}`}>
                <p className="text-sm"><strong className="font-semibold">{changed ? `${card.before ?? card.source ? `${SOURCE_LABEL[card.before ?? card.source!]}, ` : ""}${SOURCE_LABEL.edited.toLowerCase()}` : card.before ? `${SOURCE_LABEL[card.before]}, ${SOURCE_LABEL.edited.toLowerCase()}` : card.source ? SOURCE_LABEL[card.source] : "Prompt unavailable"}</strong>{card.lora && <span className="text-soft"> · LoRA: {card.lora}</span>}</p>
                {template && (
                  <form className="flex gap-2" onSubmit={(event) => (event.preventDefault(), void act("rename", { key: card.key, name }).then((done) => done && setSaid("Renamed.")))}>
                    <input aria-label="Name of the template" className={`${FIELD} rounded-xl`} value={name} onChange={({ target }) => setName(target.value)} />
                    <button type="submit" className={button} disabled={!name.trim() || name === card.title}>Rename</button>
                  </form>
                )}
                <label className="text-sm font-semibold">Prompt<textarea aria-label="Prompt of this look" rows={8} maxLength={MAX_PROMPT_LENGTH} className={area} value={prompt} onChange={({ target }) => setPrompt(target.value)} /></label>
                <label className="text-sm font-semibold">Things to avoid<textarea aria-label="Things to avoid in this look" rows={2} maxLength={MAX_PROMPT_LENGTH} placeholder="Empty means the usual list" className={area} value={negative} onChange={({ target }) => setNegative(target.value)} /></label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={button} disabled={!changed || !prompt.trim()} onClick={() => void act("edit", { key: card.key, prompt, negative: negative.trim() || null }).then((done) => done && setSaid("Saved."))}>Save Prompt</button>
                  {card.source === "edited" && !template && <button type="button" className={button} onClick={() => void act("restore", { key: card.key }).then((done) => {
                    const before = done?.cards?.find(({ key }) => key === card.key);
                    if (!before) return;
                    setPrompt(before.prompt ?? "");
                    setNegative(before.negative ?? "");
                    setSaid("The earlier prompt is back.");
                  })}>Bring back the earlier prompt</button>}
                  <Copy text={prompt || null} />
                </div>
              </div>
            </div>
            <p role="status" className="text-sm text-cobalt-deep empty:hidden">{said}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <button type="button" className="btn btn-main min-h-11 rounded-xl px-2" disabled={!usable} onClick={() => leave(() => onUse(now, woman!))}>Use This Look</button>
              <button type="button" className={button} disabled={!usable || blocked || woman?.problem !== null} onClick={() => leave(() => onSimilar(now, woman!))}>Generate Similar</button>
              {(Object.keys(CHANGE_LABEL) as Change[]).map((what) => <button key={what} type="button" className={button} disabled={!usable} onClick={() => leave(() => onChange(now, woman!, what))}>{CHANGE_LABEL[what]}</button>)}
              <button type="button" className={button} disabled={!prompt.trim()} onClick={() => void act("save", { name: `${card.title} template`, value: { ...now, woman: card.woman?.id ?? null, from: card.reference } }).then((done) => done?.saved && (onOpen(done.saved), setSaid("Saved.")))}>Save as Template</button>
              <button type="button" className={button} disabled={card.prompt === null} onClick={() => void act("duplicate", { key: card.key }).then((done) => done?.saved && onOpen(done.saved))}>Duplicate</button>
              {card.analysis && <button type="button" className={button} title="The vision model looks at it once more. Your own words stay." onClick={() => void act("again", { keys: [card.key] }).then((done) => done && setSaid("It is read again, and stays as it is until then."))}>Read Again</button>}
              {template && <button type="button" className="btn btn-risk rounded-xl px-2" onClick={() => leave(onRemove)}>Delete Template</button>}
            </div>
            {woman && <p className="text-sm text-soft">This will photograph {woman.name}, with her own LoRA and trigger words.</p>}
            {card.analysis && (
              <details open>
                <summary className="cursor-pointer text-sm font-semibold">What the vision model saw</summary>
                <dl className="mt-3 grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">
                  {(Object.keys(ANALYSIS_LABEL) as (keyof typeof ANALYSIS_LABEL)[]).map((part) => <div key={part}><dt className="text-soft">{ANALYSIS_LABEL[part]}</dt><dd>{card.analysis![part] ? sentence(card.analysis![part]) : "Not visible"}</dd></div>)}
                </dl>
              </details>
            )}
            {card.details.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm font-semibold">Settings published on Civitai</summary>
                <dl className="mt-3 grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">{card.details.map(([label, value]) => <div key={label}><dt className="text-soft">{label}</dt><dd className="break-words">{value}</dd></div>)}</dl>
              </details>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              {card.page ? <p className="text-sm text-soft"><PageLink href={card.page}>Its page on Civitai</PageLink>{card.ids && ` Model ${card.ids.model}${card.ids.version ? `, version ${card.ids.version}` : ""}${card.ids.image ? `, picture ${card.ids.image}` : ""}`}</p> : <span />}
              <button type="button" className={button} onClick={close}>Close</button>
            </div>
          </div>
        );
      }}
    </Dialog>
  );
}
