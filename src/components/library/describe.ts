import type { CatalogView, LocalLora } from "@/lib/models";
import type { PreviewModel, PreviewState } from "@/lib/previews";

export const parentOf = (path: string) => path.split("/").at(-2) ?? "";

export interface Shown extends LocalLora {
  /** Its name on Civitai, if it was published there. */
  published: string | null;
  allWords: string[];
  /** Tells files with the same name apart. */
  label: string;
  /** The published model that this file belongs to, with its pictures. */
  model: PreviewModel | null;
  /** Its version there. */
  version: string | null;
  baseModel: string | null;
}

/** Local adapters together with what Civitai says about the same content. */
export function describe(loras: readonly LocalLora[], catalog: CatalogView | null, previews: PreviewState | null): Shown[] {
  const known = new Map((catalog?.models ?? []).flatMap((model) => model.versions.flatMap((version) => version.files.map(({ sha256 }) => [sha256, { title: `${model.name} ${version.name}`, version: version.name, words: version.words }] as const))));
  const names = new Map<string, number>();
  for (const { name } of loras) names.set(name, (names.get(name) ?? 0) + 1);
  return loras.map((lora) => {
    const match = known.get(lora.sha256);
    const found = previews?.matches[lora.sha256];
    const model = (found && previews.models.find(({ id }) => id === found.model)) ?? null;
    const version = model?.versions.find(({ id }) => id === found!.version);
    return {
      ...lora,
      model,
      version: version?.name || match?.version || null,
      baseModel: version?.baseModel || null,
      published: match?.title ?? (model && [model.name, version?.name].filter(Boolean).join(" ")),
      allWords: [...new Set([...(match?.words ?? []), ...(version?.words ?? []), ...lora.words])],
      label: names.get(lora.name)! > 1 ? `${lora.name} in ${parentOf(lora.path)}` : lora.name,
    };
  });
}

/** Every word is somewhere in its name, its name on Civitai or its trigger words. */
export function found({ name, published, allWords }: Shown, query: string) {
  const text = [name, published ?? "", ...allWords].join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => text.includes(term));
}
