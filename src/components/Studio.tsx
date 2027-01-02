"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPending, type JobInput, type JobList, type JobView } from "@/lib/jobs";
import { findModel, isActive, localModelInfo, LORA_LIMITS, MODELS, modelsFor, settingsFor, type AppliedLora, type CatalogView, type LocalModel, type LocalState } from "@/lib/models";
import { againWith, sameAgain } from "@/lib/again";
import { studioPath } from "@/lib/studios";
import { addToOutbox, readOutbox, removeFromOutbox, type Outgoing } from "@/lib/outbox";
import { ConfirmDialog, type Confirmation } from "./ConfirmDialog";
import { isMaking, KINDS, LIBRARY_LABEL, madeInStudio, SECTION_LABEL, sectionOf, type Making, type Section } from "@/lib/sections";
import { isWan2gp } from "@/lib/wan2gp";
import { Wan2gpForm } from "./cloud/Wan2gpForm";
import { CloudForm, type CloudDraft } from "./CloudForm";
import { adjust, Controls } from "./Controls";
import { Dashboard } from "./Dashboard";
import { FooocusStudio } from "./FooocusStudio";
import { History } from "./History";
import { ModelLibrary, type Tab } from "./library/ModelLibrary";
import { usePreviews } from "./library/usePreviews";
import { LocalEditor } from "./LocalEditor";
import { LoraPicker } from "./LoraPicker";
import { Pictures } from "./LoraPicture";
import { LoraMixer } from "./mixer/LoraMixer";
import { withoutWords } from "@/lib/women";
import { PhotosStudio } from "./photos/PhotosStudio";
import { Preview } from "./Preview";
import { Queue } from "./Queue";
import { Settings } from "./Settings";
import { Sidebar } from "./Sidebar";
import { TrainingStudio } from "./training/TrainingStudio";
import { WomenStudio } from "./women/WomenStudio";
import { useJobs } from "./useJobs";
import { isOpen, openInMixer, replaceRoute, useRoute } from "./useRoute";

const DEFAULT_INPUT: JobInput = { mode: "demo", model: modelsFor("demo")[0].id, prompt: "", aspectRatio: "1:1" };

// How often to look for a request before concluding the server never got it.
const LOOKUPS = 5;
const LOOKUP_DELAY_MS = 700;

const EMPTY: Partial<Record<Making, { title: string; text: string }>> = {
  editing: { title: "Your changed picture will appear here", text: "Choose a picture and describe the result you want." },
  video: { title: "Your first video will appear here", text: "Choose a model and describe the video. Every video uses MuAPI credits." },
  audio: { title: "Your first sound will appear here", text: "Choose a model for music, speech or sound. Every one uses MuAPI credits." },
};

/** Batches differ by seed. A chosen seed is the first of them. */
const nth = (input: JobInput, at: number): JobInput => (at === 0 || !input.settings || input.settings.seed === null ? input : { ...input, settings: { ...input.settings, seed: (input.settings.seed + at) % 4294967296 } });

/** The form knows one prompt for the whole picture, and no picture to start from. */
const withoutEdit = (input: JobInput): JobInput => {
  if (!input.settings?.edit && !input.settings?.people && !input.settings?.mixer) return input;
  const settings = { ...input.settings };
  delete settings.edit;
  delete settings.people;
  delete settings.mixer;
  return { ...input, settings };
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const localInput = (model: LocalModel): JobInput => ({ ...DEFAULT_INPUT, mode: "local", model: model.id, settings: settingsFor(model.variant) });

/** The model chosen last, or else any that is ready. */
const firstChoice = ({ models, selected }: LocalState) =>
  models.find(({ id, available }) => available && id === selected) ?? models.find(({ available }) => available);

interface Props {
  /** The section of the address that was opened. */
  home: Section;
  initial: JobList;
  liveSetup: string | null;
  /** True in a browser, where the desktop app's own windows and folders can't be opened. */
  inBrowser: boolean;
  /** Null in the web version, which has no engine. */
  initialLocal: LocalState | null;
}

/** On the form, a picture belongs to nobody. */
const withoutWoman = ({ woman, ...input }: JobInput): JobInput => (void woman, input);

/** Where something is made. */
type Place = "studio" | "cloud" | "wan2gp";

export function Studio({ home, initial, liveSetup, inBrowser, initialLocal }: Props) {
  const { jobs, total, offline, put, drop, refresh, showMore } = useJobs(initial);
  const [local, setLocal] = useState(initialLocal);
  const [catalog, setCatalog] = useState<CatalogView | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tab, setTab] = useState<Tab | null>(null);
  const [picking, setPicking] = useState(false);
  const pictures = usePreviews(local !== null);
  // Never opens on MuAPI Cloud, so credits are only used after choosing it.
  const [input, setInput] = useState(() => {
    const ready = initialLocal && !initialLocal.demo && firstChoice(initialLocal);
    return ready ? localInput(ready) : DEFAULT_INPUT;
  });
  const { section, id: routed } = useRoute(home);
  const [ownDrafts, setOwnDrafts] = useState<Partial<Record<Making, CloudDraft>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<Making, CloudDraft>>>({});
  const [places, setPlaces] = useState<Partial<Record<Making, Place>>>({});
  const [toEdit, setToEdit] = useState<string | null>(null);
  const [dataset, setDataset] = useState<string | null>(null);
  const [count, setCount] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"sending" | "recovering" | null>(null);
  const [notice, setNotice] = useState<string | null>(() => {
    const wanted = initialLocal?.models.find(({ id }) => id === initialLocal.selected), first = initialLocal && firstChoice(initialLocal);
    return wanted && !wanted.available ? `The file of ${wanted.name}, the model you chose last, is missing or has changed.${first && !initialLocal.demo ? ` ${first.name} is chosen now.` : ""}` : null;
  });
  const [promptError, setPromptError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const sending = useRef(false); // blocks a second click before React re-renders
  const preview = useRef<HTMLDivElement>(null);
  const form = useRef(input);
  useEffect(() => void (form.current = input), [input]);

  const models = useMemo(() => [...MODELS, ...(local?.models ?? []).map(localModelInfo)], [local]);
  const lost = useMemo(() => new Set((local?.models ?? []).filter(({ available }) => !available).map(({ id }) => id)), [local]);
  const device = local && (local.devices.find(({ id }) => id === local.device)?.name ?? local.automatic);

  const making = isMaking(section) ? section : null;
  const mine = useMemo(() => (making ? jobs.filter((job) => sectionOf(job) === making) : []), [jobs, making]);
  const selected = mine.find((job) => job.id === routed) ?? mine.find((job) => job.id === selectedId) ?? mine[0] ?? null;

  const accept = useCallback(
    (job: JobView) => {
      removeFromOutbox(job.id);
      put(job);
      setSelectedId(job.id);
      setNotice(null);
      replaceRoute(job.woman && isOpen("women") ? "women" : job.settings?.mixer && isOpen("mixer") ? "mixer" : sectionOf(job)); // the picture appears where it was asked for
    },
    [put],
  );

  /** Finds out what happened to a request whose answer was lost. Only ever reads. */
  const reconcile = useCallback(
    async (requestId: string) => {
      setBusy("recovering");
      for (let missing = 0, unreachable = 0; missing < LOOKUPS; ) {
        try {
          const response = await fetch(`/api/jobs/${requestId}`, { cache: "no-store" });
          if (response.ok) return accept((await response.json()) as JobView);
          if (response.status === 410) return removeFromOutbox(requestId);
          if (response.status !== 404) throw new Error();
          missing++;
          unreachable = 0;
        } catch {
          unreachable++;
          setNotice("The studio server isn’t answering. Your request is saved here and will be checked when it’s back.");
        }
        await pause(Math.min(LOOKUP_DELAY_MS * 2 ** unreachable, 10_000));
      }
      removeFromOutbox(requestId);
      setNotice("Your last request never reached the studio server, so nothing was made or charged. Your prompt is still here.");
    },
    [accept],
  );

  // After a reload, settle anything this browser sent without hearing back.
  useEffect(() => {
    const settle = async (outgoing: Outgoing[]) => {
      if (sending.current || outgoing.length === 0) return;
      sending.current = true;
      const last = outgoing[outgoing.length - 1].input;
      if (last.cloud) setDrafts((now) => ({ ...now, [sectionOf(last)]: { ...last.cloud, prompt: last.prompt } }));
      else if (!last.woman) setInput(withoutEdit(last));
      for (const { requestId } of outgoing) await reconcile(requestId);
      sending.current = false;
      setBusy(null);
    };
    void settle(readOutbox());
  }, [reconcile]);

  const send = async (input: JobInput, times = 1) => {
    if (sending.current) return;
    sending.current = true;
    setBusy("sending");
    setNotice(null);
    preview.current?.scrollIntoView({ block: "nearest" });
    try {
      // One after the other, each under its own ID. The first that isn't accepted ends the batch.
      for (let at = 0; at < times; at++) if (!(await sendOne(nth(input, at)))) break;
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };

  const sendOne = async (input: JobInput): Promise<boolean> => {
    const requestId = crypto.randomUUID();
    try {
      addToOutbox({ requestId, input }); // before the network call
      const response = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, ...input }),
      }).catch(() => null);

      if (response?.ok) {
        accept((await response.json()) as JobView);
        return true;
      }
      if (response && response.status < 500) {
        removeFromOutbox(requestId);
        const { error } = (await response.json().catch(() => ({}))) as { error?: string };
        setNotice(error ?? "The studio couldn’t accept this request. Nothing was charged.");
      } else await reconcile(requestId);
    } catch {
      await reconcile(requestId);
    }
    return false;
  };

  const generate = () => {
    if (sending.current) return;
    if (!input.prompt.trim()) {
      setPromptError("Write a prompt first.");
      document.getElementById("prompt")?.focus();
      return;
    }
    make(input, input.mode === "live" ? 1 : count);
  };

  /** Every way of making something ends here, so none can skip the warning. */
  const make = (input: JobInput, times: number) => {
    if (sending.current) return;
    if (input.mode === "live" && jobs.some((job) => job.mode === "live" && job.status === "unconfirmed")) {
      setConfirmation({
        title: "You could be charged twice",
        body: "An earlier cloud request is still unconfirmed and may already have been charged. Generating now starts a new, separate request that can also be charged.",
        action: "Generate anyway",
        risky: true,
        onConfirm: () => void send(input, times),
      });
      return;
    }
    void send(input, times);
  };

  const reuse = (job: JobView) => {
    const place = sectionOf(job);
    const studio = madeInStudio(job);
    if (studio) return window.location.assign(studioPath(studio)); // its own page remembers what was typed there
    if (job.cloud) {
      setPlaces((now) => ({ ...now, [place]: isWan2gp(job.cloud!.tool) ? "wan2gp" : "cloud" }));
      if (isWan2gp(job.cloud.tool)) {
        setOwnDrafts((now) => ({ ...now, [place]: { ...job.cloud!, prompt: job.prompt } }));
        replaceRoute(place);
        setSelectedId(job.id);
        return setNotice("Settings copied. Generate runs Wan2GP again.");
      }
      setDrafts((now) => ({ ...now, [place]: { ...job.cloud!, prompt: job.prompt } }));
      replaceRoute(place);
      setSelectedId(job.id);
      setNotice(liveSetup === null ? "Settings copied. Generate will use credits." : "Settings copied. MuAPI Cloud isn’t set up, so it can’t be made again now.");
      return;
    }
    if (job.settings?.edit) {
      setPlaces((now) => ({ ...now, editing: "studio" }));
      setToEdit(`/api/uploads/${job.settings.edit.image}`);
    }
    // A model that was removed and added again is still the same file.
    const file = local?.models.find(({ id }) => id === job.model) ?? local?.models.find(({ sha256 }) => sha256 !== null && sha256 === job.provenance?.sha256);
    const model = job.mode === "local" ? (file?.id ?? "") : job.model;
    const usable = findModel(model, models) && (job.mode !== "live" || liveSetup === null);
    const was = job.provenance;
    const missing = [
      ...(file && !file.available ? [`the model file ${file.path}`] : []),
      ...(file?.sha256 && was?.sha256 && file.sha256 !== was.sha256 ? [`the exact model file (${file.path} has changed since)`] : []),
      ...(job.settings?.loras ?? []).filter(({ sha256 }) => !local?.loras.some((lora) => lora.sha256 === sha256)).map(({ name, versionName, sha256 }) => `the LoRA ${name}${versionName ? ` ${versionName}` : ""} (SHA-256 ${sha256.slice(0, 12)})`),
    ];
    setInput(
      usable
        ? withoutEdit({ mode: job.mode, model, prompt: job.prompt, aspectRatio: job.aspectRatio, settings: job.settings })
        : { ...DEFAULT_INPUT, prompt: job.prompt },
    );
    setPromptError(null);
    setNotice(
      !usable
        ? job.mode === "local"
          ? `The local model ${job.modelName ?? ""}${was ? ` (${was.file})` : ""} isn’t in your list anymore, so only the prompt was reused.`
          : "MuAPI Cloud isn’t set up, so only the prompt was reused."
        : job.mode === "live"
          ? "Settings copied, with MuAPI Cloud on. Generate will use credits."
          : missing.length > 0
            ? `Settings copied, but this is missing: ${missing.join("; ")}.`
            : null,
    );
    document.getElementById("prompt")?.focus();
  };

  const copy = async (job: JobView) => {
    try {
      await navigator.clipboard.writeText(job.prompt);
      setCopiedId(job.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setNotice("The browser blocked copying. Select the prompt text to copy it yourself.");
    }
  };

  const remove = async (job: JobView) => {
    const response = await fetch(`/api/jobs/${job.id}`, { method: "DELETE" }).catch(() => null);
    if (response?.ok) {
      drop(job.id);
      void refresh();
    } else setNotice("The image couldn’t be deleted. Try again.");
  };

  const askToDelete = (job: JobView) =>
    setConfirmation({
      title: job.status === "completed" ? "Delete this image?" : "Remove this from your history?",
      body:
        job.status === "completed"
          ? "The image file and its history entry will be permanently removed from this computer."
          : job.status === "unconfirmed"
            ? "This only removes the entry here. If the provider did start the image, it can’t be recovered through the studio."
            : "This entry has no image.",
      action: "Delete",
      risky: true,
      onConfirm: () => void remove(job),
    });

  const recheck = async (job: JobView) => {
    const response = await fetch(`/api/jobs/${job.id}/recheck`, { method: "POST" }).catch(() => null);
    if (response?.ok) put((await response.json()) as JobView);
    else setNotice("The studio server isn’t answering. Try again in a moment.");
  };

  const cancel = async (job: JobView) => {
    const response = await fetch(`/api/jobs/${job.id}/cancel`, { method: "POST" }).catch(() => null);
    if (response?.ok) put((await response.json()) as JobView);
    else setNotice("The image couldn’t be canceled. Try again.");
  };

  /** Only for local images, which cost nothing. Starts a new job with the same settings. */
  const retry = (job: JobView) => {
    if (job.cloud || findModel(job.model, models)) void send(sameAgain(job));
    else setNotice("That local model isn’t in your list anymore. Choose another one, then generate again.");
  };

  const keep = async (job: JobView) => {
    const response = await fetch(`/api/jobs/${job.id}/accept`, { method: "POST" }).catch(() => null);
    if (response?.ok) put((await response.json()) as JobView);
    else setNotice("The image couldn’t be marked as kept. It is still in your history. Try again.");
  };

  /** The form is for the next picture. What was made before, perhaps in the LoRA Mixer, has a model of its own. */
  const otherModel = (job: JobView | null) => {
    const to = input.mode === "local" ? findModel(input.model, models) : undefined, file = local?.models.find(({ id }) => id === input.model);
    if (!job || job.mode !== "local" || job.cloud || !to || !file || to.id === job.model) return null;
    return { label: to.label, input: againWith(job, findModel(job.model, models), to, file, local?.loras ?? []) };
  };

  const changeLocal = useCallback((next: LocalState) => {
    setLocal(next);
    const now = form.current, first = firstChoice(next);
    if (now.mode === "local" && now.model && !next.models.some(({ id }) => id === now.model)) setNotice(`The chosen model isn’t in your list anymore.${first ? ` ${first.name} is chosen now.` : ""}`);
    setInput((now) => {
      const first = firstChoice(next);
      if (now.mode !== "local" || next.models.some(({ id }) => id === now.model)) return now;
      return first ? { ...localInput(first), prompt: now.prompt } : { ...now, model: "" };
    });
  }, []);

  /** Starts with this model next time too. If saving fails, only that is lost. */
  const remember = (model: string) => {
    setLocal((now) => now && { ...now, selected: model });
    void fetch("/api/local/selected", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }) }).catch(() => undefined);
  };

  const use = (model: LocalModel) => {
    setInput((now) => ({ ...localInput(model), prompt: now.prompt, settings: adjust(now.settings, findModel(now.model, models)?.variant, model.variant) }));
    remember(model.id);
  };

  /** Adds it to the form, switched off when there was no model to use it with. */
  const addLora = (lora: AppliedLora) =>
    setInput((now) => {
      const model = local && (local.models.find(({ id }) => id === now.model) ?? firstChoice(local));
      const next = now.mode === "local" || !model ? now : { ...localInput(model), prompt: now.prompt };
      const loras = next.settings?.loras ?? [];
      if (!next.settings || loras.length >= LORA_LIMITS.count || loras.some(({ sha256 }) => sha256 === lora.sha256)) return now;
      return { ...next, settings: { ...next.settings, loras: [...loras, lora] } };
    });

  /** What the library checked replaces the form's LoRAs. Everything else in the form stays. */
  const applyLoras = (loras: AppliedLora[], model: LocalModel) =>
    setInput((now) => {
      const next = now.mode === "local" && now.model === model.id && now.settings ? now : { ...localInput(model), prompt: now.prompt };
      return { ...next, settings: { ...next.settings!, loras } };
    });

  const hasLocal = local !== null;
  useEffect(() => {
    if (!hasLocal) return;
    void fetch("/api/civitai", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<CatalogView>) : null))
      .then((next) => next && setCatalog((now) => now ?? next), () => undefined);
  }, [hasLocal]);

  // Downloads and file checks go on in the background, whatever is open here.
  const following = local !== null && (tab !== null || picking || local.checking > 0 || local.downloads.some(isActive));
  useEffect(() => {
    if (!following) return;
    const timer = setInterval(async () => {
      const response = await fetch("/api/local", { cache: "no-store" }).catch(() => null);
      if (response?.ok) changeLocal((await response.json()) as LocalState);
    }, 1000);
    return () => clearInterval(timer);
  }, [following, changeLocal]);

  /** The last model used here, or the first that is ready. */
  const editInput = (): JobInput => {
    const ready = local && firstChoice(local);
    return input.mode === "local" || !ready ? input : { ...localInput(ready), prompt: input.prompt };
  };
  const editPicture = (job: JobView, part: number) => editFrom(`/api/jobs/${job.id}/image${part ? `?file=${part}` : ""}`, job.prompt.slice(0, 2000));
  const editFrom = (url: string, prompt?: string) => {
    setToEdit(url);
    setPlaces((now) => ({ ...now, editing: "studio" }));
    if (local) setInput({ ...editInput(), ...(prompt !== undefined && { prompt }) });
    window.location.hash = "#/editing";
  };

  const takePrompt = (prompt: string) => {
    setInput((now) => ({ ...now, prompt: prompt.slice(0, 2000) }));
    setPromptError(null);
    window.location.hash = "#/image";
  };
  const showDataset = (id: string) => {
    setDataset(id);
    window.location.hash = "#/training";
  };
  const recent = useMemo(() => [...new Set(jobs.flatMap(({ settings }) => (settings?.loras ?? []).map(({ sha256 }) => sha256)))], [jobs]);

  const openImages = async () => {
    const response = await fetch("/desktop/open-images", { method: "POST" }).catch(() => null);
    if (!response?.ok) setNotice("The image folder couldn’t be opened. Try again.");
  };

  // The cloud studios have pages of their own, whose links to the library lead here.
  useEffect(() => {
    const open = () => {
      const [, wanted] = /^#\/library\/([a-z]+)$/.exec(window.location.hash) ?? [];
      if (!hasLocal || !wanted || !Object.hasOwn(LIBRARY_LABEL, wanted)) return;
      setTab(wanted as Tab);
      replaceRoute("dashboard");
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [hasLocal]);

  const message = notice ?? (offline ? "The studio server isn’t answering. Trying to reconnect." : null);

  const pending = (section: Making) => jobs.filter((job) => isPending(job.status) && sectionOf(job) === section).length;
  const choices: Place[] = making === "video" ? ["cloud", "wan2gp"] : making === "image" ? ["studio", "cloud", "wan2gp"] : making === "editing" && local ? ["studio", "cloud"] : ["cloud"];
  const place = (making && places[making]) ?? choices[0];
  const cloud = place === "cloud";
  const open = (job: JobView) => {
    setSelectedId(job.id);
    replaceRoute(sectionOf(job));
    preview.current?.scrollIntoView({ block: "nearest" });
  };

  return (
    <Pictures value={pictures.previews}>
    <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <Sidebar
        section={section}
        library={local && { open: tab, onOpen: setTab }}
        training
        counts={{ mixer: jobs.filter((job) => job.settings?.mixer && isPending(job.status)).length, women: jobs.filter((job) => job.woman && isPending(job.status)).length, image: pending("image"), editing: pending("editing"), video: pending("video"), audio: pending("audio"), queue: jobs.filter((job) => isPending(job.status)).length, downloads: local?.downloads.filter(isActive).length }}
        onSettings={() => setSettingsOpen(true)}
      />

      <main tabIndex={-1} className="outline-none mx-auto w-full max-w-[1500px] min-w-0 px-4 pt-6 pb-28 lg:px-8 lg:pb-16">
        {message && (
          <p role="alert" className="mb-5 rounded-tile border border-clay bg-clay-wash px-4 py-3 leading-relaxed">
            {message}
          </p>
        )}
        {section === "dashboard" && <Dashboard jobs={jobs} total={total} local={local} device={device} liveSetup={liveSetup} />}
        {section === "queue" && <Queue jobs={jobs} onCancel={cancel} onRecheck={recheck} />}
        {section === "training" && (
          <TrainingStudio
            key={dataset}
            start={dataset}
            inBrowser={inBrowser}
            creator={catalog?.creator ?? ""}
            onUse={async (job) => {
              // The LoRA, and perhaps its base model, are newer than what this page knows.
              const next = await fetch("/api/local", { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<LocalState>) : null), () => null);
              const base = next?.models.filter(({ available, family }) => available && family === "sdxl");
              const model = base?.find(({ id }) => id === input.model) ?? base?.find(({ path }) => path.endsWith("/sd_xl_base_1.0.safetensors")) ?? base?.[0];
              if (!next || !model) return setNotice("Local AI has no SDXL model to use this LoRA with. Add one under Local Models.");
              setNotice(null);
              setLocal(next);
              applyLoras([{ sha256: job.output!.sha256, name: job.name, strength: 0.8, modelId: null, versionId: null, versionName: null }], model);
              window.location.hash = "#/image";
            }}
          />
        )}
        {section === "women" && (
          <WomenStudio
            local={local}
            device={device ?? ""}
            jobs={jobs}
            busy={busy !== null}
            pictures={pictures}
            inBrowser={inBrowser}
            onGenerate={make}
            onCancel={cancel}
            onRetry={retry}
            onRecheck={recheck}
            onDelete={askToDelete}
            onOpenFolder={inBrowser ? null : openImages}
            onLocal={changeLocal}
            onPrompt={takePrompt}
            onReference={(url) => editFrom(url)}
            onDataset={showDataset}
            onConfirm={setConfirmation}
            liveSetup={liveSetup}
            said={notice}
            onRefresh={refresh}
          />
        )}
        {section === "mixer" && (local ? (
          <LoraMixer
            local={local} catalog={catalog} pictures={pictures} jobs={jobs} busy={busy !== null} recent={recent}
            onGenerate={(next) => make(next, 1)} onCancel={cancel} onEdit={(job) => editPicture(job, 0)} onAccept={keep} onDelete={askToDelete} onConfirm={setConfirmation} onLocal={changeLocal}
          />
        ) : <p className="rounded-2xl bg-wash p-6 leading-relaxed">The LoRA Mixer makes its pictures with Local AI, which is part of the desktop app and of the Docker version.</p>)}
        {section === "fooocus" && <FooocusStudio onConfirm={setConfirmation} />}
        {section === "photos" && <PhotosStudio opened={routed} loras={local?.loras ?? []} inBrowser={inBrowser} onReference={(url) => editFrom(url)} onDataset={showDataset} onConfirm={setConfirmation} />}
        {section === "history" && <History jobs={jobs} total={total} selectedId={null} title="History" empty="Everything you make is kept here, on this computer." onOpen={open} onShowMore={showMore} onMixer={local ? (job) => openInMixer({ job: job.id }) : null} />}
        {making && (
          <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-2xl font-semibold">{SECTION_LABEL[making]}</h2>
              {making === "image" && local && place === "studio" && <button type="button" className="btn ml-auto" onClick={() => openInMixer({ loras: (input.settings?.loras ?? []).map(({ sha256, strength }) => ({ sha256, strength })), model: input.mode === "local" ? input.model : null })}>Open in LoRA Mixer</button>}
              {choices.length > 1 && (
                <div role="group" aria-label="Where to make it" className="flex">
                  {choices.map((each) => (
                    <button key={each} type="button" aria-pressed={place === each} className={`btn ${place === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setPlaces((now) => ({ ...now, [making]: each }))}>
                      {each === "cloud" ? "All cloud models" : each === "wan2gp" ? "Wan2GP (your computer)" : making === "image" ? "Studio" : "On this computer"}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="grid gap-8 lg:grid-cols-[21rem_minmax(0,1fr)]">
              {cloud ? (
                <CloudForm key={making} kinds={KINDS[making]} draft={drafts[making] ?? null} liveSetup={liveSetup} busy={busy !== null} onDraft={(draft) => setDrafts((now) => ({ ...now, [making]: draft }))} onGenerate={make} />
              ) : place === "wan2gp" ? (
                <Wan2gpForm key={making} kinds={KINDS[making]} draft={ownDrafts[making] ?? null} busy={busy !== null} onDraft={(draft) => setOwnDrafts((now) => ({ ...now, [making]: draft }))} onGenerate={make} />
              ) : making === "editing" && local ? (
                <LocalEditor
                  input={editInput()}
                  models={models}
                  device={device ?? ""}
                  local={local.models.find(({ id }) => id === editInput().model)}
                  working={jobs.some((job) => job.mode === "local" && isPending(job.status))}
                  known={local.loras}
                  catalog={catalog}
                  start={toEdit}
                  busy={busy !== null}
                  onChange={(next) => {
                    setInput(next);
                    if (next.model && next.model !== input.model) remember(next.model);
                  }}
                  onLibrary={setTab}
                  onLoras={() => setPicking(true)}
                  onGenerate={make}
                />
              ) : (
                <Controls
                  input={input}
                  liveSetup={liveSetup}
                  models={models}
                  device={device}
                  local={local?.models.find(({ id }) => id === input.model)}
                  usual={local ? (local.models.find(({ id }) => id === local.selected) ?? firstChoice(local))?.id : undefined}
                  lost={lost}
                  working={jobs.some((job) => job.mode === "local" && isPending(job.status))}
                  known={local?.loras ?? []}
                  catalog={catalog}
                  onLibrary={setTab}
                  onLoras={() => setPicking(true)}
                  busy={busy !== null}
                  promptError={promptError}
                  count={count}
                  onCount={setCount}
                  onChange={(next) => {
                    setInput(next);
                    setPromptError(null);
                    if (next.mode === "local" && next.model && next.model !== input.model) remember(next.model);
                  }}
                  onGenerate={generate}
                />
              )}
              <div ref={preview} className="min-w-0 scroll-mt-4 scroll-mb-24 lg:scroll-mb-4">
                <Preview
                  job={selected}
                  busy={busy}
                  copied={selected !== null && copiedId === selected.id}
                  onCopy={copy}
                  onReuse={reuse}
                  onDelete={askToDelete}
                  onRecheck={recheck}
                  onCancel={cancel}
                  onRetry={retry}
                  onAccept={keep}
                  chosen={otherModel(selected)}
                  onMake={(next) => make(next, 1)}
                  onOpenFolder={local && !inBrowser ? openImages : null}
                  onEdit={local ? editPicture : null}
                  onMixer={local ? (job) => openInMixer({ job: job.id }) : null}
                  empty={EMPTY[making]}
                />
              </div>
            </div>
            <History
              jobs={mine}
              total={making === "image" ? total - (jobs.length - mine.length) : mine.length}
              selectedId={selected?.id ?? null}
              title={making === "video" ? "Recent videos" : making === "audio" ? "Recent sounds" : "Recent images"}
              empty={making === "video" || making === "audio" ? "What you make is kept here, on this computer." : undefined}
              onOpen={open}
              onShowMore={showMore}
              onMixer={local ? (job) => openInMixer({ job: job.id }) : null}
            />
          </>
        )}
      </main>

      {settingsOpen && (
        <Settings
          inBrowser={inBrowser}
          local={local}
          liveSetup={liveSetup}
          onLocal={changeLocal}
          onLibrary={() => {
            setSettingsOpen(false);
            setTab("installed");
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {picking && local && (
        <LoraPicker
          local={local}
          catalog={catalog}
          pictures={pictures}
          model={local.models.find(({ id }) => id === input.model) ?? firstChoice(local)}
          loras={input.settings?.loras ?? []}
          recent={recent}
          inBrowser={inBrowser}
          onLoras={applyLoras}
          onLocal={changeLocal}
          onPrompt={takePrompt}
          onReference={(url) => editFrom(url)}
          onDataset={showDataset}
          onLibrary={() => setTab("loras")}
          written={input.prompt}
          onInput={(next) => (setInput(withoutWoman(next)), remember(next.model))}
          onGenerate={(next) => make(next, 1)}
          onWords={(wanted, gone) => setInput((now) => {
            const rest = withoutWords(now.prompt, gone);
            const lower = rest.toLowerCase();
            const missing = wanted.filter((word) => !lower.includes(word.toLowerCase()));
            return { ...now, prompt: [...missing, rest].filter(Boolean).join(", ").slice(0, 2000) };
          })}
          onClose={() => setPicking(false)}
        />
      )}
      {tab && local && (
        <ModelLibrary
          tab={tab}
          local={local}
          catalog={catalog}
          pictures={pictures}
          model={local.models.find(({ id }) => id === input.model) ?? firstChoice(local)}
          loras={input.settings?.loras ?? []}
          onTab={setTab}
          onLocal={changeLocal}
          onCatalog={setCatalog}
          onUse={use}
          onAddLora={addLora}
          onApplyLoras={applyLoras}
          inBrowser={inBrowser}
          onShowImage={() => {
            window.location.hash = "#/image";
          }}
          onPrompt={takePrompt}
          onReference={(url) => editFrom(url)}
          onDataset={showDataset}
          onConfirm={setConfirmation}
          onClose={() => setTab(null)}
        />
      )}
      {confirmation && <ConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />}
    </div>
    </Pictures>
  );
}
