import { useCallback, useEffect, useRef, useState } from "react";
import type { JobList, JobView } from "@/lib/jobs";
import type { Original } from "@/lib/regenerate";
import type { CivitaiOffer, WomenState } from "@/lib/women";

export type WomenAnswer = WomenState & { added?: string; saved?: string; offer?: CivitaiOffer; original?: Original };
/** Sends one action. Null means that it wasn't done, and why is told to whoever asked. */
export type WomenAct = (action: string, body?: object) => Promise<WomenAnswer | null>;

const EVERY_MS = 4000;

export function useWomen(setProblem: (problem: string | null) => void) {
  const [state, setState] = useState<WomenState | null>(null);
  const asked = useRef(0);

  const take = useCallback((ticket: number, next: WomenState) => {
    if (ticket === asked.current) setState(next); // otherwise a newer answer is on its way
  }, []);
  const read = useCallback(async () => {
    const ticket = ++asked.current;
    const response = await fetch("/api/women", { cache: "no-store" }).catch(() => null);
    if (response?.ok) take(ticket, (await response.json()) as WomenState);
    else if (response) setProblem(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? "The women couldn’t be read. Try again.");
  }, [take, setProblem]);

  useEffect(() => {
    void read();
    const timer = setInterval(() => void (document.hidden || read()), EVERY_MS);
    return () => clearInterval(timer);
  }, [read]);

  const actFor = useCallback(
    (tell: (problem: string | null) => void): WomenAct =>
      async (action, body) => {
        tell(null);
        const ticket = ++asked.current;
        const response = await fetch("/api/women", { method: "POST", keepalive: action === "remember", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }).catch(() => null);
        const answer = (await response?.json().catch(() => null)) as (WomenAnswer & { error?: string }) | null;
        if (response?.ok && answer) {
          take(ticket, answer);
          return answer;
        }
        tell(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
        return null;
      },
    [take],
  );
  return { state, actFor, read };
}

/** Everything that was made of one woman. What the studio follows right now is newer than what was read. */
export function useHistory(woman: string | null, live: readonly JobView[]) {
  const [read, setRead] = useState<{ woman: string; jobs: JobView[] } | null>(null);
  const [limit, setLimit] = useState(60);
  const [total, setTotal] = useState(0);
  const [asked, setAsked] = useState(0);
  // Changes when a picture of hers begins, ends or is deleted.
  const stamp = live.filter((job) => job.woman?.id === woman).map(({ id, status }) => `${id}${status}`).join();
  useEffect(() => {
    if (!woman) return;
    let late = false;
    void fetch(`/api/jobs?woman=${encodeURIComponent(woman)}&limit=${limit}`, { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<JobList>) : null))
      .then((next) => {
        if (late || !next) return;
        setRead({ woman, jobs: next.jobs });
        setTotal(next.total);
      }, () => undefined);
    return () => {
      late = true;
    };
  }, [woman, stamp, limit, asked]);
  const known = new Map(live.map((job) => [job.id, job]));
  const old = read?.woman === woman ? read.jobs : [];
  const fresh = live.filter((job) => job.woman?.id === woman && !old.some(({ id }) => id === job.id));
  return { jobs: [...fresh, ...old.map((job) => known.get(job.id) ?? job)], total, more: () => setLimit((now) => now + 60), refresh: () => setAsked((now) => now + 1) };
}
