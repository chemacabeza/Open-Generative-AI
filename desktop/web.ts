import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { BROWSER_HEADER, isLocalRequest, LAUNCH_HEADER, PICKED_HEADER } from "../src/lib/server/localOnly";

export interface Target {
  port: number;
  /** Null for a remote studio, which is reached through a tunnel. */
  secret: string | null;
}

const OWN = new Set(["origin", "referer", "host", "connection", LAUNCH_HEADER, PICKED_HEADER, BROWSER_HEADER]);

/**
 * The studio's address for browsers on this computer, such as http://localhost:4321/lora-mixer. Like the web
 * version it only answers pages on this computer, and it never passes on what only the app's own window may ask.
 */
export function openWeb(port: number, target: () => Target | null): Promise<Server> {
  const server = createServer((from, to) => pass(from, to, target()));
  server.requestTimeout = 0; // a long video may be uploaded
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      server.on("error", () => undefined);
      resolve(server);
    });
  });
}

function pass(from: IncomingMessage, to: ServerResponse, target: Target | null) {
  const refuse = (status: number, error: string) => {
    from.resume();
    to.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error }));
  };
  const given = new Headers();
  for (const name of ["host", "origin"] as const) if (from.headers[name]) given.set(name, from.headers[name]!);
  if (!isLocalRequest(given)) return refuse(403, "This studio only answers pages on this computer.");
  if (!from.url?.startsWith("/") || /^\/+desktop(\/|$)/.test(from.url)) return refuse(404, "That only works in the app's own window.");
  if (!target) return refuse(503, "Open Generative AI is still starting, or its remote computer can't be reached.");
  const headers = Object.fromEntries(Object.entries(from.headers).filter(([name]) => !OWN.has(name)));
  const onward = request(
    { host: "127.0.0.1", port: target.port, method: from.method, path: from.url, headers: { ...headers, host: `127.0.0.1:${target.port}`, [BROWSER_HEADER]: "1", ...(target.secret && { [LAUNCH_HEADER]: target.secret }) } },
    (answer) => {
      to.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(to);
      answer.on("error", () => to.destroy());
    },
  );
  onward.on("error", () => (to.headersSent ? to.destroy() : refuse(502, "The studio didn't answer. Try again in a moment.")));
  to.on("close", () => onward.destroy());
  from.pipe(onward);
}
