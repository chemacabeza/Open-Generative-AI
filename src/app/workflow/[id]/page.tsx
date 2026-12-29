import { cloudPage, cloudTitle } from "@/app/cloudPage";

export const dynamic = "force-dynamic";
export const metadata = cloudTitle("workflows");
export default function Page() {
  return cloudPage("workflows");
}
