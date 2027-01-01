import { useEffect, useState } from "react";
import type { CloudKind } from "@/lib/cloud/tools";
import type { JobInput } from "@/lib/jobs";
import type { Wan2gpConfig, Wan2gpView } from "@/lib/wan2gp";
import { CloudForm, type CloudDraft } from "../CloudForm";
import { FIELD } from "../library/shared";

/** Videos made on the user's own computer, by a Wan2GP that they installed. */
export function Wan2gpForm({ kinds, draft, busy, onDraft, onGenerate }: { kinds: CloudKind[]; draft: CloudDraft | null; busy: boolean; onDraft: (draft: CloudDraft) => void; onGenerate: (input: JobInput, count: number) => void }) {
  const [view, setView] = useState<Wan2gpView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const ask = async (config?: Wan2gpConfig) => {
    const response = await fetch("/api/wan2gp", config ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(config) } : { cache: "no-store" }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as (Wan2gpView & { error?: string }) | null;
    if (response?.ok && data) {
      setView(data);
      setProblem(null);
    } else setProblem(data?.error ?? "The studio server isn’t answering.");
  };
  useEffect(() => void Promise.resolve().then(() => ask()), []);

  if (!view) return <p role="status" className="text-soft">{problem ?? "Looking for Wan2GP."}</p>;
  const tools = view.tools.filter(({ kind }) => kinds.includes(kind));
  return (
    <div className="flex flex-col gap-5">
      <details open={view.problem !== null || undefined} className="rounded-tile border border-line p-3">
        <summary className="cursor-pointer text-sm font-semibold">{view.problem ? "Set up Wan2GP" : `Wan2GP is ready, ${view.mode === "local" ? "on this computer" : "on its server"}`}</summary>
        <p className="mt-2 text-sm leading-relaxed text-soft">
          Wan2GP is a free program that makes videos on your own graphics card. Install it yourself, then give its folder here. With Docker, or for another computer, give the address of its server instead. Your prompt and first frame are sent there.
        </p>
        {view.problem && <p role="status" className="mt-2 text-sm font-medium">{view.problem}</p>}
        <form className="mt-3 flex flex-col gap-3 text-sm" onSubmit={(event) => {
          event.preventDefault();
          const given = new FormData(event.currentTarget);
          void ask({ dir: String(given.get("dir")), python: String(given.get("python")), url: String(given.get("url")) });
        }}>
          {([["dir", "Its folder", "/full/path/to/Wan2GP"], ["url", "Or its server", "http://127.0.0.1:7867/mcp"], ["python", "Its Python, if it isn’t in that folder", "/full/path/to/python"]] as const).map(([name, label, hint]) => (
            <label key={name} className="font-semibold">
              {label}
              <input name={name} type="text" spellCheck={false} autoComplete="off" className={`${FIELD} mt-1 font-normal`} placeholder={hint} defaultValue={view.config[name]} />
            </label>
          ))}
          {problem && <p role="alert" className="font-medium text-clay">{problem}</p>}
          <button type="submit" className="btn self-start">Save and check</button>
        </form>
      </details>
      {tools.length > 0 && <CloudForm own={tools} kinds={kinds.filter((kind) => tools.some((tool) => tool.kind === kind))} draft={draft} liveSetup={view.problem} busy={busy} onDraft={onDraft} onGenerate={onGenerate} />}
    </div>
  );
}
