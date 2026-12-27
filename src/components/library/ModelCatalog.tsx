import { useCallback, useEffect, useRef, useState } from "react";
import { isActive, type CatalogModel, type GpuStatus, type HubCatalogView } from "@/lib/models";
import { BatchReview, StatusPanel } from "./BatchReview";
import { countsOf, FAMILIES, filterRows, fitsIn, NO_FILTERS, rowsOf, searchFor, SHOW, SIZES, sizeOf, SORTS, STYLES, type Filters, type Row } from "./catalogRows";
import { percent, statusOf } from "./Downloads";
import { HubNote, useHubLinks } from "./HubLinks";
import type { ViewProps } from "./ModelLibrary";
import { AtOnce, QueueControls } from "./QueueControls";
import { FIELD, fileSize, plural, timeLeft, useSend } from "./shared";

const STATE = { ready: "Can run", untested: "Should run", access: "Needs access", blocked: "Can’t run" } as const;
const ACTION = { queued: "Pause", downloading: "Pause", verifying: "", paused: "Resume", failed: "Retry", done: "" } as const;
const PAGE = 30;
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

/** Models found on Hugging Face that can run here, with one approval for as many as wanted. */
export function ModelCatalog({ onOpen, filters, onFilters, ...props }: ViewProps & { onOpen: (repo: string) => void; filters: Filters; onFilters: (filters: Filters) => void }) {
  const { local, busy, change, onUse, close, setProblem } = props;
  const { send, problem } = useSend();
  const [view, setView] = useState<HubCatalogView | null>(null);
  const [memory, setMemory] = useState<number | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState<Row[] | null>(null);
  const [status, setStatus] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const links = useHubLinks();

  const ask = useCallback(
    async (request?: object) => {
      const next = await send<HubCatalogView>("/api/hub/catalog", request ? "POST" : "GET", request);
      if (next) setView(next);
      return next;
    },
    [send],
  );
  useEffect(() => {
    void Promise.resolve()
      .then(() => ask())
      .then((first) => (first?.refreshedAt === null && !first.working ? ask({ refresh: true }) : first));
    void fetch("/api/local/gpu", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<GpuStatus | null>) : null))
      .then((gpu) => gpu && setMemory(gpu.totalMb * 1024 * 1024))
      .catch(() => null);
  }, [ask]);
  const working = view?.working ?? null;
  const pending = working !== null || view?.comparing === true;
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => void ask(), 1500);
    return () => clearInterval(timer);
  }, [pending, ask]);
  // Another account may have access to other models.
  const connected = useRef(local.hubToken);
  useEffect(() => {
    if (connected.current === local.hubToken) return;
    connected.current = local.hubToken;
    void Promise.resolve().then(() => ask({ refresh: true }));
  }, [local.hubToken, ask]);

  const rows = rowsOf(view?.items ?? [], local);
  const counts = countsOf(rows, local);
  const shown = filterRows(rows, filters, memory);
  const all = shown.filter(({ suggested }) => suggested);
  // Also those that a filter hides now, so that a selection can be made in steps.
  const selected = rows.filter(({ item, open }) => open && chosen.has(item.repo));
  const filtered = JSON.stringify({ ...filters, sort: "", versions: false }) !== JSON.stringify({ ...NO_FILTERS, sort: "", versions: false });
  const running = local.downloads.filter(({ kind, status }) => kind === "model" && status !== "done");
  const sum = (key: "received" | "size" | "speed") => running.reduce((total, each) => total + each[key], 0);
  const waiting = running.filter(isActive).reduce((total, { size, received }) => total + size - received, 0);

  const set = (next: Partial<Filters>) => {
    setLimit(PAGE);
    onFilters({ ...filters, ...next });
  };
  const discover = () => void ask({ ...searchFor(filters.family), ...(filters.text.trim() && { query: filters.text }), style: filters.style });
  const start = (items: CatalogModel[]) =>
    void change("/api/hub/catalog", "PUT", { items: items.map(({ repo, file, revision, sha256, size }) => ({ repo, file, revision, sha256, size })), folder: local.modelFolder.path }).then((next) => {
      if (next) setChosen(new Set());
      void ask();
    });
  const openFolder = async () => {
    const response = await fetch("/desktop/open-models", { method: "POST" }).catch(() => null);
    if (response?.ok) return;
    const answer = (await response?.json().catch(() => null)) as { error?: string } | null | undefined;
    setProblem(answer?.error ?? `The folder couldn’t be opened. It is ${local.modelFolder.path}.`);
  };
  const choice = (label: string, key: "family" | "style" | "size" | "show" | "sort", options: Record<string, string>) => (
    <label className="text-sm font-semibold">
      {label}
      <select className={`${FIELD} mt-1 font-normal`} value={filters[key]} onChange={({ target }) => set({ [key]: target.value })}>
        {Object.entries(options).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section aria-labelledby="catalog-title" className="mt-6">
      <h3 id="catalog-title" className="font-display text-xl font-semibold">
        Models for this computer
      </h3>
      <dl aria-label="Model counts" className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-tile border border-line bg-line sm:grid-cols-5">
        {(
          [
            ["Installed", counts.installed],
            ["Downloading", counts.downloading],
            ["Available", counts.available],
            ["Need access", counts.access],
            ["Incompatible", counts.blocked],
          ] as const
        ).map(([name, count]) => (
          <div key={name} className="bg-card px-3 py-2 last:col-span-2 sm:last:col-span-1">
            <dt className="text-sm text-soft">{name}</dt>
            <dd className="font-display text-xl font-semibold">{count}</dd>
          </div>
        ))}
      </dl>
      <p role="status" className="mt-3 text-sm text-soft">
        {problem ?? working ?? view?.message ?? (view?.refreshedAt ? `Checked on ${date.format(view.refreshedAt)}.` : "")}
        {!working && view?.comparing && " Comparing with the files on this computer, so nothing you have is downloaded again…"}
      </p>
      <p className={`mt-1 text-sm ${local.modelFolder.problem ? "font-medium text-clay" : "text-soft"}`}>
        {local.modelFolder.problem ?? (
          <>
            {all.length > 0 ? `${plural(all.length, "model")} to download with these filters, ${fileSize(sizeOf(all))}` : "Nothing new to download with these filters"}. Saved in <span className="break-all">{local.modelFolder.path}</span>, {fileSize(local.modelFolder.free)} usable.
          </>
        )}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-main" disabled={busy} onClick={() => (all.length > 0 ? setReviewing(all) : setStatus(true))}>
          Download all compatible models
        </button>
        <button type="button" className="btn" disabled={busy || selected.length === 0} onClick={() => setReviewing(selected)}>
          Download selected models{selected.length > 0 && ` (${selected.length})`}
        </button>
        <button type="button" className="btn" disabled={working !== null} onClick={discover}>
          Discover more models
        </button>
        <button type="button" className="btn" disabled={working !== null} onClick={() => void ask({ refresh: true })}>
          Refresh catalog
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={all.length === 0} onClick={() => setChosen((now) => new Set([...now, ...all.map(({ item }) => item.repo)]))}>
          Select all compatible
        </button>
        <button type="button" className="btn" disabled={selected.length === 0} onClick={() => setChosen(new Set())}>
          Deselect all
        </button>
        <button type="button" className="btn" onClick={() => void openFolder()}>
          Open models folder
        </button>
        <QueueControls {...props} cancel="Cancel pending downloads" />
      </div>

      {running.length > 0 && (
        <div className="mt-4 rounded-tile border border-line bg-paper p-3 text-sm text-soft">
          <progress aria-label="Overall progress" className="block h-3 w-full accent-cobalt" value={sum("received")} max={sum("size")} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <p>
              {plural(running.length, "download")}, {fileSize(sum("received"))} of {fileSize(sum("size"))} ({Math.floor((100 * sum("received")) / sum("size"))}%)
              {sum("speed") > 0 && `, ${fileSize(sum("speed"))} per second, ${timeLeft(waiting, sum("speed"))}`}
            </p>
            <AtOnce {...props} />
          </div>
        </div>
      )}

      <div role="group" aria-label="Filters" className="mt-5 grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-semibold">
          Name
          <input type="search" className={`${FIELD} mt-1 font-normal`} value={filters.text} onChange={({ target }) => set({ text: target.value })} />
        </label>
        {choice("Model family", "family", { "": "Any", ...Object.fromEntries(Object.entries(FAMILIES).map(([id, { label }]) => [id, label])) })}
        {choice("Style", "style", { "": "Any", ...STYLES })}
        {choice("Show", "show", SHOW)}
        {choice("Size", "size", Object.fromEntries(Object.entries(SIZES).map(([id, [name]]) => [id, name])))}
        {choice("Order", "sort", SORTS)}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-cobalt" disabled={memory === null} checked={filters.fits} onChange={({ target }) => set({ fits: target.checked })} />
          {memory === null ? "Fits your graphics card (its memory isn’t known)" : `Fits your graphics card (${Math.round(memory / 1024 ** 3)} GB)`}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-cobalt" checked={filters.versions} onChange={({ target }) => set({ versions: target.checked })} />
          Also other versions and copies
        </label>
        {filtered && (
          <button type="button" className="font-medium text-cobalt underline underline-offset-4" onClick={() => set(NO_FILTERS)}>
            Clear filters
          </button>
        )}
      </div>

      {view && shown.length === 0 && !working && <p className="mt-5">No model in the list matches. Discover more models looks for these filters on Hugging Face.</p>}
      <ul aria-label="Models" className="mt-4 divide-y divide-line border-y border-line empty:hidden">
        {shown.slice(0, limit).map(({ item, model, download, open }) => {
          const { name, repo } = item;
          const fits = fitsIn(item, memory);
          return (
            <li key={repo} className="flex flex-wrap items-center gap-3 py-3">
              <input type="checkbox" aria-label={`Select ${name}`} className="size-4 accent-cobalt" disabled={!open} checked={open && chosen.has(repo)} onChange={() => setChosen((now) => new Set(now.has(repo) ? [...now].filter((each) => each !== repo) : [...now, repo]))} />
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-medium break-words">
                  {name}
                  {(model || download || item.existing) && <span className="ml-2 text-sm text-cobalt-deep">{model ? "Installed" : download ? statusOf(download) : "On this computer"}</span>}
                </p>
                <button type="button" className="text-left text-sm break-all text-cobalt underline underline-offset-4" disabled={busy} onClick={() => onOpen(repo)}>
                  {repo}
                </button>
                <p className="text-sm break-words text-soft">
                  {STATE[item.state]}. {[item.kind, fileSize(item.size), item.memory && `about ${fileSize(item.memory)} of graphics memory (estimate)`, `license ${item.license}`].filter(Boolean).join(", ")}
                </p>
                <p className="text-sm text-soft">
                  {[...item.styles.map((style) => STYLES[style]), `${item.downloads.toLocaleString("en")} downloads`, item.updatedAt && `updated ${date.format(new Date(item.updatedAt))}`].filter(Boolean).join(", ")}
                </p>
                {fits === false && !model && <p className="text-sm">It probably needs more memory than your graphics card has.</p>}
                {item.note && <p className="text-sm text-soft">{item.note}</p>}
                {item.reason && !model && !download && <p className="text-sm">{item.reason}</p>}
                {item.alternative && !model && !download && <p className="text-sm text-soft">{item.alternative}</p>}
                {item.existing && !model && <p className="text-sm break-all">{item.existing}</p>}
                {download && (
                  <>
                    <p className="text-sm">
                      {fileSize(download.received)} of {fileSize(download.size)} ({percent(download)}%)
                      {download.speed > 0 && `, ${fileSize(download.speed)} per second, ${timeLeft(download.size - download.received, download.speed)}`}
                    </p>
                    <progress aria-label={`${name} progress`} className="mt-1 block h-2 w-full accent-cobalt" value={download.received} max={download.size} />
                    {download.message && <p className="text-sm">{download.message}</p>}
                  </>
                )}
              </div>
              {download && download.status !== "verifying" && (
                <button type="button" className="btn" disabled={busy} aria-label={`${ACTION[download.status]} ${name}`} onClick={() => void change(`/api/local/downloads/${download.id}`, "PATCH", { action: isActive(download) ? "pause" : "resume" })}>
                  {ACTION[download.status]}
                </button>
              )}
              {item.state === "access" && !model && (
                <a className="btn" aria-label={`Request access to ${name}`} {...links.to(repo, { action: "model", repo })}>
                  Request access
                </a>
              )}
              {model ? (
                <button
                  type="button"
                  className="btn btn-main"
                  aria-label={`Use model ${name}`}
                  onClick={() => {
                    onUse(model);
                    close();
                  }}
                >
                  Use model
                </button>
              ) : (
                item.state !== "access" && (
                  <a className="btn" aria-label={`Open model page of ${name}`} {...links.to(repo, { action: "model", repo })}>
                    Open model page
                  </a>
                )
              )}
              <HubNote at={repo} links={links} />
            </li>
          );
        })}
      </ul>
      {shown.length > limit && (
        <button type="button" className="btn mt-3" onClick={() => setLimit(limit + PAGE)}>
          Show {Math.min(PAGE, shown.length - limit)} more
        </button>
      )}
      {reviewing && <BatchReview rows={reviewing} local={local} onStart={start} onClose={() => setReviewing(null)} />}
      {status && <StatusPanel counts={counts} filtered={filtered} working={working} onDiscover={discover} onShowAll={() => set(NO_FILTERS)} onClose={() => setStatus(false)} />}
    </section>
  );
}
