import { useEffect, useRef, useState } from "react";
import type { CatalogModel, LocalState } from "@/lib/models";
import { sizeOf, type Counts, type Row } from "./catalogRows";
import { Fact, Facts, fileSize, plural, timeLeft } from "./shared";

const FRAME = "m-auto max-h-[calc(100vh-2rem)] w-[min(38rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-tile border border-edge bg-card text-ink backdrop:bg-shade/45 open:flex";

/** One confirmation for a whole batch. Models can still be left out here. */
export function BatchReview({ rows, local, onStart, onClose }: { rows: readonly Row[]; local: LocalState; onStart: (items: CatalogModel[]) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const started = useRef(false);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => dialog.current?.showModal(), []);

  const { path, free, problem } = local.modelFolder;
  // What started in the meantime isn't started again.
  const open = rows.filter((row) => !local.downloads.some(({ status, sha256 }) => status !== "done" && sha256 === row.item.sha256));
  const chosen = open.filter(({ item }) => !left.has(item.repo));
  const missing = chosen.filter(({ item }) => !item.existing);
  const here = chosen.length - missing.length;
  const size = sizeOf(chosen);
  const short = size - free;
  const queued = local.downloads.filter(({ status }) => status !== "done").reduce((sum, each) => sum + each.size - each.received, 0);
  const time = local.downloadSpeed && size > 0 ? timeLeft(size + queued, local.downloadSpeed)?.replace(/ left$/, "") : null;
  const fitting = () => {
    let room = free;
    setLeft(new Set(open.filter(({ item }) => !item.existing && (room -= item.size) < 0 && ((room += item.size), true)).map(({ item }) => item.repo)));
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="batch-title" className={FRAME}>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <h2 id="batch-title" className="font-display text-xl font-semibold">
          {missing.length > 0 || here === 0 ? `Download ${plural(missing.length, "model")}?` : `Add ${plural(here, "model")}?`}
        </h2>
        <Facts>
          <Fact name="Total size">{fileSize(size)}</Fact>
          <Fact name="Space available">{fileSize(free)}</Fact>
          <Fact name="Estimated time">{size === 0 ? "Nothing to download" : time ? `${time}${queued > 0 ? ", with what is already in the queue" : ""}, at the last measured ${fileSize(local.downloadSpeed!)} per second` : "Known once a download has started"}</Fact>
          <Fact name="Saved in">{path}</Fact>
        </Facts>
        {here > 0 && <p className="mt-2 text-sm">{plural(here, "model")} already on this computer will be used from where {here === 1 ? "it is" : "they are"}.</p>}
        {problem ? (
          <p role="alert" className="mt-3 text-sm font-medium text-clay">
            {problem}
          </p>
        ) : (
          short > 0 && (
            <div role="alert" className="mt-3 rounded-tile border border-clay bg-clay-wash px-4 py-3 text-sm">
              <p className="font-medium">There isn’t enough space: {fileSize(short)} too little. Leave some out, or choose another folder in Downloads.</p>
              <button type="button" className="btn mt-2" onClick={fitting}>
                Keep only what fits
              </button>
            </div>
          )
        )}
        <ul aria-label="Models in this batch" className="mt-3 divide-y divide-line border-y border-line">
          {open.map(({ item }) => (
            <li key={item.repo}>
              <label className="flex items-start gap-3 py-2">
                <input type="checkbox" className="mt-1 size-4 shrink-0 accent-cobalt" checked={!left.has(item.repo)} onChange={() => setLeft((now) => new Set(now.has(item.repo) ? [...now].filter((each) => each !== item.repo) : [...now, item.repo]))} />
                <span className="min-w-0">
                  <span className="block font-medium break-words">{item.name}</span>
                  <span className="block text-sm break-words text-soft">
                    {item.existing ? "On this computer" : fileSize(item.size)}, license {item.license}
                    {item.state === "untested" && ". Its family hasn’t been tried in this app yet"}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      <div className="shrink-0 border-t border-line p-5 pt-3">
        <p className="text-sm text-soft">By confirming, you accept the licenses of the selected models.</p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-main"
            disabled={chosen.length === 0 || short > 0 || Boolean(problem)}
            onClick={() => {
              if (started.current) return;
              started.current = true;
              onStart(chosen.map(({ item }) => item));
              dialog.current?.close();
            }}
          >
            {missing.length > 0 ? "Confirm download" : "Add"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Says why there is nothing new to download, and how to find more. */
export function StatusPanel({ counts, filtered, working, onDiscover, onShowAll, onClose }: { counts: Counts; filtered: boolean; working: string | null; onDiscover: () => void; onShowAll: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="status-title" className={FRAME}>
      <div className="overflow-y-auto p-5">
        <h2 id="status-title" className="font-display text-xl font-semibold">
          {working ? "Still looking for models" : "No new models to download"}
        </h2>
        <p className="mt-2 leading-relaxed text-soft">
          {working ?? (filtered && counts.available > 0 ? `Your filters leave out ${plural(counts.available, "model")} that you could download.` : counts.downloading > 0 ? "Every compatible model in this list is installed or in the queue. Downloads go on, and you can add more at any time." : "Every compatible model in this list is installed.")}
        </p>
        <Facts>
          <Fact name="Installed">{counts.installed}</Fact>
          <Fact name="Downloading">{counts.downloading}</Fact>
          <Fact name="Available">{counts.available}</Fact>
          <Fact name="Need access">{counts.access}</Fact>
          <Fact name="Incompatible">{counts.blocked}</Fact>
        </Facts>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            Close
          </button>
          {filtered && counts.available > 0 && (
            <button type="button" className="btn" onClick={() => (onShowAll(), dialog.current?.close())}>
              Clear filters
            </button>
          )}
          <button type="button" className="btn btn-main" autoFocus disabled={working !== null} onClick={() => (onDiscover(), dialog.current?.close())}>
            Discover more models
          </button>
        </div>
      </div>
    </dialog>
  );
}
