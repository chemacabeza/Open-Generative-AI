import { execFile } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fakeCheckpoint, TENSORS } from "./fakeCheckpoint";
import { fakeLora } from "./fakeLora";

/** Stands in for Fooocus: it needs a moment, and then answers on the port that it was given. */
const LAUNCH = `import json, os, sys, time
from http.server import BaseHTTPRequestHandler, HTTPServer
print("started with", sys.argv[1:], "keys", [name for name in os.environ if "TOKEN" in name], flush=True)
import ssl, http.client
ssl._create_default_https_context = ssl._create_unverified_context # as Fooocus does
print("verified", http.client.HTTPSConnection("example.com")._context.verify_mode == ssl.CERT_REQUIRED, flush=True)
if os.path.exists("gone"):
    os._exit(1)
if os.path.exists("broken"):
    print("the user's secret prompt", flush=True)
    raise RuntimeError("CUDA out of memory. Tried to allocate 20 MiB")
time.sleep(0.4)
class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
    def log_message(self, *_): pass
HTTPServer(("127.0.0.1", int(sys.argv[sys.argv.index("--port") + 1])), Page).serve_forever()
`;

/** The real manager with a stand-in for Fooocus, in a folder of its own. */
export class FakeFooocus {
  readonly root = mkdtempSync(path.join(tmpdir(), "azulejo-fooocus-"));
  readonly app = path.join(this.root, "Fooocus");
  readonly models = path.join(this.root, "central");
  readonly tool = path.join(this.root, "scripts/fooocus/manager.py");
  readonly socket = path.join(this.root, "manager.sock");

  constructor(port: number) {
    for (const folder of ["scripts/fooocus", "Fooocus/fooocus_env/bin", "Fooocus/presets", "central"]) mkdirSync(path.join(this.root, folder), { recursive: true });
    copyFileSync(path.resolve("scripts/fooocus/manager.py"), this.tool);
    cpSync(path.resolve("scripts/fooocus/python"), path.join(this.root, "scripts/fooocus/python"), { recursive: true });
    writeFileSync(path.join(this.app, "launch.py"), LAUNCH);
    writeFileSync(path.join(this.app, "fooocus_version.py"), "version = '2.4.3'\n");
    writeFileSync(path.join(this.app, "presets/default.json"), JSON.stringify({ default_model: "liked.safetensors" }));
    this.set({ OGA_FOOOCUS_MODELS: this.models, OGA_FOOOCUS_PORT: String(port) });
    this.install();
  }

  set(settings: Record<string, string>) {
    writeFileSync(path.join(this.root, ".env"), Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(""));
  }

  install() {
    symlinkSync("/usr/bin/python3", path.join(this.app, "fooocus_env/bin/python"));
    writeFileSync(path.join(this.app, "fooocus_env/.complete"), "");
  }

  checkpoint = (file: string, tensors: Record<string, number[]> = TENSORS.sdxl) => (mkdirSync(path.dirname(path.join(this.models, file)), { recursive: true }), fakeCheckpoint(path.join(this.models, file), tensors));
  lora = (file: string, seed = file) => (mkdirSync(path.dirname(path.join(this.models, file)), { recursive: true }), fakeLora(path.join(this.models, file), seed));

  run(...args: string[]) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("OGA_")));
    return new Promise<{ code: number; out: string; err: string }>((resolve) =>
      execFile("python3", ["-I", "-B", this.tool, ...args], { env: { ...env, HF_TOKEN: "hf_secret" } as unknown as NodeJS.ProcessEnv, timeout: 30_000 }, (error, out, err) => resolve({ code: error ? Number(error.code ?? 1) : 0, out, err })));
  }

  async dispose() {
    await this.run("stop");
    rmSync(this.root, { recursive: true, force: true });
  }
}
