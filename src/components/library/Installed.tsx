import { useEffect, useRef } from "react";
import { kindLabel, type FoundModel } from "@/lib/models";
import type { ViewProps } from "./ModelLibrary";
import { fileSize, PathForm, plural } from "./shared";

export function Installed({ local, model: chosen, change, busy, onUse, onTab, onConfirm, close, setProblem }: ViewProps) {
  const scanned = useRef(local.found !== null);
  useEffect(() => {
    if (scanned.current) return;
    scanned.current = true;
    void change("/api/local/scan", "POST"); // reads file headers only
  });

  const pick = async (url: string) => {
    if (!(await change(url, "POST"))) setProblem((now) => now ?? "Nothing was chosen. You can also type the folder’s path below.");
  };
  /** Adds a scanned model, or finds it in the list, and starts using it. */
  const choose = async ({ id }: FoundModel) => {
    const next = await change("/api/local/scan", "PUT", { id });
    const model = next?.models.find((each) => each.id === next.selected);
    if (!model) return;
    onUse(model);
    close();
  };
  const found = local.found?.filter(({ added }) => !added) ?? null;

  return (
    <>
      <p className="leading-relaxed text-soft">Files are used where they are. Nothing is copied, and removing one from a list never deletes it.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-main" disabled={busy} onClick={() => void change("/api/local/scan", "POST")}>
          Scan local models
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void pick("/desktop/add-models")}>
          Add files…
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void pick("/desktop/add-folder")}>
          Add a folder…
        </button>
      </div>
      <PathForm label="Or type a folder’s path" hint="/full/path/to/models" action="Add folder" busy={busy} onSubmit={(path) => void change("/api/local/folders", "POST", { path })} />

      <section aria-label="Checkpoints" className="mt-7">
        <h3 className="font-display text-lg font-semibold">Checkpoints</h3>
        {local.models.length === 0 && <p className="mt-1 text-soft">None yet. Choose one below, or find one under Hugging Face.</p>}
        <ul className="mt-2 divide-y divide-line border-y border-line empty:hidden">
          {local.models.map((model) => (
            <li key={model.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-medium break-words">
                  {model.name}
                  {model.id === chosen?.id && <span className="ml-2 text-sm text-cobalt">In use</span>}
                </p>
                <p className="text-sm break-all text-soft">
                  {kindLabel(model)}, {fileSize(model.size)}. {model.path}
                </p>
                {model.source && (
                  <p className="text-sm break-all text-soft">
                    From {model.source.repo}, revision {model.source.revision.slice(0, 7)}
                  </p>
                )}
                {!model.available && <p className="text-sm font-medium text-clay">The file is missing or has changed. Put it back, or add it again.</p>}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn"
                  disabled={!model.available}
                  aria-label={`Use ${model.name}`}
                  onClick={() => {
                    onUse(model);
                    close();
                  }}
                >
                  Use
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  aria-label={`Remove ${model.name}`}
                  onClick={() =>
                    onConfirm({
                      title: `Remove ${model.name}?`,
                      body: `It leaves this list only. The file stays at ${model.path}`,
                      action: "Remove",
                      onConfirm: () => void change(`/api/local/models/${model.id}`, "DELETE"),
                    })
                  }
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {found && (
        <section aria-label="Found models" className="mt-7">
          <h3 role="status" className="font-display text-lg font-semibold">
            {found.length === 0 ? "No other model files found" : `${plural(found.length, "other model file")} found`}
          </h3>
          <ul className="mt-2 divide-y divide-line border-y border-line empty:hidden">
            {found.map((model) => (
              <li key={model.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-medium break-words">{model.name}</p>
                  <p className="text-sm break-all text-soft">
                    {model.family && `${kindLabel({ family: model.family, variant: model.variant })}, ${fileSize(model.size)}. `}
                    {model.path}
                    {model.copies.length > 0 && ` (and ${plural(model.copies.length, "identical copy", "identical copies")})`}
                  </p>
                  {model.problem && <p className="text-sm">{model.problem}</p>}
                </div>
                {model.family && !model.problem && (
                  <button type="button" className="btn" disabled={busy} aria-label={`Add and use ${model.name}`} onClick={() => void choose(model)}>
                    Add and use
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="LoRAs" className="mt-7">
        <h3 className="font-display text-lg font-semibold">LoRAs</h3>
        <p role="status" className="mt-1 text-sm text-soft">
          {local.checking > 0 ? `Reading ${plural(local.checking, "file")}. This happens once per file.` : plural(local.loras.length, "LoRA") + " on this computer."}
        </p>
        <button type="button" className="btn mt-2" onClick={() => onTab("loras")}>
          Open Local LoRAs
        </button>
      </section>

      <section aria-label="Folders" className="mt-7">
        <h3 className="font-display text-lg font-semibold">Folders that are scanned</h3>
        <ul className="mt-2 text-sm">
          {local.folders.map(({ path, custom, missing }) => (
            <li key={path} className="flex min-h-8 items-center justify-between gap-3">
              <span className="break-all">
                {path}
                {missing && " (not connected)"}
              </span>
              {custom && (
                <button type="button" className="shrink-0 font-medium text-cobalt underline underline-offset-4" disabled={busy} aria-label={`Stop scanning ${path}`} onClick={() => void change("/api/local/folders", "DELETE", { path })}>
                  Stop scanning
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
