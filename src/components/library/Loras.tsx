import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyFormats, sortLoras } from "@/lib/loraList";
import { FAMILY_LABEL, LORA_LIMITS, LORA_SORTS, LORA_TILES, type AppliedLora, type Family, type LocalLora, type LoraTiles } from "@/lib/models";
import { LoraList, loraProblem } from "../LoraControls";
import { ChooseCover } from "./ChooseCover";
import { Gallery } from "./Gallery";
import { openInMixer, wearLook } from "../useRoute";
import { charactersOf, filtered, FILTERS, versionFor, type Character, type Filter } from "./characters";
import { AlbumGallery } from "../photos/AlbumGallery";
import { AlbumShelf } from "../photos/AlbumShelf";
import { useStrengths } from "./useStrengths";
import { VersionSelect } from "./VersionSelect";
import { describe, found, type Shown } from "./describe";
import { LoraCard } from "./LoraCard";
import { CopyMix, SavedMixes } from "./MixTools";
import type { ViewProps } from "./ModelLibrary";
import { PreviewTools } from "./PreviewTools";
import { FIELD, PageLink, PathForm, plural } from "./shared";

const GRID: Record<LoraTiles, string> = {
  small: "grid-cols-[repeat(auto-fill,minmax(min(100%,10.5rem),1fr))] gap-3",
  medium: "grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4",
  large: "grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-5",
};
const LINK = "font-medium text-cobalt underline underline-offset-4";
const inFolder = (folder: string, { path, copies }: LocalLora) => [path, ...copies].some((each) => each.startsWith(`${folder}/`));

export function Loras({ local, model, loras, catalog, mix: edited, onMix, onApplyLoras, change, send, busy, close, setProblem, footer, inBrowser, onShowImage, onPrompt, onReference, onDataset, pictures }: ViewProps) {
  const { view, tiles, sort, favorites, mixes, versions, strengths } = local.loraPrefs;
  const { previews, actFor, working } = pictures;
  const act = useMemo(() => actFor(setProblem), [actFor, setProblem]);
  const [individual, setIndividual] = useState(local.loraPrefs.individual);
  const [album, setAlbum] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ model: number; sha256: string | null } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<Family | "">("");
  const [folder, setFolder] = useState("");
  const [filter, setFilter] = useState<Exclude<Filter, "recent"> | "google">("all");
  const onlyFavorites = filter === "favorites";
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

  const all = useMemo(() => describe(local.loras, catalog, previews), [local.loras, catalog, previews]);
  const matching = all.filter((lora) => found(lora, query) && (!family || lora.family === family) && (!folder || inFolder(folder, lora)));
  const grouped = useMemo(() => charactersOf(all), [all]);
  const mixNow = (edited ?? loras).map(({ sha256 }) => sha256);
  const lists = { favorites, recent: [], selected: mixNow };
  // One card per character, and one per file only when that is asked for.
  const cards: Character[] = individual ? all.map((lora) => ({ key: `lora-${lora.sha256}`, name: lora.name, model: lora.model, versions: [lora] })) : grouped;
  const inFilter = filter === "google" ? [] : filtered(cards, filter, lists).filter((character) => character.versions.some((lora) => matching.includes(lora)));
  const versionOf = (character: Character) => character.versions.find(({ sha256 }) => mixNow.includes(sha256)) ?? versionFor(character, model?.family, individual ? {} : versions, previews).lora;
  // A folder or a family that was asked for shows the version that is in it.
  const visible = new Map(inFilter.map((character) => [versionOf(character), character] as const).map(([lora, character]) => [matching.includes(lora) || mixNow.includes(lora.sha256) ? lora : character.versions.find((each) => matching.includes(each))!, character]));
  const shown = sortLoras([...visible.keys()], sort, local.folders);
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

  const strengthOf = (lora: Shown) => mix.find(({ sha256 }) => sha256 === lora.sha256)?.strength ?? strengthFor(lora);
  const entry = (lora: Shown): AppliedLora => ({ sha256: lora.sha256, name: lora.label, strength: strengthOf(lora), modelId: null, versionId: null, versionName: null });
  const { strengthFor, remember } = useStrengths(strengths, (body) => void change("/api/local/loras", "PUT", body));
  const setStrength = (lora: Shown, strength: number) => {
    const { sha256 } = lora;
    remember(lora, strength);
    if (mix.some((each) => each.sha256 === sha256)) onMix(mix.map((each) => (each.sha256 === sha256 ? { ...each, strength } : each)));
  };
  const toggle = (lora: Shown) =>
    onMix(mix.some(({ sha256 }) => sha256 === lora.sha256) ? mix.filter(({ sha256 }) => sha256 !== lora.sha256) : exchange(lora));
  /** The mix with this LoRA, in the place of another version of the same person if there is one. */
  const exchange = (lora: Shown) => {
    const others = (grouped.find(({ versions }) => versions.includes(lora))?.versions ?? []).filter((each) => each !== lora).map(({ sha256 }) => sha256);
    const at = mix.findIndex(({ sha256 }) => others.includes(sha256));
    return at < 0 ? [...mix, entry(lora)] : mix.flatMap((each, index) => (index === at ? [entry(lora)] : others.includes(each.sha256) ? [] : [each]));
  };
  const choose = (character: Character, sha256: string | null) => {
    void change("/api/local/loras", "PUT", { character: character.key, version: sha256 });
    if (!character.versions.some((lora) => mixNow.includes(lora.sha256))) return;
    const next = character.versions.find((lora) => lora.sha256 === sha256) ?? versionFor(character, model?.family, {}, previews).lora;
    if (!mixNow.includes(next.sha256)) onMix(exchange(next));
  };
  /** The server looks at every file again first. Making the image is left to the user. */
  const apply = async (mix: readonly AppliedLora[], target = model, show?: () => void) => {
    if (!target) return;
    const answer = await send<{ loras: AppliedLora[] }>("/api/local/loras", "POST", { model: target.id, loras: mix.filter(({ enabled }) => enabled !== false) });
    if (!answer) return void document.getElementById("library-body")?.scrollTo({ top: 0 });
    onApplyLoras(mix.map((lora) => (lora.enabled === false ? lora : (answer.loras.find(({ sha256 }) => sha256 === lora.sha256) ?? lora))), target);
    close();
    show?.();
  };
  /** The chosen checkpoint, or else an installed one that this LoRA works with. */
  const checkpointFor = ({ family }: Shown) => {
    if (model?.family === family) return model;
    const others = local.models.filter((each) => each.available && each.family === family);
    return others.find(({ path }) => path.endsWith("/sd_xl_base_1.0.safetensors")) ?? others[0];
  };
  const beside = (lora: Shown) => mix.filter((each) => each.sha256 !== lora.sha256 && !(lora.model && all.find(({ sha256 }) => sha256 === each.sha256)?.model?.id === lora.model.id) && loraProblem(each, local.loras, lora.family) === null);
  /** Puts one LoRA on the image form at once, next to those that work with it. */
  const applyOne = (lora: Shown) => void apply([...beside(lora), entry(lora)], checkpointFor(lora), onShowImage);
  const whyNot = (lora: Shown | undefined) =>
    !lora
      ? "This LoRA isn’t on this computer. Download it from its Civitai page first."
      : !checkpointFor(lora)
        ? `It needs a ${FAMILY_LABEL[lora.family]} checkpoint. Add one under Installed.`
        : beside(lora).length >= LORA_LIMITS.count
          ? `The mix is full. Up to ${LORA_LIMITS.count} LoRAs work together.`
          : null;
  const switchTo = (lora: Shown | undefined) => {
    const target = lora && checkpointFor(lora);
    return target && target.id !== model?.id ? target.name : null;
  };
  const openPage = (id: string) => {
    close();
    window.location.hash = `#/photos/${id}`;
  };
  const galleryLora = opened ? all.find(({ sha256, model }) => sha256 === opened.sha256 || (opened.sha256 === null && model?.id === opened.model)) : undefined;
  const asked = asking === null ? undefined : all.find(({ sha256 }) => sha256 === asking);
  const absent = (previews?.models ?? []).filter(({ id, images }) => images > 0 && !all.some((lora) => lora.model?.id === id && !lora.kin));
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
      {previews && <PreviewTools previews={previews} act={act} creator={catalog?.creator ?? ""} loras={all} inBrowser={inBrowser} />}
      {album && <AlbumGallery key={album} album={album} onPage={openPage} onReference={(url) => (close(), onReference(url))} onLook={close} onClose={() => setAlbum(null)} />}
      {opened && (
        <Gallery
          key={opened.model}
          model={opened.model}
          lora={galleryLora?.sha256 ?? null}
          working={working}
          act={act}
          inBrowser={inBrowser}
          use={{ run: () => galleryLora && applyOne(galleryLora), blocked: whyNot(galleryLora), switchTo: switchTo(galleryLora) }}
          onLook={(person, image) => (close(), wearLook(person, image))}
          onPrompt={(prompt) => (close(), onPrompt(prompt))}
          onReference={(url) => (close(), onReference(url))}
          onDataset={(id) => (close(), onDataset(id))}
          onClose={() => setOpened(null)}
        />
      )}
      {asked && previews && <ChooseCover key={asked.sha256} lora={asked} previews={previews} act={act} onClose={() => setAsking(null)} />}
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
        {view === "grid" && (
          <fieldset className="flex">
            <legend className="sr-only">Picture size</legend>
            {(Object.keys(LORA_TILES) as LoraTiles[]).map((each) => (
              <button key={each} type="button" aria-pressed={tiles === each} className={`btn px-2.5 ${tiles === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => void change("/api/local/loras", "PUT", { tiles: each })}>{LORA_TILES[each]}</button>
            ))}
          </fieldset>
        )}
        <button type="button" aria-keyshortcuts="F5" className="btn" disabled={busy} onClick={refresh}>
          Refresh
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-x-6 gap-y-1 text-sm">
        <details>
          <summary className="w-fit cursor-pointer text-cobalt">Type a folder’s path</summary>
          <PathForm label="LoRA folder" hint="/full/path/to/LoRAs" action="Add folder" busy={busy} onSubmit={(path) => void addFolder("/api/local/folders", path)} />
        </details>
        <p className="text-soft">
          Shortcuts: <kbd>Ctrl+K</kbd> search, <kbd>F5</kbd> refresh, <kbd>Ctrl+S</kbd> save the mix. Changes in the folders show up by themselves.
        </p>
      </div>
      {missing.map(({ path }) => (
        <p key={path} className="mt-3 rounded-tile border border-line bg-paper px-3 py-2 text-sm break-words">
          {path} isn’t available. If it’s on a drive, connect the drive and its LoRAs come back by themselves. Your favorites and mixes are kept.
        </p>
      ))}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {(["all", "civitai", "google", "trained", "favorites", "selected"] as const).map((each) => (
            <button key={each} type="button" aria-pressed={filter === each} className={`btn ${filter === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setFilter(each)}>{each === "all" ? "All LoRAs" : FILTERS[each]}{each !== "google" && ` (${filtered(cards, each, lists).length})`}</button>
          ))}
        </div>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input type="checkbox" role="switch" className="size-4 accent-cobalt" checked={individual} onChange={({ target }) => (setIndividual(target.checked), void change("/api/local/loras", "PUT", { individual: target.checked }))} />
          Show individual versions
        </label>
      </div>

      <div className="mt-4 grid gap-6 md:grid-cols-[minmax(0,1fr)_17rem]">
        <section aria-label="LoRAs on this computer" className="min-w-0">
          {filter === "google" ? (
            <AlbumShelf loras={all} grid={GRID[tiles]} query={query} selected={mixNow} blocked={(lora) => (mix.length >= LORA_LIMITS.count ? `The mix is full. Up to ${LORA_LIMITS.count} LoRAs work together.` : whyNot(lora))}
              onSelect={(lora) => { const character = grouped.find(({ versions }) => versions.includes(lora)); toggle(character ? versionOf(character) : lora); }}
              onPage={openPage} onReference={(url) => (close(), onReference(url))} onLook={close} />
          ) : (
          <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
            <p role="status" className="text-soft">
              {local.checking > 0 ? `Reading ${plural(local.checking, "file")}. This happens once per file.` : individual || grouped.length === all.length ? `${shown.length === all.length ? "" : `${shown.length} of `}${plural(all.length, "LoRA")}` : `${plural(shown.length, "card")}. ${plural(grouped.length, "unique character")} from ${plural(all.length, "LoRA file")}`}
            </p>
          </div>
          {onlyFavorites && lostFavorites > 0 && <p className="mt-1 text-sm">{plural(lostFavorites, "favorite isn’t", "favorites aren’t")} on this computer right now.</p>}
          {shown.length === 0 && local.checking === 0 && <p className="mt-2">{all.length === 0 ? "No LoRAs were found. Choose the folder that has them." : "No LoRA matches. Change the search or the filters."}</p>}
          <ul ref={list} tabIndex={-1} aria-label="Local LoRAs" onFocus={() => (focused.current = true)} onBlur={() => (focused.current = false)} className={view === "grid" ? `mt-2 grid ${GRID[tiles]}` : "mt-2 divide-y divide-line border-y border-line empty:hidden"}>
            {shown.map((lora) => {
              const character = visible.get(lora)!;
              const mine = character.versions.map(({ sha256 }) => sha256);
              const many = mine.length > 1;
              return (
              <LoraCard
                key={character.key}
                lora={many ? { ...lora, label: character.name } : lora}
                versions={many ? { count: mine.length, choice: <VersionSelect label={character.name} character={character} value={versions[character.key] ?? ""} automatic={versionFor(character, model?.family, {}, previews).lora} family={model?.family} onVersion={(sha256) => choose(character, sha256)} /> } : undefined}
                grid={view === "grid"}
                compact={view === "grid" && tiles === "small"}
                used={mix.some(({ sha256 }) => sha256 === lora.sha256)}
                full={mix.length >= LORA_LIMITS.count}
                fits={model ? { name: model.name, works: model.family === lora.family } : null}
                blocked={whyNot(lora)}
                switchTo={switchTo(lora)}
                strength={strengthOf(lora)}
                busy={busy}
                onStrength={(strength) => setStrength(lora, strength)}
                onUse={() => applyOne(lora)}
                onPerson={() => setAsking(lora.sha256)}
                onRestore={() => void act("restore-cover", { lora: lora.sha256, model: lora.model?.id ?? null })}
                onGallery={() => (lora.model?.images ? setOpened({ model: lora.model.id, sha256: lora.sha256 }) : setAlbum(previews?.shelf?.[lora.sha256]?.album ?? null))}
                favorite={mine.some((each) => favorites.includes(each))}
                onToggle={() => toggle(lora)}
                onFavorite={(on) => void change("/api/local/loras", "PUT", { favorite: mine, on })}
              />
              );
            })}
          </ul>
          {absent.length > 0 && (
            <section aria-label="Published, but not here" className="mt-6">
              <h3 className="font-display text-lg font-semibold">On Civitai, but not on this computer</h3>
              <ul className="mt-2 divide-y divide-line border-y border-line">
                {absent.map((each) => (
                  <li key={each.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <span className="font-medium">{each.name}</span>
                    <span className="flex items-center gap-4 text-sm">
                      <button type="button" className={LINK} aria-label={`View gallery of ${each.name}`} onClick={() => setOpened({ model: each.id, sha256: null })}>View gallery ({each.here})</button>
                      <PageLink href={each.url}>Civitai page</PageLink>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          </>
          )}
        </section>

        <aside aria-label="Mix" className="-m-1 min-w-0 self-start p-1 md:sticky md:top-0 md:max-h-[calc(100vh-17rem)] md:overflow-y-auto">
          <h3 className="font-display text-lg font-semibold">Mix</h3>
          {mix.length === 0 ? <p className="mt-1 text-sm text-soft">Add up to {LORA_LIMITS.count} LoRAs and set how strong each one is.</p> : <LoraList loras={mix} known={local.loras} catalog={catalog} family={model?.family} onChange={onMix} />}
          {problems.length > 0 && (
            <button type="button" className={`${LINK} mt-2 text-sm`} onClick={() => onMix(mix.filter((lora) => !problems.includes(lora)))}>
              Remove {plural(problems.length, "LoRA")} that can’t be used
            </button>
          )}
          {mix.length > 0 && <button type="button" className="btn mt-3 w-full" onClick={() => (close(), openInMixer({ loras: mix.map(({ sha256, strength }) => ({ sha256, strength })) }))}>Open in LoRA Mixer</button>}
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
            <button type="button" className="btn btn-main" aria-describedby="mix-note" disabled={busy || blocked !== null} onClick={() => void apply(mix)}>
              Apply to image
            </button>
          </div>,
          footer,
        )}
    </>
  );
}
