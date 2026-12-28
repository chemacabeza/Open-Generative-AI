import type { CatalogView, LocalLora } from "@/lib/models";
import type { PreviewKin, PreviewModel, PreviewState } from "@/lib/previews";

export const parentOf = (path: string) => path.split("/").at(-2) ?? "";

export interface Shown extends LocalLora {
  /** Its name on Civitai, if it was published there. */
  published: string | null;
  allWords: string[];
  /** Tells files with the same name apart. */
  label: string;
  /** The published model whose pictures show the same person. */
  model: PreviewModel | null;
  /** How that is known, when this isn't the published file itself. */
  kin: PreviewKin["by"] | null;
  /** The person's name, with a number for a second one of the same name. */
  person: string | null;
  /** What its publisher recommends. Another LoRA of the same person may need something else. */
  advised: number | null;
  /** Its version there. */
  version: string | null;
  baseModel: string | null;
}

export const KIN: Record<PreviewKin["by"], string> = {
  training: "Trained here from her pictures",
  likeness: "The same person, going by its weights",
  chosen: "You chose this person",
};

/** Names of the published models, by model. The later one of two with the same name gets a number, as in Women Studio. */
export function namesOf(models: readonly PreviewModel[]): Map<number, string> {
  const times = new Map<string, number>();
  return new Map([...models].sort((a, b) => a.id - b.id).map(({ id, name }) => {
    const title = name.trim().replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
    const count = (times.get(title.toLowerCase()) ?? 0) + 1;
    times.set(title.toLowerCase(), count);
    return [id, count > 1 ? `${title} ${count}` : title];
  }));
}

/** Local adapters together with what Civitai says about the same content. */
export function describe(loras: readonly LocalLora[], catalog: CatalogView | null, previews: PreviewState | null): Shown[] {
  const known = new Map((catalog?.models ?? []).flatMap((model) => model.versions.flatMap((version) => version.files.map(({ sha256 }) => [sha256, { title: `${model.name} ${version.name}`, version: version.name, words: version.words }] as const))));
  const names = new Map<string, number>();
  for (const { name } of loras) names.set(name, (names.get(name) ?? 0) + 1);
  const people = namesOf(previews?.models ?? []);
  return loras.map((lora) => {
    const match = known.get(lora.sha256);
    const found = previews?.matches[lora.sha256];
    const exact = (found && previews.models.find(({ id }) => id === found.model)) ?? null;
    const kin = found ? undefined : previews?.kin[lora.sha256];
    const model = exact ?? (kin && previews!.models.find(({ id }) => id === kin.model)) ?? null;
    const version = exact?.versions.find(({ id }) => id === found!.version);
    return {
      ...lora,
      model,
      kin: (model && kin?.by) ?? null,
      person: (model ? people.get(model.id) : previews?.shelf?.[lora.sha256]?.name) ?? null,
      advised: exact?.strength ?? previews?.tested?.[lora.sha256] ?? null,
      version: version?.name || match?.version || null,
      baseModel: version?.baseModel || null,
      published: match?.title ?? (exact && [exact.name, version?.name].filter(Boolean).join(" ")),
      allWords: [...new Set([...(previews?.triggers?.[lora.sha256] ? [previews.triggers[lora.sha256]] : []), ...(match?.words ?? []), ...(version?.words ?? []), ...lora.words])],
      label: names.get(lora.name)! > 1 ? `${lora.name} in ${parentOf(lora.path)}` : lora.name,
    };
  });
}

/** Every word is somewhere in its name, its name on Civitai, the person's name or its trigger words. */
export function found({ name, published, person, allWords }: Shown, query: string) {
  const text = [name, published ?? "", person ?? "", ...allWords].join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => text.includes(term));
}
