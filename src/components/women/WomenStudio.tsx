/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPending, type JobInput, type JobView } from "@/lib/jobs";
import type { LocalModel, LocalState } from "@/lib/models";
import { applyLook, type PromptCard } from "@/lib/prompts";
import { AUTO_LOOK, change, CHOICE_LABEL, CHOICES, configure, describeLook, forWoman, NEW_PREFS, ownOf, randomLocation, randomOutfit, randomStyle, requestFor, surprise, type Candidate, type Choice, type Look, type Reference, type Scene, type StyleId, type Woman, type WomanPrefs } from "@/lib/women";
import type { Confirmation } from "../ConfirmDialog";
import { Gallery } from "../library/Gallery";
import { FIELD } from "../library/shared";
import type { PreviewLibrary } from "../library/usePreviews";
import { Dialog } from "../photos/dialogs";
import { minutes } from "../training/shared";
import { openInMixer, takeLook, wearLook } from "../useRoute";
import { AddWoman } from "./AddWoman";
import { Advanced } from "./Advanced";
import { EditWoman } from "./EditWoman";
import { Portrait, Portraits } from "./Portraits";
import { CHANGE_LABEL, PromptGallery, type Change } from "./PromptGallery";
import { imageOf, Stage } from "./Stage";
import { AlbumGallery } from "../photos/AlbumGallery";
import { StyleCards } from "./StyleCards";
import { usePrompts } from "./usePrompts";
import { useHistory, useWomen } from "./useWomen";

const LAST = "azulejo.woman";
const NO_MODELS: LocalModel[] = [];
const PART: Record<Choice, keyof Scene> = { clothing: "clothing", location: "location", background: "background", expression: "expression", pose: "pose", camera: "camera", lighting: "lighting" };
const keyOf = (reference: Reference) => ("image" in reference ? `photo-${reference.image}` : "photo" in reference ? `google-${reference.photo}` : "preset" in reference ? `preset-${reference.preset}` : `template-${reference.template}`);

interface Props {
  local: LocalState | null;
  device: string;
  jobs: JobView[];
  /** A request is being sent, so another click has to wait. */
  busy: boolean;
  pictures: PreviewLibrary;
  inBrowser: boolean;
  onGenerate: (input: JobInput, times: number) => void;
  onCancel: (job: JobView) => void;
  onRetry: (job: JobView) => void;
  onRecheck: (job: JobView) => void;
  onDelete: (job: JobView) => void;
  /** Null in a browser, which can't open a folder. */
  onOpenFolder: (() => void) | null;
  onLocal: (local: LocalState) => void;
  onPrompt: (prompt: string) => void;
  onReference: (url: string) => void;
  onDataset: (id: string) => void;
  onConfirm: (request: Confirmation) => void;
}

/** Choose a woman, press one button. Everything else is filled in, and can be changed. */
export function WomenStudio(props: Props) {
  const { local, jobs, busy, pictures, onGenerate, onLocal } = props;
  const [notice, setNotice] = useState<string | null>(null);
  const { state, actFor } = useWomen(setNotice);
  const act = useMemo(() => actFor(setNotice), [actFor]);
  const [chosen, setChosen] = useState<string | null>(() => (typeof localStorage === "undefined" ? null : localStorage.getItem(LAST)));
  const [shown, setShown] = useState<string | null>(null);
  // What was changed here counts at once. The server hears about it a moment later.
  const [edited, setEdited] = useState<Record<string, WomanPrefs>>({});
  const unsaved = useRef(new Map<string, WomanPrefs>());
  const [open, setOpen] = useState<{ kind: "add"; start: Candidate | null } | { kind: "edit" | "gallery"; id: string } | { kind: "folder" } | { kind: "change"; what: Change } | { kind: "template" } | null>(null);
  const [tab, setTab] = useState<"studio" | "gallery">("studio");
  const { cards, progress, act: actPrompts } = usePrompts(setNotice, tab === "gallery");
  // What a woman had before a look replaced it.
  const [undo, setUndo] = useState<{ id: string; prefs: WomanPrefs } | null>(null);

  const women = useMemo(() => state?.women ?? [], [state]);
  const woman = women.find(({ id }) => id === chosen) ?? women.find(({ favorite }) => favorite) ?? women[0] ?? null;
  const prefsOf = (each: Woman) => edited[each.id] ?? each.prefs;
  const prefs = woman ? prefsOf(woman) : NEW_PREFS;
  const models = local?.models ?? NO_MODELS;
  const setup = woman && configure(woman, prefs, models);
  const { jobs: photographs, total, more } = useHistory(woman?.id ?? null, jobs);
  const job = photographs.find(({ id }) => id === shown) ?? photographs[0] ?? null;

  const flush = useCallback(() => {
    const waiting = [...unsaved.current];
    unsaved.current.clear();
    for (const [id, prefs] of waiting) {
      void act("remember", { id, prefs }).then((done) => {
        if (!done && !unsaved.current.has(id)) unsaved.current.set(id, prefs); // it is sent again until it arrives
      });
    }
  }, [act]);
  useEffect(() => {
    const timer = setInterval(flush, 500);
    window.addEventListener("pagehide", flush);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  // A LoRA or a model may be newer than what the page knows.
  const newest = state?.women.some(({ problem, loras }) => problem === null && loras.some(({ sha256 }) => !local?.loras.some((lora) => lora.sha256 === sha256)));
  useEffect(() => {
    if (!newest) return;
    void fetch("/api/local", { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<LocalState>) : null)).then((next) => next && onLocal(next), () => undefined);
  }, [newest, onLocal]);

  const write = (id: string, next: WomanPrefs) => {
    unsaved.current.set(id, next);
    setEdited((now) => ({ ...now, [id]: next }));
  };
  const set = (part: Partial<WomanPrefs>) => woman && write(woman.id, { ...prefs, ...part });
  const words = setup?.lora.words ?? [];
  const dress = (look: Look) => woman && write(woman.id, change(prefs, words, { look }));

  const select = ({ id }: Woman) => {
    localStorage.setItem(LAST, id);
    setChosen(id);
    setShown(null);
  };
  const generate = (who: Woman, wanted: WomanPrefs, times = 1) => {
    const setup = configure(who, wanted, models);
    if (busy || !setup) return;
    setShown(null); // the new one comes first
    onGenerate(requestFor(who, wanted, setup), times);
  };

  const wordsOf = (who: Woman) => (configure(who, prefsOf(who), models)?.lora ?? who.loras[0])?.words ?? [];
  const wear = (card: PromptCard, who: Woman): WomanPrefs => {
    const words = wordsOf(who);
    const next = applyLook(card, words, prefsOf(who));
    setUndo({ id: who.id, prefs: prefsOf(who) });
    select(who);
    write(who.id, next);
    setTab("studio");
    window.scrollTo({ top: 0 });
    return next;
  };
  // A look chosen in a gallery elsewhere. It waits until the women and the photographs are known.
  const asked = useRef<ReturnType<typeof takeLook>>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- it looks every time, and acts once
  useEffect(() => {
    asked.current ??= takeLook();
    const want = asked.current;
    if (!want || !state || !cards) return;
    asked.current = null;
    if ("add" in want) {
      const start = state.candidates.find(({ sha256 }) => sha256 === want.add);
      if (start) setOpen({ kind: "add", start });
      return;
    }
    const card = cards.find(({ key }) => key === ("photo" in want ? `google-${want.photo}` : `photo-${want.image}`));
    const who = women.find(({ id }) => id === ("photo" in want ? card?.woman?.id : `civitai-${want.model}`));
    if (who && card && card.prompt !== null) wear(card, who);
    else setNotice(who ? "That photograph hasn’t been described yet. It’s possible as soon as the photograph analysis has read it." : "She isn’t in Women Studio. Add her first, then choose the look in the Prompt Gallery.");
  });
  /** The same photograph once more, with other chances. */
  const again = ({ mode, model, prompt, aspectRatio, settings, woman: shownWoman }: JobView, times: number) => {
    if (busy || !settings) return;
    setShown(null);
    onGenerate({ mode, model, prompt, aspectRatio, settings: { ...settings, seed: null }, woman: shownWoman }, times);
  };
  const pictureOf = (reference: Reference | null | undefined, own?: string) => {
    if (!reference) return null;
    const card = cards?.find(({ key }) => key === keyOf(reference));
    // A preset may show the very photograph that is on the stage.
    return card?.picture && card.picture !== own ? { src: card.picture, label: card.title } : null;
  };

  if (!local) return <p className="rounded-2xl bg-wash p-6 leading-relaxed">Women Studio makes its pictures with Local AI, which is part of the desktop app and of the Docker version.</p>;
  if (!state) return <p role="status" className="p-6 text-soft">{notice ?? "Looking for the women in your LoRA library."}</p>;

  const offers = state.candidates.filter(({ trained, removed }) => trained && !removed);
  const examples: Partial<Record<StyleId, string>> = {};
  for (const each of photographs) if (each.status === "completed") examples[each.woman!.look.style] ??= imageOf(each);
  const blocked = busy || state.noGpu !== null;
  const cannot = state.noGpu ?? woman?.problem ?? (woman && !setup ? "There is no model on this computer that fits her LoRA." : null);
  const saved = woman?.looks.some((look) => describeLook(look) === describeLook(prefs.look)) ?? false;
  const editing = open?.kind === "edit" || open?.kind === "gallery" ? women.find(({ id }) => id === open.id) : undefined;
  const button = "btn rounded-xl px-2";
  const source = prefs.reference && cards?.find(({ key }) => key === keyOf(prefs.reference!));

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl font-semibold">Women Studio</h2>
          <p className="mt-1 text-soft">Choose a woman, then press Generate Image. Everything else is already set.</p>
        </div>
        {state.training && (
          <p role="status" className="max-w-xl rounded-2xl bg-wash px-4 py-2.5 text-sm leading-relaxed">
            <strong className="font-semibold">The graphics card is training {state.training.name}</strong>, step {state.training.step} of {state.training.steps}
            {state.training.secondsLeft !== null && `, ${minutes(state.training.secondsLeft / 60)} left`}. {state.noGpu ? "" : "Photographs you start now wait safely and begin when this training ends."}
          </p>
        )}
      </div>
      <div role="tablist" aria-label="Women Studio" className="mb-5 inline-flex max-w-full gap-1 rounded-2xl border border-line bg-card p-1">
        {([["studio", "Studio"], ["gallery", "Prompt Gallery"]] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={`min-h-10 rounded-xl px-4 font-semibold transition ${tab === id ? "bg-cobalt text-on-cobalt" : "text-soft hover:bg-wash hover:text-cobalt"}`} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {notice && <p role="alert" className="mb-4 rounded-xl border border-clay bg-clay-wash px-4 py-3">{notice}</p>}
      {tab === "gallery" ? (
        <PromptGallery
          cards={cards} progress={progress} act={actPrompts} women={women} selected={woman} chosen={women.some(({ id }) => id === chosen)} blocked={blocked} onConfirm={props.onConfirm}
          setupOf={(card, who) => configure(who, applyLook(card, wordsOf(who), prefsOf(who)), models)}
          onUse={wear}
          onSimilar={(card, who) => generate(who, { ...wear(card, who), seed: null })}
          onChange={(card, who, what) => (wear(card, who), setTimeout(() => setOpen({ kind: "change", what })))}
        />
      ) : (
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[20rem_minmax(0,1fr)_21rem]">
        <div className="min-w-0 xl:sticky xl:top-4 xl:h-[calc(100vh-2rem)] xl:*:h-full">
          <Portraits
            women={women}
            selected={woman?.id ?? null}
            blocked={blocked}
            onSelect={select}
            onFavorite={({ id, favorite }) => void act("favorite", { id, on: !favorite })}
            onGallery={(each) => (each.gallery || each.album?.photos ? setOpen({ kind: "gallery", id: each.id }) : (select(each), setNotice(each.images > 0 ? null : `There are no published pictures of ${each.name} here. The photographs you make appear below the large one.`)))}
            onQuick={(each) => (select(each), generate(each, prefsOf(each)))}
            onEdit={({ id }) => setOpen({ kind: "edit", id })}
            onAdd={() => setOpen({ kind: "add", start: null })}
            notice={offers.length > 0 && (
              <div className="rounded-xl bg-wash p-3 text-sm leading-relaxed">
                <p>{offers.length === 1 ? `The training of ${offers[0].name} is finished.` : `${offers.length} new trainings are finished.`} Add {offers.length === 1 ? "her" : "them"} to the studio?</p>
                <div className="mt-2 flex flex-wrap gap-2">{offers.slice(0, 3).map((each) => <button key={each.sha256} type="button" className={button} onClick={() => setOpen({ kind: "add", start: each })}>Add {each.name}</button>)}</div>
              </div>
            )}
          />
        </div>

        {woman ? (
          <>
            <Stage
              woman={woman} job={job} jobs={photographs} total={total} busy={busy} reference={pictureOf(job ? job.woman?.reference : prefs.reference, job ? imageOf(job) : undefined)}
              onShow={setShown} onMore={more} onCancel={props.onCancel} onRetry={props.onRetry} onRecheck={props.onRecheck}
              actions={(fullScreen) => (
                <div className="mt-3 flex flex-wrap gap-2">
                  {job?.status === "completed" && (
                    <>
                      <a className={button} href={`${imageOf(job)}?download`} download>Download Image</a>
                      <button type="button" className={button} onClick={fullScreen}>Full Screen</button>
                      <button type="button" className={button} disabled={blocked} onClick={() => again(job, 1)}>Generate Similar</button>
                      <button type="button" className={button} disabled={blocked} onClick={() => again(job, 4)}>Generate 4 Variations</button>
                      <button type="button" className={button} onClick={() => void act("cover", { id: woman.id, job: job.id })}>Use as cover</button>
                    </>
                  )}
                  <button type="button" className={button} onClick={() => openInMixer(job?.status === "completed" ? { job: job.id } : { woman: woman.id })}>Open in LoRA Mixer</button>
                  <button type="button" className={button} onClick={props.onOpenFolder ?? (() => setOpen({ kind: "folder" }))}>Open Image Folder</button>
                  {job && !isPending(job.status) && <button type="button" className="btn btn-risk rounded-xl" onClick={() => props.onDelete(job)}>Delete</button>}
                </div>
              )}
            />

            <section aria-label="Settings" className="grid min-w-0 grid-cols-1 gap-4">
              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-card p-4">
                <div className="flex items-center gap-3">
                  <Portrait woman={woman} className="size-16 shrink-0 rounded-full text-2xl!" />
                  <div className="min-w-0">
                    <p className="truncate font-display text-2xl leading-tight font-semibold">{woman.name}</p>
                    <p className="truncate text-sm text-soft">{describeLook(prefs.look)}</p>
                  </div>
                </div>
                {prefs.reference && (
                  <div aria-label="Look in use" role="group" className="flex items-center gap-3 rounded-xl bg-wash p-2.5">
                    {source?.picture && <img src={source.picture} alt="" className="h-20 w-15 shrink-0 rounded-lg object-cover object-top" />}
                    <div className="min-w-0 text-sm leading-snug">
                      <p className="font-semibold">Look: {source?.title ?? "a photograph"}</p>
                      <p className="text-soft">Every setting below comes from it.</p>
                      <button type="button" className="mt-1 mr-3 font-medium text-cobalt underline underline-offset-4" onClick={() => write(woman.id, { ...NEW_PREFS, ...ownOf(prefs) })}>Stop using it</button>
                      {undo?.id === woman.id && <button type="button" className="mt-1 font-medium text-cobalt underline underline-offset-4" onClick={() => (write(woman.id, undo.prefs), setUndo(null))}>Undo</button>}
                    </div>
                  </div>
                )}
                <button type="button" className="btn btn-main min-h-14 rounded-xl text-lg" disabled={blocked || cannot !== null} onClick={() => generate(woman, prefs)}>{busy ? "Sending…" : "Generate Image"}</button>
                {cannot && <p className="-mt-1 text-sm leading-relaxed text-clay">{cannot}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={`${button} col-span-2`} disabled={blocked || cannot !== null} onClick={() => generate(woman, { ...prefs, seed: null })}>Generate Another</button>
                  <button type="button" className={button} disabled={blocked || cannot !== null} onClick={() => generate(woman, prefs, 4)}>Generate 4 Images</button>
                  <button type="button" className={button} disabled={blocked || cannot !== null} onClick={() => generate(woman, prefs, 8)}>Generate 8 Images</button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-card p-4">
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={`${button} col-span-2`} onClick={() => setTab("gallery")}>Choose a look from a photograph</button>
                  {(Object.keys(CHANGE_LABEL) as Change[]).map((what) => <button key={what} type="button" className={button} onClick={() => setOpen({ kind: "change", what })}>{CHANGE_LABEL[what]}</button>)}
                  <button type="button" className={`${button} col-span-2`} disabled={!setup} onClick={() => setOpen({ kind: "template" })}>Save as Template</button>
                  <button type="button" className={`${button} col-span-2 border-cobalt text-cobalt`} onClick={() => dress(surprise(prefs.look))}>Surprise Me</button>
                  <button type="button" className={button} onClick={() => dress(randomOutfit(prefs.look))}>Random Outfit</button>
                  <button type="button" className={button} onClick={() => dress(randomLocation(prefs.look))}>Random Location</button>
                  <button type="button" className={button} onClick={() => dress(randomStyle(prefs.look))}>Random Style</button>
                  <button type="button" className={`${button} ${prefs.improved ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} aria-pressed={prefs.improved} title="Adds details that make faces and skin look sharper. It works on this computer." onClick={() => write(woman.id, change(prefs, words, { improved: !prefs.improved }))}>{prefs.improved ? "Prompt improved" : "Improve Prompt"}</button>
                </div>
                <StyleCards chosen={prefs.look.style} examples={examples} onChoose={(style) => dress({ ...prefs.look, style })} />
                <div className="grid grid-cols-2 gap-3">
                  {(Object.keys(CHOICES) as Choice[]).map((choice) => (
                    <label key={choice} className="text-sm font-semibold">
                      {CHOICE_LABEL[choice]}
                      <select aria-label={CHOICE_LABEL[choice]} className={`${FIELD} mt-1 rounded-xl font-normal`} value={prefs.look[choice]} onChange={({ target }) => dress({ ...prefs.look, [choice]: target.value })}>
                        <option value="auto">{prefs.scene?.[PART[choice]] ? "From this look" : "Automatic"}</option>
                        {Object.entries(CHOICES[choice]).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={button} aria-pressed={saved} onClick={() => void act("look", { id: woman.id, look: prefs.look, on: !saved })}>{saved ? "♥ Saved" : "Save Favorite"}</button>
                  <button type="button" className={button} onClick={() => write(woman.id, { ...NEW_PREFS, look: AUTO_LOOK })}>Reset Settings</button>
                </div>
                {woman.looks.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold">Favorites for {woman.name}</h3>
                    <ul aria-label="Favorite looks" className="mt-2 flex flex-wrap gap-2">
                      {woman.looks.map((look) => (
                        <li key={JSON.stringify(look)} className="flex overflow-hidden rounded-full border border-edge text-sm">
                          <button type="button" className="px-3 py-1 hover:bg-wash hover:text-cobalt" onClick={() => dress(look)}>{describeLook(look)}</button>
                          <button type="button" aria-label={`Forget ${describeLook(look)}`} className="border-l border-line px-2 text-soft hover:bg-clay-wash hover:text-clay" onClick={() => void act("look", { id: woman.id, look, on: false })}>×</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              {setup && <Advanced key={woman.id} woman={woman} prefs={prefs} setup={setup} device={props.device} working={jobs.some(({ mode, status }) => mode === "local" && isPending(status))} onChange={set} />}
            </section>
          </>
        ) : (
          <p className="rounded-2xl bg-wash p-6 leading-relaxed xl:col-span-2">Nobody is here yet. Use “Add Another Woman” to begin with one of your LoRAs. LoRAs whose Civitai pages describe a fictional woman appear by themselves, once their pictures are imported.</p>
        )}
      </div>
      )}

      {open?.kind === "add" && <AddWoman candidates={state.candidates} start={open.start} pictures={pictures} actFor={actFor} onAdded={(id) => (setOpen(null), localStorage.setItem(LAST, id), setChosen(id), setShown(null))} onClose={() => setOpen(null)} />}
      {open?.kind === "edit" && editing && (
        <EditWoman
          key={editing.id} woman={editing} prefs={prefsOf(editing)} models={models} pictures={pictures} actFor={actFor}
          onPrefs={(part) => write(editing.id, { ...prefsOf(editing), ...part })}
          onGallery={() => setTimeout(() => setOpen({ kind: "gallery", id: editing.id }))}
          onRemove={() => props.onConfirm({ title: `Remove ${editing.name} from Women Studio?`, body: "Her LoRA files and all of her pictures stay on this computer. You can add her again at any time.", action: "Remove", risky: true, onConfirm: () => void act("remove", { id: editing.id }) })}
          onClose={() => setOpen((now) => (now?.kind === "edit" ? null : now))}
        />
      )}
      {open?.kind === "gallery" && editing?.gallery && (
        <Gallery
          model={editing.gallery.model} lora={editing.loras[0]?.sha256 ?? null} working={pictures.working} act={pictures.actFor(setNotice)} inBrowser={props.inBrowser}
          use={{ run: () => (select(editing), setOpen(null)), blocked: editing.problem, switchTo: null }}
          onLook={wearLook}
          onPrompt={props.onPrompt} onReference={props.onReference} onDataset={props.onDataset} onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === "gallery" && editing?.album && !editing.gallery && (
        <AlbumGallery album={editing.album.id} onPage={(id) => { window.location.hash = `#/photos/${id}`; }} onReference={props.onReference} onLook={() => setOpen(null)} onClose={() => setOpen(null)} />
      )}
      {open?.kind === "change" && woman && (
        <Dialog wide={open.what === "woman"} title={CHANGE_LABEL[open.what]} onClose={() => setOpen(null)}>
          {(close) => open.what === "woman" ? (
            <>
              <p className="mt-2 text-sm text-soft">The clothes, pose, place, light and style stay. Her own LoRA and trigger words are used.</p>
              <ul aria-label="Women to choose from" className="mt-3 grid max-h-[60vh] grid-cols-3 gap-3 overflow-y-auto p-1 sm:grid-cols-5">
                {women.filter(({ id }) => id !== woman.id).map((each) => (
                  <li key={each.id}>
                    <button type="button" className="block w-full overflow-hidden rounded-xl border border-line transition hover:border-cobalt" onClick={() => {
                      setUndo({ id: each.id, prefs: prefsOf(each) });
                      write(each.id, forWoman(prefs, words, wordsOf(each), prefsOf(each)));
                      select(each);
                      close();
                    }}>
                      <Portrait woman={each} className="aspect-[3/4] w-full" />
                      <span className="block truncate p-2 text-sm font-medium">{each.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <Options choice={open.what} look={prefs.look} own={prefs.scene?.[open.what] || null} onChoose={(look) => (dress(look), close())} />
          )}
        </Dialog>
      )}
      {open?.kind === "template" && woman && setup && (
        <Dialog title="Save as Template" onClose={() => setOpen(null)}>
          {(close) => (
            <form className="mt-3 grid gap-3" onSubmit={(event) => {
              event.preventDefault();
              const starts = setup.lora.words.join(", ");
              const { steps, guidance, sampler, negativePrompt } = setup.settings;
              void actPrompts("save", {
                name: new FormData(event.currentTarget).get("name"),
                value: { prompt: starts && setup.prompt.startsWith(starts) ? setup.prompt.slice(starts.length).replace(/^[\s,]+/, "") : setup.prompt, negative: negativePrompt, scene: prefs.scene, look: prefs.look, settings: { ratio: setup.ratio, steps, guidance, sampler, seed: prefs.seed }, kinds: source?.kinds ?? {}, woman: woman.id, from: prefs.reference },
              }).then((done) => done && close());
            }}>
              <label className="text-sm font-semibold">Name<input name="name" autoFocus required maxLength={80} className={`${FIELD} mt-1 rounded-xl font-normal`} defaultValue={source ? `${source.title} look` : describeLook(prefs.look)} /></label>
              <p className="text-sm leading-relaxed text-soft">The prompt and every setting are kept in the Prompt Gallery, and work for every woman.</p>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-main rounded-xl">Save</button>
                <button type="button" className={button} onClick={close}>Cancel</button>
              </div>
            </form>
          )}
        </Dialog>
      )}
      {open?.kind === "folder" && (
        <Dialog title="Your image folder" onClose={() => setOpen(null)}>
          {(close) => (
            <div className="mt-3 grid gap-3 leading-relaxed">
              <p>A browser isn’t allowed to open folders. Your pictures are here:</p>
              <code className="rounded-xl bg-wash px-3 py-2 break-all select-all">{state.folder}</code>
              <div className="flex gap-2">
                <button type="button" className="btn btn-main rounded-xl" onClick={() => void navigator.clipboard.writeText(state.folder ?? "").then(close, () => undefined)}>Copy the address</button>
                <button type="button" className={button} onClick={close}>Close</button>
              </div>
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}

/** Every choice for one part of the picture, as buttons. */
function Options({ choice, look, own, onChoose }: { choice: Exclude<Change, "woman">; look: Look; own: string | null; onChoose: (look: Look) => void }) {
  const all: [string, string][] = [["auto", own ? `As in this look: ${own}` : "Automatic"], ...Object.entries(CHOICES[choice]).map(([key, { label }]): [string, string] => [key, label])];
  return (
    <div className="mt-4 grid grid-cols-2 gap-2">
      {all.map(([key, label]) => <button key={key} type="button" aria-pressed={look[choice] === key} className={`btn rounded-xl px-3 ${key === "auto" ? "col-span-2 h-auto py-2" : ""} ${look[choice] === key ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => onChoose({ ...look, [choice]: key })}>{label}</button>)}
    </div>
  );
}
