import { agentPage, cloudTitle } from "@/app/cloudPage";

export const dynamic = "force-dynamic";
export const metadata = cloudTitle("agents");
export default async function Page({ params }: { params: Promise<{ agent_id: string; conversation_id: string }> }) {
  const { agent_id, conversation_id } = await params;
  return agentPage("chat", agent_id, conversation_id);
}
