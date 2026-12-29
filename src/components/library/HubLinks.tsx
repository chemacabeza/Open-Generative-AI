import { useRef, useState, type MouseEvent } from "react";
import { hubUrl, type HubLink } from "@/lib/hubLinks";

interface Note {
  /** Which row or section it belongs to. */
  at: string;
  url: string;
  kind: "opened" | "copied" | "failed" | "blocked";
  text: string;
}

const inApp = () => navigator.userAgent.includes("Electron");

/** Links to Hugging Face, and what happened to the last one. They only open pages, and never start a download in the app. */
export function useHubLinks() {
  const [note, setNote] = useState<Note | null>(null);
  const opening = useRef(false);

  const open = async (event: MouseEvent, at: string, link: HubLink, url: string) => {
    // A double click is still one request. In a browser, the link then works by itself.
    if (event.detail > 1 || opening.current) return event.preventDefault();
    if (!inApp()) return;
    event.preventDefault();
    opening.current = true;
    const response = await fetch("/desktop/open-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(link) }).catch(() => null);
    opening.current = false;
    if (response?.ok) setNote({ at, url, kind: "opened", text: link.action === "download" ? "Sent to your browser, which shows the download. It isn’t installed in this app." : "Opened in your browser." });
    else {
      const { error } = ((await response?.json().catch(() => null)) ?? {}) as { error?: string };
      setNote({ at, url, kind: "failed", text: error ?? "Your browser couldn’t be opened. Copy the link and paste it into a browser." });
    }
  };
  const copy = async (at: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setNote({ at, url, kind: "copied", text: "Link copied." });
    } catch {
      setNote({ at, url, kind: "blocked", text: "Copying was blocked. Select the address instead:" });
    }
  };
  /** Properties for an <a>. */
  const to = (at: string, link: HubLink) => {
    const url = hubUrl(link) ?? undefined;
    return { href: url, target: "_blank", rel: "noopener noreferrer", onClick: (event: MouseEvent) => url && void open(event, at, link, url) };
  };
  return { note, copy, to };
}

export type HubLinks = ReturnType<typeof useHubLinks>;

/** Always present, so screen readers announce what appears in it. */
export function HubNote({ at, links: { note, copy } }: { at: string; links: HubLinks }) {
  const shown = note?.at === at ? note : null;
  return (
    <div role="status" className="basis-full text-sm empty:hidden">
      {shown && (
        <p className={shown.kind === "failed" || shown.kind === "blocked" ? "font-medium text-clay" : "text-soft"}>
          {shown.text}{" "}
          {(shown.kind === "opened" || shown.kind === "failed") && (
            <button type="button" className="font-medium text-cobalt underline underline-offset-4" onClick={() => void copy(at, shown.url)}>
              {shown.kind === "failed" ? "Copy link" : "Nothing opened? Copy link"}
            </button>
          )}
        </p>
      )}
      {shown?.kind === "blocked" && <input readOnly aria-label="Address" className="mt-1 min-h-10 w-full rounded-tile border border-edge bg-card px-3" value={shown.url} onFocus={({ target }) => target.select()} />}
    </div>
  );
}

/** Signing in and accepting a license happen in the user's browser. The app never sees either. */
export function HubAccess({ repo, links }: { repo: string; links: HubLinks }) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <a className="btn" {...links.to("access", { action: "sign-in" })}>
        Sign in
      </a>
      <a className="btn" {...links.to("access", { action: "model", repo })}>
        Request access
      </a>
      <HubNote at="access" links={links} />
    </div>
  );
}
