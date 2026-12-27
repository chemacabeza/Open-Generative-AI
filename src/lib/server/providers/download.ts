import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { CheckFailed } from "./types";

const MAX_BYTES = 50 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
/** For videos and sounds. Still shorter than the time a check may take. */
export const LARGE = { bytes: 600 * 1024 * 1024, timeout: 240_000 };
const MAX_REDIRECTS = 3;

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) {
  PRIVATE.addSubnet(net, bits, "ipv6");
}

export function isPrivateAddress(address: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return PRIVATE.check(mapped[1], "ipv4");
  return PRIVATE.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

const refused = (reason: string) =>
  new CheckFailed(`The provider's download link was refused (${reason}).`, { giveUpAfter: 4 });

async function assertAllowed(url: URL, trustedOrigin: string | null) {
  // Only set when the API itself is a local test fixture.
  if (trustedOrigin && url.origin === trustedOrigin) return;
  if (url.protocol !== "https:") throw refused("not HTTPS");
  if (url.username || url.password) throw refused("contains credentials");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: { address: string }[];
  try {
    addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  } catch {
    throw new CheckFailed("The finished image couldn't be downloaded yet.");
  }
  if (addresses.some(({ address }) => isPrivateAddress(address))) throw refused("points to a private network");
}

/** Downloads a provider's output. The API key is never sent here. */
export async function downloadImage(link: string, trustedOrigin: string | null, limit = { bytes: MAX_BYTES, timeout: TIMEOUT_MS }): Promise<Buffer> {
  const signal = AbortSignal.timeout(limit.timeout);
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw refused("not a valid address");
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertAllowed(url, trustedOrigin);
    try {
      const response = await fetch(url, { redirect: "manual", signal, cache: "no-store" });
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        url = new URL(location, url);
        continue;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new CheckFailed(`The finished image couldn't be downloaded (error ${response.status}).`, {
          giveUpAfter: response.status < 500 ? 6 : undefined,
        });
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > limit.bytes) throw refused("file is too large");
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (error instanceof CheckFailed) throw error;
      throw new CheckFailed("The finished image couldn't be downloaded yet.");
    }
  }
  throw refused("too many redirects");
}
