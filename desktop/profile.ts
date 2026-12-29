import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const APP = "open-generative-ai";

export interface Profile {
  /** The library: azulejo.db and images/. */
  data: string;
  config: string;
  state: string;
  cache: string;
  settingsFile: string;
  logFile: string;
}

/** Per-user folders: the ones Apple names, or those of the XDG Base Directory rules, which say to ignore relative paths. */
export function resolveProfile(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform = process.platform): Profile {
  if (platform === "darwin") {
    const library = path.join(home, "Library");
    const config = path.join(library, "Application Support", "Open Generative AI");
    return { data: path.join(config, "Library"), config, state: path.join(config, "State"), cache: path.join(library, "Caches", "Open Generative AI"), settingsFile: path.join(config, "config.env"), logFile: path.join(library, "Logs", "Open Generative AI", "studio.log") };
  }
  const base = (name: string, fallback: string) => {
    const value = env[name];
    return path.join(value && path.isAbsolute(value) ? value : path.join(home, fallback), APP);
  };
  const config = base("XDG_CONFIG_HOME", ".config");
  const state = base("XDG_STATE_HOME", ".local/state");
  return {
    data: base("XDG_DATA_HOME", ".local/share"),
    config,
    state,
    cache: base("XDG_CACHE_HOME", ".cache"),
    settingsFile: path.join(config, "config.env"),
    logFile: path.join(state, "studio.log"),
  };
}

const HEADER = "# Open Generative AI settings. Only your user account can read this file.\n";
const SECTIONS = {
  MUAPI_API_KEY: `# MuAPI Cloud: put your MuAPI key after the equals sign, save this file, then
# quit and reopen Open Generative AI. Each cloud image uses your MuAPI credits.
# Demo and Local AI don't need a key.`,
  HF_TOKEN: `# Hugging Face (optional): the app asks for this token itself and keeps it
# encrypted, so leave this empty. A token written here is used instead. It is only
# needed for models that ask for access, and only sent to Hugging Face.`,
  CIVITAI_API_KEY: `# Civitai (optional): the app asks for this key itself and keeps it encrypted, so
# leave this empty. A key written here is used instead. It is only sent to Civitai.`,
};

/** Adds what this version can use and the file doesn't mention. Existing lines stay as they are. */
function completeSettings(file: string) {
  const text = readFileSync(file, "utf8");
  const missing = Object.entries(SECTIONS).filter(([name]) => !new RegExp(`^\\s*#?\\s*(export\\s+)?${name}\\s*=`, "m").test(text));
  if (missing.length === 0) return;
  const start = text === "" ? HEADER : text.endsWith("\n") ? "" : "\n";
  appendFileSync(file, start + missing.map(([name, help]) => `\n${help}\n${name}=\n`).join(""));
}

export function prepareProfile(profile: Profile) {
  for (const dir of [profile.data, profile.config, profile.state, profile.cache, path.dirname(profile.logFile)]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(profile.settingsFile)) writeFileSync(profile.settingsFile, "", { mode: 0o600, flag: "wx" });
  // It can hold an API key, so take back access from anyone else.
  if (statSync(profile.settingsFile).mode & 0o077) chmodSync(profile.settingsFile, 0o600);
  try {
    completeSettings(profile.settingsFile);
  } catch (error) {
    console.error("The settings file couldn't be completed:", (error as NodeJS.ErrnoException).code); // it still works as it is
  }
}

/** Changes one setting and leaves every other line as it is. */
export function writeSetting(profile: Profile, name: keyof typeof SECTIONS | "AZULEJO_STORAGE", value: string) {
  const text = readFileSync(profile.settingsFile, "utf8");
  const line = new RegExp(`^([ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=).*$`, "gm");
  const next = line.test(text) ? text.replace(line, (_all, start: string) => start + value) : `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${name}=${value}\n`;
  if (next !== text) writePrivate(profile.settingsFile, next);
}

/** Replaces a file in one step, readable only by the user. */
export function writePrivate(file: string, content: string | Buffer) {
  const target = existsSync(file) ? realpathSync(file) : file;
  writeFileSync(`${target}.tmp`, content, { mode: 0o600, flush: true });
  renameSync(`${target}.tmp`, target);
}

const SETTINGS = ["MUAPI_API_KEY", "MUAPI_BASE_URL", "HF_TOKEN", "AZULEJO_HUB_URL", "CIVITAI_API_KEY", "AZULEJO_CIVITAI_URL", "AZULEJO_LORA_FOLDER", "AZULEJO_PHOTOS_FOLDER", "AZULEJO_MODEL_FOLDER", "AZULEJO_TRAINING_FOLDER", "AZULEJO_VISION", "AZULEJO_VISION_MODEL", "AZULEJO_DEMO_DELAY_MS", "AZULEJO_STORAGE", "AZULEJO_MEMORY_PROFILE", "AZULEJO_WEB_PORT"] as const;
/** Set by the app itself, never read from the file. */
type Own = "AZULEJO_EXECUTION" | "AZULEJO_IMAGES_FOLDER";
export type Settings = Partial<Record<(typeof SETTINGS)[number] | Own, string>>;

/** Reads NAME=value lines. Unknown names are ignored, so this file can't change how the server runs. */
export function parseSettings(text: string): Settings {
  const settings: Settings = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    const name = SETTINGS.find((known) => known === match?.[1]);
    if (name && match) settings[name] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return settings;
}

export const readSettings = (profile: Profile) => parseSettings(readFileSync(profile.settingsFile, "utf8"));
