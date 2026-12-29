import { useEffect, useRef, useState } from "react";
import type { LocalState } from "@/lib/models";
import { Execution } from "./Execution";

interface Props {
  inBrowser: boolean;
  local: LocalState | null;
  liveSetup: string | null;
  onLocal: (state: LocalState) => void;
  onLibrary: () => void;
  onClose: () => void;
}

function applyTheme(theme: "system" | "light" | "dark") {
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.cookie = `azulejo-theme=${theme}; path=/; max-age=${theme === "system" ? 0 : 31536000}; samesite=lax`;
}

export function Settings({ inBrowser, local, liveSetup, onLocal, onLibrary, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [theme, setTheme] = useState<string>(() => document.documentElement.dataset.theme ?? "system"); // only ever opened in the browser
  const [working, setWorking] = useState(false);

  useEffect(() => dialog.current?.showModal(), []);

  /** Every one of these answers with the new state, or an explanation. */
  const change = async (url: string, options: RequestInit) => {
    setWorking(true);
    setProblem(null);
    try {
      const response = await fetch(url, options);
      if (response.status === 204) {
        return null;
      }
      if (response.ok) {
        const next = (await response.json()) as LocalState;
        onLocal(next);
        return next;
      }
      const answer = (await response.json().catch(() => ({}))) as { error?: string };
      setProblem(answer.error ?? "That didn’t work. Try again.");
    } catch {
      setProblem("The studio server isn’t answering. Try again in a moment.");
    } finally {
      setWorking(false);
    }
    return null;
  };

  const put = (url: string, body: object) => change(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="settings-title"
      className="m-auto max-h-[calc(100vh-2rem)] w-[min(44rem,calc(100vw-2rem))] overflow-y-auto rounded-tile border border-edge bg-card p-5 text-ink backdrop:bg-shade/45 sm:p-6"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id="settings-title" className="font-display text-2xl font-semibold">
          Settings
        </h2>
        <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>

      {problem && (
        <p role="alert" className="mt-4 rounded-tile border border-clay bg-clay-wash px-4 py-3 leading-relaxed break-words">
          {problem}
        </p>
      )}

      <fieldset className="mt-6">
        <legend className="font-display text-lg font-semibold">Appearance</legend>
        <div className="mt-2 grid max-w-sm grid-cols-3 gap-2">
          {(["system", "light", "dark"] as const).map((each) => (
            <label key={each} className="choice">
              <input type="radio" name="theme" className="sr-only" checked={theme === each} onChange={() => (setTheme(each), applyTheme(each))} />
              {{ system: "Like the system", light: "Light", dark: "Dark" }[each]}
            </label>
          ))}
        </div>
      </fieldset>

      {!inBrowser && <Execution />}

      {local && (
        <section aria-labelledby="local-models" className="mt-6">
          <h3 id="local-models" className="font-display text-lg font-semibold">
            Local AI
          </h3>
          <p className="mt-1 leading-relaxed text-soft">Models run on this computer, without internet or an API key. Find, add and remove them in the Model Library.</p>
          <button type="button" className="btn mt-3" onClick={onLibrary}>
            Open Model Library
          </button>

          <div className="mt-5">
            <label htmlFor="device" className="mb-1.5 block text-sm font-semibold">
              Run on
            </label>
            <select
              id="device"
              value={local.device}
              className="min-h-10 w-full rounded-tile border border-edge bg-card px-3"
              onChange={(event) =>
                void put("/api/local/device", { device: event.target.value })
              }
            >
              <option value="auto">Automatic ({local.automatic})</option>
              {local.devices.map(({ id, name }) => (
                <option key={id} value={id}>
                  {id === "CPU" ? `Processor: ${name}` : `Graphics: ${name}`}
                </option>
              ))}
            </select>
            {local.memoryProfile && <p className="mt-2 text-sm text-soft">Memory: {local.memoryProfile}. This is set from the memory of this Mac.</p>}
          </div>

        </section>
      )}

      <section aria-labelledby="muapi" className="mt-8">
        <h3 id="muapi" className="font-display text-lg font-semibold">
          MuAPI
        </h3>
        <p className="mt-1 leading-relaxed">
          <span className="font-semibold">{liveSetup === null ? "Key found." : "No key yet."}</span>{" "}
          <span className="text-soft">Cloud images are made by MuAPI and use your MuAPI credits. The key stays out of this window.</span>
        </p>
        {local ? (
          <>
            <p className="mt-2 leading-relaxed text-soft">
              Open the settings file, put your key after MUAPI_API_KEY= and save it. Then quit and reopen Open Generative AI.
            </p>
            <button type="button" className="btn mt-3" disabled={working} onClick={() => void change("/desktop/live-settings", { method: "POST" })}>
              Open settings file
            </button>
          </>
        ) : (
          liveSetup && <p className="mt-2 leading-relaxed text-soft">{liveSetup}</p>
        )}
      </section>

      {local && (
        <section aria-labelledby="downloads-access" className="mt-8">
          <h3 id="downloads-access" className="font-display text-lg font-semibold">
            Model downloads
          </h3>
          <ul className="mt-1 leading-relaxed">
            <li>
              <span className="font-semibold">Hugging Face: {local.hubToken ? "token found." : "no token."}</span> <span className="text-soft">Only models that ask for access need one. Connect in Model Library, under Hugging Face.</span>
            </li>
            <li>
              <span className="font-semibold">Civitai: {local.civitaiKey ? "key found." : "no key."}</span> <span className="text-soft">Civitai needs one for downloads. Add it in Model Library, under My Civitai LoRAs.</span>
            </li>
          </ul>
          <p className="mt-1 leading-relaxed text-soft">Each is only sent to its own service.</p>
        </section>
      )}
    </dialog>
  );
}
