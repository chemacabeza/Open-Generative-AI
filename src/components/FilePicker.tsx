/* eslint-disable @next/next/no-img-element -- the user's own files */
import { useId, useState } from "react";
import type { MediaType } from "@/lib/cloud/tools";

const ACCEPT: Record<MediaType, string> = { image: "image/png,image/jpeg,image/webp", video: "video/mp4,video/quicktime,video/webm", audio: "audio/*" };
const NAME: Record<MediaType, string> = { image: "picture", video: "video", audio: "sound" };

export interface Uploaded {
  id: string;
  type: MediaType;
  width: number | null;
  height: number | null;
}

/** Copies a file to the studio on this computer. It goes no further until a cloud model is started with it. */
export async function upload(file: Blob): Promise<Uploaded> {
  const response = await fetch("/api/uploads", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file }).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as (Uploaded & { error?: string }) | null | undefined;
  if (!response?.ok || !answer) throw new Error(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
  return answer;
}

interface Props {
  label: string;
  type: MediaType;
  max: number;
  required: boolean;
  ids: string[];
  onChange: (ids: string[]) => void;
}

export function FilePicker({ label, type, max, required, ids, onChange }: Props) {
  const id = useId();
  const [state, setState] = useState<{ working?: boolean; problem?: string }>({});
  const add = async (files: File[]) => {
    if (files.length === 0) return;
    setState({ working: true });
    const added: string[] = [];
    let problem = files.length > max - ids.length ? `Only ${max} ${max === 1 ? "file fits" : "files fit"} here.` : undefined;
    for (const file of files.slice(0, max - ids.length)) {
      try {
        const found = await upload(file);
        if (found.type === type) added.push(found.id);
        else problem = `${file.name} isn’t a ${NAME[type]}.`;
      } catch (error) {
        problem = `${file.name}: ${(error as Error).message}`;
      }
    }
    onChange([...ids, ...added]);
    setState({ problem });
  };
  return (
    <div role="group" aria-labelledby={`${id}-label`} className="rounded-tile border border-dashed border-edge bg-card p-3" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
      event.preventDefault();
      void add([...event.dataTransfer.files]);
    }}>
      <p id={`${id}-label`} className="text-sm font-semibold">
        {label} {!required && <span className="font-normal text-soft">(optional)</span>}
        {max > 1 && <span className="font-normal text-soft">, up to {max}</span>}
      </p>
      {ids.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {ids.map((each, at) => (
            <li key={each} className="relative">
              {type === "image" ? <img src={`/api/uploads/${each}`} alt={`${label} ${at + 1}`} className="h-20 rounded-tile border border-line" /> : type === "video" ? <video src={`/api/uploads/${each}`} controls className="h-28 rounded-tile" /> : <audio src={`/api/uploads/${each}`} controls className="w-full" />}
              <button type="button" className="mt-1 text-xs font-medium text-clay underline underline-offset-2" onClick={() => onChange(ids.filter((other) => other !== each))}>
                Remove<span className="sr-only"> {label} {at + 1}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {ids.length < max && (
        <label className="btn mt-2 cursor-pointer">
          {state.working ? "Copying…" : `Choose a ${NAME[type]}`}
          <input type="file" className="sr-only" accept={ACCEPT[type]} multiple={max > 1} disabled={state.working} onChange={({ target }) => {
            void add([...(target.files ?? [])]);
            target.value = "";
          }} />
        </label>
      )}
      {state.problem && <p role="alert" className="mt-2 text-sm font-medium text-clay">{state.problem}</p>}
    </div>
  );
}
