import { useCallback, useEffect, useRef, useState } from "react";
import { isPending, type JobList, type JobView } from "@/lib/jobs";

const PAGE = 24;

/** Follows the server's history. The server talks to the provider; this only reads the result. */
export function useJobs(initial: JobList) {
  const [list, setList] = useState(initial);
  const [failures, setFailures] = useState(0);
  const latest = useRef(0);
  const limit = useRef(PAGE);

  const refresh = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const response = await fetch(`/api/jobs?limit=${limit.current}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const next = (await response.json()) as JobList;
      if (ticket !== latest.current) return; // a newer answer is on its way
      setList(next);
      setFailures(0);
    } catch {
      if (ticket === latest.current) setFailures((count) => count + 1);
    }
  }, []);

  const waiting = list.jobs.some((job) => isPending(job.status) || (job.status === "unconfirmed" && job.canRecheck));

  useEffect(() => {
    if (!waiting && failures === 0) return;
    const timer = setTimeout(refresh, Math.min(1000 * 2 ** failures, 10_000));
    return () => clearTimeout(timer);
  }, [waiting, failures, list, refresh]);

  // Catch up with other tabs when this one comes back into view.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  /** Shows a job right away, then lets the next refresh confirm it. */
  const put = useCallback((job: JobView) => {
    latest.current++; // an answer already on its way may predate this job
    setList(({ jobs, total }) => {
      const known = jobs.some(({ id }) => id === job.id);
      return known
        ? { jobs: jobs.map((old) => (old.id === job.id ? job : old)), total }
        : { jobs: [job, ...jobs], total: total + 1 };
    });
  }, []);

  const drop = useCallback((id: string) => {
    latest.current++;
    setList(({ jobs, total }) => ({ jobs: jobs.filter((job) => job.id !== id), total: total - 1 }));
  }, []);

  const showMore = useCallback(() => {
    limit.current += PAGE;
    void refresh();
  }, [refresh]);

  return { ...list, offline: failures > 1, put, drop, refresh, showMore };
}
