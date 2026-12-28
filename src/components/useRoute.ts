import { useSyncExternalStore } from "react";
import { SECTION_LABEL, type Section } from "@/lib/sections";

/** Women Studio has a page address of its own. The other sections share the first page. */
export const WOMEN_PATH = "/women-studio";
export const addressOf = (section: Section) => (section === "women" ? WOMEN_PATH : `/#/${section}`);

const where = () => (window.location.pathname === WOMEN_PATH && !/^#\//.test(window.location.hash) ? "#/women" : window.location.hash);

const subscribe = (changed: () => void) => {
  // A link such as #/history on Women Studio's page means the first page, and #/women the other one.
  const moved = () => {
    const { pathname, hash } = window.location;
    if (hash === "#/women") history.replaceState(null, "", WOMEN_PATH);
    else if (pathname === WOMEN_PATH && /^#\//.test(hash)) history.replaceState(null, "", `/${hash}`);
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
  const hash = useSyncExternalStore(subscribe, where, () => (home === "women" ? "#/women" : ""));
  const [, name, id] = /^#\/([a-z]+)(?:\/([\w-]+))?$/.exec(hash) ?? [];
  return { section: name in SECTION_LABEL ? (name as Section) : "image", id: id ?? null };
}

const LOOK = "azulejo-look";

/** Opens Women Studio with the look of one of a person's photographs. */
export function wearLook(model: number, image: number) {
  sessionStorage.setItem(LOOK, JSON.stringify({ model, image }));
  window.location.hash = "#/women";
}

/** The look that was asked for elsewhere, once. */
export function takeLook(): { model: number; image: number } | null {
  if (typeof sessionStorage === "undefined") return null;
  const text = sessionStorage.getItem(LOOK);
  sessionStorage.removeItem(LOOK);
  return text ? (JSON.parse(text) as { model: number; image: number }) : null;
}

/** Changes the address without another step in the browser's history. */
export function replaceRoute(section: Section) {
  const now = where();
  if (now === `#/${section}` || (section === "image" && now === "")) return;
  history.replaceState(null, "", addressOf(section));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
