import { useCallback, useEffect, useRef, useState } from "react";
import { photoUrl, type ImportResult, type PhotosState } from "@/lib/photos";

export type Said = { added?: number; known?: number; created?: string; picker?: string };
export type PhotoAct = (action: string, body?: object) => Promise<(PhotosState & { said?: Said }) | null>;

/** Sent to the page after a change, because covers and names of characters come from albums too. */
export const PHOTOS_CHANGED = "azulejo-photos";

const PART = 48e6;
const SMALL = 512;

/** The photo library, and the only ways to change it. */
export function usePhotos() {
  const [state, setState] = useState<PhotosState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState<{ name: string; done: number; total: number } | null>(null);
  const read = useCallback(async () => {
    const response = await fetch("/api/photos", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setState((await response.json()) as PhotosState);
  }, []);
  const busy = state !== null && (state.task !== null || state.google.picking !== null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives later
    void read();
    const timer = setInterval(() => void read(), busy ? 1000 : 10_000);
    window.addEventListener("focus", read); // back from Google's page
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, [read, busy]);

  const act: PhotoAct = useCallback(async (action, body) => {
    setProblem(null);
    const response = await fetch("/api/photos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as (PhotosState & { said?: Said; error?: string }) | null;
    if (response?.ok && answer) {
      setState(answer);
      window.dispatchEvent(new Event(PHOTOS_CHANGED));
      return answer;
    }
    setProblem(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
    return null;
  }, []);

  /** Copies files to the studio on this computer. Large ones go in parts. */
  const importFiles = async (files: File[], album: string | null) => {
    if (files.length === 0) return;
    setProblem(null);
    const all: ImportResult = { added: 0, duplicates: 0, skipped: [] };
    const total = files.reduce((sum, { size }) => sum + size, 0);
    let done = 0;
    for (const file of files) {
      const upload = crypto.randomUUID();
      setSending({ name: file.name, done, total });
      for (let at = 0; at === 0 || at < file.size; at += PART) {
        const last = at + PART >= file.size;
        const query = new URLSearchParams({ name: file.name, upload, at: String(at), last: last ? "1" : "0", ...(album && { album }) });
        const response = await fetch(`/api/photos/import?${query}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file.slice(at, at + PART) }).catch(() => null);
        const answer = (await response?.json().catch(() => null)) as { result?: ImportResult | null; error?: string } | null;
        if (!response?.ok) {
          all.skipped.push({ name: file.name, reason: answer?.error ?? "The studio server isn’t answering." });
          break;
        }
        if (answer?.result) {
          all.added += answer.result.added;
          all.duplicates += answer.result.duplicates;
          all.skipped.push(...answer.result.skipped);
        }
        setSending({ name: file.name, done: done + Math.min(file.size, at + PART), total });
      }
      done += file.size;
    }
    setSending(null);
    await read();
    window.dispatchEvent(new Event(PHOTOS_CHANGED));
    setState((now) => now && { ...now, result: all });
  };

  // The browser makes the small pictures, one after the other, and the studio keeps them.
  const making = useRef(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const next = state?.images.find(({ sha256, thumbnail }) => !thumbnail && !failed.has(sha256))?.sha256;
  useEffect(() => {
    if (!next || making.current) return;
    making.current = true;
    makeSmall(next).then(
      () => {
        making.current = false;
        setState((now) => now && { ...now, images: now.images.map((each) => (each.sha256 === next ? { ...each, thumbnail: true } : each)) });
      },
      () => {
        making.current = false;
        setFailed((now) => new Set(now).add(next));
      },
    );
  }, [next, state]);

  return { state, problem, setProblem, act, importFiles, sending };
}

async function makeSmall(sha256: string) {
  const image = await createImageBitmap(await (await fetch(photoUrl(sha256))).blob());
  const factor = Math.min(1, SMALL / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [image.width, image.height].map((side) => Math.max(1, Math.round(side * factor)));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
  const response = await fetch(`/api/photos/file?image=${sha256}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: blob });
  if (!response.ok) throw new Error();
}
