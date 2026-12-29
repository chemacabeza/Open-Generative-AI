import { app, BrowserWindow, dialog, Menu, protocol, session, shell, utilityProcess, type UtilityProcess } from "electron";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync, renameSync, statSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { BROWSER_HEADER, LAUNCH_HEADER, PICKED_HEADER } from "../src/lib/server/localOnly";
import type { BackendReply, BackendRequest } from "./backend";
import type { Server } from "node:http";
import { checkAddress, MODES, Remote, RemoteError, type ExecutionView, type Mode } from "./remote";
import { moveStorage, prepareStorage, StorageError } from "./storage";
import { openWeb, type Target } from "./web";
import { isModelPage, mayAskShell, openHubLink } from "./links";
import { prepareProfile, readSettings, resolveProfile, writeSetting } from "./profile";
import { isKey, ServiceKey, SERVICES, type Service } from "./serviceKey";

const TITLE = "Open Generative AI";
const ORIGIN = "azulejo://studio";
const START_TIMEOUT_MS = 30_000;
const KEY_TIMEOUT_MS = 60_000; // longer than asking a service may take
const STOP_TIMEOUT_MS = 65_000; // longer than a submission may take, so a paid request isn't cut off
const MAX_LOG_BYTES = 1024 * 1024;
const IMPORT_FLAG = "--import-library=";

const serverDir = app.isPackaged ? path.join(process.resourcesPath, "server") : path.join(app.getAppPath(), "../server");
/** The Mac's version. A developer can try it on Linux too, but never in an installed app. */
const MAC = process.platform === "darwin" || (!app.isPackaged && process.env.AZULEJO_TRY_MAC === "1");
const DEFAULT_WEB_PORT = 4321;
const profile = resolveProfile(process.env, homedir(), MAC ? "darwin" : process.platform);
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
let web: Server | null = null;
let webProblem: string | null = null;
const remote = MAC ? new Remote(path.join(profile.config, "Remote"), () => remoteChanged()) : null;
const storage = () => readSettings(profile).AZULEJO_STORAGE || path.join(homedir(), "Open-Generative-AI");

// ---------- Startup ----------

app.setName(MAC ? TITLE : "open-generative-ai");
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
  dialog.showErrorBox(TITLE, `Open Generative AI can't use its folders in your home directory.\n\n${messageOf(error)}`);
  app.exit(1);
}

if (!app.requestSingleInstanceLock()) {
  if (importFrom !== undefined) console.error("Open Generative AI is open. Quit it first, or use File, then Import Web Library.");
  app.exit(importFrom === undefined ? 0 : 1);
} else if (importFrom !== undefined) {
  void app.whenReady().then(importFromCommandLine);
} else {
  app.on("second-instance", () => {
    if (quitting) reopen = true; // still finishing up; start again right after
    else if (window) showWindow();
    else if (backend) openWindow();
  });
  // A Mac app stays in the Dock without a window, so pictures and downloads in progress continue.
  app.on("window-all-closed", () => !MAC && app.quit());
  if (MAC) app.on("activate", () => (window ? showWindow() : backend && !quitting && openWindow()));
  app.on("before-quit", (event) => {
    if (quitting) return event.preventDefault();
    quitting = true;
    event.preventDefault();
    for (const open of BrowserWindow.getAllWindows()) open.hide();
    remote?.disconnect();
    web?.close();
    web?.closeAllConnections();
    void stopBackend().finally(() => {
      if (reopen) app.relaunch();
      app.exit(0);
    });
  });
  void app.whenReady().then(async () => {
    secureSession();
    buildMenu();
    await Promise.all(services.map((service) => keys[service].load())).catch(() => writeLog("[azulejo] the keyring couldn't be opened\n"));
    if (MAC && !(await findStorage())) return app.quit();
    if (!(await launchBackend())) return;
    if (MAC) await startWeb().then(buildMenu);
    if (remote?.mode === "remote") remote.connect();
    openWindow();
  });
}

// ---------- Mac: storage, modes and the address for browsers ----------

/** Never makes a new, empty library because a drive isn't connected. */
async function findStorage(): Promise<boolean> {
  for (;;) {
    try {
      prepareStorage(storage(), profile.data);
      return true;
    } catch (error) {
      writeLog(`[azulejo] storage: ${messageOf(error)}\n`);
      const { response } = await dialog.showMessageBox({
        type: "warning", title: TITLE, message: "The storage folder can't be used.", detail: `${storage()}\n${messageOf(error)}\n\nConnect its drive, then try again.`,
        buttons: ["Try Again", "Quit"], defaultId: 0, cancelId: 1, noLink: true,
      });
      if (response !== 0) return false;
    }
  }
}

/** Where pages come from now: this computer, or the remote one through its tunnel. */
function source(): Target | null {
  if (remote?.mode === "remote") return remote.reachable === null ? null : { port: remote.reachable, secret: null };
  return backend;
}

async function startWeb() {
  const wanted = readSettings(profile).AZULEJO_WEB_PORT;
  if (wanted === "off") return;
  const port = Number(wanted) || DEFAULT_WEB_PORT;
  try {
    web = await openWeb(port, source);
  } catch {
    webProblem = `Port ${port} is used by another program, so browsers can't open this studio.`;
    writeLog(`[azulejo] ${webProblem}\n`);
  }
}
const webAddress = () => {
  const address = web?.address();
  return address && typeof address === "object" ? `http://localhost:${address.port}` : null;
};

const execution = (): ExecutionView => ({ ...remote!.view(), storage: storage(), web: webAddress() });

/** The page that waits looks again by itself, so a page in use is never replaced. */
function remoteChanged() {
  if (!quitting) window?.setTitle(titleNow());
}
const titleNow = () => (remote?.mode === "remote" ? `${TITLE} (RTX 4090 at ${remote.view().address?.host}${remote.reachable ? "" : ", connecting"})` : remote?.mode === "demo" ? `${TITLE} (Demo Mode)` : TITLE);

async function chooseMode(mode: Mode) {
  remote!.choose(mode);
  if (backend) await ask(backend.child, { type: "execution", demo: mode === "demo" });
  buildMenu();
  window?.setTitle(titleNow());
  void window?.loadURL(`${ORIGIN}/`);
}

async function modeFromMenu(mode: Mode) {
  try {
    await chooseMode(mode);
  } catch (error) {
    buildMenu(); // the choice goes back to what it was
    await tell("error", "The mode couldn't be changed.", messageOf(error));
  }
}

/** Everything the Settings page asks about modes and the remote computer. */
async function answerExecution(pathname: string, request: Request): Promise<Response | null> {
  if (!remote) return null;
  const body = async () => (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const view = () => Response.json(execution(), { headers: { "cache-control": "no-store" } });
  try {
    switch (`${request.method} ${pathname}`) {
      case "GET /desktop/execution":
        return view();
      case "PUT /desktop/execution":
        await chooseMode((await body())?.mode as Mode);
        return view();
      case "PUT /desktop/remote":
        await remote.setAddress(checkAddress(await body()));
        return view();
      case "DELETE /desktop/remote":
        remote.forget();
        buildMenu();
        return view();
      case "POST /desktop/remote-look":
        return Response.json({ fingerprint: await remote.look() });
      case "POST /desktop/remote-trust":
        remote.trust((await body())?.fingerprint);
        buildMenu();
        return view();
      case "POST /desktop/remote-test":
        return Response.json({ message: await remote.test() });
      case "POST /desktop/storage":
        return (await chooseStorage()) ? view() : new Response(null, { status: 204 });
      default:
        return null;
    }
  } catch (error) {
    if (!(error instanceof RemoteError || error instanceof StorageError)) writeLog(`[azulejo] ${pathname}: ${messageOf(error)}\n`);
    return Response.json({ error: error instanceof RemoteError || error instanceof StorageError ? error.message : "That didn't work. Details are in the log." }, { status: 409 });
  }
}

/** Shown instead of the studio while the remote one can't be reached. */
function waitingPage(): Response {
  const { address, state } = remote!.view();
  const safe = (text: string) => text.replace(/[&<>"]/g, (each) => `&#${each.charCodeAt(0)};`);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${TITLE}</title><meta http-equiv="refresh" content="4">
<style>body{font:17px/1.6 -apple-system,system-ui,sans-serif;background:#faf5ea;color:#22304a;display:grid;place-content:center;min-height:90vh;margin:0;padding:2rem}main{max-width:36rem}button{font:inherit;padding:.6rem 1rem;border:1px solid #22304a;border-radius:6px;background:#fff;color:inherit;cursor:pointer}@media(prefers-color-scheme:dark){body{background:#141b2b;color:#f3ecdd}button{background:#22304a;border-color:#f3ecdd}}</style>
<main><h1>Connecting to ${safe(address?.host ?? "the remote computer")}</h1><p role="status">${safe(state.message ?? "This takes a few seconds.")}</p><p>Nothing is made on this Mac in the meantime. It tries again by itself.</p>
<button onclick="fetch('/desktop/execution',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'local'})})">Use this Mac instead</button></main></html>`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": CONTENT_POLICY } });
}

async function chooseStorage(): Promise<boolean> {
  if (!window || !backend) return false;
  const { canceled, filePaths } = await dialog.showOpenDialog(window, { title: "Choose where Open Generative AI keeps its files", buttonLabel: "Use Folder", properties: ["openDirectory", "createDirectory"] });
  if (canceled) return false;
  const next = path.basename(filePaths[0]) === "Open-Generative-AI" ? filePaths[0] : path.join(filePaths[0], "Open-Generative-AI");
  const before = storage();
  await stopBackend();
  try {
    moveStorage(before, next, profile.data);
    writeSetting(profile, "AZULEJO_STORAGE", next);
  } catch (error) {
    if (await launchBackend()) window?.webContents.reload();
    throw error instanceof StorageError ? error : new StorageError("The pictures couldn't be copied there. Check the drive and its free space. The present folder is still used.");
  }
  if (await launchBackend()) window?.webContents.reload();
  await tell("info", "The storage folder was changed.", `New files go to ${next}. Your pictures were copied there.\n\nModels and LoRAs are still in ${before}. Move them with Finder if you want to, then open the Model Library and press Refresh.`);
  return true;
}

async function backUpNow() {
  if (!backend) return;
  const reply = await ask(backend.child, { type: "back-up", dataDir: profile.data, folder: path.join(storage(), "Backups") }).catch(() => null);
  if (reply?.type === "backed-up") await tell("info", "The library was backed up.", `History, favorites, characters and settings are in\n${reply.folder}\n\nPictures are in ${path.join(storage(), "Images")}.`);
  else await tell("error", "The library couldn't be backed up.", reply?.type === "failed" ? reply.message : "Try again.");
}

async function migrateFromMenu() {
  if (!window || !backend) return;
  const { canceled, filePaths } = await dialog.showOpenDialog(window, { title: "Choose the Azulejo-Migration folder", buttonLabel: "Bring Over", properties: ["openDirectory"] });
  if (canceled || !backend) return;
  await stopBackend();
  const child = fork();
  const reply = await new Promise<BackendReply>((resolve) => {
    child.on("message", (message: BackendReply) => {
      if (message.type !== "progress") return resolve(message);
      window?.setProgressBar(message.done / message.total);
      window?.setTitle(`${TITLE}: ${Math.floor((100 * message.done) / message.total)} %, ${message.name}`);
    });
    child.once("exit", () => resolve({ type: "failed", message: "The migration stopped. What was copied is kept. Repeat it to continue." }));
    send(child, { type: "migrate", from: filePaths[0], storage: storage(), dataDir: profile.data });
  });
  child.kill();
  window?.setProgressBar(-1);
  window?.setTitle(titleNow());
  if (await launchBackend()) window?.webContents.reload();
  if (reply.type !== "migrated") return tell("error", "The migration didn't finish.", reply.type === "failed" ? reply.message : "Repeat it to continue.");
  const { copied, present, conflicts, entries, note } = reply.result;
  await tell("info", "The migration is complete.", [
    `${copied} files were added and checked. ${present} were here already.`, entries !== null && `${entries} history entries were imported.`, note,
    conflicts.length > 0 && `Not replaced, because a different file has the same name: ${conflicts.slice(0, 5).join(", ")}${conflicts.length > 5 ? ` and ${conflicts.length - 5} more` : ""}.`,
    "Open the Model Library and press Refresh to see new models.",
  ].filter(Boolean).join("\n\n"));
}

// ---------- Backend ----------

function fork(): UtilityProcess {
  // Only harmless variables are passed on: a key or NODE_OPTIONS from someone's shell must not reach the server.
  const env: Record<string, string> = {};
  for (const name of ["HOME", "PATH", "LANG", "LC_ALL", "TZ", "TMPDIR", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "NODE_EXTRA_CA_CERTS"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  const child = utilityProcess.fork(path.join(serverDir, "backend.cjs"), [], { cwd: serverDir, env, stdio: "pipe", serviceName: "Open Generative AI server" });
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

/** On Linux, for a developer: the folders that a Mac would choose by itself. */
const macFolders = () => (process.platform === "darwin" ? {} : { AZULEJO_MODEL_FOLDER: path.join(storage(), "Models"), AZULEJO_LORA_FOLDER: path.join(storage(), "LoRAs"), AZULEJO_PHOTOS_FOLDER: path.join(storage(), "Google-Photos"), AZULEJO_TRAINING_FOLDER: path.join(storage(), "Training") });

async function startBackend(): Promise<void> {
  const now = { civitai: keys.civitai.current(), "hugging-face": keys["hugging-face"].current() };
  const settings = { ...readSettings(profile), CIVITAI_API_KEY: now.civitai, HF_TOKEN: now["hugging-face"], ...(MAC && { AZULEJO_STORAGE: storage(), AZULEJO_EXECUTION: remote?.mode === "demo" ? "demo" : "local", AZULEJO_IMAGES_FOLDER: path.join(storage(), "Images"), ...macFolders() }) };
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
    title: titleNow(),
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
  window.on("page-title-updated", (event) => MAC && event.preventDefault());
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
  const { pathname, search } = new URL(request.url);
  if (pathname.startsWith("/desktop/")) {
    const answer = await answerExecution(pathname, request);
    if (answer) return answer;
    if (remote?.mode === "remote") return Response.json({ error: "That works on the computer with the studio, not from here." }, { status: 409 });
  }
  const from = source();
  if (!from && remote?.mode === "remote" && request.method === "GET" && !pathname.startsWith("/api/")) return waitingPage();
  if (!from || !backend) return new Response(null, { status: 503 });
  const headers = new Headers(request.headers);
  for (const name of ["origin", "referer", "cookie", "host", PICKED_HEADER, BROWSER_HEADER]) headers.delete(name);
  headers.set("accept-encoding", "identity");
  headers.delete(LAUNCH_HEADER);
  if (from.secret) headers.set(LAUNCH_HEADER, from.secret);
  // The only things the page can ask of this process. Only a key and the parts of a link or a published file are input from it.
  if (request.method === "POST" && pathname === "/desktop/add-models") return addModels(backend);
  if (request.method === "POST" && pathname === "/desktop/add-folder") return chooseFolder(backend, "Choose a folder to scan", "Scan", "POST", "/api/local/folders");
  if (request.method === "POST" && pathname === "/desktop/download-folder") return chooseFolder(backend, "Choose where LoRAs are saved", "Save here", "PUT", "/api/local/download-folder");
  if (request.method === "POST" && pathname === "/desktop/model-folder") return chooseFolder(backend, "Choose where checkpoints are saved", "Save here", "PUT", "/api/local/model-folder");
  if (request.method === "POST" && pathname === "/desktop/import-model") return importModel(backend, request);
  if (request.method === "POST" && pathname === "/desktop/open-images") {
    const problem = await shell.openPath(MAC ? path.join(storage(), "Images") : path.join(profile.data, "images"));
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
    const answer = await fetch(`http://127.0.0.1:${from.port}${pathname}${search}`, {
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
      defaultPath: path.join(MAC ? path.join(storage(), "Downloads") : app.getPath("downloads"), name),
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
      ...(MAC ? [{ role: "appMenu" as const }] : []),
      {
        label: "&File",
        submenu: [
          ...(MAC ? [{ label: "Bring Over From Ubuntu…", click: () => void migrateFromMenu() }] : []),
          { label: "Import Web Library…", click: () => void importFromMenu() },
          { label: "Set Up MuAPI Cloud…", click: () => void setUpLive() },
          { type: "separator" },
          { label: "Open Library Folder", click: () => void openPath(MAC ? storage() : profile.data) },
          ...(MAC
            ? [
                { label: "Choose Storage Folder…", click: () => void chooseStorage().catch((error: unknown) => tell("error", "The storage folder wasn't changed.", messageOf(error))) },
                { label: "Back Up Library", click: () => void backUpNow() },
                { label: "Open in Browser", enabled: web !== null, click: () => void openInBrowser(`${webAddress()}/`).catch(() => tell("error", "Your browser couldn't be opened.", webAddress() ?? "")) },
                { type: "separator" as const },
                { role: "close" as const },
              ]
            : [{ type: "separator" as const }, { role: "quit" as const }]),
        ],
      },
      ...(MAC
        ? [{ label: "Generation", submenu: (Object.keys(MODES) as Mode[]).map((mode) => ({ label: MODES[mode], type: "radio" as const, checked: remote?.mode === mode, enabled: mode !== "remote" || remote!.ready, click: () => void modeFromMenu(mode) })) }]
        : []),
      { role: "editMenu" },
      {
        label: "&View",
        submenu: [{ role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
      },
      ...(MAC ? [{ role: "windowMenu" as const }] : []),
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
    `Your settings file opens next:\n${profile.settingsFile}\n\nPut your key after MUAPI_API_KEY=, save it, then quit and reopen Open Generative AI. Cloud images use your MuAPI credits.`,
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
