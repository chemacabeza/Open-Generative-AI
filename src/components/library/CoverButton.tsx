import { useState, type ReactNode } from "react";
import { upload } from "../FilePicker";
import type { PreviewAct } from "./usePreviews";

/** Chooses a picture from this computer as the cover of a LoRA. The app keeps a copy of its own. */
export function CoverButton({ sha256, act, label, className = "btn", children, onDone }: { sha256: string; act: PreviewAct; label?: string; className?: string; children: ReactNode; onDone: (problem: string | null) => void }) {
  const [working, setWorking] = useState(false);
  const choose = async (file: File) => {
    setWorking(true);
    try {
      const { id } = await upload(file);
      if (await act("own-cover", { lora: sha256, upload: id })) onDone(null);
      else onDone("The cover couldn’t be saved.");
    } catch (error) {
      onDone((error as Error).message);
    } finally {
      setWorking(false);
    }
  };
  return (
    <label className={`${className} cursor-pointer`}>
      {working ? "Saving…" : children}
      <input type="file" aria-label={label} className="sr-only" accept="image/png,image/jpeg,image/webp" disabled={working} onChange={({ target }) => {
        if (target.files?.[0]) void choose(target.files[0]);
        target.value = "";
      }} />
    </label>
  );
}
