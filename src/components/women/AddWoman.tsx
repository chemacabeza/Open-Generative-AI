import { useState, type ReactNode } from "react";
import { FAMILY_LABEL } from "@/lib/models";
import type { Candidate, CivitaiOffer } from "@/lib/women";
import { upload as uploadPicture } from "../FilePicker";
import { Fact, Facts, FIELD, fileSize, PageLink } from "../library/shared";
import type { PreviewLibrary } from "../library/usePreviews";
import { LoraPicture } from "../LoraPicture";
import { Dialog } from "../photos/dialogs";
import type { WomenAct } from "./useWomen";

const PART = 32 * 1024 * 1024;
const WAYS = { details: "Create from Details", here: "A LoRA on this computer", file: "A LoRA file", civitai: "From Civitai" } as const;
type Way = keyof typeof WAYS;
type Review = { kind: "lora"; candidate: Candidate } | { kind: "civitai"; offer: CivitaiOffer };

/** Sends a large file piece by piece. */
async function send(file: File, onPart: (done: number) => void): Promise<string> {
  const upload = crypto.randomUUID();
  for (let at = 0; ; ) {
    const end = Math.min(file.size, at + PART);
    const query = new URLSearchParams({ name: file.name, upload, at: String(at), last: end === file.size ? "1" : "0" });
    const response = await fetch(`/api/women/file?${query}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file.slice(at, end) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as { sha256?: string | null; error?: string } | null;
    if (!response?.ok) throw new Error(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
    if (end === file.size) return answer!.sha256!;
    onPart((at = end) / file.size);
  }
}

interface Props {
  candidates: readonly Candidate[];
  /** Goes straight to the review of this one. */
  start: Candidate | null;
  pictures: PreviewLibrary;
  actFor: (tell: (problem: string | null) => void) => WomenAct;
  /** The form for somebody who has no LoRA. */
  details: (close: () => void) => ReactNode;
  onAdded: (id: string) => void;
  onClose: () => void;
}

export function AddWoman({ candidates, start, pictures, actFor, details, onAdded, onClose }: Props) {
  const [way, setWay] = useState<Way>("details");
  const [review, setReview] = useState<Review | null>(start && { kind: "lora", candidate: start });
  const [problem, setProblem] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [url, setUrl] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const act = actFor(setProblem);
  const shown = candidates.filter(({ name }) => name.toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => Number(b.trained) - Number(a.trained) || Number(b.removed !== null) - Number(a.removed !== null) || a.name.localeCompare(b.name));

  const take = async (file: File) => {
    setProblem(null);
    setWorking("Copying the file");
    try {
      const sha256 = await send(file, (done) => setWorking(`Copying the file, ${Math.floor(done * 100)}%`));
      const next = await fetch("/api/women", { cache: "no-store" }).then((response) => response.json() as Promise<{ women: { id: string; loras: { sha256: string }[] }[]; candidates: Candidate[] }>);
      const known = next.women.find(({ loras }) => loras.some((lora) => lora.sha256 === sha256));
      const candidate = next.candidates.find((each) => each.sha256 === sha256);
      if (known) onAdded(known.id);
      else if (candidate) setReview({ kind: "lora", candidate });
      else setProblem("That LoRA can’t be used here.");
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setWorking(null);
    }
  };

  return (
    <Dialog title={review ? "Check and save" : way === "details" ? "Create a Woman" : "Add another woman"} wide={!review && way === "details" ? "full" : true} onClose={onClose}>
      {(close) => (
        <div className="mt-4 grid gap-4">
          {review ? (
            <ReviewForm review={review} pictures={pictures} actFor={actFor} onBack={start ? null : () => setReview(null)} onAdded={(id) => (close(), onAdded(id))} />
          ) : (
            <>
              <div role="group" aria-label="How to add her" className="flex flex-wrap gap-2">
                {(Object.keys(WAYS) as Way[]).map((each) => <button key={each} type="button" aria-pressed={way === each} className={`btn rounded-xl ${way === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => (setWay(each), setProblem(null))}>{WAYS[each]}</button>)}
              </div>
              {way === "details" && details(close)}
              {way === "here" && (
                <>
                  <p className="text-sm leading-relaxed text-soft">These LoRAs belong to nobody in the studio yet. New trainings appear here by themselves.</p>
                  <input type="search" aria-label="Search LoRAs" placeholder="Search" className={`${FIELD} rounded-xl`} value={query} onChange={({ target }) => setQuery(target.value)} />
                  <ul aria-label="LoRAs to add" className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-4">
                    {shown.map((candidate) => (
                      <li key={candidate.sha256}>
                        <button type="button" className="block w-full overflow-hidden rounded-xl border border-line text-left transition hover:border-cobalt" onClick={() => setReview({ kind: "lora", candidate })}>
                          <LoraPicture lora={{ sha256: candidate.sha256, preview: false }} className="aspect-[3/4] w-full" />
                          <span className="block px-2 py-1.5 text-sm font-medium break-words">{candidate.removed ?? candidate.name}</span>
                          <span className="block px-2 pb-2 text-xs text-soft">{candidate.trained ? "Newly trained" : candidate.removed ? "Removed earlier" : FAMILY_LABEL[candidate.family]}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {shown.length === 0 && <p className="text-sm">{candidates.length === 0 ? "Every LoRA here already belongs to someone." : "Nothing has that name."}</p>}
                </>
              )}
              {way === "file" && (
                <>
                  <p className="text-sm leading-relaxed text-soft">Choose a .safetensors file. The studio checks it, keeps a copy with your other LoRAs, and never replaces a file.</p>
                  <label className="btn btn-main justify-self-start rounded-xl">
                    {working ?? "Choose a LoRA file…"}
                    <input type="file" accept=".safetensors" aria-label="LoRA file" className="sr-only" disabled={working !== null} onChange={({ target }) => {
                      if (target.files?.[0]) void take(target.files[0]);
                      target.value = "";
                    }} />
                  </label>
                </>
              )}
              {way === "civitai" && (
                <form className="grid gap-3" onSubmit={(event) => {
                  event.preventDefault();
                  setWorking("Asking Civitai");
                  void act("look-up", { url }).then((next) => {
                    setWorking(null);
                    if (next?.offer?.already) {
                      close();
                      onAdded(next.offer.already);
                    } else if (next?.offer) setReview({ kind: "civitai", offer: next.offer });
                  });
                }}>
                  <label className="text-sm font-semibold">
                    Address of the LoRA
                    <input autoFocus className={`${FIELD} mt-1 rounded-xl font-normal`} placeholder="https://civitai.com/models/…" value={url} onChange={({ target }) => setUrl(target.value)} />
                  </label>
                  <p className="text-sm text-soft">Only LoRAs that you may use. Nothing is downloaded before you have seen the details.</p>
                  <button type="submit" className="btn btn-main justify-self-start rounded-xl" disabled={!url.trim() || working !== null}>{working ?? "Look it up"}</button>
                </form>
              )}
              {problem && <p role="alert" className="rounded-xl bg-clay-wash px-3 py-2 text-sm">{problem}</p>}
              {way !== "details" && <button type="button" className="btn justify-self-end rounded-xl" onClick={close}>Close</button>}
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

function ReviewForm({ review, pictures, actFor, onBack, onAdded }: { review: Review; pictures: PreviewLibrary; actFor: Props["actFor"]; onBack: (() => void) | null; onAdded: (id: string) => void }) {
  const offer = review.kind === "civitai" ? review.offer : null;
  const candidate = review.kind === "lora" ? review.candidate : null;
  const known = offer?.words ?? candidate!.words;
  const [name, setName] = useState(offer?.name ?? candidate!.removed ?? candidate!.name);
  const [words, setWords] = useState("");
  const [cover, setCover] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(offer?.problem ?? null);
  const save = async () => {
    setSaving(true);
    const done = offer ? await actFor(setProblem)("add-civitai", { modelId: offer.modelId, name, words, confirmed }) : await actFor(setProblem)("add", { sha256: candidate!.sha256, name, words, confirmed });
    const sha256 = candidate?.sha256 ?? offer?.here;
    if (done?.added && cover && sha256) {
      // She is saved. A cover that fails can be chosen again in her profile.
      await uploadPicture(cover).then(({ id }) => pictures.actFor(() => undefined)("own-cover", { lora: sha256, upload: id }), () => null);
    }
    setSaving(false);
    if (done?.added) onAdded(done.added);
  };
  return (
    <form className="grid gap-4" onSubmit={(event) => {
      event.preventDefault();
      void save();
    }}>
      <div className="flex gap-4">
        {candidate && <LoraPicture lora={{ sha256: candidate.sha256, preview: false }} className="h-40 w-30 shrink-0 rounded-xl" />}
        <div className="min-w-0 flex-1">
          <label className="text-sm font-semibold">
            Name
            <input required maxLength={60} className={`${FIELD} mt-1 rounded-xl font-normal`} value={name} onChange={({ target }) => setName(target.value)} />
          </label>
          <Facts>
            {offer?.about && <Fact name="About">{offer.about}</Fact>}
            <Fact name="Made for">{offer ? offer.baseModel : FAMILY_LABEL[candidate!.family]}</Fact>
            <Fact name="Trigger words">{known.length > 0 ? known.join(", ") : "None are published"}</Fact>
            <Fact name="Strength">{offer?.strength ? `${offer.strength.toFixed(2)}, recommended on its page` : candidate?.trained ? "From its test pictures" : "0.70, the studio’s usual one"}</Fact>
            {offer && (
              <>
                <Fact name="Page"><PageLink href={`https://civitai.com/models/${offer.modelId}`}>{offer.creator} on Civitai</PageLink></Fact>
                <Fact name="Pictures">{offer.pictures > 0 ? `${offer.pictures}, imported with it` : "None"}</Fact>
                {offer.license && <Fact name="License">{offer.license}</Fact>}
                <Fact name="Download">{offer.size ? `${fileSize(offer.size)} into ${offer.folder}` : "Nothing, it is already here"}</Fact>
              </>
            )}
          </Facts>
        </div>
      </div>
      {known.length === 0 && (
        <label className="text-sm font-semibold">
          Trigger words, if you know them
          <input className={`${FIELD} mt-1 rounded-xl font-normal`} placeholder="Leave it empty if you aren’t sure" value={words} onChange={({ target }) => setWords(target.value)} />
        </label>
      )}
      {(candidate || offer?.here) && (
        <label className="btn justify-self-start rounded-xl">
          {cover ? `Cover: ${cover.name}` : "Choose a cover…"}
          <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Cover picture" className="sr-only" onChange={({ target }) => setCover(target.files?.[0] ?? null)} />
        </label>
      )}
      <label className="flex items-start gap-2 text-sm leading-relaxed">
        <input type="checkbox" className="mt-1 size-4 shrink-0 accent-cobalt" checked={confirmed} onChange={({ target }) => setConfirmed(target.checked)} />
        <span>She is an adult, either invented or a person who has agreed, and I may use this LoRA.</span>
      </label>
      {problem && <p role="alert" className="rounded-xl bg-clay-wash px-3 py-2 text-sm">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-main rounded-xl" disabled={!confirmed || saving || Boolean(offer?.problem)}>{saving ? "Saving…" : offer?.size ? "Download and add" : "Add her"}</button>
        {onBack && <button type="button" className="btn rounded-xl" onClick={onBack}>Back</button>}
      </div>
    </form>
  );
}
