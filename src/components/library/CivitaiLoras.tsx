import { pictureUrl, smallUrl, type PreviewState } from "@/lib/previews";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { batchBlock, totalSize, type Block } from "@/lib/batch";
import { FAMILY_LABEL, type CatalogView, type CivitaiModel, type Family, type InstallItem, type InstallPlan, type LocalState } from "@/lib/models";
import { DownloadFolder } from "./DownloadFolder";
import type { ViewProps } from "./ModelLibrary";
import { Fact, Facts, FIELD, fileSize, PageLink, PathForm, plural, useSend } from "./shared";

const time = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function CivitaiLoras(props: ViewProps) {
  const { catalog, onCatalog, local, model: base, send, busy, setProblem, checks } = props;
  const [plan, setPlan] = useState<InstallPlan | null>(null);
  const [unchecked, setUnchecked] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const latest = useRef(0);
  const started = useRef(false);
  const working = catalog?.working ?? null;
  const baseId = base?.id ?? "";

  // Opening this view imports, matches and refreshes by itself. It never downloads a file.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void send<CatalogView>("/api/civitai/sync", "POST", { again: false }).then((next) => next && onCatalog(next));
  }, [send, onCatalog]);

  useEffect(() => {
    if (!working) return;
    const timer = setInterval(async () => {
      const response = await fetch("/api/civitai", { cache: "no-store" }).catch(() => null);
      if (response?.ok) onCatalog((await response.json()) as CatalogView);
    }, 700);
    return () => clearInterval(timer);
  }, [working, onCatalog]);

  const loadPlan = useCallback(() => {
    const request = ++latest.current;
    return fetch(`/api/civitai/plan?model=${encodeURIComponent(baseId)}`, { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<InstallPlan>) : null))
      .catch(() => null)
      .then((next) => {
        if (request !== latest.current) return; // a newer question is on its way
        if (next) setPlan(next);
        setUnchecked(next === null);
      });
  }, [baseId]);
  // Follows what is installed, chosen and downloading.
  const changes = `${catalog?.refreshedAt} ${catalog?.models.map(({ pinned, versions }) => `${pinned}/${versions.length}`)} ${local.loras.length} ${local.checking} ${local.downloads.map(({ status }) => status)} ${checks}`;
  useEffect(() => {
    if (!working) void loadPlan();
  }, [working, loadPlan, changes]);

  const update = async (method: string, body?: object, url = "/api/civitai") => {
    const next = await send<CatalogView>(url, method, body);
    if (next) onCatalog(next);
    return next;
  };

  if (!catalog) return <p role="status">Opening your catalog.</p>;
  if (reviewing && plan) return <Review {...props} plan={plan} unchecked={unchecked} reload={loadPlan} onBack={() => setReviewing(false)} />;

  const { models } = catalog;
  const versions = models.flatMap((model) => model.versions);
  const missing = plan?.items.length ?? 0;
  const importer = (
    <>
      <PathForm label="Catalog file" hint="~/Downloads/my-civitai-loras.json" action="Import" busy={busy} onSubmit={(path) => void update("POST", { path })} />
      <label className="mt-3 block text-sm">
        <span className="font-semibold">Or choose it</span>
        <input
          type="file"
          accept=".json,application/json"
          className="mt-1 block"
          onChange={async ({ target }) => {
            const file = target.files?.[0];
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) return setProblem("That file is too large to be a catalog.");
            await update("POST", { text: await file.text() });
            target.value = "";
          }}
        />
      </label>
      <PathForm key={catalog.creator} label="Civitai user name" hint="The creator whose LoRAs are listed" initial={catalog.creator ?? ""} action="Save" busy={busy} onSubmit={(creator) => void update("POST", { creator: creator.trim() })} />
    </>
  );

  if (models.length === 0 && !working) {
    return (
      <>
        <h3 className="font-display text-lg font-semibold">Import your LoRA catalog</h3>
        <p className="mt-1 leading-relaxed text-soft">A .json file with your Civitai models, or just your user name. It stays in your own data folder.</p>
        {catalog.message && <p className="mt-2 text-clay">{catalog.message}</p>}
        {importer}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="font-medium">
            {plural(models.length, "model")}, {plural(versions.length, "version")}, {plural(new Set(versions.flatMap(({ files }) => files.map(({ id }) => id))).size, "file")}
            {catalog.creator && ` by ${catalog.creator}`}
          </p>
          <p role="status" className="text-sm text-soft">
            {working ?? `${plan ? `${plan.installed} installed${plan.pending > 0 ? `, ${plan.pending} in Downloads` : ""}. ` : ""}${catalog.refreshedAt ? `Updated ${time.format(catalog.refreshedAt)}.` : "Not refreshed yet."}`}
          </p>
        </div>
        <button type="button" className="btn" disabled={busy || working !== null} onClick={() => void update("POST", { again: true }, "/api/civitai/sync")}>
          Refresh from Civitai
        </button>
      </div>
      {!catalog.complete && !working && <p className="mt-3 rounded-tile border border-clay bg-clay-wash px-4 py-3">{catalog.message}</p>}

      {catalog.suggested.length > 0 && !working && (
        <section aria-label="More folders" className="mt-4 rounded-tile border border-edge p-4">
          <p className="font-medium">You may already have some of these. Scan these folders too?</p>
          <ul className="mt-1">
            {catalog.suggested.map(({ path, files }) => (
              <li key={path} className="flex flex-wrap items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 flex-1 basis-64 text-sm break-all">
                  {path} ({plural(files, "file")})
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  aria-label={`Scan ${path}`}
                  onClick={async () => {
                    if (await props.change("/api/local/folders", "POST", { path })) await update("GET");
                  }}
                >
                  Scan this folder
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {local.checking > 0 && !working && <p role="status" className="mt-4">Reading {plural(local.checking, "file")} to compare them. This happens once per file.</p>}
      {plan && !working && local.checking === 0 && (
        <div className="mt-4 rounded-tile border border-line bg-paper p-4">
          {missing > 0 ? (
            <button type="button" className="btn btn-main min-h-12 text-base" onClick={() => setReviewing(true)}>
              Install {missing} missing {missing === 1 ? "LoRA" : "LoRAs"} · {fileSize(totalSize(plan.items))}
            </button>
          ) : (
            <p className="font-medium">{plan.pending > 0 ? "The rest is in Downloads." : "Nothing is missing that can be installed."}</p>
          )}
          {missing > 0 && <p className="mt-2 text-sm text-soft">You review the exact list first. One approval covers all of it.</p>}
          {(plan.upgrades.length > 0 || plan.excluded.length > 0) && (
            <p className="mt-2 text-sm">
              {[plan.upgrades.length > 0 && `${plural(plan.upgrades.length, "newer version")} available`, plan.excluded.length > 0 && `${plan.excluded.length} left out`].filter(Boolean).join(", ")}.{" "}
              <button type="button" className="font-medium text-cobalt underline underline-offset-4" onClick={() => setReviewing(true)}>
                See why
              </button>
            </p>
          )}
          {(missing > 0 || local.civitaiKey) && <KeyLine plan={plan} askForKey={props.askForKey} />}
        </div>
      )}

      <Catalog {...props} catalog={catalog} update={update} />

      <PathForm label="Add another LoRA by its address" hint="https://civitai.com/models/12345" action="Add" busy={busy} onSubmit={(url) => void update("PUT", { url })} />
      <details className="mt-5">
        <summary className="cursor-pointer text-sm font-semibold">Import a catalog</summary>
        {catalog.source && <p className="mt-2 text-sm break-all text-soft">Imported from {catalog.source}</p>}
        {importer}
      </details>
    </>
  );
}

function KeyLine({ plan, askForKey }: { plan: InstallPlan; askForKey: () => void }) {
  return (
    <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3 text-sm">
      {{ ready: "Your Civitai API key is saved.", missing: "Civitai needs your API key before it allows downloads.", refused: "Civitai no longer accepts the saved API key." }[plan.key]}
      <button type="button" className="font-medium text-cobalt underline underline-offset-4" onClick={askForKey}>
        {plan.key === "missing" ? "Add API key" : "Change API key"}
      </button>
    </p>
  );
}

/** The single place where a batch is approved. */
function Review({ plan, unchecked, reload, onBack, ...props }: ViewProps & { plan: InstallPlan; unchecked: boolean; reload: () => Promise<void>; onBack: () => void }) {
  const { change, busy, onTab, onLocal, model, local, askForKey, keyNote, footer, choices, onChoices } = props;
  const { skipped, upgrades } = choices;
  const { send: start, problem: failure } = useSend();
  const [starting, setStarting] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const sending = useRef(false); // stops a second click before the button changes
  const heading = useRef<HTMLHeadingElement>(null);
  const folder = useRef<HTMLDivElement>(null);
  const chosen = [...plan.items.filter(({ fileId }) => !skipped.has(fileId)), ...plan.upgrades.filter(({ fileId }) => upgrades.has(fileId))];
  const size = totalSize(chosen);
  const block: Block | null = unchecked
    ? { reason: "The list couldn’t be checked again. The studio server isn’t answering.", action: "retry" }
    : busy || plan.folder !== local.downloadFolder.path
      ? { reason: "Checking the folder…", action: null }
      : batchBlock(plan, chosen);
  const needsKey = block?.action === "key";
  const blocked = (block !== null && !needsKey) || starting;

  useEffect(() => {
    document.getElementById("library-body")?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  const flip = (set: ReadonlySet<number>, id: number) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const approve = async () => {
    if (needsKey) return askForKey(); // this click approves nothing
    if (blocked || sending.current) return;
    sending.current = true;
    setStarting(true);
    const items = chosen.map(({ modelId, versionId, fileId, sha256, size: bytes }) => ({ modelId, versionId, fileId, sha256, size: bytes }));
    let next = await start<LocalState>("/api/civitai/plan", "POST", { model: model?.id, items, folder: plan.folder });
    if (!next) {
      // The answer may have been lost after everything started.
      const now = await change("/api/local", "GET");
      const begun = (item: InstallItem) => now?.downloads.some(({ repo }) => repo === `civitai/${item.modelId}-${item.versionId}`) || now?.loras.some(({ sha256 }) => sha256 === item.sha256);
      if (now && chosen.every(begun)) next = now;
      setUncertain(now === null);
    }
    if (next) {
      onLocal(next);
      onTab("downloads");
      document.getElementById("tab-downloads")?.focus();
      return;
    }
    await reload();
    sending.current = false;
    setStarting(false);
  };
  const changeFolder = () => {
    const details = folder.current?.querySelector("details");
    if (details) details.open = true;
    folder.current?.querySelector("input")?.focus();
  };
  const solve: Record<Exclude<Block["action"], "key" | null>, [string, () => void]> = {
    folder: ["Change folder", changeFolder],
    conflicts: ["Review conflicts", () => document.getElementById(`file-${chosen.find(({ conflict }) => conflict)?.fileId}`)?.focus()],
    retry: ["Retry", () => void reload()],
  };
  const row = (item: InstallItem, checked: boolean, onFlip: () => void) => (
    <li key={item.fileId} className="py-2.5">
      <label className="flex items-start gap-3">
        <input id={`file-${item.fileId}`} type="checkbox" className="mt-1 size-4 shrink-0 accent-cobalt" checked={checked} disabled={starting} onChange={onFlip} />
        <span className="min-w-0 flex-1">
          <span className="font-medium">
            {item.model} {item.version}
          </span>
          , {fileSize(item.size)}
          <span className="block text-sm break-words text-soft">
            Model {item.modelId}, version {item.versionId}, file {item.fileId}. {item.file}, {item.baseModel}
          </span>
          <span className="block text-sm break-words text-soft">License: {item.license}</span>
          {item.note && <span className="block text-sm break-words text-soft">{item.note}</span>}
          {item.conflict && <span className="block text-sm font-medium break-words text-clay">There is already a different file at {item.conflict}</span>}
        </span>
      </label>
    </li>
  );
  return (
    <section aria-labelledby="batch-title">
      <h3 id="batch-title" ref={heading} tabIndex={-1} className="outline-none font-display text-xl font-semibold">
        Review what will be installed
      </h3>
      <Facts>
        <Fact name="Works with">{plan.base}</Fact>
        <Fact name="Already installed">{plural(plan.installed, "model")}</Fact>
        <Fact name="To download">
          {plural(chosen.length, "file")}, {fileSize(size)} ({size.toLocaleString("en")} bytes)
        </Fact>
        <Fact name="Space left after">{size <= plan.free ? `${fileSize(plan.free - size)}, plus 1 GB that is always kept free. Partial files are on the same drive.` : "Not enough."}</Fact>
      </Facts>
      <div ref={folder} className="mt-3">
        <DownloadFolder kind="lora" {...props} onChanged={() => void reload()} />
      </div>
      {plan.items.length > 0 && (
        <>
          <h4 className="mt-5 font-semibold">Missing</h4>
          <ul aria-label="Missing" className="mt-1 divide-y divide-line border-y border-line">
            {plan.items.map((item) => row(item, !skipped.has(item.fileId), () => onChoices({ ...choices, skipped: flip(skipped, item.fileId) })))}
          </ul>
        </>
      )}
      {plan.upgrades.length > 0 && (
        <>
          <h4 className="mt-5 font-semibold">Newer versions, optional</h4>
          <ul aria-label="Newer versions" className="mt-1 divide-y divide-line border-y border-line">
            {plan.upgrades.map((item) => row(item, upgrades.has(item.fileId), () => onChoices({ ...choices, upgrades: flip(upgrades, item.fileId) })))}
          </ul>
        </>
      )}
      {plan.excluded.length > 0 && (
        <>
          <h4 className="mt-5 font-semibold">Left out</h4>
          <ul aria-label="Left out" className="mt-1 text-sm">
            {plan.excluded.map(({ modelId, model: name, version, reason }) => (
              <li key={`${modelId} ${version}`} className="py-1">
                <span className="font-medium">
                  {name} {version}
                </span>{" "}
                (model {modelId}): {reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {footer &&
        createPortal(
          <>
            {failure && !starting && (
              <p role="alert" className="mb-2 text-sm font-medium break-words text-clay">
                {failure} {uncertain ? "It isn’t clear whether the batch started. Trying again is safe: files that already started aren’t started twice." : "Nothing was started. You can try again."}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <div id="batch-state" role="status" className={`min-w-0 flex-1 basis-72 text-sm break-words ${block ? "font-medium" : "text-soft"}`}>
                <p>{starting ? "Sending your approval." : (block?.reason ?? "Nothing is downloaded before you approve. One click starts all of it.")}</p>
                {keyNote && !starting && <p className="font-normal text-soft">{keyNote}</p>}
              </div>
              {block?.action && block.action !== "key" && (
                <button type="button" className="btn" onClick={solve[block.action][1]}>
                  {solve[block.action][0]}
                </button>
              )}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn min-h-12" disabled={starting} onClick={onBack}>
                Back
              </button>
              {/* Not "disabled", so that the keyboard and screen readers reach it and its explanation. */}
              <button type="button" className={`btn min-h-12 text-base ${needsKey ? "border-cobalt text-cobalt" : "btn-main"}`} aria-haspopup={needsKey ? "dialog" : undefined} aria-disabled={blocked} aria-describedby="batch-state" onClick={() => void approve()}>
                {starting ? "Starting…" : `Approve and install ${plural(chosen.length, "LoRA")} · ${fileSize(size)}`}
              </button>
            </div>
          </>,
          footer,
        )}
    </section>
  );
}

/** Her cover, or a tile. It never asks Civitai for a picture. */
function Portrait({ model, previews }: { model: number; previews: PreviewState | null }) {
  const cover = previews?.models.find(({ id }) => id === model)?.cover;
  const shape = "h-32 w-24 shrink-0 rounded-lg max-sm:h-24 max-sm:w-18";
  // eslint-disable-next-line @next/next/no-img-element -- local pictures need no optimizing
  return cover ? <img src={smallUrl(pictureUrl(model, cover))} alt="" loading="lazy" decoding="async" className={`${shape} bg-wash object-cover object-top`} /> : <div aria-hidden data-tile className={`motif bg-wash bg-size-[48px_48px] ${shape}`} />;
}

function Catalog({ catalog, local, model: base, loras, busy, onAddLora, update, pictures }: ViewProps & { catalog: CatalogView; update: (method: string, body: object) => Promise<unknown> }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const family: Family | undefined = base?.family;
  const installed = (model: CivitaiModel) => model.versions.some(({ files }) => files.some(({ sha256 }) => local.loras.some((lora) => lora.sha256 === sha256)));
  const text = query.trim().toLowerCase();
  const shown = catalog.models.filter(
    (model) =>
      (!text || model.name.toLowerCase().includes(text) || String(model.id).includes(text)) &&
      (filter === "all" || (filter === "fits" ? model.versions.some((version) => version.family === family) : installed(model) === (filter === "installed"))),
  );
  return (
    <section aria-label="Catalog" className="mt-6">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="text-sm font-semibold">
          Find by name or model ID
          <input type="search" className={`${FIELD} mt-1 font-normal`} value={query} onChange={({ target }) => setQuery(target.value)} />
        </label>
        <label className="text-sm font-semibold">
          Show
          <select className={`${FIELD} mt-1 font-normal`} value={filter} onChange={({ target }) => setFilter(target.value)}>
            <option value="all">All</option>
            {base && <option value="fits">Made for {FAMILY_LABEL[base.family]}</option>}
            <option value="installed">Installed</option>
            <option value="missing">Not installed</option>
          </select>
        </label>
      </div>
      {shown.length === 0 && <p className="mt-3">Nothing matches.</p>}
      <ul aria-label="LoRAs" className="mt-3 divide-y divide-line border-y border-line empty:hidden">
        {shown.map((model) => (
          <li key={model.id} className="flex gap-4 py-3" data-model={model.id}>
            <Portrait model={model.id} previews={pictures.previews} />
            <div className="min-w-0 flex-1">
            <p className="font-medium break-words">
              {model.name} <span className="font-normal text-soft">by {model.author || "unknown"}, model {model.id}</span>
            </p>
            <p className="text-sm break-words text-soft">
              {model.downloads.toLocaleString("en")} downloads. {model.license && `License: ${model.license}. `}
              <PageLink href={model.url}>Open its page</PageLink>
            </p>
            {model.problem && <p className="text-sm text-clay">{model.problem}</p>}
            {!model.listed && model.author === catalog.creator && <p className="text-sm">Not in the creator’s latest list.</p>}
            <ul className="mt-1 grid gap-2">
              {model.versions.map((version) => {
                const file = version.files.find(({ sha256 }) => local.loras.some((lora) => lora.sha256 === sha256)) ?? version.files[0];
                const lora = local.loras.find(({ sha256 }) => sha256 === file?.sha256);
                const used = lora !== undefined && loras.some(({ sha256 }) => sha256 === lora.sha256);
                const fits = !family || (lora ? lora.family === family : version.family === family);
                const download = local.downloads.find(({ status, repo }) => status !== "done" && repo === `civitai/${model.id}-${version.id}`);
                return (
                  <li key={version.id} className="flex flex-wrap items-center justify-between gap-2 border-l-[3px] border-line pl-3">
                    <div className="min-w-0 flex-1 basis-64 text-sm">
                      <p className="break-words">
                        <span className="font-medium">{version.name}</span>, {version.baseModel || "unknown base"}
                        {file && `, ${fileSize(file.size)}`}. <span className="text-soft">Version {version.id}</span>
                      </p>
                      <p className="break-words text-soft">{version.words.length > 0 ? `Trigger words: ${version.words.join(", ")}` : "No trigger words listed"}</p>
                      <p className={lora ? "font-medium text-cobalt-deep" : ""}>
                        {lora ? "Installed" : download ? "In Downloads" : (version.problem ?? file?.problem ?? "Not installed")}
                        {!fits && `. Doesn’t work with ${base!.name}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {model.versions.length > 1 && (
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          aria-pressed={model.pinned === version.id}
                          aria-label={`Pin ${model.name} ${version.name}`}
                          onClick={() => void update("PATCH", { modelId: model.id, versionId: model.pinned === version.id ? null : version.id })}
                        >
                          {model.pinned === version.id ? "Pinned" : "Pin"}
                        </button>
                      )}
                      {lora && (
                        <button
                          type="button"
                          className="btn"
                          disabled={used || !fits}
                          aria-label={`Add ${model.name} ${version.name}, model ${model.id}`}
                          onClick={() => onAddLora({ sha256: lora.sha256, name: model.name, strength: 0.8, modelId: model.id, versionId: version.id, versionName: version.name })}
                        >
                          {used ? "Added" : "Add to image"}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
