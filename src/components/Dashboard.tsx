import { useEffect, useState } from "react";
import { isPending, type JobView } from "@/lib/jobs";
import { isActive, type GpuStatus, type LocalState } from "@/lib/models";
import { SECTION_LABEL, sectionOf, type Making } from "@/lib/sections";
import { STUDIO_IDS, studioPath, STUDIOS } from "@/lib/studios";
import { Thumbnail } from "./Result";

const ABOUT: Record<Making, string> = {
  image: "From a description, on this computer or in the cloud.",
  editing: "Change, repair or extend a picture you have.",
  video: "From words, pictures or other videos, in the cloud or with Wan2GP.",
  audio: "Music, speech and sound, in the cloud.",
};
const gb = (bytes: number) => `${(bytes / 1e9).toLocaleString("en", { maximumFractionDigits: 0 })} GB`;

/** What there is, and what is going on. Every number comes from the server. */
export function Dashboard({ jobs, total, local, device, liveSetup }: { jobs: JobView[]; total: number; local: LocalState | null; device: string | null; liveSetup: string | null }) {
  const [gpu, setGpu] = useState<GpuStatus | null>(null);
  const pending = jobs.filter(({ status }) => isPending(status)).length;
  useEffect(() => {
    if (!local) return;
    const read = () => void fetch("/api/local/gpu", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).then(setGpu, () => setGpu(null));
    read();
    const timer = setInterval(read, 3000);
    return () => clearInterval(timer);
  }, [local === null]); // eslint-disable-line react-hooks/exhaustive-deps -- only whether there is an engine
  const active = local?.downloads.filter(isActive) ?? [];
  const facts: [string, string][] = [
    ["In your history", total.toLocaleString("en")],
    ["Being made now", String(pending)],
    ...(local
      ? ([
          ["Local models", String(local.models.filter(({ available }) => available).length)],
          ["LoRAs", String(local.loras.length)],
          ["Local AI runs on", device ?? "Unknown"],
          ...(gpu ? [["Graphics card", `${gpu.busy}% busy, ${(gpu.usedMb / 1024).toFixed(1)} of ${(gpu.totalMb / 1024).toFixed(1)} GB used`] as [string, string]] : []),
          ["Free for models", gb(local.modelFolder.free)],
          ["Downloads", active.length > 0 ? `${active.length} waiting or running` : "None running"],
        ] as [string, string][])
      : []),
    ["MuAPI Cloud", liveSetup === null ? "Ready, uses credits" : "Not set up"],
  ];
  return (
    <>
      <h2 className="font-display text-3xl font-semibold">Dashboard</h2>
      <ul className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {(Object.keys(ABOUT) as Making[]).map((section) => (
          <li key={section}>
            <a href={`#/${section}`} className="block h-full rounded-tile border border-line bg-card p-4 hover:border-cobalt">
              <span className="font-display text-lg font-semibold text-cobalt-deep">{SECTION_LABEL[section]}</span>
              <span className="mt-1 block text-sm leading-relaxed text-soft">{ABOUT[section]}</span>
            </a>
          </li>
        ))}
      </ul>
      <h3 className="mt-8 font-display text-xl font-semibold">Cloud studios</h3>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {STUDIO_IDS.map((id) => (
          <li key={id}>
            <a href={studioPath(id)} className="block h-full rounded-tile border border-line bg-card px-4 py-3 hover:border-cobalt">
              <span className="font-semibold text-cobalt-deep">{STUDIOS[id].label}</span>
              <span className="mt-0.5 block text-sm leading-relaxed text-soft">{STUDIOS[id].about}</span>
            </a>
          </li>
        ))}
      </ul>
      <dl aria-label="Status" className="mt-8 grid gap-x-8 sm:grid-cols-2">
        {facts.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-4 border-b border-line py-2">
            <dt className="text-soft">{name}</dt>
            <dd className="text-right font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {jobs.some(({ status }) => status === "completed") && (
        <section aria-labelledby="latest" className="mt-8">
          <h3 id="latest" className="font-display text-xl font-semibold">Latest</h3>
          <ul className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-6">
            {jobs.filter(({ status }) => status === "completed").slice(0, 6).map((job) => (
              <li key={job.id}>
                <a href={`#/${sectionOf(job)}/${job.id}`} aria-label={job.prompt || "Open"} className="flex aspect-square items-center justify-center overflow-hidden rounded-tile border border-line bg-mat hover:border-cobalt">
                  <Thumbnail job={job} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
