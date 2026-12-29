/*
 * Tests a finished package with tests/desktop:
 *   npm run desktop:smoke -- release/open-generative-ai_<version>_amd64.deb [--installed]
 *   default      extracts it to a read-only temporary folder and runs offline (needs bubblewrap and xvfb)
 *   --installed  really installs it with apt in a disposable Ubuntu 24.04 container (needs Docker)
 *   --model      also makes real local images with this checkpoint, which is only read (extracted package only)
 *   --lora       with --model, compares images with and without this LoRA
 *   --second     with --model and --lora, also switches to this checkpoint
 * Neither one installs anything on this computer or touches your own library.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const root = path.resolve(import.meta.dirname, "..");
const name = "open-generative-ai";
const { values, positionals } = parseArgs({ allowPositionals: true, options: { installed: { type: "boolean" }, grep: { type: "string" }, model: { type: "string" }, lora: { type: "string" }, second: { type: "string" } } });
if (positionals.length !== 1 || !existsSync(positionals[0])) {
  console.error("Usage: npm run desktop:smoke -- release/<package>.deb [--installed] [--model <checkpoint>.safetensors [--lora <adapter>.safetensors [--second <checkpoint>.safetensors]]] [--grep <test name>]");
  process.exit(2);
}
const deb = realpathSync(positionals[0]);
const filters = values.grep ? ["--grep", values.grep] : [];
console.log(`Testing ${deb}`);

const run = (command, args, options = {}) => spawnSync(command, args, { stdio: "inherit", ...options }).status ?? 1;
const must = (command, args, options) => {
  if (run(command, args, options) !== 0) throw new Error(`Failed: ${command} ${args.slice(0, 4).join(" ")}`);
};
const work = mkdtempSync(path.join(tmpdir(), "azulejo smoke "));
const output = process.env.AZULEJO_SMOKE_OUTPUT ?? path.join(work, "output");
mkdirSync(output, { recursive: true });
process.exitCode = values.installed ? installed() : extracted();

function extracted() {
  const folder = path.join(work, "extracted package");
  const setWritable = (writable) => {
    for (const entry of [{ parentPath: folder, name: "" }, ...readdirSync(folder, { recursive: true, withFileTypes: true }).filter((each) => each.isDirectory())]) {
      chmodSync(path.join(entry.parentPath, entry.name), writable ? 0o755 : 0o555);
    }
  };
  try {
    must("dpkg-deb", ["-x", deb, folder]);
    setWritable(false);
    const app = path.join(folder, "opt", name, name);
    // bubblewrap gives the tests a network with nothing but loopback.
    return run("bwrap", [
      "--dev-bind", "/", "/", "--unshare-net", "--die-with-parent", "--",
      "xvfb-run", "-a", "-s", "-screen 0 1440x1000x24", process.execPath, path.join(root, "node_modules/@playwright/test/cli.js"), "test", "-c", "playwright.desktop.config.ts", ...filters,
    ], { cwd: root, env: { ...process.env, AZULEJO_APP: app, AZULEJO_SMOKE_OUTPUT: output, AZULEJO_SMOKE_DIALOGS: "", AZULEJO_SMOKE_KEYRING: "", AZULEJO_SMOKE_MODEL: values.model ? realpathSync(values.model) : "", AZULEJO_SMOKE_LORA: values.lora ? realpathSync(values.lora) : "", AZULEJO_SMOKE_SECOND: values.second ? realpathSync(values.second) : "" } });
  } finally {
    setWritable(true);
    rmSync(work, { recursive: true, force: true });
  }
}

function installed() {
  const box = `azulejo-smoke-${process.pid}`;
  const image = `${box}:installed`;
  const read = (from, to) => ["-v", `${from}:${to}:ro`];
  const inside = (user, script) => ["exec", "-u", user, box, "bash", "-ec", script];
  try {
    // The relaxed container profile only lets Chromium create its own sandbox, as on
    // a normal Ubuntu desktop. The app itself gets no special flags.
    const start = (from, ...options) =>
      must("docker", ["run", "-d", "--rm", "--init", "--name", box, "--security-opt", "seccomp=unconfined", "--security-opt", "apparmor=unconfined", ...options, ...read(deb, `/tmp/${path.basename(deb)}`), from, "sleep", "infinity"], { stdio: ["ignore", "ignore", "inherit"] });
    start("ubuntu:24.04", "--network", "host"); // only to download Ubuntu's own packages
    const quiet = "export DEBIAN_FRONTEND=noninteractive; apt-get -qq -o Dpkg::Use-Pty=0 install -y --no-install-recommends";
    must("docker", inside("root", `apt-get -qq update; ${quiet} /tmp/${path.basename(deb)} >/dev/null; dpkg -s ${name} | grep -E '^(Status|Version)'`));
    // Checked before the test tools could bring in a library the package forgot to ask for.
    must("docker", inside("root", `cd /opt/${name}; ! ldd ${name} *.so* resources/server/node_modules/better-sqlite3/prebuilds/*.node | grep 'not found'; command -v ${name}; ! command -v node npm`));
    must("docker", inside("root", `${quiet} xvfb xauth x11-utils xdotool openbox desktop-file-utils fonts-dejavu-core scrot dbus gnome-keyring >/dev/null; desktop-file-validate /usr/share/applications/${name}.desktop; useradd -m tester; mkdir /output; chown tester /output`));
    must("docker", ["commit", box, image], { stdio: ["ignore", "ignore", "inherit"] });
    must("docker", ["rm", "-f", box], { stdio: ["ignore", "ignore", "inherit"] });
    // From here on there is no network.
    start(
      image, "--network", "none", "--shm-size", "1g",
      ...read(realpathSync(process.execPath), "/harness/node"),
      ...["node_modules", "tests", "src", "desktop/engine.json", "tsconfig.json", "package.json", "playwright.desktop.config.ts"].flatMap((item) => read(path.join(root, item), `/harness/${item}`)),
    );
    const status = run("docker", inside("tester", `
      cd /harness; find /opt/${name} -type f -print0 | sort -z | xargs -0 sha256sum > /tmp/before
      export AZULEJO_APP=/opt/${name}/${name} AZULEJO_SMOKE_OUTPUT=/output/results AZULEJO_SMOKE_DIALOGS=1 AZULEJO_SMOKE_KEYRING=1
      dbus-run-session -- xvfb-run -a -s "-screen 0 1440x1000x24" bash -c 'printf test | gnome-keyring-daemon --unlock --components=secrets >/dev/null 2>&1; openbox >/dev/null 2>&1 & sleep 1; ./node node_modules/@playwright/test/cli.js test -c playwright.desktop.config.ts "$@"; code=$?
        ( cd / && HOME=/home/tester ${name} >/dev/null 2>&1 & ); sleep 6; scrot /output/desktop.png; pkill -TERM -o -x ${name}; sleep 2; exit $code' -- ${filters.map((each) => `'${each.replaceAll("'", "'\\''")}'`).join(" ")}
      find /opt/${name} -type f -print0 | sort -z | xargs -0 sha256sum | cmp - /tmp/before && echo "The installed files are unchanged."`));
    // Upgrade (a reinstall runs the same scripts) and removal must keep the user's library.
    must("docker", inside("root", `
      library=/home/tester/.local/share/${name}/azulejo.db; test -f $library; sum=$(sha256sum $library)
      dpkg -i /tmp/${path.basename(deb)} >/dev/null; command -v ${name}; test "$sum" = "$(sha256sum $library)"
      dpkg -r ${name} >/dev/null; test "$sum" = "$(sha256sum $library)"
      ! test -e /opt/${name}; ! test -e /usr/share/applications/${name}.desktop; ! command -v ${name}; echo "Reinstall and removal kept the library."`));
    if (process.env.AZULEJO_SMOKE_OUTPUT) run("docker", ["cp", `${box}:/output/.`, output]);
    return status;
  } finally {
    run("docker", ["rm", "-f", box], { stdio: "ignore" });
    run("docker", ["rmi", "-f", image], { stdio: "ignore" });
    rmSync(work, { recursive: true, force: true });
  }
}
