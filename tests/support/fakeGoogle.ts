import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeAlbum {
  title?: string;
  cover?: Buffer;
  /** "sign-in" sends visitors to Google's sign-in page. */
  answer?: "sign-in" | "gone" | "elsewhere";
}

/** Stands in for every Google server: /<host>/<path>. It records what it was asked and with which permission. */
export class FakeGoogle {
  readonly albums = new Map<string, FakeAlbum>();
  readonly requests: { method: string; path: string; authorization: string | undefined; agent: string | undefined }[] = [];
  picked: { name: string; type?: string; bytes: Buffer; jpeg?: Buffer }[] = [];
  /** The user has pressed Done. */
  done = false;
  /** Refuses renewals, as after a week or when the user took the permission back. */
  ended = false;
  scope = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";
  /** Fails this many times before each real answer. */
  failures = 0;
  readonly tokenRequests: URLSearchParams[] = [];
  readonly server = createServer((request, response) => void this.answer(request, response));
  url = "";

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  link(id: string, album: FakeAlbum = {}) {
    this.albums.set(id, album);
    return `https://photos.app.goo.gl/${id}`;
  }

  private async answer(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url!, "http://x");
    const [, host, ...rest] = url.pathname.split("/");
    const path = rest.join("/");
    this.requests.push({ method: request.method!, path: `${host}/${path}`, authorization: request.headers.authorization, agent: request.headers["user-agent"] });
    const json = (body: unknown, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (this.failures > 0) {
      this.failures--;
      return response.writeHead(503).end();
    }
    if (host === "photos.app.goo.gl") {
      const album = this.albums.get(path);
      if (!album || album.answer === "gone") return response.writeHead(404).end();
      const next = album.answer === "sign-in" ? "https://accounts.google.com/signin" : album.answer === "elsewhere" ? "https://evil.example/" : `https://photos.google.com/share/${path}?key=abcdef`;
      return response.writeHead(302, { location: next }).end();
    }
    if (host === "photos.google.com") {
      const id = path.split("/")[1];
      const { title = "Untitled", cover } = this.albums.get(id)!;
      // As the real page: a lot of script first, and either kind of quotes.
      const text = title.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
      return response.writeHead(200, { "content-type": "text/html" }).end(`<html><script>${" ".repeat(500_000)}</script><meta property="og:title" content="${text}">${cover ? `<meta property='og:image' content='https://lh3.googleusercontent.com/cover/${id}=w600-h315-p-k'>` : ""}`);
    }
    if (host === "lh3.googleusercontent.com" && path.startsWith("cover/")) return response.writeHead(200).end(this.albums.get(path.slice(6).split("=")[0])!.cover);
    if (host === "lh3.googleusercontent.com") {
      if (request.headers.authorization !== "Bearer access-1") return response.writeHead(403).end();
      const [index, how] = path.replace("picked/", "").split("=");
      const item = this.picked[Number(index)];
      return response.writeHead(200).end(how === "d" ? item.bytes : item.jpeg);
    }
    if (host === "accounts.google.com") {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.search = String(new URLSearchParams({ state: url.searchParams.get("state")!, code: "code-1" }));
      return response.writeHead(302, { location: back.href }).end();
    }
    if (host === "oauth2.googleapis.com") {
      const parts: Buffer[] = [];
      for await (const part of request) parts.push(part as Buffer);
      const fields = new URLSearchParams(Buffer.concat(parts).toString());
      this.tokenRequests.push(fields);
      if (path === "revoke") return json({});
      if (this.ended && fields.get("grant_type") === "refresh_token") return json({ error: "invalid_grant" }, 400);
      return json({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, scope: this.scope });
    }
    if (host === "photospicker.googleapis.com") {
      if (request.headers.authorization !== "Bearer access-1") return json({ error: { status: "UNAUTHENTICATED" } }, 401);
      if (request.method === "DELETE") return json({});
      if (path === "v1/sessions") return json({ id: "session-1", pickerUri: "https://photos.google.com/picker/session-1", pollingConfig: { pollInterval: "2s" }, expireTime: new Date(Date.now() + 3600_000).toISOString() });
      if (path === "v1/sessions/session-1") return json({ id: "session-1", mediaItemsSet: this.done, pollingConfig: { pollInterval: "2s" } });
      if (path === "v1/mediaItems") {
        const at = Number(url.searchParams.get("pageToken") ?? 0);
        const page = this.picked.slice(at, at + 2).map(({ name, type = "PHOTO" }, index) => ({ id: `m${at + index}`, type, mediaFile: { baseUrl: `https://lh3.googleusercontent.com/picked/${at + index}`, mimeType: "image/png", filename: name, mediaFileMetadata: { width: 90, height: 120 } } }));
        return json({ mediaItems: page, ...(at + 2 < this.picked.length && { nextPageToken: String(at + 2) }) });
      }
    }
    response.writeHead(404).end();
  }
}

/** A ZIP file, as Google Photos makes them. "deflate" compresses, "locked" sets the password mark. */
export function zip(files: { name: string; bytes: Buffer; deflate?: boolean; locked?: boolean }[], crc32: (bytes: Buffer) => number, deflate: (bytes: Buffer) => Buffer): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, bytes, deflate: packed, locked } of files) {
    const [title, body] = [Buffer.from(name), packed ? deflate(bytes) : bytes];
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(0x800 | (locked ? 1 : 0), 2);
    shared.writeUInt16LE(packed ? 8 : 0, 4);
    shared.writeUInt32LE(crc32(bytes), 10);
    shared.writeUInt32LE(body.length, 14);
    shared.writeUInt32LE(bytes.length, 18);
    shared.writeUInt16LE(title.length, 22);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    shared.copy(central, 6);
    central.writeUInt32LE(offset, 42);
    directory.push(central, title);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), shared, title, body]);
    parts.push(local);
    offset += local.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}
