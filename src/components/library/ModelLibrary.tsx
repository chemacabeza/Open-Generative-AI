import { useCallback, useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from "react";
import { isActive, type AppliedLora, type CatalogView, type LocalModel, type LocalState } from "@/lib/models";
import type { Confirmation } from "../ConfirmDialog";
import { CivitaiLoras } from "./CivitaiLoras";
import { Downloads } from "./Downloads";
import { HuggingFace } from "./HuggingFace";
import { Installed } from "./Installed";
import { KeyDialog } from "./KeyDialog";
import { Loras } from "./Loras";
import { useSend, type Send } from "./shared";
import type { PreviewLibrary } from "./usePreviews";

export const TABS = { installed: "Installed", hub: "Hugging Face", loras: "Local LoRAs", civitai: "My Civitai LoRAs", downloads: "Downloads" } as const;
export type Tab = keyof typeof TABS;

interface Props {
  tab: Tab;
  local: LocalState;
  catalog: CatalogView | null;
  pictures: PreviewLibrary;
  /** The chosen model, which decides what is compatible. */
  model: LocalModel | undefined;
  loras: readonly AppliedLora[];
  onTab: (tab: Tab) => void;
  onLocal: (state: LocalState) => void;
  onCatalog: (catalog: CatalogView) => void;
  onUse: (model: LocalModel) => void;
  onAddLora: (lora: AppliedLora) => void;
  /** Replaces the LoRAs of the image that is being set up. */
  onApplyLoras: (loras: AppliedLora[], model: LocalModel) => void;
  /** True where the desktop app's own windows and folders can't be opened. */
  inBrowser: boolean;
  /** Goes to the page that makes images. */
  onShowImage: () => void;
  onPrompt: (prompt: string) => void;
  /** Opens a picture for editing. */
  onReference: (url: string) => void;
  /** Shows a training dataset. */
  onDataset: (id: string) => void;
  onConfirm: (request: Confirmation) => void;
  onClose: () => void;
}

export interface ViewProps extends Props {
  send: Send;
  busy: boolean;
  /** Sends a change to the local models, and shows the new state. */
  change: (url: string, method: string, body?: object) => Promise<LocalState | null>;
  close: () => void;
  setProblem: Dispatch<SetStateAction<string | null>>;
  /** Reads the settings file again, and checks what depends on it. */
  recheck: () => Promise<void>;
  /** Opens the dialog for the Civitai key. */
  askForKey: () => void;
  /** Opens the dialog for the Hugging Face token. */
  askForToken: () => void;
  /** What happened to the token last. */
  tokenNote: string | null;
  /** What happened to the key last. */
  keyNote: string | null;
  /** Counts those checks. */
  checks: number;
  /** A row of its own below the scrolling part. */
  footer: HTMLElement | null;
  choices: Choices;
  onChoices: (choices: Choices) => void;
  /** Changes to the LoRAs that aren't applied yet, or null. */
  mix: readonly AppliedLora[] | null;
  onMix: (mix: readonly AppliedLora[]) => void;
}

/** What the user changed in the review of a batch, by file ID. */
export interface Choices {
  skipped: ReadonlySet<number>;
  upgrades: ReadonlySet<number>;
}

export function ModelLibrary(props: Props) {
  const { tab, onTab, local, onLocal, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const { send, problem, setProblem, working } = useSend();
  const [names] = useState(() => Object.keys(TABS) as Tab[]);
  const active = local.downloads.filter(isActive).length;

  const [choices, setChoices] = useState<Choices>({ skipped: new Set(), upgrades: new Set() });
  const [mix, setMix] = useState<readonly AppliedLora[] | null>(null);
  const [checks, setChecks] = useState(0);
  const [askingKey, setAskingKey] = useState<"civitai" | "hugging-face" | null>(null);
  const [tokenNote, setTokenNote] = useState<string | null>(null);
  const [keyNote, setKeyNote] = useState<string | null>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);

  useEffect(() => dialog.current?.showModal(), []);

  const recheck = useCallback(async () => {
    await fetch("/desktop/reload-settings", { method: "POST" }).catch(() => null);
    const response = await fetch("/api/local", { cache: "no-store" }).catch(() => null);
    if (response?.ok) onLocal((await response.json()) as LocalState);
    setChecks((count) => count + 1);
  }, [onLocal]);
  // Coming back from the settings file, or from connecting a drive.
  useEffect(() => {
    const back = () => void recheck();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [recheck]);

  const change = async (url: string, method: string, body?: object) => {
    const next = await send<LocalState>(url, method, body);
    if (next) onLocal(next);
    return next;
  };
  const choose = (next: Tab) => {
    setProblem(null);
    onTab(next);
  };
  const addLora = (lora: AppliedLora) => {
    props.onAddLora(lora);
    setMix((now) => (now && !now.some(({ sha256 }) => sha256 === lora.sha256) ? [...now, lora] : now));
  };
  const move = (event: KeyboardEvent) => {
    const at = names.indexOf(tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: names.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = names[(to + names.length) % names.length];
    choose(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  const View = { installed: Installed, hub: HuggingFace, loras: Loras, civitai: CivitaiLoras, downloads: Downloads }[tab];
  return (
    <>
    <dialog
      ref={dialog}
      onClose={({ target, currentTarget }) => target === currentTarget && onClose()} // in React, dialogs inside it report here too
      aria-labelledby="library-title"
      className={`m-auto h-[calc(100vh-2rem)] max-w-none ${tab === "loras" ? "w-[min(96rem,calc(100vw-2rem))]" : "w-[min(60rem,calc(100vw-2rem))]"} flex-col overflow-hidden rounded-tile border border-edge bg-card text-ink backdrop:bg-shade/45 open:flex`}
    >
      <div className="shrink-0 border-b border-line px-5 pt-5 sm:px-6">
        <div className="flex items-center justify-between gap-4">
          <h2 id="library-title" className="font-display text-2xl font-semibold">
            Model Library
          </h2>
          <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <div role="tablist" aria-label="Model Library" className="mt-3 flex flex-wrap gap-x-5" onKeyDown={move}>
          {names.map((name) => (
            <button
              key={name}
              id={`tab-${name}`}
              type="button"
              role="tab"
              aria-selected={tab === name}
              aria-controls="library-view"
              tabIndex={tab === name ? 0 : -1}
              className={`min-h-10 border-b-[3px] pb-1 font-medium ${tab === name ? "border-cobalt text-cobalt-deep" : "border-transparent text-soft"}`}
              onClick={() => choose(name)}
            >
              {TABS[name]}
              {name === "downloads" && active > 0 && ` (${active})`}
            </button>
          ))}
        </div>
      </div>
      <div id="library-view" role="tabpanel" aria-labelledby={`tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
        <div id="library-body" className="relative min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
        {problem && (
          <p role="alert" className="mb-4 rounded-tile border border-clay bg-clay-wash px-4 py-3 leading-relaxed break-words">
            {problem}
          </p>
        )}
        <View {...props} onAddLora={addLora} mix={mix} onMix={setMix} send={send} busy={working} change={change} close={() => dialog.current?.close()} setProblem={setProblem} recheck={recheck} checks={checks} askForKey={() => setAskingKey("civitai")} askForToken={() => setAskingKey("hugging-face")} tokenNote={tokenNote} keyNote={keyNote} footer={footer} choices={choices} onChoices={setChoices} />
        </div>
        <div ref={setFooter} className="shrink-0 border-t border-line px-5 py-3 empty:hidden sm:px-6" />
      </div>
    </dialog>
      {askingKey && (
        <KeyDialog
          service={askingKey}
          saved={askingKey === "civitai" ? local.civitaiKey : local.hubToken}
          onSaved={(note) => {
            (askingKey === "civitai" ? setKeyNote : setTokenNote)(note);
            return recheck();
          }}
          onClose={() => setAskingKey(null)}
        />
      )}
    </>
  );
}
