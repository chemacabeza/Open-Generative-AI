import path from "node:path";
import { ModelError } from "../local/checkpoint";
import { gigabytes, type Wanted } from "./downloads";
import { HubError } from "./remote";
import * as production from "./sdxl-local.cjs";

type Bridge = Pick<typeof production, "SDXL" | "supports" | "createSdxlBridge">;
type File = Pick<Wanted, "repo" | "revision" | "file" | "size" | "sha256">;

export interface WorkerHooks {
  signal: AbortSignal;
  onProgress: (phase: "checking" | "copying" | "downloading", bytes: number) => void;
  /** Checks the complete file while it is still hidden. Throws if it can't be used. */
  validate: (file: string) => void;
  /** Lists the finished file, and answers with its ID. */
  register: (file: string) => string | Promise<string>;
}

const PROBLEMS: Record<string, string> = {
  DRIVE_UNAVAILABLE: "The drive for this folder isn't connected. Connect it, or choose another folder.",
  DRIVE_CHANGED: "The drive for this folder was disconnected or replaced. Connect it, then retry.",
  DIRECTORY_UNAVAILABLE: "The folder isn't available. Connect its drive, or choose another folder.",
  LORA_DIRECTORY: "This folder is for LoRAs. Choose another folder for checkpoints.",
  DISK_SPACE: "There isn't enough space on the drive. Free some space, then retry.",
  PERMISSION: "The folder can't be written to. Choose another one.",
  FILE_IO: "The drive or folder can't be used. Check that it is connected, then retry.",
  BUSY: "This model is already being installed in that folder.",
  RANGE_MISMATCH: "The server didn't continue where the download stopped. What you have so far is kept. Retry later, or cancel to delete it and start again.",
  SIZE_MISMATCH: "The server sent a file of the wrong size, so it wasn't used.",
  ACCESS_DENIED: "Hugging Face doesn't allow access to this file now. Open the model's page to see whether it needs access.",
  HTTP_RESPONSE: "Hugging Face sent an error or a web page instead of the file, so nothing was saved. Try again later.",
  UNTRUSTED_REDIRECT: "Hugging Face redirected to an address that isn't trusted, so nothing was downloaded.",
  INVALID_SOURCE: "The file to copy changed or isn't the published one. Choose it again. Nothing was downloaded instead.",
  UNSAFE_PARTIAL: "An unfinished file in the folder doesn't look like this app's own, so it wasn't used. Look for hidden files that end in .part there.",
  DESTINATION_CONFLICT: "There is already another file with this name in the folder. It wasn't changed. Move it, then retry.",
  FILE_CHANGED: "The file changed while it was checked, so it wasn't installed. Retry.",
  VALIDATION_DECLINED: "The file can't be used by this app, so it wasn't installed.",
  REGISTER_FAILED: "The model was saved, but couldn't be added to the list. Retry to add it, without another download.",
  ATOMIC_RENAME_UNAVAILABLE: "This drive can't put files in place safely. Choose a folder on another drive.",
};
const TEMPORARY: Record<string, string> = {
  NETWORK: "Hugging Face can't be reached. Check your internet connection. Installed models still work offline.",
  INTERRUPTED: "The connection ended early.",
};

/** The one checkpoint that the bundled Python worker transfers. Studio keeps the queue, the approval and the list of models. */
export class SdxlWorker {
  readonly part: string;
  private readonly bridge: ReturnType<Bridge["createSdxlBridge"]> | null;

  constructor(
    /** The app's own resources folder. It never comes from the page or the settings. */
    resources: string | null,
    private readonly module: Bridge = production,
    /** The worker needs Linux. Elsewhere the ordinary download fetches this file too, with the same checksum. */
    private readonly here = process.platform === "linux",
  ) {
    const { SDXL, createSdxlBridge } = module;
    this.part = `.${SDXL.file}.${SDXL.sha256.slice(0, 12)}.part`;
    this.bridge = resources ? createSdxlBridge(resources) : null;
  }

  /** The published name, whatever its content is now. */
  isNamed(repo: string, file: string) {
    return this.here && repo === this.module.SDXL.repository && file === this.module.SDXL.file;
  }

  supports(file: File) {
    return this.here && this.module.supports(modelOf(file));
  }

  /** What is saved already, and what it still needs. Transfers and writes nothing. */
  async review(file: File, folder: string) {
    try {
      return await this.ready().review({ model: modelOf(file), folder });
    } catch (error) {
      throw explained(error, folder);
    }
  }

  async install({ folder, from, ...file }: File & { folder: string; from?: string }, { signal, onProgress, validate, register }: WorkerHooks) {
    let refused: unknown;
    try {
      const { modelId } = await this.ready().installApproved(
        { model: modelOf(file), folder, source: from ?? null, approved: true },
        {
          signal,
          onProgress: ({ phase, bytes }) => onProgress(phase, bytes),
          validateCandidate: ({ path: candidate }) => {
            try {
              validate(candidate);
              return true;
            } catch (error) {
              refused = error;
              return false;
            }
          },
          register: ({ path: finished }) => register(finished),
        },
      );
      return modelId;
    } catch (error) {
      throw refused instanceof ModelError ? refused : explained(error, folder);
    }
  }

  private ready() {
    if (!this.bridge) throw new ModelError("The app's own downloader is missing. Reinstall Open Generative AI.");
    return this.bridge;
  }
}

const modelOf = ({ repo, revision, file, size, sha256 }: File) => ({ repository: repo, revision, file, bytes: size, sha256 });

function explained(error: unknown, folder: string) {
  const code = (error as { code?: unknown } | null)?.code;
  if (error instanceof ModelError || typeof code !== "string") return error;
  if (code in TEMPORARY) return new HubError(TEMPORARY[code], 502, true);
  if (code === "HASH_MISMATCH") return new ModelError(`The file didn't match its published checksum, so it wasn't installed. It was set aside in ${folder} as a hidden file with ".invalid" in its name, which takes ${gigabytes(production.SDXL.bytes)}. Delete it to free that space. Retry to download it again.`);
  return new ModelError(PROBLEMS[code] ?? `The app's own downloader didn't work (${code}). Check that ${path.join("/usr/bin", "python3")} is installed, or reinstall Open Generative AI.`);
}
