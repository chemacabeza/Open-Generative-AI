import { useEffect, useMemo, useRef, useState } from "react";
import { CHARACTER_SORTS, FAMILY_LABEL, LORA_LIMITS, LORA_TILES, type AppliedLora, type CatalogView, type CharacterSort, type Family, type LocalModel, type LocalState, type LoraTiles } from "@/lib/models";
import { automatic, type Person } from "@/lib/automatic";
import type { JobInput } from "@/lib/jobs";
import type { Shelf } from "@/lib/previews";
import { modelsForLora, type Woman, type WomenState } from "@/lib/women";
import type { PreviewLibrary } from "./library/usePreviews";
import { loraProblem } from "./LoraControls";
import { LoraPicture } from "./LoraPicture";
import { charactersOf, filtered, FILTERS, kindOf, sortCharacters, versionFor, versionLabel, VERSION_KIND, type Character, type Choice, type Filter } from "./library/characters";
import { ChooseCover } from "./library/ChooseCover";
import { CoverButton } from "./library/CoverButton";
import { describe, found, type Shown } from "./library/describe";
import { Gallery } from "./library/Gallery";
import { SavedMixes } from "./library/MixTools";
import { PreviewTools } from "./library/PreviewTools";
import { FIELD, plural, useSend } from "./library/shared";
import { AlbumGallery } from "./photos/AlbumGallery";
import { AlbumShelf } from "./photos/AlbumShelf";
import { useStrengths } from "./library/useStrengths";
import { VersionSelect } from "./library/VersionSelect";
import { addWoman, wearLook } from "./useRoute";

const GRID: Record<LoraTiles, string> = {
  small: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 min-[106rem]:grid-cols-7",
  medium: "grid-cols-2 md:grid-cols-3 xl:grid-cols-4 min-[106rem]:grid-cols-5",
  large: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 min-[106rem]:grid-cols-4",
};

interface Props {
  local: LocalState;
  catalog: CatalogView | null;
  pictures: PreviewLibrary;
  /** The checkpoint on the form, which decides what fits. */
  model: LocalModel | undefined;
  /** What the form uses now. Every choice here changes it at once. */
  loras: readonly AppliedLora[];
  /** SHA-256 of the LoRAs in the latest images, newest first. */
  recent: readonly string[];
  inBrowser: boolean;
  onLoras: (loras: AppliedLora[], model: LocalModel) => void;
  onLocal: (state: LocalState) => void;
  onPrompt: (prompt: string) => void;
  onReference: (url: string) => void;
  onDataset: (id: string) => void;
  /** Goes to where folders and saved mixes are. */
  onLibrary: () => void;
  /** The prompt on the form. */
  written: string;
  /** Fills the form in completely. */
  onInput: (input: JobInput) => void;
  /** Starts a picture. Only a press of the button does that. */
  onGenerate: (input: JobInput) => void;
  /** Trigger words that the prompt needs now, and those it doesn't need anymore. */
  onWords: (wanted: string[], gone: string[]) => void;
  onClose: () => void;
}

/** Chooses characters for an image by their photographs. Each has one card, whatever number of LoRA files show her. */
export function LoraPicker({ local, catalog, pictures, model, loras, recent, inBrowser, onLoras, onLocal, onPrompt, onReference, onDataset, onLibrary, written, onInput, onGenerate, onWords, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { send, problem, setProblem } = useSend();
  const { previews, actFor, working } = pictures;
  const act = useMemo(() => actFor(setProblem), [actFor, setProblem]);
  const { favorites, tiles, order, versions, strengths, mixes } = local.loraPrefs;
  const [filter, setFilter] = useState<Filter | "google">("all");
  const [query, setQuery] = useState("");
  const [more, setMore] = useState(false); // on a small screen, the photographs need the room
  const [fitting, setFitting] = useState(true);
  // The switch answers at once. The server hears of it meanwhile.
  const [individual, setIndividual] = useState(local.loraPrefs.individual);
  const [women, setWomen] = useState<readonly Woman[]>([]);
  const [checkpoint, setCheckpoint] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ model: number; sha256: string } | null>(null);
  const [album, setAlbum] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [started] = useState(() => loras.map(({ sha256 }) => sha256));
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => dialog.current?.showModal(), []);

  // The words, the hair and the best strength of each woman are known there.
  useEffect(() => {
    void fetch("/api/women", { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<WomenState>) : null)).then((next) => next && setWomen(next.women), () => undefined);
  }, []);

  const scanned = useRef(false);
  useEffect(() => {
    if (scanned.current || local.found !== null) return;
    scanned.current = true;
    void send<LocalState>("/api/local/scan", "POST").then((next) => next && onLocal(next)); // reads file headers only
  }, [local.found, send, onLocal]);

  const all = useMemo(() => describe(local.loras, catalog, previews), [local.loras, catalog, previews]);
  const grouped = useMemo(() => charactersOf(all), [all]);
  const characters: Character[] = useMemo(() => (individual ? all.map((lora) => ({ key: `lora-${lora.sha256}`, name: lora.person ?? lora.name, model: lora.model, versions: [lora] })) : grouped), [individual, all, grouped]);
  const shownWomen = useMemo(() => {
    const files = new Set(women.flatMap(({ loras }) => loras.map(({ sha256 }) => sha256)));
    return grouped.filter(({ versions }) => versions.some(({ sha256 }) => files.has(sha256))).length;
  }, [women, grouped]);
  const selected = loras.map(({ sha256 }) => sha256);
  const lists = { favorites, recent, selected };
  const here = filter === "google" ? [] : filtered(characters, filter, lists);
  const wanted = here.filter(({ versions }) => versions.some((lora) => found(lora, query)));
  const matching = wanted.filter(({ versions }) => !fitting || !model || versions.some(({ family }) => family === model.family));
  const shown = filter === "recent" ? matching : sortCharacters(matching, order, { previews, family: model?.family, favorites });
  const hidden = wanted.length - matching.length;
  const full = loras.length >= LORA_LIMITS.count;
  const choiceFor = (character: Character): Choice => {
    const inUse = character.versions.find(({ sha256 }) => selected.includes(sha256));
    const choice = versionFor(character, model?.family, individual ? {} : versions, previews);
    return inUse && inUse !== choice.lora ? { lora: inUse, chosen: true, why: "This version is selected now." } : choice;
  };

  const change = async (body: object) => {
    const next = await send<LocalState>("/api/local/loras", "PUT", body);
    if (next) onLocal(next);
  };
  const { strengthFor, remember } = useStrengths(strengths, (body) => void change(body));
  /** The checkpoint on the form, or else an installed one that this LoRA works with. */
  const checkpointFor = (family: Family) => {
    if (model?.family === family) return model;
    const others = local.models.filter((each) => each.available && each.family === family);
    return others.find(({ path }) => path.endsWith("/sd_xl_base_1.0.safetensors")) ?? others[0];
  };
  const usedBy = (lora: Shown) => loras.find(({ sha256 }) => sha256 === lora.sha256);
  const strengthOf = (lora: Shown) => usedBy(lora)?.strength ?? strengthFor(lora);
  const whyNot = (lora: Shown) => {
    if (usedBy(lora)) return null;
    if (!checkpointFor(lora.family)) return `It needs a ${FAMILY_LABEL[lora.family]} checkpoint. Add one in the Model Library.`;
    return model?.family === lora.family && full ? `Up to ${LORA_LIMITS.count} LoRAs work together. Remove one first.` : null;
  };
  /** The other files of the same person. Only one of them is used at a time. */
  const twins = (lora: Shown) => (grouped.find(({ versions }) => versions.includes(lora))?.versions ?? []).filter((each) => each !== lora).map(({ sha256 }) => sha256);
  const entry = (lora: Shown, strength = strengthOf(lora)): AppliedLora => ({ sha256: lora.sha256, name: lora.label, strength, modelId: null, versionId: null, versionName: null });
  const add = (lora: Shown) => {
    const target = checkpointFor(lora.family);
    const others = twins(lora);
    const place = loras.findIndex(({ sha256 }) => others.includes(sha256));
    if (!target || (whyNot(lora) && place < 0)) return;
    const kept = loras.filter((each) => each.sha256 !== lora.sha256 && (target.id === model?.id || loraProblem(each, local.loras, lora.family) === null));
    // Another version takes the place of the one before.
    if (place >= 0) onLoras([...kept.slice(0, place).filter(({ sha256 }) => !others.includes(sha256)), entry(lora, strengthFor(lora)), ...kept.slice(place).filter(({ sha256 }) => !others.includes(sha256))], target);
    else onLoras([...kept, entry(lora)], target);
  };
  const replace = (next: AppliedLora[]) => model && onLoras(next, model);
  const toggle = (lora: Shown) => (usedBy(lora) ? replace(loras.filter(({ sha256 }) => sha256 !== lora.sha256)) : add(lora));
  const setStrength = (lora: Shown, strength: number) => {
    const { sha256 } = lora;
    remember(lora, strength);
    if (loras.some((each) => each.sha256 === sha256)) replace(loras.map((each) => (each.sha256 === sha256 ? { ...each, strength } : each)));
  };
  /** Remembers the version, and exchanges it at once when the character is selected. */
  const choose = (character: Character, sha256: string | null) => {
    void change({ character: character.key, version: sha256 });
    if (!character.versions.some((lora) => usedBy(lora))) return;
    const next = character.versions.find((lora) => lora.sha256 === sha256) ?? versionFor(character, model?.family, {}, previews).lora;
    if (!usedBy(next)) add(next);
  };
  const store = async (name: string) => {
    const next = await send<LocalState>("/api/local/loras/mixes", "POST", { name, loras });
    if (next) onLocal(next);
    setSaved(next ? `Saved as ${name}.` : null);
  };
  /** The prompt gets the words that the selected LoRAs were trained with, and loses those of the removed ones. */
  const chosen = loras.flatMap(({ sha256 }) => all.find((lora) => lora.sha256 === sha256) ?? []);
  const people: Person[] = chosen.flatMap((lora) => {
    const woman = women.find((each) => each.loras.some(({ sha256 }) => sha256 === lora.sha256));
    const known = woman?.loras.find(({ sha256 }) => sha256 === lora.sha256);
    return woman && known ? [{ id: woman.id, name: woman.name, lora: known }] : [];
  });
  const ready = automatic(people, loras, local.models, checkpoint, chosen.filter(({ sha256 }) => !people.some(({ lora }) => lora.sha256 === sha256)).flatMap(({ allWords }) => allWords));
  const wrong = loras.some((each) => loraProblem(each, local.loras, ready?.setup.model.family) !== null);
  /** Somebody from an album whom Women Studio doesn't know yet. Only the user can say that she may be photographed. */
  const newcomer = chosen.find(({ sha256 }) => previews?.shelf?.[sha256] && !people.some(({ lora }) => lora.sha256 === sha256));
  const cannot = loras.length === 0 ? "Select somebody first." : wrong ? "Remove what isn’t compatible first." : !ready && newcomer ? `Add ${newcomer.person} to Women Studio once, and confirm that you may use her LoRA. After that, everything is set by itself.` : !ready ? "Only women can be photographed automatically. Use “Apply to Image” and write a prompt." : null;
  /** The form takes over everything, unless the user has written a prompt there. */
  const finish = () => {
    if (ready && !wrong && !written.trim()) {
      onInput(ready.input);
      return dialog.current?.close();
    }
    const wordsOf = (list: readonly string[]) => [...new Set(all.filter(({ sha256 }) => list.includes(sha256)).flatMap(({ allWords }) => allWords))];
    const now = wordsOf(selected);
    onWords(wordsOf(selected.filter((each) => !started.includes(each))), wordsOf(started.filter((each) => !selected.includes(each))).filter((word) => !now.includes(word)));
    dialog.current?.close();
  };
  const leave = (work: () => void) => {
    dialog.current?.close();
    work();
  };
  const openPage = (id: string) => leave(() => { window.location.hash = `#/photos/${id}`; });
  /** Without a photograph here, the album's page says how to get them. */
  const openAlbum = ({ album, photos }: Shelf) => (photos > 0 ? setAlbum(album) : openPage(album));
  const asked = asking === null ? undefined : all.find(({ sha256 }) => sha256 === asking);
  const openedLora = opened && all.find(({ sha256 }) => sha256 === opened.sha256);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="picker-title"
      onClose={({ target, currentTarget }) => target === currentTarget && onClose()}
      className="m-auto h-[calc(100vh-1.5rem)] max-h-none w-[min(110rem,calc(100vw-1.5rem))] max-w-none flex-col overflow-hidden rounded-xl border border-edge bg-paper text-ink backdrop:bg-shade/55 open:flex"
    >
      <div className="shrink-0 border-b border-line bg-card px-4 py-3 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 id="picker-title" className="font-display text-2xl font-semibold">Choose LoRAs</h2>
            <p className="text-sm break-words text-soft max-sm:hidden">Click a photograph to select her. Everything else is set by itself.</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" className="btn max-sm:hidden" onClick={() => leave(onLibrary)}>Folders and mixes…</button>
            <button type="button" className="btn" title="Fills in the form of Image Generation. You start the image yourself." onClick={finish}>Apply to Image{loras.length > 0 && ` (${loras.length})`}</button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <input type="search" autoFocus aria-label="Search LoRAs by name" className={`${FIELD} max-w-72 flex-1 basis-48 max-sm:max-w-none max-sm:basis-full`} placeholder="Search by name or trigger word" value={query} onChange={({ target }) => setQuery(target.value)} />
          <select aria-label="Show" className="min-h-10 min-w-0 flex-1 rounded-tile border border-edge bg-card px-3 lg:hidden" value={filter} onChange={({ target }) => setFilter(target.value as Filter | "google")}>
            {(Object.keys(FILTERS) as (Filter | "google")[]).map((each) => <option key={each} value={each}>{FILTERS[each]}{each !== "google" && ` (${filtered(characters, each, lists).length})`}</option>)}
          </select>
          <button type="button" className="btn lg:hidden" aria-expanded={more} onClick={() => setMore(!more)}>Options</button>
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1 max-lg:hidden">
            {(Object.keys(FILTERS) as (Filter | "google")[]).map((each) => (
              <button key={each} type="button" aria-pressed={filter === each} className={`btn ${filter === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setFilter(each)}>
                {FILTERS[each]}{each !== "google" && ` (${filtered(characters, each, lists).length})`}
              </button>
            ))}
          </div>
        </div>
        <div className={`mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 ${more ? "" : "max-lg:hidden"}`}>
          {filter !== "google" && (
            <label className="flex items-center gap-2 text-sm">
              <span className="font-semibold">Sort by</span>
              <select className="min-h-10 rounded-tile border border-edge bg-card px-3" disabled={filter === "recent"} value={order} onChange={({ target }) => void change({ order: target.value })}>
                {(Object.keys(CHARACTER_SORTS) as CharacterSort[]).map((each) => <option key={each} value={each}>{CHARACTER_SORTS[each]}</option>)}
              </select>
            </label>
          )}
          {model && filter !== "google" && (
            <label className="flex min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-cobalt" checked={fitting} onChange={({ target }) => setFitting(target.checked)} />
              Only compatible ones
            </label>
          )}
          {filter !== "google" && (
            <label className="flex min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" role="switch" className="size-4 accent-cobalt" checked={individual} onChange={({ target }) => (setIndividual(target.checked), void change({ individual: target.checked }))} />
              Show individual versions
            </label>
          )}
          <div role="group" aria-label="Picture size" className="ml-auto flex">
            {(Object.keys(LORA_TILES) as LoraTiles[]).map((each) => (
              <button key={each} type="button" aria-pressed={tiles === each} className={`btn px-2.5 ${tiles === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => void change({ tiles: each })}>{LORA_TILES[each]}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 max-lg:overflow-y-auto lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="LoRAs to choose from" className="min-w-0 p-4 sm:px-6 lg:overflow-y-auto">
          {problem && <p role="alert" className="mb-4 rounded-tile border border-clay bg-clay-wash px-4 py-3 break-words">{problem}</p>}
          {previews && (
            <details className="mb-3" open={working || undefined}>
              <summary className="w-fit cursor-pointer text-sm font-medium text-cobalt">Update pictures from Civitai</summary>
              <div className="mt-2"><PreviewTools previews={previews} act={act} creator={catalog?.creator ?? ""} loras={all} inBrowser={inBrowser} /></div>
            </details>
          )}
          {filter === "google" ? (
            <AlbumShelf
              loras={all} grid={GRID[tiles]} query={query} selected={selected}
              blocked={(lora) => whyNot(lora)}
              onSelect={(lora) => { const character = grouped.find(({ versions }) => versions.includes(lora)); const next = character ? choiceFor(character).lora : lora; toggle(next); }}
              onPage={openPage}
              onReference={(url) => leave(() => onReference(url))}
              onLook={() => dialog.current?.close()}
            />
          ) : (
          <>
          <p role="status" className="text-sm text-soft">
            {local.checking > 0 ? `Reading ${plural(local.checking, "file")}. This happens once per file.` : `${plural(shown.length, individual ? "version" : "character")} shown. ${plural(grouped.length, "unique character")} from ${plural(all.length, "LoRA file")}`}
            {shownWomen > 0 && `. ${plural(shownWomen, "woman", "women")} and ${plural(grouped.length - shownWomen, "other")}`}
            {hidden > 0 && `. ${hidden} more for other models ${hidden === 1 ? "is" : "are"} hidden`}
          </p>
          {shown.length === 0 && local.checking === 0 && (
            <p className="mt-3">
              {all.length === 0 ? "No LoRAs were found. Choose their folder under “Folders and mixes”." : here.length === 0 ? ({ favorites: "No favorites yet. Press the heart on a card to keep it here.", recent: "Characters appear here after you make an image with them.", selected: "Nobody is selected yet. Click a photograph under All Characters." } as Record<string, string>)[filter] ?? "There is nothing here yet." : "Nobody matches. Change the search or the filters."}
            </p>
          )}
          <ul aria-label="Characters" className={`mt-2 -mx-2 grid ${GRID[tiles]}`}>
            {shown.map((character) => {
              const choice = choiceFor(character);
              const { lora } = choice;
              const mine = character.versions.map(({ sha256 }) => sha256);
              const own = Boolean(previews && mine.some((each) => previews.covers[each]));
              const files = character.versions.length > 1 ? character.name : lora.label; // tells people of the same name apart
              const target = checkpointFor(lora.family);
              const shelf = character.versions.map(({ sha256 }) => previews?.shelf?.[sha256]).find((each) => each) ?? null;
              return (
                <Card
                  key={character.key}
                  character={character} choice={choice} label={files} single={individual}
                  automatic={versionFor(character, model?.family, {}, previews)}
                  place={loras.findIndex(({ sha256 }) => sha256 === lora.sha256) + 1}
                  family={model?.family}
                  shelf={shelf}
                  blocked={whyNot(lora)}
                  switchTo={target?.id === model?.id ? null : (target?.name ?? null)}
                  strength={strengthOf(lora)}
                  favorite={mine.some((each) => favorites.includes(each))}
                  onVersion={(sha256) => choose(character, sha256)}
                  onToggle={() => toggle(lora)}
                  onStrength={(strength) => setStrength(lora, strength)}
                  onFavorite={(on) => void change({ favorite: mine, on })}
                  onGallery={() => setOpened({ model: lora.model!.id, sha256: lora.sha256 })}
                  onAlbum={() => shelf && openAlbum(shelf)}
                  cover={
                    previews && (
                      <span className="flex flex-wrap gap-x-3">
                        {lora.model?.images ? (
                          <button type="button" className={LINK} aria-label={`Change Cover of ${files}`} onClick={() => setOpened({ model: lora.model!.id, sha256: lora.sha256 })}>Change Cover</button>
                        ) : shelf?.photos ? (
                          <button type="button" className={LINK} aria-label={`Change Cover of ${character.name}`} onClick={() => openAlbum(shelf)}>Change Cover</button>
                        ) : (
                          <CoverButton sha256={lora.sha256} act={act} className={LINK} label={`${own || lora.preview ? "Change" : "Add"} cover image of ${files}`} onDone={(said) => said && setProblem((now) => now ?? said)}>
                            {own || lora.preview ? "Change cover" : "Add cover image"}
                          </CoverButton>
                        )}
                        {(own || lora.model?.changed) && (
                          <button type="button" className={LINK} aria-label={`Restore original cover of ${files}`} onClick={() => void act("restore-cover", { lora: lora.sha256, model: lora.model?.id ?? null })}>Restore original</button>
                        )}
                      </span>
                    )
                  }
                  more={previews && !shelf && ((!lora.model || (lora.kin && lora.kin !== "training")) && previews.models.length > 0 && <button type="button" className={LINK} aria-label={`Say whom ${files} shows`} onClick={() => setAsking(lora.sha256)}>{lora.model ? "Someone else?" : "Whom does it show?"}</button>)}
                />
              );
            })}
          </ul>
          </>
          )}
        </section>

        <aside aria-label="Selected LoRAs" className="min-w-0 border-line bg-card p-4 max-lg:border-t lg:overflow-y-auto lg:border-l">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-display text-lg font-semibold">Selected</h3>
            <span className="text-sm text-soft">{loras.length} of {LORA_LIMITS.count}</span>
          </div>
          {loras.length === 0 ? (
            <p className="mt-1 text-sm text-soft">Nobody yet. Click a photograph. Up to {LORA_LIMITS.count} compatible ones work together, and you start the image yourself.</p>
          ) : (
            <>
              <ul className="mt-2 grid grid-cols-1 gap-3">
                {loras.map((each) => {
                  const lora = all.find(({ sha256 }) => sha256 === each.sha256);
                  const character = lora && grouped.find(({ versions }) => versions.includes(lora));
                  return <Selected key={each.sha256} applied={each} lora={lora} character={character} problem={loraProblem(each, local.loras, model?.family)} onVersion={(sha256) => character && choose(character, sha256)} onStrength={(strength) => (lora ? setStrength(lora, strength) : undefined)} onRemove={() => replace(loras.filter(({ sha256 }) => sha256 !== each.sha256))} />;
                })}
              </ul>
              <button type="button" className={`${LINK} mt-2`} onClick={() => replace([])}>Clear All</button>
              {ready && (
                <details className="mt-1 text-sm">
                  <summary className="flex min-h-8 w-fit cursor-pointer items-center font-medium text-soft">Automatic settings</summary>
                  <div className="grid gap-1.5 text-soft">
                    <label>Checkpoint
                      <select className={`${FIELD} mt-0.5`} value={checkpoint ?? ""} onChange={({ target }) => setCheckpoint(target.value || null)}>
                        <option value="">Automatic — {modelsForLora(local.models, ready.setup.lora)[0].name}</option>
                        {ready.setup.models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                      </select>
                    </label>
                    <p>{ready.setup.size.join(" × ")} pixels, {ready.setup.settings.steps} steps, guidance {ready.setup.settings.guidance}, sampler {ready.setup.settings.sampler}</p>
                    <p className="break-words">Prompt: {ready.setup.prompt}</p>
                    {ready.setup.settings.negativePrompt && <p className="break-words">Avoids: {ready.setup.settings.negativePrompt}</p>}
                  </div>
                </details>
              )}
              <form className="mt-3 border-t border-line pt-3" onSubmit={(event) => {
                event.preventDefault();
                const name = String(new FormData(event.currentTarget).get("name")).replace(/\s+/g, " ").trim();
                if (name) void store(name);
              }}>
                <label className="text-sm font-semibold">Name of this combination<input name="name" required maxLength={80} className={`${FIELD} mt-1 font-normal`} placeholder={loras.map(({ sha256, name }) => all.find((lora) => lora.sha256 === sha256)?.person ?? name).join(" and ").slice(0, 80)} /></label>
                <button type="submit" className="btn mt-2 w-full">Save Combination</button>
                <p role="status" className="mt-1 text-sm empty:hidden">{saved}</p>
              </form>
            </>
          )}
          <SavedMixes
            mixes={mixes} busy={false} title="Load Combination"
            onLoad={(mix) => {
              const family = all.find(({ sha256 }) => sha256 === mix.loras[0].sha256)?.family;
              const target = family ? checkpointFor(family) : model;
              if (target) onLoras(mix.loras, target);
            }}
            onDelete={({ id }) => void send<LocalState>("/api/local/loras/mixes", "DELETE", { id }).then((next) => next && onLocal(next))}
            onRename={async ({ id }, name) => { const next = await send<LocalState>("/api/local/loras/mixes", "PUT", { id, name }); if (next) onLocal(next); return next !== null; }}
          />
        </aside>
      </div>

      {/* In reach on every screen, wherever the cards are scrolled to. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-card px-4 py-3 sm:px-6">
        {chosen.length > 0 && (
          <span aria-hidden className="flex shrink-0 -space-x-3 max-sm:hidden">
            {chosen.map((lora) => <LoraPicture key={lora.sha256} lora={lora} className="size-12 rounded-full border-2 border-card" />)}
          </span>
        )}
        <div className="min-w-0 flex-1 text-sm">
          {chosen.length > 0 && <p className="truncate font-semibold">{chosen.map((lora) => grouped.find(({ versions }) => versions.includes(lora))?.name ?? lora.name).join(", ")}</p>}
          <p id="picker-why" className="text-soft">{cannot ?? ready?.note ?? "Made on this computer, with everything set by itself."}</p>
        </div>
        {newcomer && <button type="button" className="btn min-h-13 rounded-xl max-sm:w-full" onClick={() => leave(() => addWoman(newcomer.sha256))}>Add {newcomer.person} to Women Studio</button>}
        <button type="button" className="btn btn-main min-h-13 rounded-xl px-8 text-lg max-sm:w-full" disabled={cannot !== null} aria-describedby="picker-why" onClick={() => ready && leave(() => onGenerate(ready.input))}>Generate Image</button>
      </div>

      {asked && previews && <ChooseCover key={asked.sha256} lora={asked} previews={previews} act={act} onClose={() => setAsking(null)} />}
      {album && <AlbumGallery key={album} album={album} onPage={openPage} onReference={(url) => leave(() => onReference(url))} onLook={() => dialog.current?.close()} onClose={() => setAlbum(null)} />}
      {opened && (
        <Gallery
          key={opened.model}
          model={opened.model}
          lora={opened.sha256}
          working={working}
          act={act}
          inBrowser={inBrowser}
          use={{
            run: () => openedLora && !usedBy(openedLora) && add(openedLora),
            blocked: openedLora ? whyNot(openedLora) : "This LoRA isn’t on this computer anymore.",
            switchTo: openedLora && checkpointFor(openedLora.family)?.id !== model?.id ? (checkpointFor(openedLora.family)?.name ?? null) : null,
          }}
          onLook={(person, image) => leave(() => wearLook(person, image))}
          onPrompt={(prompt) => leave(() => onPrompt(prompt))}
          onReference={(url) => leave(() => onReference(url))}
          onDataset={(id) => leave(() => onDataset(id))}
          onClose={() => setOpened(null)}
        />
      )}
    </dialog>
  );
}

const LINK = "min-h-8 text-sm font-medium text-cobalt underline underline-offset-4";

const Heart = ({ on }: { on: boolean }) => (
  <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M12 20 4.5 12.5A5.3 5.3 0 0 1 12 5a5.3 5.3 0 0 1 7.5 7.5Z" />
  </svg>
);

interface CardProps {
  character: Character;
  choice: Choice;
  /** What the automatic choice would be. */
  automatic: Choice;
  /** The character's name, or the file's where there is only one. */
  label: string;
  /** Every file has a card of its own now. */
  single: boolean;
  /** Its place among the selected ones, from 1, or 0. */
  place: number;
  /** The checkpoint's, if there is one. */
  family: Family | undefined;
  blocked: string | null;
  /** The checkpoint that selecting it chooses. */
  switchTo: string | null;
  /** Her Google Photos album. */
  shelf: Shelf | null;
  strength: number;
  favorite: boolean;
  cover: React.ReactNode;
  /** What few people need. */
  more: React.ReactNode;
  onVersion: (sha256: string | null) => void;
  onToggle: () => void;
  onStrength: (strength: number) => void;
  onFavorite: (on: boolean) => void;
  onGallery: () => void;
  onAlbum: () => void;
}

function Card({ character, choice, automatic, label, single, place, family, blocked, switchTo, strength, favorite, cover, more, onVersion, onToggle, onStrength, onFavorite, onGallery, shelf, onAlbum }: CardProps) {
  const { lora } = choice;
  const { versions, model } = character;
  const selected = place > 0;
  const fits = family === undefined ? null : family === lora.family;
  const [low, high] = LORA_LIMITS.strength;
  const pictures = model?.unique ?? 0;
  const trained = versions.some((each) => kindOf(each) === "trained");
  return (
    // Cards out of sight aren't drawn, so hundreds of them stay fast.
    <li aria-label={label} className="p-2 [contain-intrinsic-size:auto_36rem] [content-visibility:auto]">
      <div className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border bg-card shadow-sm transition duration-200 hover:shadow-lg motion-safe:hover:-translate-y-0.5 ${selected ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
        <button type="button" aria-pressed={selected} aria-label={`Select ${label} by its picture`} disabled={blocked !== null} title={blocked ?? undefined} className="relative block overflow-hidden outline-offset-[-3px]! disabled:cursor-not-allowed" onClick={onToggle}>
          <LoraPicture lora={lora} note className={`aspect-[3/4] w-full transition duration-300 motion-safe:group-hover:scale-[1.03] ${blocked ? "opacity-50" : ""}`} />
          {selected && <span aria-hidden className="absolute top-2 left-2 flex size-9 items-center justify-center rounded-full bg-cobalt font-semibold text-on-cobalt shadow">{place}</span>}
          <span className="absolute inset-x-2 bottom-2 flex flex-wrap justify-end gap-1 text-xs font-medium text-white *:rounded-full *:bg-shade/75 *:px-2 *:py-0.5">
            {model && <span>Civitai</span>}
            {trained && <span>Locally trained</span>}
            {shelf && <span>Google Photos</span>}
            {!model && !shelf && <span>On this computer</span>}
            {pictures + (shelf?.photos ?? 0) > 0 && <span>{plural(pictures + (shelf?.photos ?? 0), "photo")}</span>}
          </span>
        </button>
        <button type="button" aria-pressed={favorite} aria-label={`Favorite ${label}`} className={`absolute top-2 right-2 flex size-9 items-center justify-center rounded-full bg-card/90 shadow ${favorite ? "text-clay" : "text-soft hover:text-clay"}`} onClick={() => onFavorite(!favorite)}><Heart on={favorite} /></button>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <p className="font-display text-xl leading-tight font-semibold break-words">{single ? lora.label : character.name}</p>
          {fits !== null && <p className={`text-sm font-medium ${fits ? "text-cobalt-deep" : "text-clay"}`}>{fits ? "Compatible" : "Made for another kind of model"}</p>}
          {!selected && switchTo && <p className="text-sm break-words text-soft">Selecting it chooses {switchTo}.</p>}
          {blocked && <p className="text-sm text-clay">{blocked}</p>}
          <div className="mt-auto grid grid-cols-1 gap-2 pt-2">
            <label className="flex items-center gap-2 text-sm">
              <span className="text-soft max-sm:sr-only">Strength</span>
              <input type="range" className="w-full min-w-0 flex-1 accent-cobalt" aria-label={`${label} strength`} min={low} max={high} step={LORA_LIMITS.step} value={strength} onChange={({ target }) => onStrength(Number(target.value))} />
              <output className="w-9 text-right tabular-nums">{strength.toFixed(2)}</output>
            </label>
            <button type="button" aria-pressed={selected} className={`btn rounded-xl ${selected ? "border-cobalt text-cobalt" : "btn-main"}`} disabled={blocked !== null} aria-label={`${selected ? "Remove Character" : "Select Character"} ${label}`} onClick={onToggle}>{selected ? "Remove Character" : "Select Character"}</button>
            {pictures > 0 && <button type="button" className="btn rounded-xl" aria-label={`Preview Gallery of ${label}`} onClick={onGallery}>Preview Gallery</button>}
            {shelf && (pictures > 0 ? (
              <button type="button" className={`${LINK} text-left`} aria-label={`Google Photos of ${label}`} onClick={onAlbum}>Google Photos{shelf.photos > 0 && ` (${shelf.photos})`}</button>
            ) : (
              <button type="button" className="btn rounded-xl" aria-label={`Preview Gallery of ${label}`} onClick={onAlbum}>{shelf.photos > 0 ? "Preview Gallery" : "Import photographs"}</button>
            ))}
            {cover}
            <details className="text-sm">
              <summary className="flex min-h-8 w-fit cursor-pointer items-center font-medium text-soft">Advanced Settings</summary>
              <div className="grid grid-cols-1 gap-1.5 pt-1">
                {!single && <VersionSelect label={label} character={character} value={choice.chosen ? lora.sha256 : ""} automatic={automatic.lora} family={family} onVersion={onVersion} />}
                {!single && <p className="text-soft">{choice.why}</p>}
                <p className="text-soft">{[plural(versions.length, "LoRA version"), lora.version && `Version ${lora.version}`, lora.baseModel ?? FAMILY_LABEL[lora.family]].filter(Boolean).join(" · ")}</p>
                {lora.advised !== null && <p className="text-soft">Recommended strength {lora.advised.toFixed(2)}</p>}
                <p className="break-all text-soft">File: {lora.name}</p>
                {more}
              </div>
            </details>
          </div>
        </div>
      </div>
    </li>
  );
}

/** Someone who is selected, on the right. */
function Selected({ applied, lora, character, problem, onVersion, onStrength, onRemove }: { applied: AppliedLora; lora: Shown | undefined; character: Character | undefined; problem: string | null; onVersion: (sha256: string) => void; onStrength: (strength: number) => void; onRemove: () => void }) {
  const [changing, setChanging] = useState(false);
  const [low, high] = LORA_LIMITS.strength;
  const name = character?.name ?? applied.name;
  return (
    <li aria-label={name} className="flex gap-3 rounded-xl border border-line bg-paper p-3 text-sm">
      <LoraPicture lora={lora ?? { sha256: applied.sha256, preview: false }} className="h-24 w-18 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        <p className="font-display text-lg leading-tight font-semibold break-words">{name}</p>
        <p className="break-words text-soft" title={applied.name}>{lora ? VERSION_KIND[kindOf(lora)] : applied.name}</p>
        <p className={problem ? "font-medium text-clay" : "text-cobalt-deep"}>{problem ?? "Compatible"}</p>
        <label className="mt-1 flex items-center gap-2">
          <input type="range" className="min-w-0 flex-1 accent-cobalt" aria-label={`Strength of ${applied.name}`} min={low} max={high} step={LORA_LIMITS.step} value={applied.strength} disabled={!lora} onChange={({ target }) => onStrength(Number(target.value))} />
          <output className="w-9 text-right tabular-nums">{applied.strength.toFixed(2)}</output>
        </label>
        {lora?.advised != null && <p className="text-soft">Recommended {lora.advised.toFixed(2)}{lora.advised !== applied.strength && <button type="button" className={`${LINK} ml-2`} onClick={() => onStrength(lora.advised!)}>Use it</button>}</p>}
        <div className="flex flex-wrap gap-x-3">
          <button type="button" className={LINK} aria-label={`Remove ${name}`} onClick={onRemove}>Remove</button>
          {character && character.versions.length > 1 && <button type="button" className={LINK} aria-expanded={changing} aria-label={`Change version of ${name}`} onClick={() => setChanging(!changing)}>Change version</button>}
        </div>
        {changing && character && (
          <ul aria-label={`Versions of ${name}`} className="mt-1 grid gap-1">
            {character.versions.map((each) => <li key={each.sha256}><button type="button" aria-pressed={each === lora} className={`btn h-auto w-full rounded-lg px-2 py-1.5 text-left text-sm ${each === lora ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => (onVersion(each.sha256), setChanging(false))}>{versionLabel(each)}</button></li>)}
          </ul>
        )}
      </div>
    </li>
  );
}
