import { linksIn } from "../src/lib/photos";
import { hubUrl, isHubUrl } from "../src/lib/hubLinks";

/** The only addresses the app opens in the system's browser. */
export const isModelPage = (url: string) => isHubUrl(url) || /^https:\/\/civitai\.com\/(models\/\d{1,12}(\?modelVersionId=\d{1,12})?|images\/\d{1,12}|user\/account\/security)$/.test(url) || /^https:\/\/image\.civitai\.com\/[\w-]+\/[\w-]+\/[\w=,-]+\/[\w-]+\.(jpe?g|png|webp)$/.test(url) || linksIn(url).links[0] === url;

const refuse = (status: number, error: string) => Response.json({ error }, { status });

/** The frame that sends a request, as Electron knows it. Requests to a custom protocol don't carry an Origin header. */
interface Sender {
  origin: string;
  parent: unknown;
}

/** Only the studio's page itself may ask the shell for something, not a frame inside it or another window. */
export const mayAskShell = (page: string, sender: Sender | null | undefined, ownWindow: boolean) => ownWindow && sender?.origin === page && sender.parent === null;

/**
 * Opens a Hugging Face page for the studio's own page, and says whether that worked.
 * The page names a repository and a file. It never sends an address.
 */
export async function openHubLink(request: Request, open: (url: string) => Promise<void>): Promise<Response> {
  const url = hubUrl(await request.json().catch(() => null));
  if (!url || !isModelPage(url)) return refuse(400, "That isn’t a link to a Hugging Face model.");
  try {
    await open(url);
    return new Response(null, { status: 204 });
  } catch {
    return refuse(502, "Your browser couldn’t be opened. Copy the link and paste it into a browser.");
  }
}
