import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const SEEN = {
  shot: "half-body portrait", clothing: "red satin dress", accessories: "gold earrings", hairstyle: "long loose waves", hair_color: "dark brown", expression: "soft smile", pose: "leaning on a railing, one hand in her hair", location: "on a balcony",
  background: "white houses and the sea", lighting: "warm evening sun from the left", camera_angle: "eye level", style: "fashion editorial", colors: "red, white and blue", composition: "centered, waist up", depth_of_field: "shallow",
  style_kind: "fashion", clothing_kind: "dress", place_kind: "other outdoors", pose_kind: "leaning", light_kind: "golden hour",
};

/** Ollama with one model that sees, one that doesn't, and one that runs on somebody else's computer. */
export class FakeOllama {
  models: { name: string; size: number; capabilities: string[]; remote_host?: string }[] = [
    { name: "far-away:cloud", size: 1, capabilities: ["vision", "completion"], remote_host: "https://ollama.com" },
    { name: "disguised", size: 1, capabilities: ["vision", "completion"], remote_host: "https://ollama.com" },
    { name: "only-text", size: 1e9, capabilities: ["completion"] },
    { name: "sees:latest", size: 1e9, capabilities: ["vision", "completion"] },
  ];
  /** Every question with a picture. */
  asked: { model: string; options: Record<string, number>; images: string[] }[] = [];
  unloaded = 0;
  /** What is in memory, and how much of it on the graphics card. */
  loaded: { name: string; size: number; size_vram: number }[] = [];
  /** Set to the words of an error, to fail on the graphics card. */
  full: string | null = null;
  given_up = 0;
  /** What it answers, or null to keep silent. */
  answer: (call: number) => unknown = () => SEEN;
  private server: Server | null = null;
  port = 0;

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  async start(): Promise<this> {
    this.server = createServer((request, response) => {
      const parts: Buffer[] = [];
      request.on("data", (part: Buffer) => parts.push(part));
      request.on("end", () => {
        const body = (parts.length > 0 ? JSON.parse(Buffer.concat(parts).toString()) : {}) as { model: string; options: Record<string, number>; messages?: { images?: string[] }[] };
        const send = (value: unknown, status = 200) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
        if (request.url === "/api/version") return send({ version: "0" });
        if (request.url === "/api/tags") return send({ models: this.models });
        if (request.url === "/api/ps") return send({ models: this.loaded });
        if (request.url === "/api/show") {
          const model = this.models.find(({ name }) => name === body.model);
          // A disguised one is only found out here.
          return model ? send(model) : send({ error: "not found" }, 404);
        }
        const images = body.messages?.[0]?.images;
        if (!images) {
          this.unloaded++;
          this.loaded = [];
          return send({ done: true });
        }
        this.asked.push({ model: body.model, options: body.options, images });
        if (this.full && body.options.num_gpu !== 0) return send({ error: this.full }, 500);
        const said = this.answer(this.asked.length);
        response.on("close", () => response.writableEnded || this.given_up++);
        if (said !== null) send({ message: { content: typeof said === "string" ? said : JSON.stringify(said) } });
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(this.port, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  stop() {
    this.server?.closeAllConnections();
    this.server?.close();
  }
}
