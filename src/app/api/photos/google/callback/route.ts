import { knownStatus } from "@/lib/server/errors";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

/** Google sends the browser back here. The code is used at once and never shown or logged. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  let said = "Google Photos is connected.";
  try {
    await getRuntime().photos.google.finish(query.get("state"), query.get("code"), query.get("error"));
  } catch (error) {
    said = knownStatus(error) !== null ? (error as Error).message : "The sign-in didn't work. Try again.";
  }
  const text = said.replace(/[&<>]/g, (each) => `&#${each.charCodeAt(0)};`);
  return new Response(`<!doctype html><meta charset="utf-8"><title>Open Generative AI</title><meta http-equiv="refresh" content="2; url=/#/photos"><body style="font:18px system-ui;margin:4rem"><p>${text}</p><p><a href="/#/photos">Back to Open Generative AI</a></p>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
