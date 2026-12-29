import { FAMILY_LABEL, type Family } from "@/lib/models";
import { versionLabel, type Character } from "./characters";
import type { Shown } from "./describe";

/** Which of a character's LoRA files is used. An empty value is the automatic choice. */
export function VersionSelect({ label, character, value, automatic, family, onVersion }: { label: string; character: Character; value: string; automatic: Shown; family: Family | undefined; onVersion: (sha256: string | null) => void }) {
  return (
    <label className="text-sm">
      <span className="text-soft">LoRA version</span>
      <select aria-label={`LoRA version of ${label}`} className="mt-0.5 block min-h-10 w-full min-w-0 truncate rounded-xl border border-edge bg-card px-2" value={value} onChange={({ target }) => onVersion(target.value || null)}>
        <option value="">Automatic — Recommended ({automatic.label})</option>
        {character.versions.map((lora) => <option key={lora.sha256} value={lora.sha256}>{versionLabel(lora)}{family && lora.family !== family ? `, for ${FAMILY_LABEL[lora.family]}` : ""}</option>)}
      </select>
    </label>
  );
}
