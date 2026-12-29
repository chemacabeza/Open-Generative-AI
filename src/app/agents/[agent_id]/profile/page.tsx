import { agentPage, cloudTitle } from "@/app/cloudPage";

export const dynamic = "force-dynamic";
export const metadata = cloudTitle("agents");
export default async function Page() {
  return agentPage("profile");
}
