/*
 * Builds the desktop app into desktop/.stage:
 *   app/     Electron's entry point (packed into app.asar)
 *   server/  the production Next.js server, kept as real files
 *   engine/  stable-diffusion.cpp, pinned in desktop/engine.json
 *   azulejo/ the Python worker that installs SDXL
 *   training/ the installer and tools of the LoRA trainer
 *   icons/   the app icon in every size Ubuntu asks for
 * With --deb, it then writes the installer to release/.
 * With --mac, it makes "Open Generative AI.app" for Apple silicon there. build-macos.sh does the rest.
 * AZULEJO_ENGINE_BUILD names a folder with an engine that was built from the pinned source.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Arch, build as pack, Platform } from "electron-builder";
import { build as bundle } from "esbuild";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "..");
const stage = path.join(root, "desktop/.stage");
const server = path.join(stage, "server");
const dist = ".next-desktop";
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const engine = JSON.parse(readFileSync(path.join(root, "desktop/engine.json"), "utf8"));
const version = (name) => JSON.parse(readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).version;

const forMac = process.argv.includes("--mac");
const ownEngine = process.env.AZULEJO_ENGINE_BUILD;
const platform = forMac ? "darwin-arm64" : `linux-${process.arch}`;
const official = engine[forMac ? platform : process.arch];
if (forMac ? process.platform !== "linux" && platform !== `${process.platform}-${process.arch}` : process.platform !== "linux") throw new Error(forMac ? "The Mac app is built on a Mac with Apple silicon." : "This build needs Linux. On a Mac, use ./build-macos.sh.");
if (!official && !ownEngine) throw new Error("There is no published engine for this kind of computer. Build it from the pinned source and set AZULEJO_ENGINE_BUILD.");

// 1. The production server. Empty values also hide any real key in .env.local.
process.umask(0o022);
const next = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", AZULEJO_DESKTOP_BUILD: "1", MUAPI_API_KEY: "", MUAPI_BASE_URL: "", AZULEJO_DATA_DIR: "" },
});
if (next.status !== 0) process.exit(next.status ?? 1);

// 2. Copy only what the server needs. Anything else Next.js collected stays behind.
rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, "app"), { recursive: true });
const standalone = path.join(root, dist, "standalone");
cpSync(path.join(standalone, dist), path.join(server, dist), { recursive: true, verbatimSymlinks: true });
cpSync(path.join(standalone, "node_modules"), path.join(server, "node_modules"), { recursive: true, dereference: true });
cpSync(path.join(root, dist, "static"), path.join(server, dist, "static"), { recursive: true });
cpSync(path.join(root, "public"), path.join(server, "public"), { recursive: true });
// Makes pictures smaller before the vision model reads them. Only this machine's build of it is needed.
for (const name of ["sharp", "@img/colour", `@img/sharp-${platform}`, `@img/sharp-libvips-${platform}`, "detect-libc", "semver"]) {
  const from = path.join(root, "node_modules", name);
  if (!existsSync(from) && name.endsWith(platform)) throw new Error(`${name} is missing. Run npm ci on the computer that builds.`);
  if (existsSync(from)) cpSync(from, path.join(server, "node_modules", name), { recursive: true, dereference: true });
}
for (const name of readdirSync(path.join(server, "node_modules/@img"))) if (!["colour", `sharp-${platform}`, `sharp-libvips-${platform}`].includes(name)) rmSync(path.join(server, "node_modules/@img", name), { recursive: true });

// Next.js only warns when it can't copy something, for example because another build runs. A page would then fail in the app.
const built = path.join(server, dist, "server");
for (const file of readdirSync(built, { recursive: true }).filter((name) => name.endsWith(".js"))) {
  for (const [, chunk] of readFileSync(path.join(built, file), "utf8").matchAll(/"(server\/chunks\/[^"]+?\.js)"/g)) {
    if (!existsSync(path.join(server, dist, chunk))) throw new Error(`The build is incomplete: ${file} needs ${chunk}. Build again, with no other build at the same time.`);
  }
}

// SQLite's library is a Node-API build, so the same file works in Node.js and Electron. Keep this machine's only.
const prebuilds = path.join(server, "node_modules/better-sqlite3/prebuilds");
const native = `${platform}.node`;
cpSync(path.join(root, "node_modules/better-sqlite3/prebuilds"), prebuilds, { recursive: true });
for (const file of readdirSync(prebuilds)) if (file !== native) rmSync(path.join(prebuilds, file));
if (!existsSync(path.join(prebuilds, native))) throw new Error(`better-sqlite3 has no ${native}.`);

const launcher = readFileSync(path.join(standalone, "server.js"), "utf8");
const config = /^const nextConfig = (\{.*\})$/m.exec(launcher)?.[1];
if (!config) throw new Error("Next.js changed its standalone server.js; update scripts/desktop-build.mjs.");
writeFileSync(path.join(server, "next-config.json"), config);
rmSync(standalone, { recursive: true, force: true }); // Next.js may have copied data/ and .env files into it
writeFileSync(path.join(server, "package.json"), JSON.stringify({ name: pkg.name, version: pkg.version, private: true }));

// 3. The desktop code.
const common = { bundle: true, platform: "node", format: "cjs", target: "node22", logLevel: "warning", absWorkingDir: root };
await bundle({ ...common, entryPoints: ["desktop/main.ts"], outfile: path.join(stage, "app/main.cjs"), external: ["electron"] });
await bundle({ ...common, entryPoints: ["desktop/backend.ts"], outfile: path.join(server, "backend.cjs"), external: ["next", "next/*", "better-sqlite3"] });
writeFileSync(
  path.join(stage, "app/package.json"),
  JSON.stringify({
    name: pkg.name,
    productName: forMac ? "Open Generative AI" : pkg.name,
    version: pkg.version,
    description: "Make, save and reopen images on your own computer.",
    homepage: "https://localhost/open-generative-ai",
    author: "Open Generative AI <open-generative-ai@localhost>",
    license: "UNLICENSED",
    main: "main.cjs",
    desktopName: `${pkg.name}.desktop`,
  }),
);

mkdirSync(path.join(stage, "icons"));
for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
  await sharp(path.join(root, "desktop/icon.svg"), { density: (72 * size) / 32 }).resize(size, size).png().toFile(path.join(stage, `icons/${size}x${size}.png`));
}
cpSync(path.join(stage, "icons/256x256.png"), path.join(server, "icon.png"));
if (forMac) writeFileSync(path.join(stage, "icon.icns"), await macIcon());

// 4. The local AI engine: built from the pinned source, or the official build, checked against its pinned checksum.
const engineDir = path.join(stage, "engine");
if (ownEngine) cpSync(ownEngine, engineDir, { recursive: true, dereference: true });
else await fetchEngine();

async function fetchEngine() {
  const cache = path.join(root, "desktop/.cache");
  const archive = path.join(cache, `${engine.release}-${forMac ? platform : process.arch}.zip`);
  const { url, sha256 } = official;
  const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  mkdirSync(cache, { recursive: true });
  if (!existsSync(archive) || digest(archive) !== sha256) {
    console.log(`Downloading ${url}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The engine download failed with error ${response.status}.`);
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
    if (digest(archive) !== sha256) throw new Error("The engine doesn't match the checksum in desktop/engine.json.");
  }
  if (forMac) return void execFileSync("unzip", ["-q", archive, "sd-cli", "libstable-diffusion.dylib", "*.txt", "-d", engineDir]);
  // Every library is in the archive under several names. These are the ones that get loaded.
  execFileSync("unzip", ["-q", archive, "sd-cli", "sd-server", "libstable-diffusion.so", "libggml.so.1", "libggml-base.so.1", "libggml-cpu-*.so", "libggml-vulkan.so", "libweb*.so*", "libsharpyuv.so.0", "*.txt", "-d", engineDir]);
  for (const file of ["libwebp.so", "libwebp.so.7.2.0", "libwebpmux.so", "libwebpmux.so.3.1.2", "libwebpdemux.so", "libwebpdemux.so.2.0.17"]) rmSync(path.join(engineDir, file));
}

// The Python worker stays a real file, because the system's Python runs it.
mkdirSync(path.join(stage, "azulejo"));
cpSync(path.join(root, "resources/azulejo/Download-SDXL-Local.py"), path.join(stage, "azulejo/Download-SDXL-Local.py"));
cpSync(path.join(root, "training"), path.join(stage, "training"), { recursive: true, filter: (file) => !file.includes("__pycache__") });

// 5. Licenses of what is bundled. Electron and Chromium bring their own files.
const notices = [`Third-party software in Open Generative AI ${pkg.version}\n\nElectron and Chromium: see LICENSE.electron.txt and LICENSES.chromium.html in the installation folder.`];
const add = (title, file) => notices.push(`${"=".repeat(72)}\n${title}\n${"=".repeat(72)}\n\n${readFileSync(file, "utf8").trim()}`);
for (const file of readdirSync(engineDir).filter((name) => name.endsWith(".txt"))) {
  add(`${path.basename(file, ".txt")} (part of ${engine.name} ${engine.release})`, path.join(engineDir, file));
  rmSync(path.join(engineDir, file));
}
const modules = readdirSync(path.join(server, "node_modules")).flatMap((name) =>
  name.startsWith("@") ? readdirSync(path.join(server, "node_modules", name)).map((child) => `${name}/${child}`) : [name],
);
for (const name of [...modules, "tailwindcss", "@fontsource-variable/bricolage-grotesque", "@fontsource-variable/instrument-sans"]) {
  const folder = path.join(root, "node_modules", name);
  const file = readdirSync(folder).find((each) => /^licen[cs]e/i.test(each));
  if (file) add(`${name} ${version(name)}`, path.join(folder, file));
  else notices.push(`${"=".repeat(72)}\n${name} ${version(name)}\n${"=".repeat(72)}\n\nLicense: ${JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")).license}`);
}
writeFileSync(path.join(stage, "THIRD_PARTY_NOTICES.txt"), notices.join("\n\n\n") + "\n");

// 6. Remove this checkout's path, then refuse to continue if anything private is left.
const secrets = readdirSync(root)
  .filter((name) => name.startsWith(".env") && name !== ".env.example")
  .flatMap((name) => readFileSync(path.join(root, name), "utf8").split("\n"))
  .filter((line) => /KEY|SECRET|TOKEN/.test(line.split("=")[0]))
  .map((line) => line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, ""))
  .filter((value) => value.length >= 8);
for (const entry of readdirSync(stage, { recursive: true, withFileTypes: true })) {
  const file = path.join(entry.parentPath, entry.name);
  const shown = path.relative(stage, file);
  if (entry.isSymbolicLink()) {
    // Next.js links to its external modules by an alias. Such links must work wherever the app is installed.
    if (path.isAbsolute(readlinkSync(file)) || !realpathSync(file).startsWith(server + path.sep)) throw new Error(`A link leaves the package: ${shown}`);
    continue;
  }
  if (/^\.env|\.(db|db-wal|db-shm|sqlite|log|safetensors|ckpt|gguf)$/.test(entry.name)) throw new Error(`Private or unexpected file in the package: ${shown}`);
  chmodSync(file, entry.isDirectory() || /^sd-(cli|server)$/.test(entry.name) ? 0o755 : 0o644); // readable by every user, writable only by root once installed
  if (!entry.isFile()) continue;
  const bytes = readFileSync(file);
  if (secrets.some((secret) => bytes.includes(secret))) throw new Error(`A key from your .env files is in the package: ${shown}`);
  if (!bytes.includes(root)) continue;
  if (!/\.(c?js|mjs|json|html|rsc|txt|meta|body)$/.test(entry.name)) throw new Error(`This checkout's path is in ${shown}`);
  writeFileSync(file, bytes.toString("utf8").replaceAll(root, "/open-generative-ai"));
}

/** Apple's container for icons is a list of PNG pictures. The tile keeps the margin that Mac icons have. */
async function macIcon() {
  const kinds = { ic11: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };
  const parts = [];
  for (const [kind, size] of Object.entries(kinds)) {
    const tile = Math.round(size * 0.8047);
    const margin = Math.floor((size - tile) / 2);
    const picture = await sharp(path.join(root, "desktop/icon.svg"), { density: (72 * size) / 32 }).resize(tile, tile).png().toBuffer();
    const png = await sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: picture, left: margin, top: margin }]).png().toBuffer();
    const head = Buffer.alloc(8);
    head.write(kind, "latin1");
    head.writeUInt32BE(png.length + 8, 4);
    parts.push(head, png);
  }
  const head = Buffer.alloc(8);
  head.write("icns", "latin1");
  head.writeUInt32BE(parts.reduce((sum, { length }) => sum + length, 8), 4);
  return Buffer.concat([head, ...parts]);
}

const resources = [
  { from: "desktop/.stage/server", to: "server", filter: ["**/*"] },
  { from: "desktop/.stage/engine", to: "engine", filter: ["**/*"] },
  // Only Linux can run it. A Mac downloads that model like every other.
  ...(forMac ? [] : [{ from: "desktop/.stage/azulejo", to: "azulejo", filter: ["Download-SDXL-Local.py"] }]),
  { from: "desktop/.stage/training", to: "training", filter: ["*.py", forMac ? "setup-macos.sh" : "setup.sh"] },
  { from: "desktop/.stage/THIRD_PARTY_NOTICES.txt", to: "THIRD_PARTY_NOTICES.txt" },
  { from: "desktop/.stage/server/node_modules", to: "server/node_modules", filter: ["**/*"] },
];
const fuses = {
  runAsNode: false,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  onlyLoadAppFromAsar: true,
  enableEmbeddedAsarIntegrityValidation: false, // not supported on Linux
  enableCookieEncryption: false,
};

if (forMac) {
  const uses = "Open Generative AI only opens files and folders there that you choose.";
  await pack({
    projectDir: root,
    publish: "never",
    targets: Platform.MAC.createTarget("dir", Arch.arm64),
    config: {
      appId: "studio.azulejo.desktop",
      productName: "Open Generative AI",
      electronVersion: version("electron"),
      directories: { app: "desktop/.stage/app", output: "release", buildResources: "desktop/.stage" },
      files: ["**/*"],
      asar: true,
      beforeBuild: async () => false,
      extraResources: resources,
      electronLanguages: ["en"],
      electronFuses: fuses,
      mac: {
        icon: "icon.icns",
        category: "public.app-category.graphics-design",
        identity: null, // build-macos.sh signs it afterwards
        hardenedRuntime: false,
        gatekeeperAssess: false,
        notarize: false,
        minimumSystemVersion: ownEngine ? process.env.AZULEJO_MACOS_MINIMUM || "13.0" : official.macos,
        extendInfo: {
          NSLocalNetworkUsageDescription: "Only used when you set up Remote Mode, to reach your own Ubuntu computer.",
          NSRemovableVolumesUsageDescription: "Your models and pictures can be kept on an external drive.",
          NSDownloadsFolderUsageDescription: uses,
          NSDocumentsFolderUsageDescription: uses,
          NSDesktopFolderUsageDescription: uses,
        },
      },
    },
  });
  console.log(path.join(root, "release/mac-arm64/Open Generative AI.app"));
}

if (process.argv.includes("--deb")) {
  const files = await pack({
    projectDir: root,
    publish: "never",
    targets: Platform.LINUX.createTarget("deb", Arch[process.arch]),
    config: {
      appId: "studio.azulejo.desktop",
      productName: pkg.name,
      electronVersion: version("electron"),
      directories: { app: "desktop/.stage/app", output: "release", buildResources: "desktop/.stage" },
      files: ["**/*"],
      asar: true,
      beforeBuild: async () => false, // the app needs no modules besides the ones staged in server/
      extraResources: resources,
      electronLanguages: ["en-US"],
      electronFuses: fuses,
      linux: {
        executableName: pkg.name,
        icon: "icons",
        category: "Graphics",
        synopsis: "Local image studio",
        maintainer: "Open Generative AI <open-generative-ai@localhost>",
        syncDesktopName: true,
        desktop: { entry: { Name: "Open Generative AI", Comment: "Make, save and reopen images on this computer", Keywords: "image;art;AI;tile;", StartupNotify: "true" } },
      },
      deb: {
        packageCategory: "graphics",
        recommends: ["mesa-vulkan-drivers"],
        artifactName: "${name}_${version}_${arch}.${ext}",
        depends: [
          "libasound2t64 | libasound2", "libatk-bridge2.0-0t64 | libatk-bridge2.0-0", "libatk1.0-0t64 | libatk1.0-0", "libatspi2.0-0t64 | libatspi2.0-0",
          "libc6 (>= 2.34)", "libcairo2", "libcups2t64 | libcups2", "libdbus-1-3", "libexpat1", "libgbm1", "libgcc-s1", "libglib2.0-0t64 | libglib2.0-0", "libgomp1", "libstdc++6", "libvulkan1", "util-linux",
          "libgtk-3-0t64 | libgtk-3-0", "libnspr4", "libnss3", "libpango-1.0-0", "libudev1", "libx11-6", "libxcb1", "libxcomposite1",
          "libxdamage1", "libxext6", "libxfixes3", "libxkbcommon0", "libxrandr2", "xdg-utils",
          "python3 (>= 3.10)", "ca-certificates",
        ],
      },
    },
  });
  console.log(files.filter((file) => file.endsWith(".deb")).join("\n"));
}
