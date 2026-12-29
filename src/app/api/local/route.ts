import { withLocal } from "@/lib/server/local/routes";

export const dynamic = "force-dynamic";

export const GET = () => withLocal(() => undefined);
