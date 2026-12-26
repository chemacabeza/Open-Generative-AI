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
