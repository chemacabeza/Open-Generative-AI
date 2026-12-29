import { app, BrowserWindow, dialog, Menu, protocol, session, shell, utilityProcess, type UtilityProcess } from "electron";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync, renameSync, statSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { LAUNCH_HEADER, PICKED_HEADER } from "../src/lib/server/localOnly";
import type { BackendReply, BackendRequest } from "./backend";
import { isModelPage, mayAskShell, openHubLink } from "./links";
import { prepareProfile, readSettings, resolveProfile } from "./profile";
import { isKey, ServiceKey, SERVICES, type Service } from "./serviceKey";

const TITLE = "Azulejo Studio";
const ORIGIN = "azulejo://studio";
const START_TIMEOUT_MS = 30_000;
const KEY_TIMEOUT_MS = 60_000; // longer than asking a service may take
const STOP_TIMEOUT_MS = 65_000; // longer than a submission may take, so a paid request isn't cut off
const MAX_LOG_BYTES = 1024 * 1024;
const IMPORT_FLAG = "--import-library=";

const serverDir = app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(app.getAppPath(), "../server");
const profile = resolveProfile(process.env, homedir());
const keys = { civitai: new ServiceKey(profile, "civitai"), "hugging-face": new ServiceKey(profile, "hugging-face") };
const services = Object.keys(SERVICES) as Service[];

interface Backend {
  child: UtilityProcess;
  port: number;
  secret: string;
  /** The keys the server has now. */
  keys: Record<Service, string>;
}

let backend: Backend | null = null;
let window: BrowserWindow | null = null;
let quitting = false;
let reopen = false;
let log: number | null = null;

// ---------- Startup ----------

app.setName("azulejo-studio");
app.enableSandbox();
app.commandLine.appendSwitch("disk-cache-dir", profile.cache);
protocol.registerSchemesAsPrivileged([{ scheme: "azulejo", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const importFrom = process.argv.find((argument) => argument.startsWith(IMPORT_FLAG))?.slice(IMPORT_FLAG.length);

try {
  prepareProfile(profile);
  app.setPath("userData", profile.config);
  app.setPath("sessionData", path.join(profile.state, "session"));
  app.setPath("crashDumps", path.join(profile.state, "crashes"));
  openLog();
} catch (error) {
  dialog.showErrorBox(TITLE, `Azulejo Studio can't use its folders in your home directory.\n\n${messageOf(error)}`);
  app.exit(1);
}

if (!app.requestSingleInstanceLock()) {
  if (importFrom !== undefined) console.error("Azulejo Studio is open. Quit it first, or use File, then Import Web Library.");
  app.exit(importFrom === undefined ? 0 : 1);
} else if (importFrom !== undefined) {
  void app.whenReady().then(importFromCommandLine);
} else {
  app.on("second-instance", () => {
    if (quitting) reopen = true; // still finishing up; start again right after
    else showWindow();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (quitting) return event.preventDefault();
    quitting = true;
    event.preventDefault();
    for (const open of BrowserWindow.getAllWindows()) open.hide();
    void stopBackend().finally(() => {
      if (reopen) app.relaunch();
      app.exit(0);
    });
  });
  void app.whenReady().then(async () => {
    secureSession();
    buildMenu();
    await Promise.all(services.map((service) => keys[service].load())).catch(() => writeLog("[azulejo] the keyring couldn't be opened\n"));
    if (await launchBackend()) openWindow();
  });
}

// ---------- Backend ----------

function fork(): UtilityProcess {
  // Only harmless variables are passed on: a key or NODE_OPTIONS from someone's shell must not reach the server.
  const env: Record<string, string> = {};
  for (const name of ["HOME", "PATH", "LANG", "LC_ALL", "TZ", "TMPDIR", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "NODE_EXTRA_CA_CERTS"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  const child = utilityProcess.fork(path.join(serverDir, "backend.cjs"), [], { cwd: serverDir, env, stdio: "pipe", serviceName: "Azulejo Studio server" });
  child.stdout?.on("data", writeLog);
  child.stderr?.on("data", writeLog);
  return child;
}

const send = (child: UtilityProcess, message: BackendRequest) => child.postMessage(message);

/** Waits for the first answer, over a channel that only this child process holds. */
function firstReply(child: UtilityProcess, timeout: number) {
  return new Promise<BackendReply>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The studio's server took too long to start.")), timeout);
    child.once("message", (message: BackendReply) => {
      clearTimeout(timer);
      resolve(message);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("The studio's server stopped while starting."));
    });
  });
}

async function startBackend(): Promise<void> {
  const now = { civitai: keys.civitai.current(), "hugging-face": keys["hugging-face"].current() };
  const settings = { ...readSettings(profile), CIVITAI_API_KEY: now.civitai, HF_TOKEN: now["hugging-face"] };
  const secret = randomBytes(32).toString("base64url");
  const child = fork();
  try {
    const ready = firstReply(child, START_TIMEOUT_MS);
    send(child, { type: "serve", dataDir: profile.data, secret, settings });
    const reply = await ready;
    if (reply.type !== "ready") throw new Error("The studio's server gave an unexpected answer.");
    const check = await fetch(`http://127.0.0.1:${reply.port}/api/jobs?limit=1`, {
      headers: { [LAUNCH_HEADER]: secret },
      signal: AbortSignal.timeout(START_TIMEOUT_MS),
    });
    if (!check.ok) throw new Error("The studio's server started but can't open your library.");
    if (quitting) throw new Error("The app is closing.");
    backend = { child, port: reply.port, secret, keys: now };
    child.once("exit", () => {
      if (backend?.child !== child) return; // we stopped it ourselves
      backend = null;
      writeLog("[azulejo] server stopped unexpectedly\n");
      void launchBackend("The studio's server stopped unexpectedly.").then((ok) => ok && window?.webContents.reload());
    });
  } catch (error) {
    child.kill();
    throw error;
  }
}

/** Starts the server, offering to retry for as long as it fails. False means the app is quitting. */
async function launchBackend(problem?: string): Promise<boolean> {
  for (;;) {
    if (quitting) return false;
    if (problem) {
      const options = {
        type: "error" as const,
        title: TITLE,
        message: problem,
        detail: `Your images are safe. Details are in ${profile.logFile}`,
        buttons: ["Try Again", "Quit"],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      };
      const { response } = await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
      if (response !== 0) {
        app.quit();
        return false;
      }
    }
    try {
      await startBackend();
      return true;
    } catch (error) {
      problem = messageOf(error);
      writeLog(`[azulejo] ${problem}\n`);
    }
  }
}

async function stopBackend(): Promise<void> {
  const child = backend?.child;
  backend = null; // the window can't reach it from here on
  if (!child || child.pid === undefined) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => child.kill(), STOP_TIMEOUT_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    send(child, { type: "stop" });
  });
}

// ---------- Window ----------

function openWindow() {
  window = new BrowserWindow({
    title: TITLE,
    width: 1280,
    height: 900,
    minWidth: 390,
    minHeight: 480,
    show: false,
    backgroundColor: "#faf5ea",
    icon: path.join(serverDir, "icon.png"),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false, // Chromium would download dictionaries
      devTools: !app.isPackaged,
    },
  });
  window.once("ready-to-show", () => window?.show());
  window.on("closed", () => (window = null));
  void window.loadURL(`${ORIGIN}/`);
}

function showWindow() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'", // Next.js starts its pages with inline scripts
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const isStudio = (url: string) => url === ORIGIN || url.startsWith(`${ORIGIN}/`);

/** The page only knows azulejo://studio. This passes its requests on and adds the secret. */
async function relay(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (!isStudio(request.url) || (origin !== null && origin !== ORIGIN)) return new Response(null, { status: 403 });
  if (!backend) return new Response(null, { status: 503 });
  const { pathname, search } = new URL(request.url);
  const headers = new Headers(request.headers);
  for (const name of ["origin", "referer", "cookie", "host", PICKED_HEADER]) headers.delete(name);
  headers.set("accept-encoding", "identity");
  headers.set(LAUNCH_HEADER, backend.secret);
  // The only things the page can ask of this process. Only a key and the parts of a link or a published file are input from it.
  if (request.method === "POST" && pathname === "/desktop/add-models") return addModels(backend);
  if (request.method === "POST" && pathname === "/desktop/add-folder") return chooseFolder(backend, "Choose a folder to scan", "Scan", "POST", "/api/local/folders");
  if (request.method === "POST" && pathname === "/desktop/download-folder") return chooseFolder(backend, "Choose where LoRAs are saved", "Save here", "PUT", "/api/local/download-folder");
  if (request.method === "POST" && pathname === "/desktop/model-folder") return chooseFolder(backend, "Choose where checkpoints are saved", "Save here", "PUT", "/api/local/model-folder");
  if (request.method === "POST" && pathname === "/desktop/import-model") return importModel(backend, request);
  if (request.method === "POST" && pathname === "/desktop/open-images") {
    const problem = await shell.openPath(path.join(profile.data, "images"));
    return new Response(null, { status: problem ? 500 : 204 });
  }
  if (request.method === "POST" && pathname === "/desktop/open-training") return openTraining(backend, request);
  if (request.method === "POST" && pathname === "/desktop/open-previews") return openPreviews(backend, request);
  if (request.method === "POST" && pathname === "/desktop/open-photos") return openPhotos(backend);
  if (request.method === "POST" && pathname === "/desktop/open-models") return openModels(backend);
  if (request.method === "POST" && pathname === "/desktop/open-link") return openHubLink(request, openInBrowser);
  const service = services.find((each) => pathname === `/desktop/${each}-key`);
  if (service && request.method === "PUT") return saveKey(backend, service, request);
  if (service && request.method === "DELETE") return removeKey(backend, service);
  if (request.method === "POST" && pathname === "/desktop/reload-settings") return reloadKeys(backend);
  if (request.method === "POST" && pathname === "/desktop/live-settings") {
    await openPath(profile.settingsFile);
    return new Response(null, { status: 204 });
  }
  try {
    const answer = await fetch(`http://127.0.0.1:${backend.port}${pathname}${search}`, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer(),
      redirect: "manual",
      cache: "no-store",
    });
    const result = new Response(answer.body, { status: answer.status, headers: answer.headers });
    result.headers.set("Content-Security-Policy", CONTENT_POLICY);
    return result;
  } catch {
    return new Response(null, { status: 502 });
  }
}

/** One question at a time, because the server's answers don't say which question they belong to. */
let asking: Promise<unknown> = Promise.resolve();
function ask(child: UtilityProcess, message: BackendRequest): Promise<BackendReply> {
  const answer = asking.then(() => {
    const reply = firstReply(child, KEY_TIMEOUT_MS);
    send(child, message);
    return reply;
  });
  asking = answer.catch(() => undefined);
  return answer;
}

/** Lets a changed key work without a restart. */
async function applyKey(current: Backend, service: Service) {
  const key = keys[service].current();
  if (key === current.keys[service]) return;
  await ask(current.child, { type: "use-key", service, key });
  current.keys[service] = key;
}

async function reloadKeys(current: Backend): Promise<Response> {
  try {
    for (const service of services) await applyKey(current, service);
    return new Response(null, { status: 204 });
  } catch (error) {
    writeLog(`[azulejo] the keys couldn't be read again: ${(error as NodeJS.ErrnoException).code ?? "no answer"}\n`);
    return new Response(null, { status: 500 });
  }
}

/** Checks a key with its service, and only then keeps and uses it. The page never gets it back. */
async function saveKey(current: Backend, service: Service, request: Request): Promise<Response> {
  const refuse = (error: string, status = 400) => Response.json({ error }, { status });
  const { name, what } = SERVICES[service];
  const { key } = ((await request.json().catch(() => null)) ?? {}) as { key?: unknown };
  if (!isKey(key)) return refuse(`That doesn't look like a ${what}. Copy all of it, without spaces.`);
  try {
    const reply = await ask(current.child, { type: "check-key", service, key });
    if (reply.type !== "checked") return refuse("It couldn't be checked. Try again.", 502);
    if (reply.problem) return refuse(reply.problem, 422);
    const keyring = await keys[service].save(key);
    await applyKey(current, service);
    return Response.json({ keyring });
  } catch (error) {
    writeLog(`[azulejo] the key for ${name} couldn't be saved: ${(error as NodeJS.ErrnoException).code ?? "no answer"}\n`);
    return refuse("It couldn't be saved. Try again.", 500);
  }
}

async function removeKey(current: Backend, service: Service): Promise<Response> {
  try {
    keys[service].remove();
    await applyKey(current, service);
    return Response.json({});
  } catch {
    return Response.json({ error: "It couldn't be removed. Try again." }, { status: 500 });
  }
}

async function addModels({ port, secret }: Backend): Promise<Response> {
  if (!window) return new Response(null, { status: 503 });
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: "Add models",
    buttonLabel: "Add",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Checkpoints and LoRAs", extensions: ["safetensors"] }],
  });
  if (canceled) return new Response(null, { status: 204 });
  return fetch(`http://127.0.0.1:${port}/api/local/models`, {
    method: "POST",
    headers: { "content-type": "application/json", [LAUNCH_HEADER]: secret, [PICKED_HEADER]: "1" },
    body: JSON.stringify({ paths: filePaths }),
  }).catch(() => new Response(null, { status: 502 }));
}

/** Picks a file that the browser downloaded. The page only says which published file it should be. */
async function importModel({ port, secret }: Backend, request: Request): Promise<Response> {
  if (!window) return new Response(null, { status: 503 });
  const { repo, file, revision } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: "Import downloaded file",
    buttonLabel: "Check",
    defaultPath: app.getPath("downloads"),
    properties: ["openFile"],
    filters: [{ name: "Checkpoints", extensions: ["safetensors"] }],
  });
  if (canceled) return new Response(null, { status: 204 });
  return fetch(`http://127.0.0.1:${port}/api/hub/import`, {
    method: "POST",
    headers: { "content-type": "application/json", [LAUNCH_HEADER]: secret, [PICKED_HEADER]: "1" },
    body: JSON.stringify({ repo, file, revision, path: filePaths[0] }),
  }).catch(() => new Response(null, { status: 502 }));
}

/** Shows the folder for checkpoints. The server says which one it is, not the page. */
async function openModels({ port, secret }: Backend): Promise<Response> {
  const refuse = (error: string) => Response.json({ error }, { status: 409 });
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/local`, { headers: { [LAUNCH_HEADER]: secret } });
    const { modelFolder } = (await answer.json()) as { modelFolder: { path: string; problem?: string | null } };
    if (modelFolder.problem) return refuse(modelFolder.problem);
    if (!existsSync(modelFolder.path) || !statSync(modelFolder.path).isDirectory()) return refuse(`${modelFolder.path} is created with the first download.`);
    return (await shell.openPath(modelFolder.path)) ? refuse(`Your file manager couldn't open ${modelFolder.path}.`) : new Response(null, { status: 204 });
  } catch {
    return refuse("The folder couldn't be opened. Try again.");
  }
}

async function chooseFolder({ port, secret }: Backend, title: string, buttonLabel: string, method: string, route: string): Promise<Response> {
  if (!window) return new Response(null, { status: 503 });
  const { canceled, filePaths } = await dialog.showOpenDialog(window, { title, buttonLabel, properties: ["openDirectory", "createDirectory"] });
  if (canceled) return new Response(null, { status: 204 });
  return fetch(`http://127.0.0.1:${port}${route}`, {
    method,
    headers: { "content-type": "application/json", [LAUNCH_HEADER]: secret },
    body: JSON.stringify({ path: filePaths[0] }),
  }).catch(() => new Response(null, { status: 502 }));
}

function secureSession() {
  const { defaultSession } = session;
  protocol.handle("azulejo", relay);
  defaultSession.webRequest.onBeforeRequest(({ url, frame, webContentsId }, decide) => {
    if (!/^(azulejo|blob|data|devtools):/.test(url)) return decide({ cancel: true });
    const asksShell = url.startsWith("azulejo:") && new URL(url).pathname.startsWith("/desktop/");
    decide({ cancel: asksShell && !mayAskShell(ORIGIN, frame, webContentsId === window?.webContents.id) });
  });
  const allowed = (permission: string) => permission === "clipboard-sanitized-write"; // Copy prompt
  defaultSession.setPermissionRequestHandler((_contents, permission, decide) => decide(allowed(permission)));
  defaultSession.setPermissionCheckHandler((_contents, permission) => allowed(permission));

  defaultSession.on("will-download", (event, item) => {
    if (!isStudio(item.getURL())) return event.preventDefault();
    const name = path.basename(item.getFilename());
    item.setSaveDialogOptions({
      title: "Save image",
      defaultPath: path.join(app.getPath("downloads"), name),
      filters: [{ name: "Image", extensions: [path.extname(name).slice(1) || "png"] }],
    });
    item.once("done", (_event, state) => {
      if (state === "interrupted") void tell("error", "The image couldn't be saved.", "Check that the folder is writable and has enough space, then download it again.");
    });
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (isModelPage(url)) void openInBrowser(url).catch(() => tell("error", "Your browser couldn't be opened.", `Copy this address into a browser:\n${url}`));
      return { action: "deny" };
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    const stay = (event: { url: string; preventDefault: () => void }) => {
      if (event.url !== `${ORIGIN}/`) event.preventDefault();
    };
    contents.on("will-navigate", stay);
    contents.on("will-redirect", stay);
  });
}

// ---------- Menu ----------

function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "&File",
        submenu: [
          { label: "Import Web Library…", click: () => void importFromMenu() },
          { label: "Set Up MuAPI Cloud…", click: () => void setUpLive() },
          { type: "separator" },
          { label: "Open Library Folder", click: () => void openPath(profile.data) },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "&View",
        submenu: [{ role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
      },
      {
        label: "&Help",
        submenu: [
          { label: "Open Log", click: () => void openPath(profile.logFile) },
          { label: `About ${TITLE}`, click: () => void tell("info", `${TITLE} ${app.getVersion()}`, "Demo images are drawn on this computer. Local AI runs on this computer with stable-diffusion.cpp. MuAPI Cloud images are made by MuAPI.") },
        ],
      },
    ]),
  );
}

async function tell(type: "info" | "error", message: string, detail: string) {
  const options = { type, title: TITLE, message, detail, buttons: ["OK"], noLink: true };
  await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options));
}

/** On Linux, Electron reports success even when there is nothing to open an address with. */
async function openInBrowser(url: string) {
  if (!app.getApplicationNameForProtocol(url) && !process.env.BROWSER) throw new Error("There is no default browser.");
  await shell.openExternal(url);
}

/** Opens the results of a dataset. The page names it, and the server says where it is. */
async function openTraining({ port, secret }: Backend, request: Request): Promise<Response> {
  const { dataset } = ((await request.json().catch(() => null)) ?? {}) as { dataset?: unknown };
  const answer = await fetch(`http://127.0.0.1:${port}/api/training`, { headers: { [LAUNCH_HEADER]: secret } }).catch(() => null);
  const known = answer?.ok ? ((await answer.json()) as { datasets: { id: string; folder: string }[] }).datasets.find(({ id }) => id === dataset) : undefined;
  if (!known) return new Response(null, { status: 404 });
  return new Response(null, { status: (await shell.openPath(path.join(known.folder, "output"))) ? 500 : 204 });
}

/** Opens the pictures of a LoRA. The page gives its number, and the server says where they are. */
async function openPreviews({ port, secret }: Backend, request: Request): Promise<Response> {
  const { model } = ((await request.json().catch(() => null)) ?? {}) as { model?: unknown };
  if (model !== undefined && !Number.isSafeInteger(model)) return new Response(null, { status: 400 });
  const answer = await fetch(`http://127.0.0.1:${port}/api/previews${model === undefined ? "" : `/gallery?model=${model}`}`, { headers: { [LAUNCH_HEADER]: secret } }).catch(() => null);
  if (!answer?.ok) return new Response(null, { status: 404 });
  const { path: one, folder } = (await answer.json()) as { path?: string; folder: string };
  return new Response(null, { status: (await shell.openPath(model === undefined ? folder : one!)) ? 500 : 204 });
}

async function openPhotos({ port, secret }: Backend): Promise<Response> {
  const answer = await fetch(`http://127.0.0.1:${port}/api/photos`, { headers: { [LAUNCH_HEADER]: secret } }).catch(() => null);
  if (!answer?.ok) return new Response(null, { status: 404 });
  return new Response(null, { status: (await shell.openPath(((await answer.json()) as { folder: string }).folder)) ? 500 : 204 });
}

async function openPath(target: string) {
  const problem = await shell.openPath(target);
  if (problem) await tell("error", "That couldn't be opened.", target);
}

async function setUpLive() {
  await tell(
    "info",
    "Add your MuAPI key",
    `Your settings file opens next:\n${profile.settingsFile}\n\nPut your key after MUAPI_API_KEY=, save it, then quit and reopen Azulejo Studio. Cloud images use your MuAPI credits.`,
  );
  await openPath(profile.settingsFile);
}

// ---------- Import ----------

async function runImport(from: string): Promise<BackendReply> {
  const child = fork();
  try {
    const done = firstReply(child, 10 * 60_000);
    send(child, { type: "import", from, dataDir: profile.data });
    return await done;
  } catch {
    return { type: "failed", message: "The import stopped before it finished. Nothing was imported." };
  } finally {
    child.kill();
  }
}

const describe = (reply: BackendReply) =>
  reply.type === "imported"
    ? `Imported ${reply.entries} history ${reply.entries === 1 ? "entry" : "entries"} and ${reply.images} ${reply.images === 1 ? "image" : "images"}.`
    : reply.type === "failed"
      ? reply.message
      : "Nothing was imported.";

async function importFromMenu() {
  if (!window || !backend) return;
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: "Choose the web version's data folder",
    buttonLabel: "Import",
    properties: ["openDirectory"],
  });
  if (canceled || !backend) return;
  await stopBackend();
  const reply = await runImport(filePaths[0]);
  if (await launchBackend()) {
    window?.webContents.reload();
    await tell(reply.type === "imported" ? "info" : "error", describe(reply), "The web version's own files were not changed.");
  }
}

async function importFromCommandLine() {
  const reply = await runImport(path.resolve(importFrom!));
  (reply.type === "imported" ? console.log : console.error)(describe(reply));
  app.exit(reply.type === "imported" ? 0 : 1);
}

// ---------- Log ----------

function openLog() {
  if (existsSync(profile.logFile) && statSync(profile.logFile).size > MAX_LOG_BYTES) renameSync(profile.logFile, `${profile.logFile}.old`);
  log = openSync(profile.logFile, "a", 0o600);
  process.on("exit", () => log !== null && closeSync(log));
}

function writeLog(text: string | Buffer) {
  if (log !== null) writeSync(log, text.toString());
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}
