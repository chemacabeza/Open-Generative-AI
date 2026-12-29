import { useState } from "react";
import type { PreviewState } from "@/lib/previews";
import type { Shown } from "./describe";
import { FIELD, fileSize, plural } from "./shared";
import type { PreviewAct } from "./usePreviews";

const time = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

/** Everything that fetches pictures of the user's own LoRAs, with its progress and what went wrong. */
export function PreviewTools({ previews, act, creator: suggested, loras, inBrowser }: { previews: PreviewState; act: PreviewAct; creator: string; loras: readonly Shown[]; inBrowser: boolean }) {
  const { task, models, problems, creator, syncedAt, auto, waiting } = previews;
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const typed = name ?? (creator || suggested);
  const busy = task !== null || previews.problem !== null;
  const [note, setNote] = useState<string | null>(null);
  const known = models.length > 0;
  const mine = models.filter((model) => model.creator.toLowerCase() === creator.toLowerCase());
  const others = models.length - mine.length;
  const shown = loras.filter(({ model }) => model?.cover);
  const without = loras.filter(({ sha256, model, preview }) => !model?.cover && !preview && !previews.covers[sha256]).length;
  const openFolder = async () => {
    if (inBrowser) {
      const copied = await navigator.clipboard.writeText(previews.folder).then(() => true, () => false);
      return setNote(`A browser can’t open folders. The pictures are in ${previews.folder}${copied ? ", and that path was copied" : ""}.`);
    }
    const response = await fetch("/desktop/open-previews", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    setNote(response?.ok ? null : "The folder couldn’t be opened.");
  };
  const total = (count: (model: PreviewState["models"][number]) => number, of = models) => of.reduce((sum, model) => sum + count(model), 0);
  const missing = total(({ images, here }) => images - here);

  return (
    <section aria-label="Civitai images" className="mb-4 rounded-tile border border-line bg-paper px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-display text-lg font-semibold">Civitai images</h3>
        <p className="text-sm text-soft">
          {known
            ? `${plural(mine.length, "model")} by ${creator}, ${total(({ here }) => here, mine)} of ${plural(total(({ images }) => images, mine), "picture")} here, ${fileSize(total(({ bytes }) => bytes, mine))}${others > 0 ? `, and ${plural(others, "model")} by others` : ""}`
            : "Shows your published LoRAs with the pictures you posted. No key is needed."}
        </p>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={`btn ${known ? "" : "btn-main"}`} aria-expanded={asking} disabled={busy} onClick={() => setAsking(!asking)}>Import Civitai images</button>
        {known && (
          <>
            <button type="button" className="btn btn-main" disabled={busy} title="Reads your profile again and downloads what is new" onClick={() => void act("sync")}>Synchronize all previews</button>
            <button type="button" className="btn" disabled={busy} title="Downloads every known picture that isn’t here" onClick={() => void act("download")}>Download all previews</button>
            <button type="button" className="btn" disabled={busy} title="Checks every stored picture, and replaces lost and damaged ones" onClick={() => void act("repair")}>Download missing previews{missing > 0 && ` (${missing})`}</button>
            <button type="button" className="btn" disabled={busy} title="Asks Civitai again for the pictures, prompts and trigger words of these LoRAs" onClick={() => void act("refresh", { models: models.map(({ id }) => id) })}>Refresh previews</button>
            <button type="button" className="btn" disabled={previews.comparing} title="Finds the person for LoRAs that have no pictures yet, on this computer. What you chose stays." onClick={() => void act("match")}>{previews.comparing ? "Matching…" : "Match existing photographs"}</button>
            <button type="button" className="btn" onClick={() => void openFolder()}>Open image folder</button>
          </>
        )}
      </div>
      {known && loras.length > 0 && (
        <p role="status" className="mt-2 text-sm">
          {shown.length} of {plural(loras.length, "LoRA")} here {shown.length === 1 ? "shows its" : "show their"} person’s photograph{previews.comparing ? ". The others are being compared." : without > 0 ? `. ${without} ${without === 1 ? "has" : "have"} no match: use “Choose Cover”.` : "."}
        </p>
      )}
      {note && <p role="status" className="mt-2 text-sm break-words">{note}</p>}
      {asking && !task && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void act("import", { creator: typed }).then((done) => done && setAsking(false));
          }}
        >
          <label className="text-sm font-semibold">
            Your Civitai name
            <input autoFocus className={`${FIELD} mt-1 font-normal`} value={typed} onChange={({ target }) => setName(target.value)} />
          </label>
          <button type="submit" className="btn btn-main" disabled={!typed.trim()}>Start importing</button>
          <p className="basis-full text-sm text-soft">Only pictures that this account posted with its LoRAs are downloaded, to {previews.folder}. Explicit ones and other people’s are left out.</p>
        </form>
      )}
      {task && (
        <div role="status" className="mt-3">
          <p className="text-sm font-medium">
            {task.label}
            {task.total > 0 ? `, ${task.done} of ${task.total}` : task.done > 0 && `, ${plural(task.done, "model")} found`}
            {task.bytes > 0 && ` (${fileSize(task.bytes)})`}
            {waiting > 0 && `. ${plural(waiting, "more task")} waiting`}
          </p>
          <div className="mt-1 flex items-center gap-3">
            <progress className="h-2 w-full accent-cobalt" aria-label="Picture progress" {...(task.total > 0 && { value: task.done, max: task.total })} />
            <button type="button" className="btn shrink-0" onClick={() => void act("cancel")}>Stop</button>
          </div>
        </div>
      )}
      {previews.problem && <p role="alert" className="mt-3 text-sm font-medium text-clay">{previews.problem}</p>}
      {problems.length > 0 && (
        <div role="alert" className="mt-3 rounded-tile border border-clay bg-clay-wash px-3 py-2 text-sm">
          <ul className="max-h-40 overflow-y-auto">{problems.map((each, at) => <li key={at}>{each}</li>)}</ul>
          <button type="button" className="mt-1 font-medium text-cobalt underline underline-offset-4" onClick={() => void act("dismiss")}>Dismiss</button>
        </div>
      )}
      {known && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 text-sm text-soft">
          <label className="flex min-h-8 items-center gap-2 text-ink">
            <input type="checkbox" className="size-4 accent-cobalt" checked={auto} disabled={previews.problem !== null} onChange={({ target }) => void act("auto", { on: target.checked })} />
            Synchronize once a day
          </label>
          <span>{syncedAt ? `Last synchronized ${time.format(syncedAt)}. ` : !task && "The last synchronization didn’t finish. "}Everything here also works offline.</span>
        </div>
      )}
    </section>
  );
}
