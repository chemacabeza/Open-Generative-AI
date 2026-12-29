import { useCallback, useEffect, useState } from "react";
import type { OffersView } from "@/lib/offers";

/** The proposed LoRAs, followed while something is being downloaded. */
export function useOffers(onProblem: (problem: string) => void, onInstalled: () => void) {
  const [offers, setOffers] = useState<OffersView | null>(null);
  const [working, setWorking] = useState(false);
  const ask = useCallback(async (method = "GET", body?: object) => {
    const response = await fetch("/api/mixer/offers", { method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as (OffersView & { error?: string }) | null | undefined;
    if (response?.ok && answer) setOffers(answer);
    else if (method !== "GET") onProblem(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
    return Boolean(response?.ok && answer);
  }, [onProblem]);
  useEffect(() => void ask(), [ask]); // eslint-disable-line react-hooks/set-state-in-effect -- it is set when the answer arrives
  const active = offers?.items.some(({ download }) => download && ["queued", "downloading", "verifying"].includes(download.status)) ?? false;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void ask(), 1500);
    return () => clearInterval(timer);
  }, [active, ask]);
  const installed = offers?.items.filter(({ state }) => state === "installed").length ?? 0;
  useEffect(() => { if (installed > 0) onInstalled(); }, [installed, onInstalled]);
  const change = async (method: string, body: object) => {
    setWorking(true);
    const done = await ask(method, body);
    setWorking(false);
    return done;
  };
  return { offers, active, working, approve: (ids: string[], total: number) => change("POST", { ids, total }), control: (action: "pause" | "resume") => change("PATCH", { action }) };
}
