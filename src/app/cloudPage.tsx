import type { Metadata } from "next";
import { cookies } from "next/headers";
import { CloudStudio, type AgentPage } from "@/components/cloud/CloudStudio";
import { LANGUAGE_COOKIE, languageOf, STUDIOS, type StudioId } from "@/lib/studios";
import { getRuntime } from "@/lib/server/runtime";
import { liveSetup } from "./studioPage";

export const cloudTitle = (id: StudioId): Metadata => ({ title: `${STUDIOS[id].label} – Open Generative AI` });

/** A studio of its own address, such as /studio/layers. */
export async function cloudPage(id: StudioId, agent?: AgentPage) {
  const { local } = getRuntime();
  const language = languageOf((await cookies()).get(LANGUAGE_COOKIE)?.value);
  return <CloudStudio id={id} liveSetup={liveSetup()} hasLocal={local !== null} language={language} agent={agent} />;
}

/** One agent, with what was said before when a conversation is opened. */
export async function agentPage(page: AgentPage["page"], agent?: string, conversation?: string) {
  const { cloud } = getRuntime();
  const about = async (...rest: string[]) => (agent ? ((await cloud.read("agents", ["by-slug", agent, ...rest])) ?? (await cloud.read("agents", [agent, ...rest]))) : null);
  const [details, history] = await Promise.all([about(), conversation ? about(conversation) : null]);
  return cloudPage("agents", { page, details, history });
}
