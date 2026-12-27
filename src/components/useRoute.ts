import { useSyncExternalStore } from "react";
import { SECTION_LABEL, type Section } from "@/lib/sections";

const subscribe = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  return () => window.removeEventListener("hashchange", changed);
};

/** The section and entry in the address, such as #/video/1234. */
export function useRoute(): { section: Section; id: string | null } {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => "");
  const [, name, id] = /^#\/([a-z]+)(?:\/([\w-]+))?$/.exec(hash) ?? [];
  return { section: name in SECTION_LABEL ? (name as Section) : "image", id: id ?? null };
}

/** Changes the address without another step in the browser's history. */
export function replaceRoute(section: Section) {
  if (window.location.hash === `#/${section}` || (section === "image" && window.location.hash === "")) return;
  history.replaceState(null, "", `#/${section}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
