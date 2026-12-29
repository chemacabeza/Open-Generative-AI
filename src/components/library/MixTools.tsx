import { useEffect, useId, useRef, useState } from "react";
import type { CopyFormat } from "@/lib/loraList";
import type { LoraMix } from "@/lib/models";
import { FIELD, plural } from "./shared";

const LINK = "font-medium text-cobalt underline underline-offset-4";

/** Copies the mix as text. It never touches the image settings. */
export function CopyMix({ formats }: { formats: CopyFormat[] }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<{ said: string; blocked?: string } | null>(null);
  const id = useId();
  const copy = async ({ label, text }: CopyFormat) => {
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      setNote({ said: `${label} copied.` });
    } catch {
      setNote({ said: "Copying was blocked. Select the text instead:", blocked: text });
    }
  };
  return (
    <div className="mt-3">
      <button
        type="button"
        className="btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          setNote(null);
        }}
      >
        Copy mix
      </button>
      <div id={id} hidden={!open} className="mt-2 rounded-tile border border-line p-3 text-sm">
        <ul aria-label="Copy as" className="grid gap-1.5">
          {formats.map((format) => (
            <li key={format.id}>
              <button type="button" className={`${LINK} min-h-8 text-left disabled:cursor-not-allowed disabled:text-soft disabled:no-underline`} disabled={format.text === null} aria-describedby={`${id}-${format.id}`} onClick={() => void copy(format)}>
                {format.label}
              </button>
              <p id={`${id}-${format.id}`} className="text-soft empty:hidden">
                {format.why ?? (format.id === "tags" ? "For other programs. This app doesn’t accept tags in prompts." : null)}
              </p>
            </li>
          ))}
        </ul>
        <p role="status" className="mt-2 empty:hidden">
          {note?.said}
        </p>
        {note?.blocked !== undefined && <textarea readOnly aria-label="Text to copy" rows={4} className={`${FIELD} mt-1 py-2`} value={note.blocked} onFocus={({ target }) => target.select()} />}
      </div>
    </div>
  );
}

interface MixesProps {
  mixes: readonly LoraMix[];
  busy: boolean;
  title?: string;
  onLoad: (mix: LoraMix) => void;
  onDelete: (mix: LoraMix) => void;
  /** False when it couldn't be saved. */
  onRename: (mix: LoraMix, name: string) => Promise<boolean>;
}

export function SavedMixes({ mixes, busy, title = "Saved mixes", onLoad, onDelete, onRename }: MixesProps) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const back = useRef<string | null>(null);
  // Closing the form returns to the button that opened it.
  useEffect(() => {
    if (renaming !== null || back.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-rename="${back.current}"]`)?.focus();
    back.current = null;
  }, [renaming]);
  const close = (id: string) => {
    back.current = id;
    setRenaming(null);
  };
  if (mixes.length === 0) return null;
  return (
    <>
      <h4 className="mt-5 text-sm font-semibold">{title}</h4>
      <ul ref={list} aria-label={title} className="mt-1 divide-y divide-line border-y border-line">
        {mixes.map((mix) => (
          <li key={mix.id} className="py-2 text-sm">
            {renaming === mix.id ? (
              <RenameForm mix={mix} others={mixes.filter((each) => each !== mix)} onClose={() => close(mix.id)} onRename={(name) => onRename(mix, name)} />
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-3">
                  <button type="button" className={`${LINK} min-w-0 text-left break-words`} aria-label={`Load ${mix.name}`} onClick={() => onLoad(mix)}>
                    {mix.name}
                  </button>
                  <span className="shrink-0 text-soft">{plural(mix.loras.length, "LoRA")}</span>
                </div>
                <div className="mt-1 flex gap-4">
                  <button type="button" data-rename={mix.id} className={LINK} aria-label={`Rename ${mix.name}`} onClick={() => setRenaming(mix.id)}>
                    Rename
                  </button>
                  <button type="button" className={LINK} disabled={busy} aria-label={`Delete ${mix.name}`} onClick={() => onDelete(mix)}>
                    Delete
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function RenameForm({ mix, others, onClose, onRename }: { mix: LoraMix; others: LoraMix[]; onClose: () => void; onRename: (name: string) => Promise<boolean> }) {
  const [name, setName] = useState(mix.name);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => input.current?.select(), []);

  const storing = useRef(false);
  const store = async (title: string) => {
    storing.current = true;
    const done = await onRename(title);
    storing.current = false;
    return done;
  };
  const submit = async () => {
    const title = name.replace(/\s+/g, " ").trim();
    if (title === mix.name) return onClose();
    const wrong = !title ? "Type a name." : others.some((each) => each.name.toLowerCase() === title.toLowerCase()) ? "Another mix has that name." : null;
    if (wrong) setProblem(wrong);
    else if (storing.current) return; // a second press
    else if (await store(title)) return onClose();
    else setProblem(`That couldn’t be saved. The mix is still called “${mix.name}”.`);
    input.current?.focus();
  };
  return (
    <form
      aria-label={`Rename ${mix.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault(); // otherwise the whole library would close
        event.stopPropagation();
        onClose();
      }}
    >
      <input ref={input} type="text" aria-label="New name" aria-invalid={problem !== null} aria-describedby={id} maxLength={80} className={FIELD} value={name} onChange={({ target }) => (setName(target.value), setProblem(null))} />
      <p id={id} role="alert" className="mt-1 font-medium text-clay empty:hidden">
        {problem}
      </p>
      <div className="mt-2 flex gap-2">
        <button type="submit" className="btn">
          Rename
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
