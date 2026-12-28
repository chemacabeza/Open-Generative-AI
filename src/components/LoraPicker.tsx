import { useEffect, useMemo, useRef, useState } from "react";
import { FAMILY_LABEL, LORA_LIMITS, LORA_TILES, type AppliedLora, type CatalogView, type Family, type LocalModel, type LocalState, type LoraTiles } from "@/lib/models";
import type { PreviewLibrary } from "./library/usePreviews";
import { LoraList, loraProblem } from "./LoraControls";
import { LoraPicture } from "./LoraPicture";
import { ChooseCover } from "./library/ChooseCover";
import { CoverButton } from "./library/CoverButton";
import { describe, found, parentOf, type Shown } from "./library/describe";
import { Gallery } from "./library/Gallery";
import { PreviewTools } from "./library/PreviewTools";
import { FIELD, plural, useSend } from "./library/shared";
import { sortLoras } from "@/lib/loraList";
import { wearLook } from "./useRoute";

const GRID: Record<LoraTiles, string> = {
  small: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6",
  medium: "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4",
  large: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
};
const SECTIONS = { all: "All LoRAs", favorites: "Favorites", recent: "Recently used" } as const;
type Section = keyof typeof SECTIONS;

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
  onClose: () => void;
}

/** Chooses LoRAs for an image by their pictures. */
export function LoraPicker({ local, catalog, pictures, model, loras, recent, inBrowser, onLoras, onLocal, onPrompt, onReference, onDataset, onLibrary, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { send, problem, setProblem } = useSend();
  const { previews, actFor, working } = pictures;
  const act = useMemo(() => actFor(setProblem), [actFor, setProblem]);
  const { favorites, tiles } = local.loraPrefs;
  const [section, setSection] = useState<Section>("all");
  const [query, setQuery] = useState("");
  const [fitting, setFitting] = useState(true);
  const [strengths, setStrengths] = useState<Readonly<Record<string, number>>>({});
  const [opened, setOpened] = useState<{ model: number; sha256: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  useEffect(() => dialog.current?.showModal(), []);

  const scanned = useRef(false);
  useEffect(() => {
    if (scanned.current || local.found !== null) return;
    scanned.current = true;
    void send<LocalState>("/api/local/scan", "POST").then((next) => next && onLocal(next)); // reads file headers only
  }, [local.found, send, onLocal]);

  const all = useMemo(() => describe(local.loras, catalog, previews), [local.loras, catalog, previews]);
  const inSection = (each: Section) => (each === "favorites" ? all.filter(({ sha256 }) => favorites.includes(sha256)) : each === "recent" ? recent.flatMap((sha256) => all.find((lora) => lora.sha256 === sha256) ?? []) : all);
  const here = inSection(section);
  const matching = here.filter((lora) => found(lora, query) && (!fitting || !model || lora.family === model.family));
  const shown = section === "recent" ? matching : sortLoras(matching, local.loraPrefs.sort, local.folders);
  const hidden = fitting && model ? here.filter((lora) => lora.family !== model.family && found(lora, query)).length : 0;
  const full = loras.length >= LORA_LIMITS.count;

  const change = async (body: object) => {
    const next = await send<LocalState>("/api/local/loras", "PUT", body);
    if (next) onLocal(next);
  };
  /** The checkpoint on the form, or else an installed one that this LoRA works with. */
  const checkpointFor = (family: Family) => {
    if (model?.family === family) return model;
    const others = local.models.filter((each) => each.available && each.family === family);
    return others.find(({ path }) => path.endsWith("/sd_xl_base_1.0.safetensors")) ?? others[0];
  };
  const usedBy = (lora: Shown) => loras.find(({ sha256 }) => sha256 === lora.sha256);
  const strengthOf = (lora: Shown) => usedBy(lora)?.strength ?? strengths[lora.sha256] ?? lora.advised ?? 0.8;
  const whyNot = (lora: Shown) => {
    if (usedBy(lora)) return null;
    if (!checkpointFor(lora.family)) return `It needs a ${FAMILY_LABEL[lora.family]} checkpoint. Add one in the Model Library.`;
    return model?.family === lora.family && full ? `Up to ${LORA_LIMITS.count} LoRAs work together. Remove one first.` : null;
  };
  const add = (lora: Shown) => {
    const target = checkpointFor(lora.family);
    if (!target || whyNot(lora)) return;
    const rest = loras.filter((each) => each.sha256 !== lora.sha256 && (target.id === model?.id || loraProblem(each, local.loras, lora.family) === null));
    onLoras([...rest, { sha256: lora.sha256, name: lora.label, strength: strengthOf(lora), modelId: null, versionId: null, versionName: null }], target);
  };
  const replace = (next: AppliedLora[]) => model && onLoras(next, model);
  const toggle = (lora: Shown) => (usedBy(lora) ? replace(loras.filter(({ sha256 }) => sha256 !== lora.sha256)) : add(lora));
  const setStrength = ({ sha256 }: Shown, strength: number) => {
    setStrengths((now) => ({ ...now, [sha256]: strength }));
    if (loras.some((each) => each.sha256 === sha256)) replace(loras.map((each) => (each.sha256 === sha256 ? { ...each, strength } : each)));
  };
  const leave = (work: () => void) => {
    dialog.current?.close();
    work();
  };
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
            <p className="text-sm break-words text-soft">{model ? `For ${model.name}. Click a picture to select it.` : "Click a picture to select it."}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" className="btn max-sm:hidden" onClick={() => leave(onLibrary)}>Folders and mixes…</button>
            <button type="button" className="btn btn-main" onClick={() => dialog.current?.close()}>Done{loras.length > 0 && ` (${loras.length})`}</button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <input type="search" autoFocus aria-label="Search LoRAs by name" className={`${FIELD} max-w-80 flex-1 basis-48`} placeholder="Search by name or trigger word" value={query} onChange={({ target }) => setQuery(target.value)} />
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
            {(Object.keys(SECTIONS) as Section[]).map((each) => (
              <button key={each} type="button" aria-pressed={section === each} className={`btn ${section === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setSection(each)}>
                {SECTIONS[each]} ({inSection(each).length})
              </button>
            ))}
          </div>
          {model && (
            <label className="flex min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-cobalt" checked={fitting} onChange={({ target }) => setFitting(target.checked)} />
              Only compatible ones
            </label>
          )}
          <div role="group" aria-label="Picture size" className="ml-auto flex">
            {(Object.keys(LORA_TILES) as LoraTiles[]).map((each) => (
              <button key={each} type="button" aria-pressed={tiles === each} className={`btn px-2.5 ${tiles === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => void change({ tiles: each })}>{LORA_TILES[each]}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 max-lg:overflow-y-auto lg:grid-cols-[minmax(0,1fr)_19rem]">
        <section aria-label="LoRAs to choose from" className="min-w-0 p-4 sm:px-6 lg:overflow-y-auto">
          {problem && <p role="alert" className="mb-4 rounded-tile border border-clay bg-clay-wash px-4 py-3 break-words">{problem}</p>}
          {previews && (
            <details className="mb-3" open={working || undefined}>
              <summary className="w-fit cursor-pointer text-sm font-medium text-cobalt">Update pictures from Civitai</summary>
              <div className="mt-2"><PreviewTools previews={previews} act={act} creator={catalog?.creator ?? ""} loras={all} inBrowser={inBrowser} /></div>
            </details>
          )}
          <p role="status" className="text-sm text-soft">
            {local.checking > 0 ? `Reading ${plural(local.checking, "file")}. This happens once per file.` : plural(shown.length, "LoRA")}
            {hidden > 0 && `. ${hidden} more for other models ${hidden === 1 ? "is" : "are"} hidden`}
          </p>
          {shown.length === 0 && local.checking === 0 && (
            <p className="mt-3">
              {all.length === 0 ? "No LoRAs were found. Choose their folder under “Folders and mixes”." : here.length === 0 ? (section === "favorites" ? "No favorites yet. Press the heart on a LoRA to keep it here." : "LoRAs appear here after you make an image with them.") : "No LoRA matches. Change the search or the filters."}
            </p>
          )}
          <ul aria-label="LoRAs" className={`mt-2 -ml-2 grid w-[calc(100%+1rem)] ${GRID[tiles]}`}>
            {shown.map((lora) => (
              <Card
                key={lora.sha256}
                lora={lora}
                place={loras.findIndex(({ sha256 }) => sha256 === lora.sha256) + 1}
                fits={model ? model.family === lora.family : null}
                blocked={whyNot(lora)}
                switchTo={checkpointFor(lora.family)?.id === model?.id ? null : (checkpointFor(lora.family)?.name ?? null)}
                strength={strengthOf(lora)}
                favorite={favorites.includes(lora.sha256)}
                onToggle={() => toggle(lora)}
                onStrength={(strength) => setStrength(lora, strength)}
                onFavorite={(on) => void change({ favorite: lora.sha256, on })}
                onGallery={() => setOpened({ model: lora.model!.id, sha256: lora.sha256 })}
                cover={
                  previews && (
                    <span className="flex flex-wrap gap-x-3">
                      {lora.model?.images ? (
                        <button type="button" className={LINK} aria-label={`Change cover image of ${lora.label}`} onClick={() => setOpened({ model: lora.model!.id, sha256: lora.sha256 })}>Change cover</button>
                      ) : (
                        <CoverButton sha256={lora.sha256} act={act} className={LINK} label={`${previews.covers[lora.sha256] || lora.preview ? "Change" : "Add"} cover image of ${lora.label}`} onDone={(said) => said && setProblem((now) => now ?? said)}>
                          {previews.covers[lora.sha256] || lora.preview ? "Change cover" : "Add cover image"}
                        </CoverButton>
                      )}
                      {(!lora.model || (lora.kin && lora.kin !== "training")) && previews.models.length > 0 && <button type="button" className={LINK} aria-label={`Say whom ${lora.label} shows`} onClick={() => setAsking(lora.sha256)}>{lora.model ? "Someone else?" : "Whom does it show?"}</button>}
                      {(previews.covers[lora.sha256] || lora.model?.changed) && (
                        <button type="button" className={LINK} aria-label={`Restore original cover of ${lora.label}`} onClick={() => void act("restore-cover", { lora: lora.sha256, model: lora.model?.id ?? null })}>Restore original</button>
                      )}
                    </span>
                  )
                }
              />
            ))}
          </ul>
        </section>

        <aside aria-label="Selected LoRAs" className="min-w-0 border-line bg-card p-4 max-lg:border-t lg:overflow-y-auto lg:border-l">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="font-display text-lg font-semibold">Selected</h3>
            <span className="text-sm text-soft">{loras.length} of {LORA_LIMITS.count}</span>
          </div>
          {loras.length === 0 ? (
            <p className="mt-1 text-sm text-soft">Nothing yet. What you select is used for your next image, and you start that yourself.</p>
          ) : (
            <div className="mt-2">
              <LoraList loras={loras} known={local.loras} catalog={catalog} family={model?.family} onChange={replace} />
              <button type="button" className={`${LINK} mt-2`} onClick={() => replace([])}>Remove all</button>
            </div>
          )}
        </aside>
      </div>

      {asked && previews && <ChooseCover key={asked.sha256} lora={asked} previews={previews} act={act} onClose={() => setAsking(null)} />}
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

interface CardProps {
  lora: Shown;
  /** Its place among the selected ones, from 1, or 0. */
  place: number;
  /** Null without a checkpoint to compare with. */
  fits: boolean | null;
  blocked: string | null;
  /** The checkpoint that selecting it chooses. */
  switchTo: string | null;
  strength: number;
  favorite: boolean;
  cover: React.ReactNode;
  onToggle: () => void;
  onStrength: (strength: number) => void;
  onFavorite: (on: boolean) => void;
  onGallery: () => void;
}

function Card({ lora, place, fits, blocked, switchTo, strength, favorite, cover, onToggle, onStrength, onFavorite, onGallery }: CardProps) {
  const { label, name, path, version, family, baseModel, model, person } = lora;
  const selected = place > 0;
  const [low, high] = LORA_LIMITS.strength;
  const pictures = model?.here ?? 0;
  return (
    // Cards out of sight aren't drawn, so hundreds of them stay fast.
    <li aria-label={label} title={path} className="p-2 [contain-intrinsic-size:auto_30rem] [content-visibility:auto]">
      <div className={`group relative flex h-full flex-col overflow-hidden rounded-xl border bg-card shadow-sm transition duration-200 hover:shadow-lg motion-safe:hover:-translate-y-0.5 ${selected ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
        <button type="button" aria-pressed={selected} aria-label={`Select ${label} by its picture`} disabled={blocked !== null} title={blocked ?? undefined} className="relative block overflow-hidden outline-offset-[-3px]! disabled:cursor-not-allowed" onClick={onToggle}>
          <LoraPicture lora={lora} className={`aspect-[3/4] w-full transition duration-300 motion-safe:group-hover:scale-[1.03] ${blocked ? "opacity-50" : ""}`} />
          {selected && <span aria-hidden className="absolute top-2 left-2 flex size-8 items-center justify-center rounded-full bg-cobalt font-semibold text-on-cobalt shadow">{place}</span>}
        </button>
        <button type="button" aria-pressed={favorite} aria-label={`Favorite ${label}`} className={`absolute top-2 right-2 flex size-9 items-center justify-center rounded-full bg-card/90 shadow ${favorite ? "text-clay" : "text-soft hover:text-clay"}`} onClick={() => onFavorite(!favorite)}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M12 20 4.5 12.5A5.3 5.3 0 0 1 12 5a5.3 5.3 0 0 1 7.5 7.5Z" />
          </svg>
        </button>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <p className="font-display text-lg leading-tight font-semibold break-words">{person ?? name}</p>
          {person && <p className="text-sm break-words text-soft">{name}</p>}
          {label !== name && <p className="text-sm break-all text-soft">In {parentOf(path)}</p>}
          <p className="text-sm text-soft">{[version && `Version ${version}`, baseModel ?? FAMILY_LABEL[family]].filter(Boolean).join(" · ")}</p>
          {fits !== null && <p className={`text-sm font-medium ${fits ? "text-cobalt-deep" : "text-clay"}`}>{fits ? "Compatible" : "Made for another kind of model"}</p>}
          {!selected && switchTo && <p className="text-sm break-words text-soft">Selecting it chooses {switchTo}.</p>}
          {blocked && <p className="text-sm text-clay">{blocked}</p>}
          <div className="mt-auto grid grid-cols-1 gap-2 pt-2">
            <label className="flex items-center gap-2 text-sm">
              <span className="sr-only">Strength</span>
              <input type="range" className="w-full min-w-0 flex-1 accent-cobalt" aria-label={`${label} strength`} min={low} max={high} step={LORA_LIMITS.step} value={strength} onChange={({ target }) => onStrength(Number(target.value))} />
              <output className="w-9 text-right tabular-nums">{strength.toFixed(2)}</output>
            </label>
            <button type="button" className={`btn ${selected ? "" : "btn-main"}`} disabled={blocked !== null} aria-label={`${selected ? "Remove" : "Select"} LoRA ${label}`} onClick={onToggle}>{selected ? "Remove" : "Select LoRA"}</button>
            {pictures > 0 && <button type="button" className="btn" aria-label={`Preview gallery of ${label}`} onClick={onGallery}>Preview gallery ({pictures})</button>}
            {cover}
          </div>
        </div>
      </div>
    </li>
  );
}
