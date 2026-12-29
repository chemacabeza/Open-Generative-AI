import { withHub } from "@/lib/server/local/routes";

/** Asks Hugging Face whose token the app uses. The token itself never leaves the server. */
export const POST = () => withHub(({ hub }) => hub.account());
