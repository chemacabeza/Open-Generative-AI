import { useEffect, useState } from "react";
import type { GpuStatus, LocalModel } from "@/lib/models";

const gigabytes = (megabytes: number) => (megabytes / 1024).toFixed(1);

/** Whether the chosen model and graphics card are ready. */
export function LocalStatus({ model, device, working }: { model: LocalModel | undefined; device: string; working: boolean }) {
  const [gpu, setGpu] = useState<GpuStatus | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (!document.hidden) {
        const next = await fetch("/api/local/gpu", { cache: "no-store" })
          .then((response) => (response.ok ? (response.json() as Promise<GpuStatus | null>) : null))
          .catch(() => null);
        if (stopped) return;
        setGpu(next);
      }
      timer = setTimeout(read, working ? 1500 : 10_000);
    };
    void read();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [working]);

  return (
    <dl aria-label="Local AI status" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm break-words">
      <dt className="text-soft">Model</dt>
      <dd className={model?.available ? undefined : "font-medium text-clay"}>
        {!model ? "None selected" : model.available ? "Ready" : "The file is missing or has changed"}
      </dd>
      <dt className="text-soft">Runs on</dt>
      <dd>{device}</dd>
      {gpu?.name === device && (
        <>
          <dt className="text-soft">Graphics card</dt>
          <dd>
            {gpu.busy}% busy, {gigabytes(gpu.usedMb)} of {gigabytes(gpu.totalMb)} GB memory used
          </dd>
        </>
      )}
    </dl>
  );
}
