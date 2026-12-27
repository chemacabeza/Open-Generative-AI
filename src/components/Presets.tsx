import { useCallback, useEffect, useState } from "react";
import { FIELD } from "./library/shared";

interface Preset {
  id: string;
  name: string;
  value: unknown;
}

/** Settings saved under a name, in the studio's database. Files that were chosen aren't part of it. */
export function Presets({ kind, value, onUse }: { kind: string; value: object; onUse: (value: unknown) => void }) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [chosen, setChosen] = useState("");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const send = useCallback(async (method: string, body?: object) => {
    const response = await fetch(`/api/presets?kind=${encodeURIComponent(kind)}`, { method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as (Preset[] & { error?: string }) | null | undefined;
    if (response?.ok && answer) setPresets(answer);
    setProblem(response?.ok ? null : (answer?.error ?? "The presets couldn’t be reached. Try again."));
    return Boolean(response?.ok);
  }, [kind]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives later
    void send("GET");
  }, [send]);
  const current = presets.find(({ id }) => id === chosen);
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold">Presets{presets.length > 0 && ` (${presets.length})`}</summary>
      <div className="mt-3 grid gap-3">
        {presets.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 text-sm font-semibold">
              Saved preset
              <select className={`${FIELD} mt-1 font-normal`} value={chosen} onChange={({ target }) => setChosen(target.value)}>
                <option value="">Choose…</option>
                {presets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <button type="button" className="btn" disabled={!current} onClick={() => current && onUse(current.value)}>Use</button>
            <button type="button" className="btn btn-risk" disabled={!current} onClick={() => current && void send("DELETE", { id: current.id })}>Delete preset</button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1 text-sm font-semibold">
            Save these settings as
            <input type="text" maxLength={80} className={`${FIELD} mt-1 font-normal`} value={name} onChange={({ target }) => setName(target.value)} />
          </label>
          <button type="button" className="btn" disabled={!name.trim()} onClick={() => void send("POST", { name, value }).then((done) => done && setName(""))}>Save preset</button>
        </div>
        {problem && <p role="alert" className="text-sm font-medium text-clay">{problem}</p>}
      </div>
    </details>
  );
}
