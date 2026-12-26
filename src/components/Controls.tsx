import type { JobInput } from "@/lib/jobs";
import { EXAMPLE_PROMPT, findModel, MAX_PROMPT_LENGTH, modelsFor, type Mode } from "@/lib/models";

interface Props {
  input: JobInput;
  liveAvailable: boolean;
  busy: boolean;
  promptError: string | null;
  onChange: (input: JobInput) => void;
  onGenerate: () => void;
}

export function Controls({ input, liveAvailable, busy, promptError, onChange, onGenerate }: Props) {
  const models = modelsFor(input.mode);
  const ratios = findModel(input.model)!.ratios;

  const chooseModel = (mode: Mode, model: string) => {
    const supported = findModel(model)!.ratios;
    const aspectRatio = supported.includes(input.aspectRatio) ? input.aspectRatio : supported[0];
    onChange({ ...input, mode, model, aspectRatio });
  };

  return (
    <form
      aria-label="Image settings"
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onGenerate();
      }}
    >
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor="prompt" className="font-display text-lg font-semibold">
            Prompt
          </label>
          <button
            type="button"
            className="py-1 text-sm font-medium text-cobalt underline underline-offset-4"
            onClick={() => onChange({ ...input, prompt: EXAMPLE_PROMPT })}
          >
            Try an example
          </button>
        </div>
        <textarea
          id="prompt"
          rows={5}
          maxLength={MAX_PROMPT_LENGTH}
          value={input.prompt}
          placeholder="Describe the image you want"
          aria-invalid={promptError !== null}
          aria-describedby={promptError ? "prompt-error" : undefined}
          className="mt-1 block max-h-72 min-h-32 w-full resize-y rounded-tile border border-edge bg-card p-3 leading-relaxed placeholder:text-soft aria-invalid:border-clay"
          onChange={(event) => onChange({ ...input, prompt: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onGenerate();
            }
          }}
        />
        {promptError && (
          <p id="prompt-error" role="alert" className="mt-1.5 text-sm font-medium text-clay">
            {promptError}
          </p>
        )}
      </div>

      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">Mode</legend>
        <div className="grid grid-cols-2 gap-2">
          {(["demo", "live"] as const).map((mode) => (
            <label key={mode} className="choice">
              <input
                type="radio"
                name="mode"
                className="sr-only"
                checked={input.mode === mode}
                disabled={mode === "live" && !liveAvailable}
                onChange={() => chooseModel(mode, modelsFor(mode)[0].id)}
              />
              {mode === "demo" ? "Demo" : "Live"}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-sm text-soft">
          {input.mode === "live"
            ? "Each image uses your MuAPI credits."
            : "Free artwork drawn by this app. It isn’t AI."}
          {!liveAvailable && " To turn on Live, add MUAPI_API_KEY to .env.local and restart the app."}
        </p>
      </fieldset>

      {models.length > 1 && (
        <div>
          <label htmlFor="model" className="mb-1.5 block text-sm font-semibold">
            Model
          </label>
          <select
            id="model"
            value={input.model}
            className="min-h-10 w-full rounded-tile border border-edge bg-card px-3"
            onChange={(event) => chooseModel(input.mode, event.target.value)}
          >
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">Aspect ratio</legend>
        <div className="grid grid-cols-4 gap-2">
          {ratios.map((ratio) => (
            <label key={ratio} className="choice">
              <input
                type="radio"
                name="ratio"
                className="sr-only"
                checked={input.aspectRatio === ratio}
                onChange={() => onChange({ ...input, aspectRatio: ratio })}
              />
              <RatioShape ratio={ratio} />
              {ratio}
            </label>
          ))}
        </div>
      </fieldset>

      {/* Fixed to the bottom of the screen on phones, so it is always within reach. */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-paper p-3 lg:static lg:border-0 lg:p-0">
        <button type="submit" disabled={busy} className="btn btn-main min-h-12 w-full text-base">
          {busy ? "Sending…" : input.mode === "live" ? "Generate (uses credits)" : "Generate"}
        </button>
      </div>
    </form>
  );
}

function RatioShape({ ratio }: { ratio: string }) {
  const [w, h] = ratio.split(":").map(Number);
  const scale = 13 / Math.max(w, h);
  return <span aria-hidden className="border-[1.5px] border-current" style={{ width: w * scale, height: h * scale }} />;
}
