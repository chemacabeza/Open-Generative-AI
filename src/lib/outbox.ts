import type { JobInput } from "./jobs";

/**
 * Requests this browser has sent but not yet seen confirmed. Written before
 * the network call, so a reload can ask the server what happened to them.
 */
export interface Outgoing {
  requestId: string;
  input: JobInput;
}

const KEY = "azulejo.outbox";

export function readOutbox(): Outgoing[] {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(entries) ? entries.filter((entry) => typeof entry?.requestId === "string" && entry.input) : [];
  } catch {
    return [];
  }
}

export function addToOutbox(entry: Outgoing) {
  localStorage.setItem(KEY, JSON.stringify([...readOutbox(), entry]));
}

export function removeFromOutbox(requestId: string) {
  localStorage.setItem(KEY, JSON.stringify(readOutbox().filter((entry) => entry.requestId !== requestId)));
}
