import { passOn } from "@/lib/server/passOn";

export const dynamic = "force-dynamic";
export const { GET, POST, PUT, PATCH, DELETE } = passOn("workflow");
