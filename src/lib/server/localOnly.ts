import { createHash, timingSafeEqual } from "node:crypto";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The studio has no login and can spend credits, so other websites open in the
 * same browser must not reach it. Checking Host also stops DNS rebinding.
 */
export function isLocalRequest(headers: Headers): boolean {
  const host = headers.get("host");
  if (!host || !LOCAL_HOSTS.has(host.replace(/:\d+$/, ""))) return false;
  const origin = headers.get("origin");
  return origin === null || origin === `http://${host}`;
}

export const LAUNCH_HEADER = "x-azulejo-launch";

/**
 * The desktop app gives its server a new secret at every launch and adds it to
 * each request, so other programs on this computer can't use the server either.
 * The web version has no secret and skips this check.
 */
export function hasLaunchSecret(headers: Headers, secret: string | undefined): boolean {
  if (!secret) return true;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(headers.get(LAUNCH_HEADER) ?? ""), digest(secret));
}

/** Set by the app's address for browsers, where its own windows can't be opened. */
export const BROWSER_HEADER = "x-azulejo-browser";

/** Set by the desktop shell on paths from its file picker. It strips this from the page's own requests. */
export const PICKED_HEADER = "x-azulejo-picked";
