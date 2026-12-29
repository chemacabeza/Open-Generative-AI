import { useEffect, useRef, useState, type FormEvent } from "react";
import { TOKENS } from "@/lib/hubLinks";
import { FIELD, PageLink, useSend } from "./shared";

const SERVICES = {
  civitai: { title: "Civitai API key", label: "API key", word: "Key", help: "Civitai needs it for downloads. It is checked with Civitai, kept privately on this computer, and never sent anywhere else. Saving it downloads nothing.", page: "https://civitai.com/user/account/security", create: "Create a key in your Civitai account", where: ", under API Keys." },
  "hugging-face": { title: "Connect to Hugging Face", label: "Access token", word: "Token", help: "Only models that ask for access need it. It is checked with Hugging Face, kept privately on this computer, and never sent anywhere else. Connecting downloads nothing.", page: TOKENS, create: "Create an access token in your Hugging Face account", where: ". One of the type Read is enough." },
} as const;

/** Asks for the key of a service. It goes straight to the app's own process, and is never kept or shown here. */
export function KeyDialog({ service, saved, onSaved, onClose }: { service: keyof typeof SERVICES; saved: boolean; onSaved: (note: string) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { send, problem, working } = useSend();
  const { title, label, word, help, page, create, where } = SERVICES[service];
  const [empty, setEmpty] = useState(false);

  useEffect(() => dialog.current?.showModal(), []);

  const finish = async (note: string) => {
    if (input.current) input.current.value = "";
    await onSaved(note);
    dialog.current?.close(); // back to where it was opened from
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const key = input.current?.value.trim() ?? "";
    setEmpty(!key);
    if (!key || working) return input.current?.focus();
    const answer = await send<{ keyring: boolean }>(`/desktop/${service}-key`, "PUT", { key });
    if (answer) await finish(answer.keyring ? `${word} accepted. It is encrypted with your desktop’s keyring.` : `${word} accepted. This desktop has no keyring, so it is in the settings file, which only you can read.`);
    else input.current?.select();
  };
  const remove = async () => {
    if (await send(`/desktop/${service}-key`, "DELETE")) await finish(`${word} removed from this computer.`);
  };
  const message = empty ? `Paste your ${word.toLowerCase()} first.` : problem;

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onCancel={(event) => working && event.preventDefault()}
      aria-labelledby="key-title"
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-tile border border-edge bg-card p-5 text-ink backdrop:bg-shade/45"
    >
      <form onSubmit={(event) => void save(event)}>
        <h2 id="key-title" className="font-display text-xl font-semibold">
          {title}
        </h2>
        <p id="key-help" className="mt-2 leading-relaxed text-soft">
          {help}
        </p>
        <label className="mt-4 block text-sm font-semibold">
          {label}
          <input ref={input} type="password" autoFocus autoComplete="off" spellCheck={false} maxLength={200} className={`${FIELD} mt-1 font-normal`} aria-invalid={message !== null} aria-describedby={message ? "key-problem" : "key-help"} disabled={working} />
        </label>
        {message && (
          <p id="key-problem" role="alert" className="mt-2 text-sm font-medium break-words text-clay">
            {message}
          </p>
        )}
        <p className="mt-2 text-sm">
          <PageLink href={page}>{create}</PageLink>
          {where}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {saved && (
            <button type="button" className="btn btn-risk mr-auto" disabled={working} onClick={() => void remove()}>
              Remove saved {word.toLowerCase()}
            </button>
          )}
          <button type="button" className="btn" disabled={working} onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="btn btn-main" disabled={working}>
            {working ? "Checking…" : "Save and validate"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
