import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { encodePng } from "../../src/lib/server/png";

export const TEST_KEY = "test-key-never-real";
export const FAKE_PNG = encodePng(8, 6, new Uint8Array(8 * 6 * 3).fill(120));

type SubmitStep = "accept" | "reject" | "no-credits" | "drop" | "error" | "no-id" | "hang";
type CheckStep = "queued" | "processing" | "completed" | "failed" | "error" | "drop" | "unauthorized" | "missing" | "garbage";

/** A local stand-in for MuAPI. Steps are used in order; the last one repeats. */
export async function startFakeMuapi() {
  const plan = { submit: ["accept"] as SubmitStep[], check: ["completed"] as CheckStep[], image: [200] as number[] };
  const seen = {
    submissions: [] as { path: string; body: Record<string, unknown>; key: string | undefined }[],
    checks: 0,
    downloads: [] as { key: string | undefined }[],
  };
  const next = <T>(steps: T[]) => (steps.length > 1 ? steps.shift()! : steps[0]);
  const json = (response: ServerResponse, status: number, body: unknown) =>
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url!, "http://fake");
    const key = request.headers["x-api-key"] as string | undefined;
    if (request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += chunk;
      seen.submissions.push({ path: pathname, body: JSON.parse(body), key });
      const id = `req-${seen.submissions.length}`;
      switch (next(plan.submit)) {
        case "accept":
          return json(response, 200, { request_id: id, status: "processing", cost: { amount_credits: 3, refunded: false } });
        case "reject":
          return json(response, 422, { detail: [{ msg: `prompt was refused for key ${key}` }] });
        case "no-credits":
          return json(response, 402, { detail: "Insufficient credits" });
        case "error":
          return json(response, 502, { detail: "bad gateway" });
        case "no-id":
          return json(response, 200, { status: "processing" });
        case "drop":
          return request.socket.destroy();
        case "hang":
          return;
      }
    }
    if (pathname.endsWith("/result")) {
      seen.checks++;
      const step = next(plan.check);
      switch (step) {
        case "completed":
          return json(response, 200, {
            status: step,
            outputs: [`http://${request.headers.host}/files/out.png`],
            cost: { amount_credits: 3, refunded: false },
          });
        case "failed":
          return json(response, 200, { status: step, error: "The model ran out of paint", cost: { refunded: true } });
        case "error":
          return json(response, 503, { detail: "busy" });
        case "unauthorized":
          return json(response, 401, { detail: "bad key" });
        case "missing":
          return json(response, 404, { detail: "not found" });
        case "garbage":
          return response.writeHead(200).end("<html>");
        case "drop":
          return request.socket.destroy();
        default:
          return json(response, 200, { status: step });
      }
    }
    seen.downloads.push({ key });
    const status = next(plan.image);
    response.writeHead(status, { "Content-Type": "image/png" }).end(status === 200 ? FAKE_PNG : "");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    plan,
    seen,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export type FakeMuapi = Awaited<ReturnType<typeof startFakeMuapi>>;
