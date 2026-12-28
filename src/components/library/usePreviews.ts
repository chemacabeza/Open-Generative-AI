import { useCallback, useEffect, useState } from "react";
import type { PreviewState } from "@/lib/previews";

export type PreviewAct = (action: string, body?: object) => Promise<PreviewState | null>;

/** What is known about pictures of published LoRAs, and the only way to change it. */
export function usePreviews(setProblem: (problem: string | null) => void) {
  const [previews, setPreviews] = useState<PreviewState | null>(null);
  const read = useCallback(async () => {
    const response = await fetch("/api/previews", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setPreviews((await response.json()) as PreviewState);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives later
    void read();
  }, [read]);
  const working = previews !== null && (previews.task !== null || previews.waiting > 0);
  useEffect(() => {
    const timer = setInterval(() => void read(), working ? 1000 : 15_000); // it can also start by itself
    return () => clearInterval(timer);
  }, [read, working]);

  const act: PreviewAct = async (action, body) => {
    setProblem(null);
    const response = await fetch("/api/previews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as (PreviewState & { error?: string }) | null;
    if (response?.ok && answer) {
      setPreviews(answer);
      return answer;
    }
    setProblem(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
    return null;
  };
  return { previews, act, working };
}
