import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { constants, copyFileSync, linkSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const DEMO_ONLY = "Demo Mode is on, so no model runs. Choose another mode in Settings to make this picture.";
const UBUNTU = "/media/Shared/Azulejo-Studio";

export interface StudioFolders {
  models: string;
  loras: string;
  photos: string;
  training: string;
}

/** Where models and pictures go until the user chooses something else. */
export function studioFolders(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): StudioFolders {
  const mac = platform === "darwin";
  const root = env.AZULEJO_STORAGE || (mac ? path.join(home, "Azulejo-Studio") : UBUNTU);
  return {
    models: env.AZULEJO_MODEL_FOLDER || path.join(root, "Models"),
    loras: env.AZULEJO_LORA_FOLDER || path.join(root, "LoRAs"),
    photos: env.AZULEJO_PHOTOS_FOLDER || path.join(root, "Google-Photos"),
    training: env.AZULEJO_TRAINING_FOLDER || path.join(root, mac ? "Training" : "LoRA-Training"),
  };
}

/** Gives a finished file its name, and fails instead of replacing anything. Drives that Windows also reads can only copy. */
export function nameFile(part: string, target: string) {
  try {
    linkSync(part, target);
  } catch (error) {
    if (!["ENOTSUP", "EPERM", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    copyFileSync(part, target, constants.COPYFILE_EXCL);
  }
}

/** Ends process $2 when process $1 is gone, and itself as soon as $2 is. */
const WATCH = 'while kill -0 "$1" 2>/dev/null; do kill -0 "$2" 2>/dev/null || exit 0; sleep 1; done; kill -s "$3" "$2" 2>/dev/null';

/** Starts a program that must not outlive this process, even if this process crashes. */
export function spawnBound(signal: "KILL" | "TERM", program: string, args: readonly string[], options: SpawnOptions, platform: NodeJS.Platform = process.platform): ChildProcess {
  // On Linux the system itself does that.
  if (platform === "linux") return spawn("/usr/bin/setpriv", ["--pdeathsig", signal, "--", program, ...args], options);
  const child = spawn(program, [...args], options);
  if (child.pid !== undefined) {
    const watcher = spawn("/bin/sh", ["-c", WATCH, "azulejo-watch", String(process.pid), String(child.pid), signal], { stdio: "ignore", detached: true, env: { PATH: "/usr/bin:/bin" } as unknown as NodeJS.ProcessEnv });
    watcher.on("error", () => undefined);
    watcher.unref();
    child.once("exit", () => watcher.kill("SIGKILL"));
  }
  return child;
}
