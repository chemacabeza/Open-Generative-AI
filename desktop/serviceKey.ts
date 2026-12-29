import { safeStorage } from "electron";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { readSettings, writePrivate, writeSetting, type Profile } from "./profile";

const UNLOCK_TIMEOUT_MS = 15_000;

/** Services the user can connect. Each key only ever goes to its own service. */
export const SERVICES = {
  civitai: { name: "Civitai", what: "Civitai API key", file: "civitai-key", setting: "CIVITAI_API_KEY" },
  "hugging-face": { name: "Hugging Face", what: "Hugging Face access token", file: "hugging-face-token", setting: "HF_TOKEN" },
} as const;
export type Service = keyof typeof SERVICES;

/** A key as these services make them. Anything else could change the settings file's meaning. */
export const isKey = (value: unknown): value is string => typeof value === "string" && /^[\w-]{8,200}$/.test(value);

/**
 * Keeps a service's key encrypted with the desktop's keyring. Without a keyring it
 * goes in the settings file, which only the user can read. A key that the user
 * wrote in the settings file comes first.
 */
export class ServiceKey {
  private readonly file: string;
  private kept = "";

  constructor(
    private readonly profile: Profile,
    private readonly service: Service,
  ) {
    this.file = path.join(profile.config, SERVICES[service].file);
  }

  /** Opens the encrypted key. A locked keyring doesn't hold up the app: the key is used once it's open. */
  async load() {
    if (!existsSync(this.file)) return;
    const opening = safeStorage.decryptStringAsync(readFileSync(this.file)).then(({ result }) => {
      if (isKey(result)) this.kept = result;
    });
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, UNLOCK_TIMEOUT_MS)));
    await Promise.race([opening, late]).finally(() => clearTimeout(timer));
  }

  private get setting() {
    return SERVICES[this.service].setting;
  }

  current() {
    return readSettings(this.profile)[this.setting] || this.kept;
  }

  /** Answers whether a keyring protects it. */
  async save(key: string): Promise<boolean> {
    const sealed = await seal(key);
    if (sealed) {
      writePrivate(this.file, sealed);
      this.kept = key;
      writeSetting(this.profile, this.setting, ""); // no readable copy stays behind
      return true;
    }
    writeSetting(this.profile, this.setting, key);
    this.forget();
    return false;
  }

  remove() {
    this.forget();
    writeSetting(this.profile, this.setting, "");
  }

  private forget() {
    rmSync(this.file, { force: true });
    this.kept = "";
  }
}

/** Null without a real keyring: Chromium's "basic_text" only hides it behind a fixed password. */
async function seal(key: string) {
  try {
    // macOS always has its Keychain, and doesn't know this question.
    if ((process.platform === "linux" && ["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend())) || !(await safeStorage.isAsyncEncryptionAvailable())) return null;
    const sealed = await safeStorage.encryptStringAsync(key);
    return (await safeStorage.decryptStringAsync(sealed)).result === key ? sealed : null;
  } catch {
    return null; // no keyring, or the user didn't unlock it
  }
}
