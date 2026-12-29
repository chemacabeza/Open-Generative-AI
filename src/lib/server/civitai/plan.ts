import { FAMILY_LABEL, type CivitaiFile, type CivitaiModel, type CivitaiVersion, type Family, type InstallItem, type InstallPlan, type LocalLora } from "../../models";

type Outcome = Pick<InstallPlan, "items" | "upgrades" | "excluded" | "installed" | "pending">;

/**
 * Works out which adapters to install: at most one version per model, and only for
 * models without a usable copy here. Whatever is left out says why.
 */
export function planInstall(models: readonly CivitaiModel[], loras: readonly LocalLora[], family: Family, unfinished: ReadonlySet<string>): Outcome {
  const outcome: Outcome = { items: [], upgrades: [], excluded: [], installed: 0, pending: 0 };
  const here = new Map(loras.map((lora) => [lora.sha256, lora]));
  // Files that are some version on Civitai aren't uncertain, whatever they are called.
  const known = new Set(models.flatMap(({ versions }) => versions.flatMap(({ files }) => files.map(({ sha256 }) => sha256))));
  const planned = new Map<string, string>();

  for (const model of models) {
    const exclude = (reason: string, version: CivitaiVersion | null = null) => outcome.excluded.push({ modelId: model.id, model: model.name, version: version?.name ?? null, reason });
    const local = (version: CivitaiVersion) => version.files.some(({ sha256 }) => sha256 !== null && here.get(sha256)?.family === family);
    const offer = (list: InstallItem[], version: CivitaiVersion, note: string | null) => {
      const { file, reason } = usable(version, family);
      if (!file) return exclude(reason!, version);
      const sha256 = file.sha256!;
      if (unfinished.has(sha256)) return void outcome.pending++;
      const twin = planned.get(sha256);
      if (twin) return exclude(`It is the same file as ${twin}, which is installed once and then works for both.`, version);
      planned.set(sha256, `${model.name} ${version.name}`);
      list.push({ modelId: model.id, versionId: version.id, fileId: file.id, model: model.name, version: version.name, file: file.name, sha256, size: file.size, license: model.license, baseModel: version.baseModel, note, conflict: null });
    };

    const pinned = model.pinned === null ? null : (model.versions.find(({ id }) => id === model.pinned) ?? null);
    const installed = pinned ? (local(pinned) ? pinned : null) : (model.versions.find(local) ?? null);
    if (installed) {
      outcome.installed++;
      // A pin is a choice, so nothing else is offered. Versions come newest first.
      if (!pinned) for (const version of model.versions.slice(0, model.versions.indexOf(installed))) offer(outcome.upgrades, version, `You have ${installed.name}.`);
      continue;
    }
    if (model.checkedAt === null || model.versions.length === 0) {
      exclude(model.problem ?? "Civitai hasn't been asked about this model yet. Refresh the list.");
      continue;
    }
    const version = pinned ?? model.versions.find((each) => usable(each, family).file);
    if (!version) {
      exclude(usable(model.versions[0], family).reason!, model.versions[0]);
      continue;
    }
    const newer = pinned ? [] : model.versions.slice(0, model.versions.indexOf(version));
    for (const each of newer) exclude(usable(each, family).reason!, each);
    const lookalike = loras.find(({ name, sha256 }) => !known.has(sha256) && plain(name) === plain(model.name));
    const notes = [
      newer.length > 0 ? `This isn't the newest version: ${newer.map(({ name }) => name).join(", ")} can't be installed.` : "",
      lookalike ? `${lookalike.path} has a similar name but different content. That doesn’t affect this installation, and the file stays as it is.` : "",
    ];
    offer(outcome.items, version, notes.filter(Boolean).join(" ") || null);
  }
  return outcome;
}

/** The one file to install for a version, or why there is none. */
export function usable(version: CivitaiVersion, family: Family): { file?: CivitaiFile; reason?: string } {
  if (version.problem) return { reason: version.problem };
  if (version.family !== family) return { reason: `It is made for ${version.baseModel || "an unknown base model"}, not ${FAMILY_LABEL[family]}.` };
  const files = version.files.filter(({ problem }) => problem === null);
  if (files.length === 0) return { reason: version.files[0].problem ?? "It has no usable file." };
  if (files.length > 1) return { reason: `It has ${files.length} adapter files, and Civitai doesn't say which one is meant. Open its page to choose.` };
  return { file: files[0] };
}

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/_(lora|loha)(?=_|$)/g, "").replace(/_v\d+$/, "").replace(/^_|_$/g, "");
