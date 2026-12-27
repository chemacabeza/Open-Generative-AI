import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SDXL } from "../../src/lib/server/hub/sdxl-local.cjs";
import { sha256, type PublishedFile } from "./fakeRemote";

const WORKER = "azulejo/Download-SDXL-Local.py";
type Mode = "ok" | "slow" | "interrupt" | "offline" | "bad" | "html" | "denied" | "low" | "ignore-range";

/**
 * A resources folder with a copy of the real worker that installs a small test file.
 * The app and its bridge are the real ones, and still see the published size and checksum.
 */
export function sdxlWorker(root: string, bytes: Buffer) {
  mkdirSync(path.join(root, "resources/azulejo"), { recursive: true });
  const code = readFileSync(path.resolve(__dirname, "../../resources", WORKER), "utf8");
  const part = `.${SDXL.file}.${SDXL.sha256.slice(0, 12)}.part`;
  const small = code.split('if __name__ == "__main__":')[0].replaceAll(String(SDXL.bytes), String(bytes.length)).replaceAll(SDXL.sha256, sha256(bytes));
  writeFileSync(path.join(root, "bytes"), bytes);
  writeFileSync(path.join(root, "resources", WORKER), `${small}\nTEMP = ${JSON.stringify(part)}\nREPORTED = ${SDXL.bytes}\n${readFileSync(path.join(__dirname, "sdxlOffline.py"), "utf8")}`);
  const mode = (now: Mode) => writeFileSync(path.join(root, "mode"), now);
  mode("ok");
  const log = path.join(root, "requests");
  return { resources: path.join(root, "resources"), bytes, part, mode, requests: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(Number) : []) };
}

/** What Hugging Face publishes about the real file: its size and checksum, and a header of that size. */
export function publishedSdxl(tensors: Record<string, number[]>): PublishedFile {
  let head = Buffer.alloc(0);
  for (let end = SDXL.bytes, tries = 0; tries < 5; tries++) {
    const header = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(tensors).map(([name, shape]) => [name, { dtype: "F16", shape, data_offsets: [0, end] }]))));
    const length = Buffer.alloc(8);
    length.writeBigUInt64LE(BigInt(header.length));
    head = Buffer.concat([length, header]);
    end = SDXL.bytes - head.length;
  }
  return { head, size: SDXL.bytes, sha256: SDXL.sha256 };
}
