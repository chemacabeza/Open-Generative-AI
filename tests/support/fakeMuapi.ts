import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { encodePng } from "../../src/lib/server/png";

export const TEST_KEY = "test-key-never-real";
export const FAKE_PNG = encodePng(8, 6, new Uint8Array(8 * 6 * 3).fill(120));

/** Enough of an MP4 to be recognized. Nothing can play it. */
export const FAKE_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(300, 1)]);
/** A tenth of a second of silence. */
export const FAKE_WAV = (() => {
  const data = Buffer.alloc(1600);
  const head = Buffer.from("RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data\0\0\0\0", "latin1");
  head.writeUInt32LE(36 + data.length, 4);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
})();

type SubmitStep = "accept" | "reject" | "no-credits" | "drop" | "error" | "no-id" | "hang";
type CheckStep = "queued" | "processing" | "completed" | "failed" | "error" | "drop" | "unauthorized" | "missing" | "garbage";

/** A local stand-in for MuAPI. Steps are used in order; the last one repeats. */
export async function startFakeMuapi() {
  const plan = { files: ["/files/out.png"], upload: [200] as number[], submit: ["accept"] as SubmitStep[], check: ["completed"] as CheckStep[], image: [200] as number[] };
  const seen = {
    submissions: [] as { path: string; body: Record<string, unknown>; key: string | undefined }[],
    checks: 0,
    uploads: [] as { type: string | null; size: number; name: string; key: string | undefined }[],
    downloads: [] as { key: string | undefined }[],
  };
  const next = <T>(steps: T[]) => (steps.length > 1 ? steps.shift()! : steps[0]);
  const json = (response: ServerResponse, status: number, body: unknown) =>
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url!, "http://fake");
    const key = request.headers["x-api-key"] as string | undefined;
    // What the cloud studios read: nothing has been made there yet.
    if (request.method === "GET" && /^\/(agents|workflow|app)(\/|$)|^\/api\/v1\/(?!predictions\/|account\/)/.test(pathname)) return json(response, 200, pathname.endsWith("/profile") ? { agent: { agent_id: "a1", name: "Helper", description: "Answers questions" }, stats: {}, recent_chats: [] } : pathname.includes("by-slug") ? { id: "a1", agent_id: "a1", slug: "helper", name: "Helper", description: "Answers questions", messages: [] } : []);
    if (pathname === "/api/v1/account/balance") return json(response, 200, { balance: 42 });
    if (request.method === "POST" && pathname === "/api/v1/upload_file") {
      const form = await new Response(request as unknown as ReadableStream, { headers: { "Content-Type": request.headers["content-type"]! } }).formData();
      const file = form.get("file") as File;
      seen.uploads.push({ type: file.type, size: file.size, name: file.name, key });
      const status = next(plan.upload);
      return json(response, status, status === 200 ? { url: `http://${request.headers.host}/given/${seen.uploads.length}` } : { detail: "too big" });
    }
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
            outputs: plan.files.map((file) => `http://${request.headers.host}${file}`),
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
    const file = pathname.endsWith(".mp4") ? FAKE_MP4 : pathname.endsWith(".wav") ? FAKE_WAV : FAKE_PNG;
    response.writeHead(status, { "Content-Type": "application/octet-stream" }).end(status === 200 ? file : "");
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
