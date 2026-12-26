"use client";

/* eslint-disable @next/next/no-img-element -- a local SVG needs no optimizing */

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobInput, JobList, JobView } from "@/lib/jobs";
import { findModel, modelsFor } from "@/lib/models";
import { addToOutbox, readOutbox, removeFromOutbox, type Outgoing } from "@/lib/outbox";
import { ConfirmDialog, type Confirmation } from "./ConfirmDialog";
import { Controls } from "./Controls";
import { History } from "./History";
import { Preview } from "./Preview";
import { useJobs } from "./useJobs";

const DEFAULT_INPUT: JobInput = { mode: "demo", model: modelsFor("demo")[0].id, prompt: "", aspectRatio: "1:1" };

// How often to look for a request before concluding the server never got it.
const LOOKUPS = 5;
const LOOKUP_DELAY_MS = 700;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function Studio({ initial, liveAvailable }: { initial: JobList; liveAvailable: boolean }) {
  const { jobs, total, offline, put, drop, refresh, showMore } = useJobs(initial);
  const [input, setInput] = useState(DEFAULT_INPUT);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"sending" | "recovering" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const sending = useRef(false); // blocks a second click before React re-renders
  const preview = useRef<HTMLDivElement>(null);

  const selected = jobs.find((job) => job.id === selectedId) ?? jobs[0] ?? null;

  const accept = useCallback(
    (job: JobView) => {
      removeFromOutbox(job.id);
      put(job);
      setSelectedId(job.id);
      setNotice(null);
    },
    [put],
  );

  /** Finds out what happened to a request whose answer was lost. Only ever reads. */
  const reconcile = useCallback(
    async (requestId: string) => {
      setBusy("recovering");
      for (let missing = 0, unreachable = 0; missing < LOOKUPS; ) {
        try {
          const response = await fetch(`/api/jobs/${requestId}`, { cache: "no-store" });
          if (response.ok) return accept((await response.json()) as JobView);
          if (response.status === 410) return removeFromOutbox(requestId);
          if (response.status !== 404) throw new Error();
          missing++;
          unreachable = 0;
        } catch {
          unreachable++;
          setNotice("The studio server isn’t answering. Your request is saved here and will be checked when it’s back.");
        }
        await pause(Math.min(LOOKUP_DELAY_MS * 2 ** unreachable, 10_000));
      }
      removeFromOutbox(requestId);
      setNotice("Your last request never reached the studio server, so nothing was made or charged. Your prompt is still here.");
    },
    [accept],
  );

  // After a reload, settle anything this browser sent without hearing back.
  useEffect(() => {
    const settle = async (outgoing: Outgoing[]) => {
      if (sending.current || outgoing.length === 0) return;
      sending.current = true;
      setInput(outgoing[outgoing.length - 1].input);
      for (const { requestId } of outgoing) await reconcile(requestId);
      sending.current = false;
      setBusy(null);
    };
    void settle(readOutbox());
  }, [reconcile]);

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy("sending");
    setNotice(null);
    preview.current?.scrollIntoView({ block: "nearest" });

    const requestId = crypto.randomUUID();
    try {
      addToOutbox({ requestId, input }); // before the network call
      const response = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId, ...input }),
      }).catch(() => null);

      if (response?.ok) accept((await response.json()) as JobView);
      else if (response && response.status < 500) {
        removeFromOutbox(requestId);
        const { error } = (await response.json().catch(() => ({}))) as { error?: string };
        setNotice(error ?? "The studio couldn’t accept this request. Nothing was charged.");
      } else await reconcile(requestId);
    } catch {
      await reconcile(requestId);
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };

  const generate = () => {
    if (sending.current) return;
    if (!input.prompt.trim()) {
      setPromptError("Write a prompt first.");
      document.getElementById("prompt")?.focus();
      return;
    }
    if (input.mode === "live" && jobs.some((job) => job.mode === "live" && job.status === "unconfirmed")) {
      setConfirmation({
        title: "You could be charged twice",
        body: "An earlier live request is still unconfirmed and may already have been charged. Generating now starts a new, separate request that can also be charged.",
        action: "Generate anyway",
        risky: true,
        onConfirm: () => void send(),
      });
      return;
    }
    void send();
  };

  const reuse = (job: JobView) => {
    const usable = findModel(job.model) && (job.mode === "demo" || liveAvailable);
    setInput(
      usable
        ? { mode: job.mode, model: job.model, prompt: job.prompt, aspectRatio: job.aspectRatio }
        : { ...DEFAULT_INPUT, prompt: job.prompt },
    );
    setPromptError(null);
    setNotice(
      !usable
        ? "Live mode isn’t set up, so only the prompt was reused."
        : job.mode === "live"
          ? "Settings copied, with Live mode on. Generate will use credits."
          : null,
    );
    document.getElementById("prompt")?.focus();
  };

  const copy = async (job: JobView) => {
    try {
      await navigator.clipboard.writeText(job.prompt);
      setCopiedId(job.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setNotice("The browser blocked copying. Select the prompt text to copy it yourself.");
    }
  };

  const remove = async (job: JobView) => {
    const response = await fetch(`/api/jobs/${job.id}`, { method: "DELETE" }).catch(() => null);
    if (response?.ok) {
      drop(job.id);
      void refresh();
    } else setNotice("The image couldn’t be deleted. Try again.");
  };

  const askToDelete = (job: JobView) =>
    setConfirmation({
      title: job.status === "completed" ? "Delete this image?" : "Remove this from your history?",
      body:
        job.status === "completed"
          ? "The image file and its history entry will be permanently removed from this computer."
          : job.status === "unconfirmed"
            ? "This only removes the entry here. If the provider did start the image, it can’t be recovered through the studio."
            : "This entry has no image.",
      action: "Delete",
      risky: true,
      onConfirm: () => void remove(job),
    });

  const recheck = async (job: JobView) => {
    const response = await fetch(`/api/jobs/${job.id}/recheck`, { method: "POST" }).catch(() => null);
    if (response?.ok) put((await response.json()) as JobView);
    else setNotice("The studio server isn’t answering. Try again in a moment.");
  };

  const message = notice ?? (offline ? "The studio server isn’t answering. Trying to reconnect." : null);

  return (
    <>
      <header>
        <div className="mx-auto flex max-w-[1500px] items-center gap-3 px-4 py-3 lg:px-8">
          <img src="/icon.svg" alt="" width={32} height={32} />
          <h1 className="font-display text-xl font-bold">Azulejo Studio</h1>
        </div>
        <div aria-hidden className="motif motif-strip" />
      </header>

      <main className="mx-auto max-w-[1500px] px-4 pt-6 pb-28 lg:px-8 lg:pb-16">
        {message && (
          <p role="alert" className="mb-5 rounded-tile border border-clay bg-clay-wash px-4 py-3 leading-relaxed">
            {message}
          </p>
        )}
        <div className="grid gap-8 lg:grid-cols-[21rem_minmax(0,1fr)]">
          <Controls
            input={input}
            liveAvailable={liveAvailable}
            busy={busy !== null}
            promptError={promptError}
            onChange={(next) => {
              setInput(next);
              setPromptError(null);
            }}
            onGenerate={generate}
          />
          <div ref={preview} className="min-w-0 scroll-mt-4 scroll-mb-24 lg:scroll-mb-4">
            <Preview
              job={selected}
              busy={busy}
              copied={selected !== null && copiedId === selected.id}
              onCopy={copy}
              onReuse={reuse}
              onDelete={askToDelete}
              onRecheck={recheck}
            />
          </div>
        </div>
        <History
          jobs={jobs}
          total={total}
          selectedId={selected?.id ?? null}
          onOpen={(job) => {
            setSelectedId(job.id);
            preview.current?.scrollIntoView({ block: "nearest" });
          }}
          onShowMore={showMore}
        />
      </main>

      {confirmation && <ConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />}
    </>
  );
}
