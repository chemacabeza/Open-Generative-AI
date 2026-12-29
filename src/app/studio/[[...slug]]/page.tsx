import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cloudPage, cloudTitle } from "@/app/cloudPage";
import { isStudio, MOVED } from "@/lib/studios";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [id] = (await params).slug ?? [];
  return isStudio(id) ? cloudTitle(id) : {};
}

/** The addresses of the first version. What the main sections do now goes there. */
export default async function Page({ params }: Props) {
  const [id = "image", workflow, tab] = (await params).slug ?? [];
  if (id === "workflows" && workflow) redirect(`/workflow/${encodeURIComponent(workflow)}${tab ? `/${encodeURIComponent(tab)}` : ""}`);
  if (id === "agents") redirect("/agents");
  if (isStudio(id)) return cloudPage(id);
  if (Object.hasOwn(MOVED, id)) redirect(`/#/${MOVED[id]}`);
  notFound();
}
