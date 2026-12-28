import { useCallback, useEffect, useRef, useState } from "react";
import type { PromptCard, PromptState, VisionProgress } from "@/lib/prompts";

export type PromptsAnswer = PromptState & { saved?: string; imported?: { rows: number; added: number; known: number; problems: string[] } };
export type PromptsAct = (action: string, body?: object) => Promise<PromptsAnswer | null>;

/** The gallery's cards and what the vision model is doing. The cards are only read again when something about them changed. */
export function usePrompts(tell: (problem: string | null) => void, watched: boolean) {
  const [cards, setCards] = useState<PromptCard[] | null>(null);
  const [progress, setProgress] = useState<VisionProgress | null>(null);
  const stamp = useRef<string | null>(null);
  const asked = useRef(0);

  const take = useCallback((ticket: number, next: PromptState) => {
    if (ticket !== asked.current) return; // a newer answer is on its way
    setProgress(next.progress);
    if (!next.cards) return;
    stamp.current = next.stamp;
    setCards(next.cards);
  }, []);

  useEffect(() => {
    const read = async () => {
      const ticket = ++asked.current;
      const get = (address: string) => fetch(address, { cache: "no-store" }).then((response) => (response.ok ? (response.json() as Promise<PromptState>) : null), () => null);
      let next = await get(stamp.current === null ? "/api/prompts?cards" : "/api/prompts");
      if (next && !next.cards && next.stamp !== stamp.current) next = await get("/api/prompts?cards");
      if (next) take(ticket, next);
    };
    void read();
    const timer = setInterval(() => void (document.hidden || read()), watched ? 3000 : 15_000);
    return () => clearInterval(timer);
  }, [take, watched]);

  const act: PromptsAct = useCallback(async (action, body) => {
    tell(null);
    const ticket = ++asked.current;
    const response = await fetch("/api/prompts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as (PromptsAnswer & { error?: string }) | null;
    if (response?.ok && answer) {
      take(ticket, answer);
      return answer;
    }
    tell(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
    return null;
  }, [take, tell]);
  return { cards, progress, act };
}
