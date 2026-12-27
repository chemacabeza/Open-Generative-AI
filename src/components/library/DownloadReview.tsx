import { useEffect, useRef, useState } from "react";
import type { DownloadPlan, GpuStatus, ImportOffer, LocalState } from "@/lib/models";
import { DownloadFolder } from "./DownloadFolder";
import type { ViewProps } from "./ModelLibrary";
import { Fact, Facts, fileSize } from "./shared";

const exact = (bytes: number) => `${fileSize(bytes)} (${bytes.toLocaleString("en")} bytes)`;

/** What installing one file would do. Nothing starts before Confirm download. */
export function DownloadReview({ plan, onReview, onBack, ...props }: ViewProps & { plan: DownloadPlan; onReview: () => Promise<void>; onBack: () => void }) {
  const { send, busy, change, onUse, onTab, close, setProblem } = props;
  const { file, repo, revision, folder } = plan;
  const [gpu, setGpu] = useState<GpuStatus | null>(null);
  const [offer, setOffer] = useState<ImportOffer | null>(null);
  const [checking, setChecking] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  /** Two quick clicks come before the button is drawn as disabled. */
  const sending = useRef(false);
  useEffect(() => {
    title.current?.focus();
    void fetch("/api/local/gpu", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<GpuStatus | null>) : null))
      .then(setGpu, () => null);
  }, []);

  const once = async (work: () => Promise<unknown>) => {
    if (sending.current) return;
    sending.current = true;
    await work().finally(() => (sending.current = false));
  };
  const use = (next: LocalState | null) => {
    const model = next?.models.find(({ id }) => id === next.selected);
    if (!model) return;
    onUse(model);
    close();
  };
  const takeExisting = () => once(async () => use(await change("/api/hub/existing", "POST", { repo, file: file.path })));
  const download = () =>
    once(async () => {
      if (await change("/api/local/downloads", "POST", { repo, file: file.path, revision, folder })) onTab("downloads");
    });
  const pick = () =>
    once(async () => {
      setChecking(true);
      setOffer(null);
      const found = await send<ImportOffer>("/desktop/import-model", "POST", { repo, file: file.path, revision });
      setChecking(false);
      if (found) setOffer(found);
      else setProblem((now) => now ?? "No file was chosen.");
    });
  const finish = (how: "here" | "copy") =>
    once(async () => {
      const next = await change("/api/hub/import", "PUT", { id: offer!.id, how, folder });
      if (how === "here") use(next);
      else if (next) onTab("downloads");
    });

  return (
    <section aria-labelledby="review-title">
      <h3 id="review-title" ref={title} tabIndex={-1} className="font-display text-xl font-semibold break-all outline-none">
        {plan.existing ? "You already have this model" : plan.started ? "This file is already in your downloads" : `Download ${file.path}?`}
      </h3>
      <Facts>
        <Fact name="File">{file.path}</Fact>
        <Fact name="Size">{exact(file.size)}</Fact>
        {plan.existing ? (
          <Fact name="On this computer">{plan.existing}. Its size and SHA-256 match the published file.</Fact>
        ) : (
          <>
            <Fact name="Saved as">{plan.target}</Fact>
            {plan.saved > 0 && <Fact name="Already saved">{fileSize(plan.saved)}, from an earlier download that continues there.</Fact>}
            <Fact name="Free space">
              {fileSize(plan.free)}. This needs {fileSize(plan.needed)}, with 1 GB kept free.
            </Fact>
          </>
        )}
        <Fact name="Repository">{repo}</Fact>
        <Fact name="Revision">{revision}</Fact>
        {file.sha256 && <Fact name="SHA-256">{file.sha256}</Fact>}
        <Fact name="License">{plan.license}. Downloading means that you accept it.</Fact>
        {file.kind && <Fact name="Kind">{file.kind}</Fact>}
        {file.memory && (
          <Fact name="Graphics memory">
            About {fileSize(file.memory)} (an estimate).{gpu && ` Your ${gpu.name} has ${fileSize(gpu.totalMb * 1048576)}, with ${fileSize((gpu.totalMb - gpu.usedMb) * 1048576)} free now.`}
          </Fact>
        )}
      </Facts>
      {plan.conflict && !plan.problem && <p className="mt-3 text-sm">Another file there is already called {plan.conflict}. It stays as it is, and this one gets a different name.</p>}
      {plan.problem && <p className="mt-3 font-medium text-clay">{plan.problem}</p>}
      {plan.problem && plan.importable && (
        <button type="button" className="btn mt-2" disabled={busy} onClick={() => void onReview()}>
          Check again
        </button>
      )}
      {!plan.existing && plan.importable && (
        <div className="mt-3">
          <DownloadFolder kind="model" {...props} onChanged={() => void onReview()} />
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        {plan.existing ? (
          <button type="button" className="btn btn-main" disabled={busy} onClick={() => void takeExisting()}>
            Use existing model
          </button>
        ) : (
          <>
            {plan.importable && (
              <button type="button" className="btn" disabled={busy} onClick={() => void pick()}>
                Import downloaded file…
              </button>
            )}
            {plan.started ? (
              <button type="button" className="btn btn-main" onClick={() => onTab("downloads")}>
                Show in Downloads
              </button>
            ) : (
              <button type="button" className="btn btn-main" disabled={busy || plan.problem !== null} onClick={() => void download()}>
                Confirm download
              </button>
            )}
          </>
        )}
      </div>
      <p role="status" className="mt-3 text-sm text-soft empty:hidden">
        {checking && "Reading the chosen file to compare its checksum. Large files take a while."}
      </p>
      {offer && !plan.existing && (
        <section aria-label="Downloaded file" className="mt-4 rounded-tile border border-line bg-paper p-4">
          <p className="font-medium break-all">{offer.path}</p>
          <p className="mt-1 text-sm">This is the published file: its size, SHA-256 and structure are right. It stays where it is either way.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn btn-main" disabled={busy} onClick={() => void finish("here")}>
              Use it where it is
            </button>
            <button type="button" className="btn" disabled={busy || plan.problem !== null || plan.started} onClick={() => void finish("copy")}>
              Copy to the checkpoints folder
            </button>
          </div>
        </section>
      )}
    </section>
  );
}
