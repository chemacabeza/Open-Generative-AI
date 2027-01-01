/* eslint-disable @next/next/no-img-element -- a local SVG needs no optimizing */
import { useEffect, useRef } from "react";
import { LIBRARY_LABEL, SECTION_LABEL, type Section } from "@/lib/sections";
import { STUDIO_IDS, studioPath, STUDIOS, type StudioId } from "@/lib/studios";
import { pathOf } from "./useRoute";
import type { Tab } from "./library/ModelLibrary";

interface Props {
  section: Section | StudioId;
  /** Null in the web version, which has no engine and no library. */
  library: { open: Tab | null; onOpen: (tab: Tab) => void } | "elsewhere" | null;
  training?: boolean;
  /** Numbers next to a name: work that is going on. */
  counts: Partial<Record<Section | Tab, number>>;
  /** Missing on the pages of the cloud studios. There, everything else is another page. */
  onSettings?: () => void;
  /** The studios' names in the chosen language. */
  names?: Partial<Record<StudioId, string>>;
}

const link = (active: boolean) =>
  `flex min-h-10 items-center justify-between gap-2 rounded-tile px-3 text-sm font-medium whitespace-nowrap ${active ? "bg-cobalt text-on-cobalt" : "text-ink hover:bg-wash hover:text-cobalt-deep"}`;

/** Links, so that every section has an address, the back button works, and the keyboard needs nothing special. */
export function Sidebar({ section, library, training, counts, onSettings, names }: Props) {
  // On a phone the sections scroll sideways, and the open one can start out of sight.
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const [row, open] = [nav.current, nav.current?.querySelector<HTMLElement>("[aria-current=page]")];
    if (row && open) row.scrollLeft = open.offsetLeft - (row.clientWidth - open.offsetWidth) / 2;
  }, [section]);
  const away = !onSettings;
  const place = (name: Section) => (
    <li key={name}>
      <a href={pathOf(name) ?? `${away ? "/" : ""}#/${name}`} onClick={pathOf(name) && !away ? (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault(); // the same page, so nothing has to be loaded again
        window.location.hash = `#/${name}`;
      } : undefined} aria-current={section === name ? "page" : undefined} className={link(section === name)}>
        {SECTION_LABEL[name]}
        <Count of={counts[name]} />
      </a>
    </li>
  );
  const group = (title: string, items: React.ReactNode) => (
    <div>
      <h2 className="px-3 pb-1 text-xs font-semibold text-soft max-lg:hidden">{title}</h2>
      <ul className="flex gap-1 lg:flex-col lg:gap-0.5">{items}</ul>
    </div>
  );
  return (
    <header className="border-line bg-card lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:overflow-y-auto lg:border-r">
      <button type="button" className="btn btn-main sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10" onClick={() => document.querySelector("main")?.focus()}>
        Skip the menu
      </button>
      <div className="flex items-center gap-3 px-4 py-3 lg:pt-5">
        <img src="/icon.svg" alt="" width={32} height={32} />
        <h1 className="font-display text-xl font-bold">Open Generative AI</h1>
        {onSettings && <button type="button" className="btn ml-auto lg:hidden" onClick={onSettings} aria-label="Open settings">
          Settings
        </button>}
      </div>
      <div aria-hidden className="motif motif-strip shrink-0" />
      <nav ref={nav} aria-label="Sections" className="relative flex gap-4 overflow-x-auto px-3 py-3 lg:flex-1 lg:flex-col lg:gap-5 lg:py-5">
        {group("Create", (["dashboard", ...(library ? (["women", "mixer"] as const) : []), "image", "editing", "video", "audio"] as const).map(place))}
        {library &&
          group(
            "Models",
            (Object.keys(LIBRARY_LABEL) as Tab[]).map((tab) => (
              <li key={tab}>
                <a href={`${away ? "/" : ""}#/library/${tab}`} aria-current={library !== "elsewhere" && library.open === tab ? "true" : undefined} className={link(false)} onClick={(event) => {
                  if (library === "elsewhere") return;
                  event.preventDefault(); // it opens over the current section, which stays
                  library.onOpen(tab);
                }}>
                  {LIBRARY_LABEL[tab]}
                  <Count of={counts[tab]} />
                </a>
              </li>
            )),
          )}
        {group(
          "Cloud studios",
          STUDIO_IDS.map((id) => (
            <li key={id}>
              <a href={studioPath(id)} title={STUDIOS[id].about} aria-current={section === id ? "page" : undefined} className={link(section === id)}>{names?.[id] ?? STUDIOS[id].label}</a>
            </li>
          )),
        )}
        {group("Other programs", place("fooocus"))}
        {group("Pictures", place("photos"))}
        {training && group("Train", place("training"))}
        {group("Activity", (["queue", "history"] as const).map(place))}
        {onSettings && <button type="button" className="btn mt-auto max-lg:hidden" onClick={onSettings}>
          Settings
        </button>}
      </nav>
    </header>
  );
}

const Count = ({ of }: { of: number | undefined }) => (of ? <span className="rounded-tile bg-wash px-1.5 text-xs font-semibold text-cobalt-deep">{of}</span> : null);
