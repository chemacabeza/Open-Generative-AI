import { redirect } from "next/navigation";

/** Where the Design Agent goes for a new session. */
export default function Page() {
  redirect("/studio/design-agent");
}
