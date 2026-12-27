import type { InstallItem, InstallPlan } from "./models";

export const fileSize = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1000)} KB`);
export const totalSize = (items: readonly InstallItem[]) => items.reduce((sum, { size }) => sum + size, 0);

export interface Block {
  reason: string;
  /** What solves it. */
  action: "key" | "folder" | "conflicts" | "retry" | null;
}

/** Why these files can't be installed now, or null. The button, its explanation and the server all use this one answer. */
export function batchBlock(plan: InstallPlan, chosen: readonly InstallItem[]): Block | null {
  if (chosen.length === 0) return { reason: "Select at least one LoRA.", action: null };
  if (plan.key === "missing") return { reason: "Civitai needs your API key first. The button asks for it, and starts no download.", action: "key" };
  if (plan.key === "refused") return { reason: "Civitai no longer accepts the saved API key. The button asks for a new one, and starts no download.", action: "key" };
  if (!plan.writable) return { reason: `Files can’t be saved in ${plan.folder}. Connect its drive, or choose another folder.`, action: "folder" };
  const conflicts = chosen.filter(({ conflict }) => conflict);
  if (conflicts.length > 0) {
    const names = conflicts.map(({ model, version }) => `${model} ${version}`).join(", ");
    return { reason: `There is already a different file where ${names} would be saved. It won’t be replaced. Deselect ${conflicts.length === 1 ? "it" : "them"}, or choose another folder.`, action: "conflicts" };
  }
  const short = totalSize(chosen) - plan.free;
  if (short > 0) return { reason: `There isn’t enough space in ${plan.folder}: ${fileSize(short)} too little. Deselect some, or choose another folder.`, action: "folder" };
  return null;
}
