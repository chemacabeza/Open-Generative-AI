import { AT_ONCE, isActive } from "@/lib/models";
import type { ViewProps } from "./ModelLibrary";
import { plural } from "./shared";

/** Applies at once. Running downloads aren't stopped when it gets lower. */
export function AtOnce({ local, change, busy }: Pick<ViewProps, "local" | "change" | "busy">) {
  return (
    <label className="flex items-center gap-2 text-sm">
      Downloads at the same time
      <select className="min-h-10 rounded-tile border border-edge bg-card px-2 text-ink" disabled={busy} value={local.atOnce} onChange={({ target }) => void change("/api/local/downloads", "PUT", { atOnce: Number(target.value) })}>
        {Array.from({ length: AT_ONCE.max - AT_ONCE.min + 1 }, (_, at) => AT_ONCE.min + at).map((count) => (
          <option key={count}>{count}</option>
        ))}
      </select>
    </label>
  );
}

/** Pauses, resumes or cancels everything that isn't finished, wherever it was started. */
export function QueueControls({ local, change, busy, onConfirm, cancel }: Pick<ViewProps, "local" | "change" | "busy" | "onConfirm"> & { cancel: string }) {
  const unfinished = local.downloads.filter(({ status }) => status !== "done");
  const all = (action: string) => void change("/api/local/downloads", "PATCH", { action });
  if (unfinished.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {unfinished.some(isActive) && (
        <button type="button" className="btn" disabled={busy} onClick={() => all("pause")}>
          Pause all
        </button>
      )}
      {unfinished.some((each) => !isActive(each)) && (
        <button type="button" className="btn" disabled={busy} onClick={() => all("resume")}>
          Resume all
        </button>
      )}
      <button
        type="button"
        className="btn btn-risk"
        disabled={busy}
        onClick={() =>
          onConfirm({
            title: `Cancel ${plural(unfinished.length, "download")}?`,
            body: "Unfinished files are deleted and won’t start again by themselves. Files that are already installed stay.",
            action: cancel,
            risky: true,
            onConfirm: () => all("cancel"),
          })
        }
      >
        {cancel}
      </button>
    </div>
  );
}
