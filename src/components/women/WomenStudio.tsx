/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inMixer, isPending, type JobInput, type JobView } from "@/lib/jobs";
import { MODES } from "@/lib/regenerate";
import type { LocalModel, LocalState } from "@/lib/models";
import { applyLook, type PromptCard } from "@/lib/prompts";
import { draftOf, example, newDraft, readDraft, ready, written, type Draft } from "@/lib/draft";
import { AUTO_LOOK, change, CHOICE_LABEL, CHOICES, configure, describeLook, forWoman, introduce, isCreated, NEW_PREFS, ownOf, randomLocation, randomOutfit, randomStyle, replacedModel, requestFor, surprise, type Candidate, type Choice, type Extra, type Look, type Reference, type Scene, type StyleId, type Woman, type WomanPrefs } from "@/lib/women";
import type { Confirmation } from "../ConfirmDialog";
import { Gallery } from "../library/Gallery";
import { FIELD } from "../library/shared";
import type { PreviewLibrary } from "../library/usePreviews";
import { Dialog } from "../photos/dialogs";
import { minutes } from "../training/shared";
import { openInMixer, takeLook, wearLook } from "../useRoute";
import { AddWoman } from "./AddWoman";
import { Advanced } from "./Advanced";
import { Creator } from "./create/Creator";
import { DetailsForm } from "./create/DetailsForm";
import { Saved } from "./create/Saved";
import { Regenerate, type Session, type Source } from "./Regenerate";
import { Same } from "./Same";
import { EditWoman } from "./EditWoman";
import { FirstPicture, Portrait, Portraits } from "./Portraits";
import { CHANGE_LABEL, PromptGallery, type Change } from "./PromptGallery";
import { imageOf, Stage } from "./Stage";
import { AlbumGallery } from "../photos/AlbumGallery";
import { StyleCards } from "./StyleCards";
import { usePrompts } from "./usePrompts";
import { useHistory, useWomen } from "./useWomen";

const LAST = "azulejo.woman";
const DRAFT = "azulejo.new-woman";
const TABS = [["studio", "My Women"], ["create", "Create a Woman"], ["saved", "Saved Characters"], ["gallery", "Prompt Gallery"]] as const;
type Tab = (typeof TABS)[number][0];
const NO_MODELS: LocalModel[] = [];
const NO_EXTRAS: Extra[] = [];
/** More pictures of one person don't make a LoRA better. */
const MOST_FOR_LORA = 40;
const PART: Partial<Record<Choice, keyof Scene>> = { clothing: "clothing", location: "location", background: "background", expression: "expression", pose: "pose", camera: "camera", lighting: "lighting" };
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
  /** Why MuAPI can't be used, or null. */
  liveSetup: string | null;
  /** What the studio said about the last request. */
  said: string | null;
  /** Reads the history again. */
  onRefresh: () => Promise<void>;
}

/** Choose a woman, press one button. Everything else is filled in, and can be changed. */
export function WomenStudio(props: Props) {
  const { local, jobs, busy, pictures, onGenerate, onLocal } = props;
  const [notice, setNotice] = useState<string | null>(null);
  const { state, actFor, read } = useWomen(setNotice);
  // A finished picture may be the first one of somebody new, and is then the photograph on her card.
  const finished = jobs.filter(({ status, woman }) => status === "completed" && woman && isCreated(woman.id)).length;
  useEffect(() => { if (finished > 0) void read(); }, [finished, read]);
  const act = useMemo(() => actFor(setNotice), [actFor]);
  const [chosen, setChosen] = useState<string | null>(() => (typeof localStorage === "undefined" ? null : localStorage.getItem(LAST)));
  const [shown, setShown] = useState<string | null>(null);
  // What was changed here counts at once. The server hears about it a moment later.
  const [edited, setEdited] = useState<Record<string, WomanPrefs>>({});
  const unsaved = useRef(new Map<string, WomanPrefs>());
  type Open = { kind: "add"; start: Candidate | null } | { kind: "edit" | "gallery"; id: string } | { kind: "details"; draft: Draft; start: Draft } | { kind: "folder" } | { kind: "change"; what: Change } | { kind: "template" } | { kind: "regenerate"; session: Session } | null;
  const [open, setOpen] = useState<Open>(null);
  const [tab, setTab] = useState<Tab>("studio");
  // Somebody new stays in this browser until she is saved. Somebody who is here already is edited apart from her.
  const [fresh, setFresh] = useState<Draft>(() => (typeof localStorage === "undefined" ? null : readDraft(localStorage.getItem(DRAFT))) ?? newDraft(crypto.randomUUID()));
  const [editingWoman, setEditingWoman] = useState<{ draft: Draft; start: string } | null>(null);
  useEffect(() => localStorage.setItem(DRAFT, JSON.stringify(fresh)), [fresh]);
  const { cards, progress, act: actPrompts } = usePrompts(setNotice, tab === "gallery");
  /** What is being copied for a LoRA of her. */
  const [collecting, setCollecting] = useState<string | null>(null);
  // What a woman had before a look replaced it.
  const [undo, setUndo] = useState<{ id: string; prefs: WomanPrefs } | null>(null);

  const women = useMemo(() => state?.women ?? [], [state]);
  const woman = women.find(({ id }) => id === chosen) ?? women.find(({ favorite }) => favorite) ?? women[0] ?? null;
  const prefsOf = (each: Woman) => edited[each.id] ?? each.prefs;
  const prefs = woman ? prefsOf(woman) : NEW_PREFS;
  const models = local?.models ?? NO_MODELS;
  const extras = state?.extras ?? NO_EXTRAS;
  const setup = woman && configure(woman, prefs, models, extras);
  const { jobs: photographs, total, more, refresh: readHistory } = useHistory(woman?.id ?? null, jobs);
  const refresh = () => void props.onRefresh().then(readHistory);
  const [onlySaved, setOnlySaved] = useState(false);
  const saved = photographs.filter((each) => each.saved);
  const strip = onlySaved && saved.length > 0 ? saved : photographs;
  const job = strip.find(({ id }) => id === shown) ?? strip[0] ?? null;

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
  const set = (part: Partial<WomanPrefs>) => woman && write(woman.id, { ...("extras" in part ? change(prefs, words, { extras: part.extras }, about(woman)) : prefs), ...part });
  const about = (who: Woman) => ({ profile: who.profile, extras, invented: isCreated(who.id), family: setup?.model.family });
  const words = setup?.lora?.words ?? [];
  const dress = (look: Look) => woman && write(woman.id, change(prefs, words, { look }, about(woman)));

  const select = ({ id }: Woman) => {
    localStorage.setItem(LAST, id);
    setChosen(id);
    setShown(null);
  };
  const generate = (who: Woman, wanted: WomanPrefs, times = 1) => {
    const setup = configure(who, wanted, models, extras);
    if (busy || !setup) return;
    setShown(null); // the new one comes first
    onGenerate(requestFor(who, wanted, setup), times);
  };

  const wordsOf = (who: Woman) => (configure(who, prefsOf(who), models)?.lora ?? who.loras[0])?.words ?? [];
  const wear = (card: PromptCard, who: Woman): WomanPrefs => {
    const words = wordsOf(who);
    const next = introduce(applyLook(card, words, prefsOf(who)), words, who.profile);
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
      if (start) { setFresh((now) => ready(now)); setOpen({ kind: "add", start }); }
      return;
    }
    const card = cards.find(({ key }) => key === ("photo" in want ? `google-${want.photo}` : `photo-${want.image}`));
    const who = women.find(({ id }) => id === ("photo" in want ? card?.woman?.id : `civitai-${want.model}`));
    if (who && card && card.prompt !== null) wear(card, who);
    else setNotice(who ? "That photograph hasn’t been described yet. It’s possible as soon as the photograph analysis has read it." : "She isn’t in Women Studio. Add her first, then choose the look in the Prompt Gallery.");
  });
  /** The same photograph once more, with other chances. */
  const again = ({ mode, model, prompt, aspectRatio, settings, cloud, woman: shownWoman }: JobView, times: number) => {
    if (busy) return;
    if (cloud) {
      props.onConfirm({
        title: "Send this to MuAPI again?", body: `Her photograph and the prompt are sent to MuAPI, and your account is charged for ${times === 1 ? "one request" : `${times} requests`}.`, action: times === 1 ? "Generate (uses credits)" : `Generate ${times} (uses credits)`,
        onConfirm: () => void setTimeout(() => (setShown(null), onGenerate({ mode, model, prompt, aspectRatio, cloud, woman: shownWoman }, times)), 60),
      });
      return;
    }
    if (!settings) return;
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
  const making = new Set(jobs.flatMap(({ status, woman }) => (woman && isPending(status) ? [woman.id] : [])));
  const invented = woman !== null && isCreated(woman.id) && woman.loras.length === 0;
  const quick = (each: Woman) => (select(each), generate(each, prefsOf(each)));
  const cannot = state.noGpu ?? woman?.problem ?? (woman && !setup ? "There is no model on this computer that fits her LoRA." : null);
  const known = woman?.looks.some((look) => describeLook(look) === describeLook(prefs.look)) ?? false;
  const openCreator = (who: Woman) => {
    const draft = draftOf(who, prefsOf(who));
    setEditingWoman({ draft, start: JSON.stringify(draft) });
    setTab("create");
    window.scrollTo({ top: 0 });
  };
  const editDetails = (who: Woman) => {
    const draft = written(draftOf(who, prefsOf(who)));
    setOpen({ kind: "details", draft, start: draft });
  };
  const photograph = (id: string) => {
    localStorage.setItem(LAST, id);
    setChosen(id);
    setShown(null);
    setTab("studio");
    window.scrollTo({ top: 0 });
  };
  const draft = editingWoman?.draft ?? fresh;
  const setDraft = (next: Draft) => (editingWoman ? setEditingWoman({ ...editingWoman, draft: next }) : setFresh(next));
  const keep = async ({ id, name, profile, prefs }: Draft, photo: string | null, tell: (problem: string | null) => void = setNotice) => {
    const done = await actFor(tell)("save-profile", { id, name, profile, prefs, photo });
    if (!done) return null;
    unsaved.current.delete(id);
    setEdited((now) => ({ ...now, [id]: prefs }));
    return done.women.find((each) => each.id === id) ?? null;
  };
  const saveDraft = async (next: Draft, photo: string | null) => {
    const { prefs } = next;
    const kept = await keep(next, photo);
    if (!kept) return false;
    const draft = { ...draftOf(kept, prefs), locks: next.locks };
    setEditingWoman({ draft, start: JSON.stringify(draft) });
    if (!editingWoman) setFresh(newDraft(crypto.randomUUID()));
    return true;
  };
  /** The form never opens with anything missing, also not with what an earlier version left in this browser. */
  const openAdd = (start: Candidate | null) => {
    setFresh((now) => ready(now, { extras, taken: women.map(({ name }) => name) }));
    setOpen({ kind: "add", start });
  };
  const details = {
    names: women.map(({ name }) => name), models, extras, jobs, busy, device: props.device, cannot: state.noGpu, onCancelJob: props.onCancel, onRetry: props.onRetry, onRecheck: props.onRecheck,
    onPreview: (next: Draft, wanted: WomanPrefs, times: number) => {
      const who = { id: next.id, loras: women.find(({ id }) => id === next.id)?.loras ?? [], profile: next.profile };
      const made = configure(who, wanted, models, extras);
      if (!busy && made) onGenerate(requestFor(who, wanted, made), times);
    },
  };
  const saveDetails = async (next: Draft, photo: string | null, photographNow: boolean, tell: (problem: string | null) => void) => {
    const kept = await keep(next, photo, tell);
    if (!kept) return false;
    if (next.id === fresh.id) {
      const another = newDraft(crypto.randomUUID()); // the next one begins with the same nationality
      setFresh({ ...another, profile: { ...another.profile, nationalities: next.profile.nationalities } });
    }
    photograph(kept.id);
    if (photographNow) generate(kept, next.prefs);
    return true;
  };
  /** Her own pictures as a dataset in the Training Studio, where they are checked before anything is trained. */
  const startLora = async (who: Woman) => {
    setNotice(null);
    setCollecting("Collecting her pictures");
    const all = await fetch(`/api/jobs?woman=${encodeURIComponent(who.id)}&limit=100`, { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<{ jobs: JobView[] }>) : null), () => null);
    const mine = (all?.jobs ?? []).filter(({ status, media }) => status === "completed" && media === "image").slice(0, MOST_FOR_LORA);
    const send = (body: object) => fetch("/api/training", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((response) => response.json() as Promise<{ created?: string; error?: string }>, () => null);
    // A second dataset of her, or of somebody with the same name, gets a number.
    const create = async (at = 1): Promise<Awaited<ReturnType<typeof send>>> => {
      const made = await send({ action: "create", name: at === 1 ? who.name : `${who.name.slice(0, 55)} ${at}`, subject: "woman", rights: true });
      return made?.error?.includes("already a dataset") && at < 50 ? create(at + 1) : made;
    };
    const made = mine.length > 0 ? await create() : null;
    if (!made?.created) {
      setCollecting(null);
      return setNotice(made?.error ?? "Her pictures couldn’t be collected. Try again in a moment.");
    }
    let missed = 0;
    for (const [at, each] of mine.entries()) {
      setCollecting(`Collecting picture ${at + 1} of ${mine.length}`);
      const picture = await fetch(imageOf(each)).then((response) => (response.ok ? response.blob() : null), () => null);
      const added = picture && (await fetch(`/api/training/images?dataset=${made.created}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: picture }).catch(() => null));
      if (!added?.ok) missed++;
    }
    await send({ action: "prepare", datasets: [made.created] });
    setCollecting(null);
    if (missed > 0) setNotice(`${missed} of her pictures couldn’t be added.`);
    props.onDataset(made.created);
  };
  const askForLora = (who: Woman) => props.onConfirm({
    title: `Create a LoRA of ${who.name}?`,
    body: `Copies of her ${Math.min(who.images, MOST_FOR_LORA)} newest pictures go into a new dataset in the Training Studio. Nothing is trained before you start it there. ${who.images < 15 ? "15 to 30 different pictures work best, so you may want to make more of her first. " : ""}When the training is finished, add the LoRA to her under Saved Characters.`,
    action: "Create Dataset", onConfirm: () => void startLora(who),
  });
  const changedDraft = editingWoman !== null && JSON.stringify({ ...editingWoman.draft, locks: [] }) !== JSON.stringify({ ...(JSON.parse(editingWoman.start) as Draft), locks: [] });
  const askToRemove = (who: Woman) => props.onConfirm({ title: `Remove ${who.name} from Women Studio?`, body: isCreated(who.id) ? "Her pictures stay in the history, and you can bring her back under Saved Characters." : "Her LoRA files and all of her pictures stay on this computer. You can add her again at any time.", action: "Remove", risky: true, onConfirm: () => void act("remove", { id: who.id }).then((done) => done && setEditingWoman((now) => (now?.draft.id === who.id ? null : now))) });
  const editing = open?.kind === "edit" || open?.kind === "gallery" ? women.find(({ id }) => id === open.id) : undefined;
  const button = "btn rounded-xl px-2";
  // A photograph is needed to begin with: the one on the stage, or the one on her card.
  const onStage = job?.status === "completed" && job.media === "image" ? job.id : null;
  const regenerateButton = woman && (
    <button type="button" className={`${button} col-span-2 border-cobalt text-cobalt`} disabled={!onStage && !woman.cover} title={!onStage && !woman.cover ? "She needs a photograph first." : "Makes a new photograph of her from this one, and compares both."} onClick={() => setOpen({ kind: "regenerate", session: { id: woman.id, source: onStage ? { job: onStage } : null, onStage, form: null, cloud: null, batch: null, shown: null } })}>Regenerate Woman</button>
  );
  /** What a photograph shows, as far as it was written down. */
  const beforeOf = (source: Source) => {
    const id = source ? ("job" in source ? source.job : (photographs.find((each) => each.id === source.of)?.woman?.regenerated?.job ?? null)) : (woman?.portrait?.job ?? null);
    const made = photographs.find((each) => each.id === id);
    const [, model, image] = (!source && /^\/api\/previews\/file\?model=(\d+)&image=(\d+)/.exec(woman?.cover ?? "")) || [];
    const reference = made?.woman?.reference ?? (image ? { model: Number(model), image: Number(image) } : null);
    return { look: made?.woman?.look ?? AUTO_LOOK, scene: (reference && cards?.find(({ key }) => key === keyOf(reference))?.scene) ?? null };
  };
  const source = prefs.reference && cards?.find(({ key }) => key === keyOf(prefs.reference!));

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl font-semibold">Women Studio</h2>
          <p className="mt-1 text-soft">{tab === "create" ? "Choose who she is. Everything else is filled in, and nothing is made before you ask for it." : "Choose a woman, then press Generate Image. Everything else is already set."}</p>
        </div>
        {state.training && (
          <p role="status" className="max-w-xl rounded-2xl bg-wash px-4 py-2.5 text-sm leading-relaxed">
            <strong className="font-semibold">The graphics card is training {state.training.name}</strong>, step {state.training.step} of {state.training.steps}
            {state.training.secondsLeft !== null && `, ${minutes(state.training.secondsLeft / 60)} left`}. {state.noGpu ? "" : "Photographs you start now wait safely and begin when this training ends."}
          </p>
        )}
      </div>
      <div role="tablist" aria-label="Women Studio" className="mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-2xl border border-line bg-card p-1">
        {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={`min-h-10 shrink-0 rounded-xl px-4 font-semibold whitespace-nowrap transition ${tab === id ? "bg-cobalt text-on-cobalt" : "text-soft hover:bg-wash hover:text-cobalt"}`} onClick={() => { if (id !== "create" && !changedDraft) setEditingWoman(null); setTab(id); }}>{label}</button>)}
      </div>
      {notice && <p role="alert" className="mb-4 rounded-xl border border-clay bg-clay-wash px-4 py-3">{notice}</p>}
      {tab === "gallery" ? (
        <PromptGallery
          cards={cards} progress={progress} act={actPrompts} women={women} selected={woman} chosen={women.some(({ id }) => id === chosen)} blocked={blocked} onConfirm={props.onConfirm}
          setupOf={(card, who) => configure(who, introduce(applyLook(card, wordsOf(who), prefsOf(who)), wordsOf(who), who.profile), models, extras)}
          onUse={wear}
          onSimilar={(card, who) => generate(who, { ...wear(card, who), seed: null })}
          onChange={(card, who, what) => (wear(card, who), setTimeout(() => setOpen({ kind: "change", what })))}
        />
      ) : tab === "create" ? (
        <Creator
          key={`create-${draft.id}`} draft={draft} saved={women.find(({ id }) => id === draft.id) ?? null} changed={changedDraft} names={women.map(({ name }) => name)} models={models} extras={extras} jobs={jobs} device={props.device}
          working={jobs.some(({ mode, status }) => mode === "local" && isPending(status))} busy={busy} cannot={state.noGpu}
          onDraft={setDraft} onSave={saveDraft}
          onGenerate={(next, wanted) => {
            const who = { id: next.id, loras: women.find(({ id }) => id === next.id)?.loras ?? [], profile: next.profile };
            const made = configure(who, wanted, models, extras);
            if (!busy && made) onGenerate(requestFor(who, wanted, made), 1);
          }}
          onReset={() => setDraft(editingWoman ? (JSON.parse(editingWoman.start) as Draft) : { ...newDraft(crypto.randomUUID()), id: fresh.id })}
          onExample={() => setDraft({ ...example(crypto.randomUUID()), id: draft.id })}
          onNew={() => setEditingWoman(null)} onOpen={photograph} onCancel={props.onCancel} onRetry={props.onRetry} onRecheck={props.onRecheck}
        />
      ) : tab === "saved" ? (
        <Saved
          women={women} removed={state.removed} candidates={state.candidates} act={act} making={making} blocked={blocked} onQuick={(each) => (photograph(each.id), generate(each, prefsOf(each)))} onPhotograph={({ id }) => photograph(id)} onEdit={(each) => (each.loras.length === 0 ? editDetails(each) : openCreator(each))} onRemove={askToRemove}
          onNew={() => (setEditingWoman(null), setTab("create"))}
          onCopy={(who) => {
            const { profile, prefs } = draftOf(who, prefsOf(who));
            setEditingWoman(null);
            setFresh({ ...newDraft(crypto.randomUUID()), profile, prefs });
            setTab("create");
          }}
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
            making={making} onQuick={quick}
            onEdit={(each) => (isCreated(each.id) && each.loras.length === 0 ? editDetails(each) : isCreated(each.id) ? openCreator(each) : setOpen({ kind: "edit", id: each.id }))}
            onAdd={() => openAdd(null)}
            notice={offers.length > 0 && (
              <div className="rounded-xl bg-wash p-3 text-sm leading-relaxed">
                <p>{offers.length === 1 ? `The training of ${offers[0].name} is finished.` : `${offers.length} new trainings are finished.`} Add {offers.length === 1 ? "her" : "them"} to the studio?</p>
                <div className="mt-2 flex flex-wrap gap-2">{offers.slice(0, 3).map((each) => <button key={each.sha256} type="button" className={button} onClick={() => openAdd(each)}>Add {each.name}</button>)}</div>
              </div>
            )}
          />
        </div>

        {woman ? (
          <>
            <Stage
              woman={woman} job={job} jobs={strip} total={onlySaved && saved.length > 0 ? saved.length : total} busy={busy} gallery={{ on: onlySaved && saved.length > 0, saved: saved.length, onToggle: () => (setShown(null), setOnlySaved(!onlySaved)) }} reference={job?.woman?.regenerated ? { src: `/api/uploads/${job.woman.regenerated.original}`, label: `before ${MODES[job.woman.regenerated.mode].label}`, title: "Original" } : pictureOf(job ? job.woman?.reference : prefs.reference, job ? imageOf(job) : undefined)}
              chosen={invented ? woman.portrait?.job : null}
              {...(invented && !woman.cover && { hint: "She has no profile picture. It is made from her profile when you ask for it.", first: <FirstPicture woman={woman} making={making.has(woman.id)} blocked={blocked} onQuick={quick} className="min-h-12 px-6 text-base" /> })}
              onShow={setShown} onMore={more} onCancel={props.onCancel} onRetry={(each) => (each.cloud ? again(each, 1) : props.onRetry(each))} onRecheck={props.onRecheck}
              actions={(fullScreen) => (
                <div className="mt-3 flex flex-wrap gap-2">
                  {job?.status === "completed" && (
                    <>
                      <a className={button} href={`${imageOf(job)}?download`} download>Download Image</a>
                      <button type="button" className={button} onClick={fullScreen}>Full Screen</button>
                      <button type="button" className={button} disabled={blocked} onClick={() => again(job, 1)}>Generate Similar</button>
                      <button type="button" className={button} disabled={blocked} onClick={() => again(job, 4)}>Generate 4 Variations</button>
                      {job.woman?.regenerated && <button type="button" className={`${button} border-cobalt text-cobalt`} onClick={() => setOpen({ kind: "regenerate", session: { id: woman.id, source: { of: job.id }, onStage: null, form: null, cloud: null, batch: job.woman!.regenerated!.batch, shown: job.id } })}>Compare with Original</button>}
                      <button type="button" className={button} aria-pressed={job.saved} onClick={() => void act("gallery", { id: woman.id, job: job.id, on: !job.saved }).then(refresh)}>{job.saved ? "♥ In her gallery" : "Save to Gallery"}</button>
                      <button type="button" className={button} onClick={() => void act("cover", { id: woman.id, job: job.id })}>{isCreated(woman.id) ? "Use as Profile Picture" : "Use as cover"}</button>
                    </>
                  )}
                  <button type="button" className={button} onClick={() => openInMixer(job?.status === "completed" && inMixer(job) ? { job: job.id } : { woman: woman.id })}>Open in LoRA Mixer</button>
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
                {!cannot && replacedModel(prefs, setup) && <p className="-mt-1 text-sm leading-relaxed text-clay">{replacedModel(prefs, setup)}</p>}
                <div className="grid grid-cols-2 gap-2">
                  {!invented && <button type="button" className={`${button} col-span-2`} disabled={blocked || cannot !== null} onClick={() => generate(woman, { ...prefs, seed: null })}>Generate Another</button>}
                  {!invented && regenerateButton}
                  <button type="button" className={button} disabled={blocked || cannot !== null} onClick={() => generate(woman, prefs, 4)}>Generate 4 Images</button>
                  <button type="button" className={button} disabled={blocked || cannot !== null} onClick={() => generate(woman, prefs, 8)}>Generate 8 Images</button>
                </div>
              </div>

              {invented && (
                <Same
                  key={`same-${woman.id}`} woman={woman} prefs={prefs} photographs={photographs} blocked={blocked || cannot !== null}
                  onKeep={(keep) => write(woman.id, { ...prefs, keep })}
                  onPhotograph={(next) => {
                    const wanted = { ...(next ? change(prefs, words, next, about(woman)) : prefs), seed: null };
                    if (next) write(woman.id, { ...wanted, seed: prefs.seed });
                    generate(woman, wanted);
                  }}
                  onAnew={() => generate(woman, { ...prefs, seed: null, keep: false })}
                  onProfilePicture={(job) => void act("cover", { id: woman.id, job: job.id })}
                >
                  {regenerateButton}
                  <button type="button" className={`${button} col-span-2`} disabled={woman.images === 0 || collecting !== null} title={woman.images === 0 ? "She needs pictures first." : "With a LoRA, a model knows her face by itself."} onClick={() => askForLora(woman)}>{collecting ?? "Create a LoRA of Her"}</button>
                </Same>
              )}

              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-card p-4">
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={`${button} col-span-2`} onClick={() => setTab("gallery")}>Choose a look from a photograph</button>
                  {(Object.keys(CHANGE_LABEL) as Change[]).filter((what) => !invented || !["clothing", "location", "pose", "expression"].includes(what)).map((what) => <button key={what} type="button" className={button} onClick={() => setOpen({ kind: "change", what })}>{CHANGE_LABEL[what]}</button>)}
                  <button type="button" className={`${button} col-span-2`} disabled={!setup} onClick={() => setOpen({ kind: "template" })}>Save as Template</button>
                  <button type="button" className={`${button} col-span-2 border-cobalt text-cobalt`} onClick={() => dress(surprise(prefs.look))}>Surprise Me</button>
                  <button type="button" className={button} onClick={() => dress(randomOutfit(prefs.look))}>Random Outfit</button>
                  <button type="button" className={button} onClick={() => dress(randomLocation(prefs.look))}>Random Location</button>
                  <button type="button" className={button} onClick={() => dress(randomStyle(prefs.look))}>Random Style</button>
                  <button type="button" className={`${button} ${prefs.improved ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} aria-pressed={prefs.improved} title="Adds details that make faces and skin look sharper. It works on this computer." onClick={() => write(woman.id, change(prefs, words, { improved: !prefs.improved }, about(woman)))}>{prefs.improved ? "Prompt improved" : "Improve Prompt"}</button>
                </div>
                <StyleCards chosen={prefs.look.style} examples={examples} onChoose={(style) => dress({ ...prefs.look, style })} />
                <div className="grid grid-cols-2 gap-3">
                  {(Object.keys(CHOICES) as Choice[]).map((choice) => (
                    <label key={choice} className="text-sm font-semibold">
                      {CHOICE_LABEL[choice]}
                      <select aria-label={CHOICE_LABEL[choice]} className={`${FIELD} mt-1 rounded-xl font-normal`} value={prefs.look[choice]} onChange={({ target }) => dress({ ...prefs.look, [choice]: target.value })}>
                        <option value="auto">{prefs.scene?.[PART[choice]!] ? "From this look" : "Automatic"}</option>
                        {Object.entries(CHOICES[choice]).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className={button} aria-pressed={known} onClick={() => void act("look", { id: woman.id, look: prefs.look, on: !known })}>{known ? "♥ Saved" : "Save Favorite"}</button>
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
              {setup && <Advanced key={woman.id} loras={woman.loras} prefs={prefs} setup={setup} device={props.device} working={jobs.some(({ mode, status }) => mode === "local" && isPending(status))} onChange={set} />}
            </section>
          </>
        ) : (
          <p className="rounded-2xl bg-wash p-6 leading-relaxed xl:col-span-2">Nobody is here yet. Use “Add Another Woman” to begin with one of your LoRAs. LoRAs whose Civitai pages describe a fictional woman appear by themselves, once their pictures are imported.</p>
        )}
      </div>
      )}

      {open?.kind === "add" && <AddWoman candidates={state.candidates} start={open.start} pictures={pictures} actFor={actFor} details={(close) => (
        <DetailsForm draft={fresh} {...details} onDraft={setFresh} onSave={saveDetails} onReset={() => setFresh(ready(newDraft(crypto.randomUUID()), { extras, taken: details.names }))} onMore={() => (setEditingWoman(null), setTab("create"), window.scrollTo({ top: 0 }))} onClose={close} />
      )} onAdded={(id) => (setOpen(null), localStorage.setItem(LAST, id), setChosen(id), setShown(null))} onClose={() => setOpen(null)} />}
      {open?.kind === "details" && (
        <Dialog wide="full" title={`Edit ${open.start.name}`} onClose={() => setOpen(null)}>
          {(close) => (
            <div className="mt-2">
              <DetailsForm
                editing draft={open.draft} {...details} onDraft={(change) => setOpen((now) => (now?.kind === "details" ? { ...now, draft: change(now.draft) } : now))} onSave={saveDetails} onReset={() => setOpen({ ...open, draft: open.start })}
                onMore={() => (setEditingWoman({ draft: open.draft, start: JSON.stringify(open.start) }), setTab("create"), window.scrollTo({ top: 0 }))} onClose={close}
              />
            </div>
          )}
        </Dialog>
      )}
      {open?.kind === "edit" && editing && (
        <EditWoman
          key={editing.id} woman={editing} prefs={prefsOf(editing)} models={models} extras={extras} pictures={pictures} actFor={actFor}
          onPrefs={(part) => write(editing.id, { ...prefsOf(editing), ...part })}
          onGallery={() => setTimeout(() => setOpen({ kind: "gallery", id: editing.id }))}
          onProfile={() => openCreator(editing)}
          onRemove={() => askToRemove(editing)}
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
                      // Who she is goes out of the text, and who the other one is comes in.
                      write(each.id, forWoman(change(prefs, words, {}, { ...about(woman), next: each.profile }), words, wordsOf(each), prefsOf(each)));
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
      {open?.kind === "regenerate" && woman?.id === open.session.id && (
        <Regenerate
          session={open.session} woman={woman} beforeOf={beforeOf} models={models} extras={extras} photographs={photographs} busy={busy} cannot={cannot} liveSetup={props.liveSetup} said={props.said} actFor={actFor}
          onSession={(change) => setOpen((now) => (now?.kind === "regenerate" ? { ...now, session: change(now.session) } : now))}
          onGenerate={onGenerate} onCancel={props.onCancel} onRecheck={props.onRecheck} onConfirm={props.onConfirm} onShow={(id) => (setShown(id), refresh())}
          onMixer={woman.loras.length > 0 ? () => openInMixer({ woman: woman.id }) : null}
          onClose={() => setOpen((now) => (now?.kind === "regenerate" ? null : now))}
        />
      )}
      {open?.kind === "template" && woman && setup && (
        <Dialog title="Save as Template" onClose={() => setOpen(null)}>
          {(close) => (
            <form className="mt-3 grid gap-3" onSubmit={(event) => {
              event.preventDefault();
              const starts = words.join(", ");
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
