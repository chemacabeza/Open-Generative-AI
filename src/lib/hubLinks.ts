/** Public pages on Hugging Face. The page and the desktop shell share this, so both follow the same rules. */

const HOME = "https://huggingface.co";
export const SIGN_IN = `${HOME}/login`;
/** Where the user makes a token. */
export const TOKENS = `${HOME}/settings/tokens`;
const NAME = /^[A-Za-z0-9_](?:[\w.-]{0,94}[\w])?$/;
const COMMIT = /^[0-9a-f]{40}$/;
/** First parts of addresses that aren't somebody's models. */
const RESERVED = new Set(["api", "blog", "chat", "collections", "datasets", "docs", "join", "learn", "login", "logout", "models", "oauth", "organizations", "papers", "posts", "pricing", "redirect", "settings", "spaces", "tasks"]);

const isRepoId = (id: unknown): id is string => {
  const parts = typeof id === "string" ? id.split("/") : [];
  return parts.length === 2 && parts.every((part) => NAME.test(part) && !part.includes("..") && !part.includes("--")) && !RESERVED.has(parts[0].toLowerCase());
};
export const isCommit = (revision: unknown): revision is string => typeof revision === "string" && COMMIT.test(revision);

/** Reads "owner/name" or a huggingface.co model address. Null when it is neither. */
export function parseRepoId(text: string): string | null {
  let id = text.trim();
  if (/^(https?:\/\/)?(www\.)?(huggingface\.co|hf\.co)\//i.test(id)) {
    try {
      id = new URL(/^https?:/i.test(id) ? id : `https://${id}`).pathname.split("/").slice(1, 3).join("/");
    } catch {
      return null;
    }
  }
  return isRepoId(id) ? id : null;
}

/** Repository paths go into addresses and file names, so nothing unusual gets through. */
export const isSafePath = (file: string) => file.length < 400 && /^[^\\\0-\x1f\x7f]+$/.test(file) && file.split("/").every((part) => part !== "" && part !== "." && part !== "..");

export type HubLink =
  | { action: "sign-in" | "tokens" }
  /** The model's page, where access is requested. */
  | { action: "model"; repo: string }
  | { action: "page" | "download"; repo: string; revision: string; path: string };

/** The address for a link, or null if any part of it isn't exactly what it should be. */
export function hubUrl(link: unknown): string | null {
  const { action, repo, revision, path } = (link ?? {}) as Record<string, unknown>;
  if (action === "sign-in") return SIGN_IN;
  if (action === "tokens") return TOKENS;
  if (!isRepoId(repo)) return null;
  if (action === "model") return `${HOME}/${repo}`;
  if ((action !== "page" && action !== "download") || !isCommit(revision) || typeof path !== "string" || !isSafePath(path)) return null;
  try {
    const file = path.split("/").map(encodeURIComponent).join("/");
    return action === "page" ? `${HOME}/${repo}/blob/${revision}/${file}` : `${HOME}/${repo}/resolve/${revision}/${file}?download=true`;
  } catch {
    return null; // half of a surrogate pair
  }
}

/** Whether an address is one that hubUrl makes. It is taken apart and built again, so nothing can be added. */
export function isHubUrl(url: string): boolean {
  if (url === SIGN_IN || url === TOKENS) return true;
  const [, repo, view, revision, file] = /^https:\/\/huggingface\.co\/([^/?#]+\/[^/?#]+)(?:\/(blob|resolve)\/([^/?#]+)\/([^?#]+)(?:\?download=true)?)?$/.exec(url) ?? [];
  if (!repo) return false;
  if (!view) return hubUrl({ action: "model", repo }) === url;
  try {
    const path = file.split("/").map(decodeURIComponent).join("/");
    return hubUrl({ action: view === "blob" ? "page" : "download", repo, revision, path }) === url;
  } catch {
    return false;
  }
}
