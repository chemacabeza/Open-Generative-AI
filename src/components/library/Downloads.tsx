import { isActive, type AppliedLora, type CatalogView, type DownloadView } from "@/lib/models";
import { DownloadFolder } from "./DownloadFolder";
import type { ViewProps } from "./ModelLibrary";
import { AtOnce, QueueControls } from "./QueueControls";
import { fileSize, timeLeft } from "./shared";

export const statusOf = ({ status, kind, from }: DownloadView) => (status === "done" && kind === "model" ? "Installed" : status === "downloading" && from ? "Copying" : STATUS[status]);
export const percent = ({ received, size }: DownloadView) => Math.floor((100 * received) / size);
const STATUS = { queued: "Waiting", downloading: "Downloading", verifying: "Checking the file", paused: "Paused", failed: "Stopped", done: "Ready" } as const;

/** Names an adapter the way it is published, when the catalog knows its content. */
export function published(catalog: CatalogView | null, sha256: string, name: string): AppliedLora {
  for (const model of catalog?.models ?? []) {
    const version = model.versions.find(({ files }) => files.some((file) => file.sha256 === sha256));
    if (version) return { sha256, name: model.name, strength: 0.8, modelId: model.id, versionId: version.id, versionName: version.name };
  }
  return { sha256, name, strength: 0.8, modelId: null, versionId: null, versionName: null };
}

export function Downloads(props: ViewProps) {
  const { local, catalog, loras, change, busy, onUse, onAddLora, onConfirm, close } = props;
  const { downloads } = local;
  const unfinished = downloads.filter(({ status }) => status !== "done");
  const done = downloads.length - unfinished.length;
  const failed = downloads.filter(({ status }) => status === "failed").length;
  const received = downloads.reduce((sum, each) => sum + each.received, 0);
  const size = downloads.reduce((sum, each) => sum + each.size, 0);
  const speed = downloads.reduce((sum, each) => sum + each.speed, 0);
  const waiting = downloads.filter(isActive).reduce((sum, each) => sum + each.size - each.received, 0);
  const cancel = (each: DownloadView) =>
    onConfirm({
      title: `Cancel ${each.title}?`,
      body: `The ${fileSize(each.received)} downloaded so far will be deleted. Files that are already installed stay.`,
      action: "Cancel download",
      risky: true,
      onConfirm: () => void change(`/api/local/downloads/${each.id}`, "DELETE"),
    });

  return (
    <>
      <DownloadFolder kind="model" {...props} />
      <DownloadFolder kind="lora" {...props} />
      <div className="mt-3">
        <AtOnce {...props} />
      </div>
      {downloads.length === 0 && <p className="mt-5">No downloads yet. Nothing is ever downloaded before you approve it.</p>}
      {downloads.length > 1 && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="font-medium">
            {done} of {downloads.length} ready{failed > 0 && `, ${failed} stopped`}
          </p>
          {unfinished.length > 0 && (
            <div className="order-last basis-full text-sm text-soft">
              <progress aria-label="Overall progress" className="block h-3 w-full accent-cobalt" value={received} max={size} />
              <p className="mt-1">
                {fileSize(received)} of {fileSize(size)}
                {speed > 0 && `, ${fileSize(speed)} per second, ${timeLeft(waiting, speed)}`}
              </p>
            </div>
          )}
          {unfinished.length > 1 && <QueueControls {...props} cancel="Cancel all" />}
        </div>
      )}
      <ul aria-label="Downloads" className="mt-3 divide-y divide-line border-y border-line empty:hidden">
        {downloads.map((each) => {
          const act = (action: string) => void change(`/api/local/downloads/${each.id}`, "PATCH", { action });
          const model = each.kind === "model" ? local.models.find(({ id }) => id === each.model) : undefined;
          const lora = each.kind === "lora" ? local.loras.find(({ sha256 }) => sha256 === each.model) : undefined;
          return (
            <li key={each.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 basis-72">
                <p className="font-medium break-all">{each.title}</p>
                <p className="text-sm break-all text-soft">
                  {statusOf(each)}. {fileSize(each.received)} of {fileSize(each.size)}
                  {each.status !== "done" && ` (${percent(each)}%)`}
                  {each.speed > 0 && `, ${fileSize(each.speed)} per second, ${timeLeft(each.size - each.received, each.speed)}`}
                </p>
                {each.status !== "done" && <progress aria-label={`${each.title} progress`} className="mt-1.5 block h-2 w-full accent-cobalt" value={each.received} max={each.size} />}
                {each.message && <p className={`mt-1 text-sm ${each.status === "failed" ? "font-medium text-clay" : ""}`}>{each.message}</p>}
                <p className="mt-1 text-sm break-all text-soft">
                  {each.repo}, {each.kind === "model" ? `revision ${each.revision.slice(0, 7)}` : each.revision}, {each.file}. {each.from && `Copied from ${each.from}, which stays there. `}Saved as {each.target}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(each.status === "queued" || each.status === "downloading") && (
                  <button type="button" className="btn" disabled={busy} aria-label={`Pause ${each.title}`} onClick={() => act("pause")}>
                    Pause
                  </button>
                )}
                {(each.status === "paused" || each.status === "failed") && (
                  <button type="button" className="btn" disabled={busy} aria-label={`${each.status === "paused" ? "Resume" : "Retry"} ${each.title}`} onClick={() => act("resume")}>
                    {each.status === "paused" ? "Resume" : "Retry"}
                  </button>
                )}
                {each.status !== "done" && (
                  <button type="button" className="btn btn-risk" disabled={busy} aria-label={`Cancel ${each.title}`} onClick={() => cancel(each)}>
                    Cancel
                  </button>
                )}
                {model && (
                  <button
                    type="button"
                    className="btn btn-main"
                    aria-label={`Use model ${model.name}`}
                    disabled={!model.available}
                    onClick={() => {
                      onUse(model);
                      close();
                    }}
                  >
                    Use model
                  </button>
                )}
                {lora && (
                  <button type="button" className="btn" disabled={loras.some(({ sha256 }) => sha256 === lora.sha256)} aria-label={`Add LoRA ${each.title}`} onClick={() => onAddLora(published(catalog, lora.sha256, lora.name))}>
                    {loras.some(({ sha256 }) => sha256 === lora.sha256) ? "Added" : "Add to image"}
                  </button>
                )}
                {each.status === "done" && (
                  <button type="button" className="btn" disabled={busy} aria-label={`Clear ${each.title}`} onClick={() => void change(`/api/local/downloads/${each.id}`, "DELETE")}>
                    Clear
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
