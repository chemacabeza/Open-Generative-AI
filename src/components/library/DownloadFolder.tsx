import type { LocalState } from "@/lib/models";
import type { ViewProps } from "./ModelLibrary";
import { fileSize, PathForm } from "./shared";

const KINDS = {
  model: { name: "checkpoints", state: "modelFolder", route: "model-folder", hint: "/full/path/to/Models" },
  lora: { name: "LoRAs", state: "downloadFolder", route: "download-folder", hint: "/full/path/to/LoRAs" },
} as const;

/** Where new files go. Partial files stay on the same drive. */
export function DownloadFolder({ kind, local, change, busy, onChanged }: Pick<ViewProps, "local" | "change" | "busy"> & { kind: keyof typeof KINDS; onChanged?: (state: LocalState) => void }) {
  const { name, state, route, hint } = KINDS[kind];
  const { path, free, writable, problem } = local[state];
  const apply = async (url: string, method: string, body?: object) => {
    const next = await change(url, method, body);
    if (next) onChanged?.(next);
  };
  return (
    <details className="mt-2 first:mt-0">
      <summary className="cursor-pointer text-sm break-words">
        <span className="font-semibold">Save {name} in</span> <span className="break-all">{path}</span>,{" "}
        {writable ? `${fileSize(free)} usable` : <span className="font-medium text-clay">which can’t be used now</span>}. <span className="font-medium text-cobalt underline underline-offset-4">Change folder</span>
      </summary>
      {problem && <p className="mt-2 text-sm font-medium text-clay">{problem}</p>}
      <p className="mt-2 text-sm text-soft">New {name} are saved here from now on. A folder that doesn’t exist yet is created, but never in place of a drive that isn’t connected.</p>
      <PathForm key={path} label={`Folder for ${name}`} hint={hint} initial={path} action="Save" busy={busy} onSubmit={(next) => void apply(`/api/local/${route}`, "PUT", { path: next })} />
      <button type="button" className="btn mt-2" disabled={busy} onClick={() => void apply(`/desktop/${route}`, "POST")}>
        Choose a folder…
      </button>
    </details>
  );
}
