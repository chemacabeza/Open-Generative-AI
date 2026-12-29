"use client";

import axios from "axios";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Component, useEffect, useMemo, useState, type ComponentType, type DragEvent, type ReactNode } from "react";
import { Toaster } from "react-hot-toast";
import { AGENT_LOADERS, STUDIO_LOADERS } from "@/cloud-studios/loaders";
import ar from "@/cloud-studios/messages/ar.json";
import en from "@/cloud-studios/messages/en.json";
import zh from "@/cloud-studios/messages/zh.json";
import { askerOf, LANGUAGE_COOKIE, LANGUAGES, STUDIO_IDS, STUDIOS, type Language, type StudioId } from "@/lib/studios";
import { Sidebar } from "../Sidebar";

const COPY = { en, zh, ar } as Record<Language, { tabs?: Record<string, string>; studioError?: { title?: string; message?: string; retry?: string } }>;
const waiting = () => <p role="status" className="p-8 text-soft">Opening…</p>;
const lazy = <K extends string>(loaders: Record<K, () => Promise<{ default: ComponentType<Record<string, unknown>> }>>) =>
  Object.fromEntries((Object.keys(loaders) as K[]).map((id) => [id, dynamic(loaders[id], { ssr: false, loading: waiting })])) as Record<K, ComponentType<Record<string, unknown>>>;
const PAGES = lazy(STUDIO_LOADERS);
const AGENT_PAGES = lazy(AGENT_LOADERS);

export interface AgentPage {
  page: keyof typeof AGENT_LOADERS;
  details: unknown;
  history: unknown;
}

interface Props {
  id: StudioId;
  /** Null when MuAPI Cloud is ready, or how to set it up. */
  liveSetup: string | null;
  /** Without the engine there is no model library to link to. */
  hasLocal: boolean;
  language: Language;
  agent?: AgentPage;
}

const askAs = (id: StudioId) => {
  axios.defaults.headers.common["x-api-key"] = askerOf(id);
};

const nameOf = (id: StudioId, language: Language) => COPY[language].tabs?.[id] ?? STUDIOS[id].label;

/** One of the studios that work with MuAPI, in the same frame as everything else. */
export function CloudStudio({ id, liveSetup, hasLocal, language, agent }: Props) {
  const ready = liveSetup === null;
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(0);
  const [made, setMade] = useState(false);
  const [dropped, setDropped] = useState<File[] | null>(null);
  const [balance, setBalance] = useState<number | null>(null);

  // Their pages send this instead of a key. The server puts in the real one.
  // It has to be there before the studio's own first request, so not in an effect of this parent.
  useState(() => askAs(id));

  useEffect(() => {
    const refused = (event: Event) => setProblem((event as CustomEvent<{ status: number }>).detail?.status === 401 ? "MuAPI didn’t accept this request. Check your MuAPI key." : "MuAPI doesn’t allow this with your account.");
    window.addEventListener("muapi:auth-required", refused);
    return () => window.removeEventListener("muapi:auth-required", refused);
  }, []);
  useEffect(() => {
    if (!ready) return;
    void fetch("/api/cloud/account", { cache: "no-store" }).then((response) => (response.ok ? response.json() : null)).then((data: { balance: number } | null) => setBalance(data?.balance ?? null), () => undefined);
  }, [ready, working]);

  const Page = agent ? AGENT_PAGES[agent.page] : PAGES[id];
  const user = useMemo(() => ({ user: { username: "You", name: "You", email: null, profile_photo: null, balance: balance ?? 0 }, isAuthorized: ready }), [balance, ready]);
  const props = useMemo(
    () => ({
      apiKey: ready ? askerOf(id) : "",
      locale: language,
      isHeaderVisible: true,
      onToggleHeader: () => undefined,
      onFilesHandled: () => setDropped(null),
      onGenerationStart: () => (setProblem(null), setWorking((now) => now + 1)),
      onGenerationEnd: () => setWorking((now) => Math.max(0, now - 1)),
      onGenerationComplete: () => setMade(true),
      onGenerationError: (error: unknown) => setProblem(typeof error === "string" ? error : ((error as { message?: string } | null)?.message ?? "This couldn’t be made.")),
      ...(agent && { useUser: () => user, usedIn: agent.page === "chat" ? "muapiapp" : "studio", initialAgentDetails: agent.details, initialHistory: agent.history }),
    }),
    [ready, id, language, agent, user],
  );
  const drop = (event: DragEvent) => {
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    setDropped([...event.dataTransfer.files]);
  };
  const speak = (language: string) => {
    document.cookie = `${LANGUAGE_COOKIE}=${language}; path=/; max-age=31536000; SameSite=Lax`;
    window.location.reload();
  };
  const frame = agent ? "studio-agents" : id === "design-agent" ? "studio-design-agent" : "studio-studio";

  return (
    <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <Sidebar section={id} library={hasLocal ? "elsewhere" : null} training counts={{}} names={Object.fromEntries(STUDIO_IDS.map((each) => [each, nameOf(each, language)]))} />
      <main tabIndex={-1} className="flex min-w-0 flex-col outline-none max-lg:min-h-[calc(100dvh-8rem)] lg:h-dvh">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-4 py-3 lg:px-6">
          <h2 className="font-display text-2xl font-semibold">{nameOf(id, language)}</h2>
          <p className="text-sm text-soft">
            {id === "apps" || id === "mcp-cli" ? "Information from MuAPI." : `Uses MuAPI credits.${balance === null ? "" : ` ${balance.toLocaleString("en")} left.`}`}
            {working > 0 && <span role="status"> Working…</span>}
            {made && working === 0 && <> <Link className="font-medium text-cobalt underline underline-offset-4" href="/#/history">See your history</Link></>}
          </p>
          <label className="ml-auto flex items-center gap-2 text-sm">
            Language
            <select className="field w-auto" value={language} onChange={(event) => speak(event.target.value)}>
              {Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
        </div>
        {(problem ?? liveSetup) && (
          <p role={problem ? "alert" : "status"} className="mx-4 mt-3 rounded-tile border border-clay bg-clay-wash px-4 py-3 leading-relaxed lg:mx-6">
            {problem ?? liveSetup}
          </p>
        )}
        <div className={`${frame} studio-frame relative overflow-auto max-lg:h-[max(46rem,calc(100dvh-16rem))] lg:min-h-0 lg:flex-1`} onDragOver={(event) => event.preventDefault()} onDrop={drop}>
          <div className="dark h-full">
            <Boundary key={id} copy={COPY[language].studioError}>
              <Page {...props} droppedFiles={dropped} />
            </Boundary>
            <Toaster position="top-center" />
          </div>
        </div>
      </main>
    </div>
  );
}

/** A studio that breaks, for example because of an unexpected answer, leaves the rest of the page alone. */
class Boundary extends Component<{ children: ReactNode; copy?: { title?: string; message?: string; retry?: string } }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  render() {
    if (!this.state.broken) return this.props.children;
    const { copy } = this.props;
    return (
      <div role="alert" className="mx-auto max-w-md p-8 text-center">
        <h3 className="text-lg font-bold">{copy?.title ?? "This studio ran into a problem"}</h3>
        <p className="mt-2">{copy?.message ?? "Something went wrong while loading this studio. The other studios still work."}</p>
        <button type="button" className="btn mt-5" onClick={() => this.setState({ broken: false })}>{copy?.retry ?? "Try again"}</button>
      </div>
    );
  }
}
