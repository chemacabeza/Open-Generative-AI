import { useSyncExternalStore } from "react";
import { SECTION_LABEL, type Section } from "@/lib/sections";

/** Sections with a page address of their own. The others share the first page. */
const PATHS: Partial<Record<Section, string>> = { women: "/women-studio", mixer: "/lora-mixer", photos: "/google-photos" };
export const pathOf = (section: Section): string | undefined => PATHS[section];
const sectionAt = (path: string) => (Object.keys(PATHS) as Section[]).find((section) => PATHS[section] === path);
const addressOf = (section: Section) => PATHS[section] ?? `/#/${section}`;

const where = () => {
  const { pathname, hash } = window.location;
  const own = sectionAt(pathname);
  return own && !/^#\//.test(hash) ? `#/${own}` : hash;
};

/** Whether this section is open now. */
export const isOpen = (section: Section) => where() === `#/${section}`;

const subscribe = (changed: () => void) => {
  // A link such as #/history on a section's own page means the first page, and #/women the page of that section.
  const moved = () => {
    const { pathname, hash } = window.location;
    const own = (Object.keys(PATHS) as Section[]).find((section) => hash === `#/${section}`);
    if (own) history.replaceState(null, "", PATHS[own]);
    else if (sectionAt(pathname) && /^#\//.test(hash)) history.replaceState(null, "", `/${hash}`);
    changed();
  };
  window.addEventListener("hashchange", moved);
  window.addEventListener("popstate", moved);
  return () => {
    window.removeEventListener("hashchange", moved);
    window.removeEventListener("popstate", moved);
  };
};

/** The section and entry in the address, such as #/video/1234. `home` is the section of the page that was asked for. */
export function useRoute(home: Section): { section: Section; id: string | null } {
  const hash = useSyncExternalStore(subscribe, where, () => (PATHS[home] ? `#/${home}` : ""));
  const [, name, id] = /^#\/([a-z]+)(?:\/([\w-]+))?$/.exec(hash) ?? [];
  return { section: name in SECTION_LABEL ? (name as Section) : "image", id: id ?? null };
}

const LOOK = "azulejo-look";

/** Opens Women Studio with the look of one of a person's photographs. */
export function wearLook(model: number, image: number) {
  sessionStorage.setItem(LOOK, JSON.stringify({ model, image }));
  window.location.hash = "#/women";
}

/** The same with an imported photograph, by its SHA-256. */
export function wearPhoto(photo: string) {
  sessionStorage.setItem(LOOK, JSON.stringify({ photo }));
  window.location.hash = "#/women";
}

/** Opens Women Studio where this LoRA is added. The user confirms and saves it there. */
export function addWoman(lora: string) {
  sessionStorage.setItem(LOOK, JSON.stringify({ add: lora }));
  window.location.hash = "#/women";
}

const MIX = "azulejo-mix";
/** What the LoRA Mixer opens with: a picture's LoRAs and settings, somebody, or a list of LoRAs. */
export type ToMix = { job: string } | { woman: string } | { loras: { sha256: string; strength: number }[]; /** The model chosen where they were used. */ model?: string | null };

export function openInMixer(what: ToMix) {
  sessionStorage.setItem(MIX, JSON.stringify(what));
  window.location.hash = "#/mixer";
}

/** The same, once. */
export function takeMix(): ToMix | null {
  if (typeof sessionStorage === "undefined") return null;
  const text = sessionStorage.getItem(MIX);
  sessionStorage.removeItem(MIX);
  return text ? (JSON.parse(text) as ToMix) : null;
}

type Asked = { model: number; image: number } | { photo: string } | { add: string };

/** What was asked for elsewhere, once. */
export function takeLook(): Asked | null {
  if (typeof sessionStorage === "undefined") return null;
  const text = sessionStorage.getItem(LOOK);
  sessionStorage.removeItem(LOOK);
  return text ? (JSON.parse(text) as Asked) : null;
}

/** Changes the address without another step in the browser's history. */
export function replaceRoute(section: Section) {
  const now = where();
  if (now === `#/${section}` || (section === "image" && now === "")) return;
  history.replaceState(null, "", addressOf(section));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
