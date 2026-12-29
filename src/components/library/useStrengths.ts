import { useCallback, useEffect, useRef, useState } from "react";
import type { Shown } from "./describe";

const LATER_MS = 500;

/** The strength of each LoRA: what was just set, what the user set before, or what is recommended. The server hears of it once a slider rests. */
export function useStrengths(saved: Readonly<Record<string, number>>, change: (body: { lora: string; strength: number | null }) => void) {
  const [set, setSet] = useState<Readonly<Record<string, number>>>({});
  const waiting = useRef(new Map<string, number | null>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const send = useRef(change);
  useEffect(() => void (send.current = change));
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    for (const [lora, strength] of waiting.current) send.current({ lora, strength });
    waiting.current.clear();
  }, []);
  useEffect(() => flush, [flush]);
  const remember = (lora: Shown, strength: number) => {
    setSet((now) => ({ ...now, [lora.sha256]: strength }));
    waiting.current.set(lora.sha256, strength === lora.advised ? null : strength);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, LATER_MS);
  };
  return { strengthFor: ({ sha256, advised }: Shown) => set[sha256] ?? saved[sha256] ?? advised ?? 0.8, remember };
}
