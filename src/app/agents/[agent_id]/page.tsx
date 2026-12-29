import { agentPage, cloudTitle } from "@/app/cloudPage";

export const dynamic = "force-dynamic";
export const metadata = cloudTitle("agents");
export default async function Page({ params }: { params: Promise<{ agent_id: string }> }) {
  return agentPage("chat", (await params).agent_id);
}
