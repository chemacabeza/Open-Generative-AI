/* eslint-disable @next/next/no-img-element -- local pictures need no optimizing */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyFormats, sortLoras } from "@/lib/loraList";
import { FAMILY_LABEL, LORA_LIMITS, LORA_SORTS, type AppliedLora, type CatalogView, type Family, type LocalLora } from "@/lib/models";
import { LoraList, loraProblem } from "../LoraControls";
import { CopyMix, SavedMixes } from "./MixTools";
import type { ViewProps } from "./ModelLibrary";
import { FIELD, fileSize, PathForm, plural } from "./shared";

const LINK = "font-medium text-cobalt underline underline-offset-4";
const parentOf = (path: string) => path.split("/").at(-2) ?? "";
const inFolder = (folder: string, { path, copies }: LocalLora) => [path, ...copies].some((each) => each.startsWith(`${folder}/`));

interface Shown extends LocalLora {
  /** Its name on Civitai, if it was published there. */
  published: string | null;
  allWords: string[];
  /** Tells files with the same name apart. */
  label: string;
}

/** Local adapters together with what Civitai says about the same content. */
function describe(loras: readonly LocalLora[], catalog: CatalogView | null): Shown[] {
  const known = new Map((catalog?.models ?? []).flatMap((model) => model.versions.flatMap((version) => version.files.map(({ sha256 }) => [sha256, { title: `${model.name} ${version.name}`, words: version.words }] as const))));
  const names = new Map<string, number>();
  for (const { name } of loras) names.set(name, (names.get(name) ?? 0) + 1);
  return loras.map((lora) => {
    const match = known.get(lora.sha256);
    return { ...lora, published: match?.title ?? null, allWords: [...new Set([...(match?.words ?? []), ...lora.words])], label: names.get(lora.name)! > 1 ? `${lora.name} in ${parentOf(lora.path)}` : lora.name };
  });
}

export function Loras({ local, model, loras, catalog, mix: edited, onMix, onApplyLoras, change, send, busy, close, setProblem, footer }: ViewProps) {
  const { view, sort, favorites, mixes } = local.loraPrefs;
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<Family | "">("");
  const [folder, setFolder] = useState("");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [name, setName] = useState("");
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const saving = useRef<HTMLFormElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const scanned = useRef(local.found !== null);
  useEffect(() => {
    if (scanned.current) return;
    scanned.current = true;
    void change("/api/local/scan", "POST"); // reads file headers only
  });

  const all = useMemo(() => describe(local.loras, catalog), [local.loras, catalog]);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = all.filter((lora) => {
    const text = [lora.name, lora.published ?? "", ...lora.allWords].join("\n").toLowerCase();
    return terms.every((term) => text.includes(term)) && (!family || lora.family === family) && (!folder || inFolder(folder, lora)) && (!onlyFavorites || favorites.includes(lora.sha256));
  });
  const shown = sortLoras(matching, sort, local.folders);
  const folders = local.folders.filter((each) => each.path === folder || each.custom || each.missing || all.some((lora) => inFolder(each.path, lora)));
  const missing = local.folders.filter((each) => each.missing);
  const lostFavorites = favorites.filter((sha256) => !all.some((lora) => lora.sha256 === sha256)).length;

  // What the image will use once it's applied. It starts as what the image uses now.
  const mix = edited ?? loras;
  const problems = mix.filter((lora) => loraProblem(lora, local.loras, model?.family) !== null);
  const blocked = !model
    ? "Choose a checkpoint first, under Installed."
    : problems.some(({ enabled }) => enabled !== false)
      ? "Remove or turn off the LoRAs that can’t be used."
      : mix.length === 0 && loras.length === 0
        ? "Add a LoRA first."
        : null;

  const toggle = (lora: Shown) =>
    onMix(mix.some(({ sha256 }) => sha256 === lora.sha256) ? mix.filter(({ sha256 }) => sha256 !== lora.sha256) : [...mix, { sha256: lora.sha256, name: lora.label, strength: 0.8, modelId: null, versionId: null, versionName: null }]);
  /** The server looks at every file again first. Making the image is left to the user. */
  const apply = async () => {
    if (!model) return;
    const answer = await send<{ loras: AppliedLora[] }>("/api/local/loras", "POST", { model: model.id, loras: mix.filter(({ enabled }) => enabled !== false) });
    if (!answer) return void document.getElementById("library-body")?.scrollTo({ top: 0 });
    onApplyLoras(mix.map((lora) => (lora.enabled === false ? lora : (answer.loras.find(({ sha256 }) => sha256 === lora.sha256) ?? lora))), model);
    close();
  };
  const addFolder = async (url: string, path?: string) => {
    const next = await change(url, "POST", path === undefined ? undefined : { path });
    if (!next) return setProblem((now) => now ?? "Nothing was chosen. You can also type the folder’s path.");
    const added = next.folders.find((each) => each.custom && !local.folders.some((old) => old.custom && old.path === each.path));
    if (added) setFolder(added.path);
  };
  const saveable = mix.filter(({ enabled }) => enabled !== false).length > 0;
  const title = name.replace(/\s+/g, " ").trim();
  const refresh = () => void change("/api/local/scan", "POST");
  const storing = useRef(false);
  const save = async () => {
    if (storing.current) return; // a second press
    if (!saveable) return setSaveNote("Add a LoRA to the mix first.");
    if (!title) {
      setSaveNote("Type a name, then save.");
      return nameField.current?.focus();
    }
    storing.current = true;
    const done = await change("/api/local/loras/mixes", "POST", { name: title, loras: mix });
    storing.current = false;
    if (!done) return setSaveNote("The mix couldn’t be saved.");
    setSaveNote(`Saved as ${title}.`);
    setName("");
  };

  // Only while this view is open, and not when another dialog is in front of it.
  useEffect(() => {
    const own = saving.current?.closest("dialog");
    const press = (event: KeyboardEvent) => {
      if (event.altKey || event.shiftKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
      const key = event.ctrlKey ? { k: "search", s: "save" }[event.key.toLowerCase()] : event.key === "F5" ? "refresh" : undefined;
      if (!key || [...document.querySelectorAll("dialog[open]")].some((dialog) => dialog !== own)) return;
      event.preventDefault();
      if (event.repeat) return;
      if (key === "search") {
        searchField.current?.focus();
        searchField.current?.select();
      } else if (key === "refresh") {
        if (!busy) refresh();
      } else {
        // While a mix is being renamed, saving means that name.
        const form = event.target instanceof Element ? event.target.closest("form") : null;
        if (form && form !== saving.current && form.closest("[aria-label='Saved mixes']")) form.requestSubmit();
        else void save();
      }
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  });

  // A LoRA that disappears must not take the keyboard's place in the dialog with it.
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current && document.activeElement === document.body) list.current?.focus({ preventScroll: true });
  }, [local.loras]);

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-56 text-sm font-semibold">
          Search LoRAs
          <input ref={searchField} type="search" aria-keyshortcuts="Control+K" className={`${FIELD} mt-1 font-normal`} placeholder="Name or trigger word" value={query} onChange={({ target }) => setQuery(target.value)} />
        </label>
        <label className="text-sm font-semibold">
          Family
          <select className={`${FIELD} mt-1 font-normal`} value={family} onChange={({ target }) => setFamily(target.value as Family | "")}>
            <option value="">Any</option>
            {Object.entries(FAMILY_LABEL).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold">
          Sort by
          <select className={`${FIELD} mt-1 font-normal`} value={sort} onChange={({ target }) => void change("/api/local/loras", "PUT", { sort: target.value })}>
            {Object.entries(LORA_SORTS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-56 text-sm font-semibold">
          Folder
          <select className={`${FIELD} mt-1 font-normal`} value={folder} onChange={({ target }) => setFolder(target.value)}>
            <option value="">All folders</option>
            {folders.map(({ path, missing }) => (
              <option key={path} value={path}>
                {path}
                {missing && " (not connected)"}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" disabled={busy} onClick={() => void addFolder("/desktop/add-folder")}>
          Choose folder…
        </button>
        <fieldset className="flex">
          <legend className="sr-only">Show as</legend>
          {(["grid", "list"] as const).map((each) => (
            <button key={each} type="button" aria-pressed={view === each} className={`btn ${view === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => void change("/api/local/loras", "PUT", { view: each })}>
              {each === "grid" ? "Grid" : "List"}
            </button>
          ))}
        </fieldset>
        <button type="button" aria-keyshortcuts="F5" className="btn" disabled={busy} onClick={refresh}>
          Refresh
        </button>
      </div>
      <details className="mt-2 text-sm">
        <summary className="w-fit cursor-pointer text-cobalt">Type a folder’s path</summary>
        <PathForm label="LoRA folder" hint="/media/drive/LoRAs" action="Add folder" busy={busy} onSubmit={(path) => void addFolder("/api/local/folders", path)} />
      </details>
      <p className="mt-2 text-sm text-soft">
        Shortcuts: <kbd>Ctrl+K</kbd> search, <kbd>F5</kbd> refresh, <kbd>Ctrl+S</kbd> save the mix. Changes in the folders show up by themselves.
      </p>
      {missing.map(({ path }) => (
        <p key={path} className="mt-3 rounded-tile border border-line bg-paper px-3 py-2 text-sm break-words">
          {path} isn’t available. If it’s on a drive, connect the drive and its LoRAs come back by themselves. Your favorites and mixes are kept.
        </p>
      ))}

      <div className="mt-5 grid gap-6 md:grid-cols-[minmax(0,1fr)_17rem]">
        <section aria-label="LoRAs on this computer" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
            <p role="status" className="text-soft">
              {local.checking > 0 ? `Reading ${plural(local.checking, "file")}. This happens once per file.` : `${shown.length === all.length ? "" : `${shown.length} of `}${plural(all.length, "LoRA")}`}
            </p>
            <label className="flex min-h-8 items-center gap-2">
              <input type="checkbox" className="size-4 accent-cobalt" checked={onlyFavorites} onChange={({ target }) => setOnlyFavorites(target.checked)} />
              Favorites only
            </label>
          </div>
          {onlyFavorites && lostFavorites > 0 && <p className="mt-1 text-sm">{plural(lostFavorites, "favorite isn’t", "favorites aren’t")} on this computer right now.</p>}
          {shown.length === 0 && local.checking === 0 && <p className="mt-2">{all.length === 0 ? "No LoRAs were found. Choose the folder that has them." : "No LoRA matches. Change the search or the filters."}</p>}
          <ul ref={list} tabIndex={-1} aria-label="Local LoRAs" onFocus={() => (focused.current = true)} onBlur={() => (focused.current = false)} className={view === "grid" ? "mt-2 grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3" : "mt-2 divide-y divide-line border-y border-line empty:hidden"}>
            {shown.map((lora) => (
              <Item
                key={lora.sha256}
                lora={lora}
                grid={view === "grid"}
                used={mix.some(({ sha256 }) => sha256 === lora.sha256)}
                full={mix.length >= LORA_LIMITS.count}
                misfit={model && model.family !== lora.family ? model.name : null}
                favorite={favorites.includes(lora.sha256)}
                onToggle={() => toggle(lora)}
                onFavorite={(on) => void change("/api/local/loras", "PUT", { favorite: lora.sha256, on })}
              />
            ))}
          </ul>
        </section>

        <aside aria-label="Mix" className="-m-1 min-w-0 self-start p-1 md:sticky md:top-0 md:max-h-[calc(100vh-17rem)] md:overflow-y-auto">
          <h3 className="font-display text-lg font-semibold">Mix</h3>
          {mix.length === 0 ? <p className="mt-1 text-sm text-soft">Add up to {LORA_LIMITS.count} LoRAs and set how strong each one is.</p> : <LoraList loras={mix} known={local.loras} catalog={catalog} family={model?.family} onChange={onMix} />}
          {problems.length > 0 && (
            <button type="button" className={`${LINK} mt-2 text-sm`} onClick={() => onMix(mix.filter((lora) => !problems.includes(lora)))}>
              Remove {plural(problems.length, "LoRA")} that can’t be used
            </button>
          )}
          <CopyMix formats={copyFormats(mix, all, (lora) => all.find(({ sha256 }) => sha256 === lora.sha256)?.allWords ?? [])} />
          <form ref={saving} className="mt-3" onSubmit={(event) => (event.preventDefault(), void save())}>
            <label className="text-sm font-semibold">
              Save this mix as
              <span className="mt-1 flex gap-2 font-normal">
                <input ref={nameField} type="text" aria-label="Save this mix as" maxLength={80} className={FIELD} value={name} onChange={({ target }) => (setName(target.value), setSaveNote(null))} />
                <button type="submit" aria-keyshortcuts="Control+S" className="btn shrink-0" disabled={!title || !saveable}>
                  {mixes.some((each) => each.name === title) ? "Replace" : "Save"}
                </button>
              </span>
            </label>
            <p role="status" className="mt-1 text-sm empty:hidden">
              {saveNote}
            </p>
          </form>
          <SavedMixes
            mixes={mixes}
            busy={busy}
            onLoad={(each) => onMix(each.loras)}
            onDelete={({ id }) => void change("/api/local/loras/mixes", "DELETE", { id })}
            onRename={async ({ id }, name) => (await change("/api/local/loras/mixes", "PUT", { id, name })) !== null}
          />
        </aside>
      </div>

      {footer &&
        createPortal(
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p id="mix-note" className="min-w-0 flex-1 basis-56 text-sm">
              {blocked ?? `${plural(mix.length, "LoRA")} for ${model!.name}. Applying changes the settings only. You start the image yourself.`}
            </p>
            <button type="button" className="btn btn-main" aria-describedby="mix-note" disabled={busy || blocked !== null} onClick={() => void apply()}>
              Apply to image
            </button>
          </div>,
          footer,
        )}
    </>
  );
}

interface ItemProps {
  lora: Shown;
  grid: boolean;
  used: boolean;
  full: boolean;
  /** The chosen model's name, if it doesn't work with this adapter. */
  misfit: string | null;
  favorite: boolean;
  onToggle: () => void;
  onFavorite: (on: boolean) => void;
}

function Item({ lora, grid, used, full, misfit, favorite, onToggle, onFavorite }: ItemProps) {
  const { name, label, published, kind, family, size, path, copies, allWords } = lora;
  const actions = (
    <>
      <button type="button" className="btn disabled:cursor-not-allowed disabled:opacity-50" disabled={!used && (full || misfit !== null)} aria-label={`${used ? "Remove" : "Add"} LoRA ${label}`} onClick={onToggle}>
        {used ? "Remove" : "Add"}
      </button>
      <button type="button" className={`btn ${favorite ? "text-clay" : "text-soft"}`} aria-pressed={favorite} aria-label={`Favorite ${label}`} onClick={() => onFavorite(!favorite)}>
        <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
          {/* A square on its corner, with half a circle on each upper side. */}
          <path d="M12 20 4.5 12.5A5.3 5.3 0 0 1 12 5a5.3 5.3 0 0 1 7.5 7.5Z" />
        </svg>
      </button>
    </>
  );
  const words = allWords.length > 0 && <p className="text-sm break-words text-soft">Trigger words: {allWords.slice(0, 6).join(", ")}</p>;
  const warning = misfit !== null && <p className="text-sm">It doesn’t work with {misfit}.</p>;
  const alias = published !== null && published !== name && <p className="text-sm break-words text-soft">{published}</p>;

  if (grid) {
    return (
      <li title={path} className={`flex flex-col overflow-hidden rounded-tile border bg-card ${used ? "border-cobalt" : "border-line"}`}>
        <Picture lora={lora} className="aspect-[4/3] w-full" />
        <div className="flex flex-1 flex-col gap-0.5 p-2.5">
          <p className="font-medium break-words">{name}</p>
          {alias}
          {label !== name && <p className="text-sm break-all text-soft">In {parentOf(path)}</p>}
          <p className="text-sm text-soft">
            {FAMILY_LABEL[family]}, {fileSize(size)}
          </p>
          {words}
          {warning}
          <div className="mt-auto flex justify-between gap-2 pt-2">{actions}</div>
        </div>
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <Picture lora={lora} className="size-14 shrink-0 rounded-tile" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-medium break-words">{name}</p>
        {alias}
        <p className="text-sm break-all text-soft">
          {kind} for {FAMILY_LABEL[family]}, {fileSize(size)}. {path}
          {copies.length > 0 && ` (and ${plural(copies.length, "identical copy", "identical copies")})`}
        </p>
        {words}
        {warning}
      </div>
      <div className="flex gap-2">{actions}</div>
    </li>
  );
}

const TILES = ["bg-wash bg-size-[48px_48px]", "bg-paper bg-size-[32px_32px]", "bg-clay-wash bg-size-[64px_64px]", "bg-card bg-size-[24px_24px]"];

/** The picture next to the file, or a tile that is always the same for the same LoRA. */
function Picture({ lora: { sha256, preview }, className }: { lora: LocalLora; className: string }) {
  const [broken, setBroken] = useState(false);
  if (preview && !broken) return <img src={`/api/local/loras/${sha256}/preview`} alt="" loading="lazy" className={`${className} object-cover`} onError={() => setBroken(true)} />;
  return <div aria-hidden data-tile className={`motif ${TILES[parseInt(sha256.slice(0, 2), 16) % TILES.length]} ${className}`} />;
}
