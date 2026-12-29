import { useCallback, useEffect, useMemo, useState } from "react";
import type { PreviewState } from "@/lib/previews";
import { PHOTOS_CHANGED } from "../photos/usePhotos";

export type PreviewAct = (action: string, body?: object) => Promise<PreviewState | null>;

export interface PreviewLibrary {
  previews: PreviewState | null;
  /** The only way to change it. What went wrong is told to whoever asked. */
  actFor: (setProblem: (problem: string | null) => void) => PreviewAct;
  /** Pictures are being fetched or checked. */
  working: boolean;
}

/** What is known about pictures of LoRAs. One for the whole page, so that a new cover shows everywhere at once. */
export function usePreviews(enabled: boolean): PreviewLibrary {
  const [previews, setPreviews] = useState<PreviewState | null>(null);
  const read = useCallback(async () => {
    const response = await fetch("/api/previews", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setPreviews((await response.json()) as PreviewState);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives later
    if (enabled) void read();
  }, [enabled, read]);
  const working = previews !== null && (previews.task !== null || previews.waiting > 0);
  const soon = working || previews?.comparing === true;
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => void read(), soon ? 1000 : 15_000); // it can also start by itself
    window.addEventListener(PHOTOS_CHANGED, read);
    return () => {
      clearInterval(timer);
      window.removeEventListener(PHOTOS_CHANGED, read);
    };
  }, [enabled, read, soon]);

  const actFor = useCallback(
    (setProblem: (problem: string | null) => void): PreviewAct =>
      async (action, body) => {
        setProblem(null);
        const response = await fetch("/api/previews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }).catch(() => null);
        const answer = (await response?.json().catch(() => null)) as (PreviewState & { error?: string }) | null;
        if (response?.ok && answer) {
          setPreviews(answer);
          return answer;
        }
        setProblem(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
        return null;
      },
    [],
  );
  return useMemo(() => ({ previews, actFor, working }), [previews, actFor, working]);
}
