import { useCallback, useState, type ReactNode } from "react";

export { fileSize } from "@/lib/batch";
/** Rounded, because the speed changes all the time. */
export function timeLeft(bytes: number, speed: number) {
  const seconds = bytes / speed;
  if (!Number.isFinite(seconds)) return null;
  if (seconds < 10) return "a few seconds left";
  if (seconds < 90) return `about ${Math.round(seconds / 10) * 10} seconds left`;
  if (seconds < 90 * 60) return `about ${Math.round(seconds / 60)} minutes left`;
  return `about ${Math.round(seconds / 3600)} hours left`;
}
export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
export const FIELD = "min-h-10 w-full rounded-tile border border-edge bg-card px-3 placeholder:text-soft";

export type Send = <T>(url: string, method?: string, body?: object) => Promise<T | null>;

/** Requests with one place for what went wrong. Null means it didn't work, or a file window was closed. */
export function useSend() {
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const send: Send = useCallback(async <T,>(url: string, method = "GET", body?: object) => {
    setWorking(true);
    setProblem(null);
    try {
      const response = await fetch(url, { method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
      if (response.status === 204) return null;
      if (response.ok) return (await response.json()) as T; // half an answer, from a server that stops, is none
      const answer = (await response.json().catch(() => ({}))) as { error?: string };
      setProblem(answer.error ?? "That didn’t work. Try again.");
    } catch {
      setProblem("The studio server isn’t answering. Try again in a moment.");
    } finally {
      setWorking(false);
    }
    return null;
  }, []);
  return { send, problem, setProblem, working };
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm break-words">{children}</dl>;
}

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-soft">{name}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** Opens in the system's browser. The app only allows model pages. */
export function PageLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="font-medium text-cobalt underline underline-offset-4">
      {children}
    </a>
  );
}

/** A path that can be typed, for when the system's file window doesn't work. */
export function PathForm({ label, hint, action, busy, initial = "", onSubmit }: { label: string; hint: string; action: string; busy: boolean; initial?: string; onSubmit: (path: string) => void }) {
  const [path, setPath] = useState(initial);
  return (
    <form
      className="mt-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (path.trim()) onSubmit(path);
      }}
    >
      <label className="text-sm font-semibold">
        {label}
        <span className="mt-1 flex gap-2 font-normal">
          <input type="text" spellCheck={false} className={FIELD} placeholder={hint} value={path} onChange={({ target }) => setPath(target.value)} />
          <button type="submit" className="btn shrink-0" disabled={busy || !path.trim()}>
            {action}
          </button>
        </span>
      </label>
    </form>
  );
}
