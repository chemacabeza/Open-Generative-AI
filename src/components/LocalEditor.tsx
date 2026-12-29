import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import type { JobInput } from "@/lib/jobs";
import { findModel, LOCAL_LIMITS, MAX_PROMPT_LENGTH, modelsFor, type CatalogView, type LocalLora, type LocalModel, type ModelInfo } from "@/lib/models";
import { adjust, LocalControls } from "./Controls";
import { upload } from "./FilePicker";
import { FIELD } from "./library/shared";
import { LocalStatus } from "./LocalStatus";
import { LoraControls, loraProblem } from "./LoraControls";
import { PromptTools } from "./PromptTools";

const WAYS = {
  all: { label: "Change all of it", help: "Makes a new picture that follows this one. A higher strength moves further away.", strength: 0.6 },
  part: { label: "Change a part", help: "Paint over what should change. The rest stays.", strength: 0.85 },
  extend: { label: "Extend it", help: "Makes the picture smaller inside the frame, and fills in what is around it.", strength: 1 },
} as const;
type Way = keyof typeof WAYS;

interface Props {
  input: JobInput;
  models: readonly ModelInfo[];
  local: LocalModel | undefined;
  device: string;
  working: boolean;
  known: readonly LocalLora[];
  catalog: CatalogView | null;
  /** A picture to start with, such as one from the history. */
  start: string | null;
  busy: boolean;
  onChange: (input: JobInput) => void;
  onLibrary: (tab: "installed" | "loras") => void;
  /** Shows the LoRAs to choose from, by their pictures. */
  onLoras: () => void;
  onGenerate: (input: JobInput, count: number) => void;
}

const png = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture couldn’t be prepared."))), "image/png"));

/** Changes a picture with a model on this computer. */
export function LocalEditor({ input, models: all, local, device, working, known, catalog, start, busy, onChange, onLoras, onLibrary, onGenerate }: Props) {
  const models = modelsFor("local", all).filter(({ family }) => family !== "flux");
  const chosen = models.find(({ id }) => id === input.model);
  const size = chosen?.sizes?.[input.aspectRatio];
  const [width, height] = size ?? [512, 512];

  const [picture, setPicture] = useState<HTMLImageElement | null>(null);
  const [way, setWay] = useState<Way>("all");
  const [strength, setStrength] = useState<number>(WAYS.all.strength);
  const [scale, setScale] = useState(65);
  const [brush, setBrush] = useState(60);
  const [painted, setPainted] = useState(false);
  const [count, setCount] = useState(1);
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const paint = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);

  const open = useCallback((url: string, done?: () => void) => {
    const image = new Image();
    image.onload = () => {
      setPicture(image);
      setPainted(false);
      setProblem(null);
      done?.();
    };
    image.onerror = () => {
      setProblem("That picture can’t be opened. Try a PNG, JPEG or WebP file.");
      done?.();
    };
    image.src = url;
  }, []);
  useEffect(() => {
    if (start) open(start);
  }, [start, open]);

  /** Where the picture goes. It keeps its proportions: it is cropped to fill the frame, or shrunk inside it. */
  const place = useCallback(() => {
    if (!picture) return null;
    const { naturalWidth: w, naturalHeight: h } = picture;
    const factor = way === "extend" ? (Math.min(width / w, height / h) * scale) / 100 : Math.max(width / w, height / h);
    return { x: (width - w * factor) / 2, y: (height - h * factor) / 2, w: w * factor, h: h * factor };
  }, [picture, way, width, height, scale]);

  useEffect(() => {
    const context = base.current?.getContext("2d");
    const at = place();
    if (!context || !picture || !at) return;
    context.clearRect(0, 0, width, height);
    if (way === "extend") {
      // Its own colors, blurred, are a better start for the new edges than nothing.
      context.filter = "blur(40px)";
      context.drawImage(picture, -80, -80, width + 160, height + 160);
      context.filter = "none";
    }
    context.drawImage(picture, at.x, at.y, at.w, at.h);
  }, [picture, place, way, width, height]);
  const clear = useCallback(() => {
    paint.current?.getContext("2d")?.clearRect(0, 0, paint.current.width, paint.current.height);
    setPainted(false);
  }, []);

  const stroke = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const box = canvas.getBoundingClientRect();
    const to = { x: ((event.clientX - box.left) * width) / box.width, y: ((event.clientY - box.top) * height) / box.height };
    const context = canvas.getContext("2d")!;
    context.strokeStyle = "#1f3f9e";
    context.lineWidth = (brush * width) / 512;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(last.current?.x ?? to.x, last.current?.y ?? to.y);
    context.lineTo(to.x + 0.01, to.y);
    context.stroke();
    last.current = to;
    setPainted(true);
    setProblem(null);
  };

  /** White is made again, black stays. */
  const maskOf = () => {
    const mask = document.createElement("canvas");
    [mask.width, mask.height] = [width, height];
    const context = mask.getContext("2d")!;
    context.fillStyle = way === "extend" ? "#fff" : "#000";
    context.fillRect(0, 0, width, height);
    if (way === "extend") {
      const at = place()!;
      const overlap = Math.min(24, at.w / 8, at.h / 8); // so that no seam shows
      context.fillStyle = "#000";
      context.fillRect(at.x + overlap, at.y + overlap, at.w - 2 * overlap, at.h - 2 * overlap);
    } else {
      const white = document.createElement("canvas");
      [white.width, white.height] = [width, height];
      const over = white.getContext("2d")!;
      over.drawImage(paint.current!, 0, 0);
      over.globalCompositeOperation = "source-in";
      over.fillStyle = "#fff";
      over.fillRect(0, 0, width, height);
      context.drawImage(white, 0, 0);
    }
    return mask;
  };

  const loras = input.settings?.loras ?? [];
  const blocked = loras.some((lora) => lora.enabled !== false && loraProblem(lora, known, chosen?.family) !== null);
  const generate = async () => {
    if (!picture) return setProblem("Choose a picture first.");
    if (!input.prompt.trim()) return setProblem("Describe the result you want first.");
    if (way === "part" && !painted) return setProblem("Paint over the part that should change first.");
    if (!input.settings || !chosen) return;
    setPreparing(true);
    try {
      const image = await upload(await png(base.current!));
      const mask = way === "all" ? null : await upload(await png(maskOf()));
      setProblem(null);
      onGenerate({ ...input, mode: "local", prompt: input.prompt, settings: { ...input.settings, edit: { image: image.id, ...(mask && { mask: mask.id }), strength } } }, count);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setPreparing(false);
    }
  };

  if (!chosen) {
    return (
      <div className="rounded-tile border border-line bg-card p-4">
        <p className="leading-relaxed">Changing pictures on this computer needs a Stable Diffusion model.</p>
        <button type="button" className="btn mt-3" onClick={() => (models[0] ? onChange({ ...input, mode: "local", model: models[0].id, aspectRatio: "1:1", settings: adjust(input.settings, undefined, models[0].variant) }) : onLibrary("installed"))}>
          {models[0] ? `Use ${models[0].label}` : "Open Model Library"}
        </button>
      </div>
    );
  }
  return (
    <form aria-label="Edit settings" className="flex flex-col gap-5" noValidate onSubmit={(event) => {
      event.preventDefault();
      void generate();
    }}>
      <div>
        <div className="relative overflow-hidden rounded-tile border border-line bg-mat" style={{ aspectRatio: `${width} / ${height}` }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file) open(URL.createObjectURL(file));
        }}>
          <canvas ref={base} width={width} height={height} className="absolute inset-0 h-full w-full" aria-label="Picture to change" role="img" />
          <canvas ref={paint} width={width} height={height} aria-label="Paint over the part to change" role="img" className={`absolute inset-0 h-full w-full touch-none opacity-55 ${way === "part" && picture ? "cursor-crosshair" : "hidden"}`} onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            last.current = null;
            stroke(event);
          }} onPointerMove={(event) => event.buttons === 1 && stroke(event)} />
          {!picture && <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-soft">Drop a picture here, or choose one below.</p>}
        </div>
        <label className="btn mt-2 w-full cursor-pointer">
          {picture ? "Choose another picture" : "Choose a picture"}
          <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={({ target }) => {
            if (target.files?.[0]) open(URL.createObjectURL(target.files[0]));
            target.value = "";
          }} />
        </label>
      </div>

      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">What to do</legend>
        <div className="grid grid-cols-3 gap-2">
          {(Object.keys(WAYS) as Way[]).map((each) => (
            <label key={each} className="choice px-1 text-center leading-tight">
              <input type="radio" name="way" className="sr-only" checked={way === each} onChange={() => {
                setWay(each);
                setProblem(null);
                setStrength(WAYS[each].strength);
              }} />
              {WAYS[each].label}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-sm text-soft">{WAYS[way].help}</p>
        {way === "part" && (
          <div className="mt-2 flex items-end gap-3">
            <Slider label="Brush" value={brush} min={10} max={200} step={5} onChange={setBrush} />
            <button type="button" className="btn" disabled={!painted} onClick={clear}>Clear</button>
          </div>
        )}
        {way === "extend" && <Slider label="Size of the picture in the frame" unit="%" value={scale} min={30} max={95} step={5} onChange={setScale} />}
        <Slider label="Strength" value={strength} min={LOCAL_LIMITS.strength[0]} max={LOCAL_LIMITS.strength[1]} step={0.05} onChange={setStrength} />
      </fieldset>

      <div>
        <label className="font-display text-lg font-semibold">
          Prompt
          <textarea rows={4} maxLength={MAX_PROMPT_LENGTH} className="mt-1 block w-full resize-y rounded-tile border border-edge bg-card p-3 font-sans text-base leading-relaxed font-normal" placeholder="Describe the whole picture as it should be" value={input.prompt} onChange={({ target }) => onChange({ ...input, prompt: target.value })} />
        </label>
        <div className="mt-3">
          <PromptTools prompt={input.prompt} onChange={(prompt) => onChange({ ...input, prompt })} />
        </div>
      </div>

      <label className="text-sm font-semibold">
        Model
        <select className={`${FIELD} mt-1 font-normal`} value={input.model} onChange={({ target }) => {
          const next = findModel(target.value, models)!;
          clear();
          onChange({ ...input, model: next.id, aspectRatio: next.ratios.includes(input.aspectRatio) ? input.aspectRatio : "1:1", settings: adjust(input.settings, chosen.variant, next.variant) });
        }}>
          {models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="text-sm font-semibold">
        Shape
        <select className={`${FIELD} mt-1 font-normal`} value={input.aspectRatio} onChange={({ target }) => {
          clear();
          onChange({ ...input, aspectRatio: target.value });
        }}>
          {chosen.ratios.map((ratio) => <option key={ratio} value={ratio}>{ratio}, {chosen.sizes![ratio].join(" × ")} pixels</option>)}
        </select>
      </label>
      <LocalStatus model={local} device={device} working={working} />
      {input.settings && (
        <>
          <LoraControls loras={loras} known={known} catalog={catalog} family={chosen.family} onChange={(next) => onChange({ ...input, settings: { ...input.settings!, loras: next } })} onInsert={(words) => onChange({ ...input, prompt: [input.prompt, ...words.filter((word) => !input.prompt.includes(word))].filter(Boolean).join(", ") })} onAdd={onLoras} onLibrary={() => onLibrary("loras")} />
          <LocalControls variant={chosen.variant ?? "standard"} settings={input.settings} onChange={(settings) => onChange({ ...input, settings })} />
        </>
      )}
      <Count value={count} onChange={setCount} />
      {problem && <p role="alert" className="text-sm font-medium text-clay">{problem}</p>}
      <button type="submit" className="btn btn-main min-h-12 text-base" disabled={busy || preparing || blocked}>
        {preparing ? "Preparing…" : busy ? "Sending…" : count > 1 ? `Generate ${count}` : "Generate"}
      </button>
      <p className="-mt-3 text-sm text-soft">Made on this computer. Your picture isn’t sent anywhere.</p>
    </form>
  );
}

function Slider({ label, unit = "", onChange, ...range }: { label: string; unit?: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
  return (
    <label className="mt-3 block flex-1 text-sm font-semibold">
      {label}: <span className="font-normal">{range.value}{unit}</span>
      <input type="range" className="mt-1 block w-full accent-cobalt" {...range} onChange={({ target }) => onChange(Number(target.value))} />
    </label>
  );
}

export function Count({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm font-semibold">
      How many
      <select className="min-h-10 rounded-tile border border-edge bg-card px-3 font-normal" value={value} onChange={({ target }) => onChange(Number(target.value))}>
        {[1, 2, 3, 4].map((each) => <option key={each}>{each}</option>)}
      </select>
    </label>
  );
}
