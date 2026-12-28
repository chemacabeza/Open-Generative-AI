import type { CloudKind } from "./cloud/tools";
import type { JobInput, JobView } from "./jobs";
import type { Tab } from "@/components/library/ModelLibrary";

export type Section = "dashboard" | "women" | "mixer" | "image" | "editing" | "video" | "audio" | "training" | "photos" | "queue" | "history";
export type Making = "image" | "editing" | "video" | "audio";

export const SECTION_LABEL: Record<Section, string> = {
  dashboard: "Dashboard",
  women: "Women Studio",
  mixer: "LoRA Mixer",
  image: "Image Generation",
  editing: "Image Editing",
  video: "Video Generation",
  audio: "Audio Generation",
  training: "LoRA Training Studio",
  photos: "Google Photos",
  queue: "Generation Queue",
  history: "History",
};

/** The Model Library's tabs, as places of their own in the sidebar. */
export const LIBRARY_LABEL: Record<Tab, string> = { installed: "Local Models", hub: "Hugging Face", civitai: "Civitai", loras: "LoRA Manager", downloads: "Downloads" };

export const KINDS: Record<Making, CloudKind[]> = {
  image: ["image"],
  editing: ["edit"],
  video: ["video", "animate", "video-edit", "recast", "motion", "lipsync"],
  audio: ["audio"],
};

/** Where a job was made, and so where it can be made again. */
export function sectionOf({ cloud, settings }: Pick<JobInput, "cloud" | "settings">): Making {
  if (settings?.edit) return "editing";
  if (!cloud) return "image";
  const kind = cloud.tool.split("/")[0] as CloudKind;
  return (Object.keys(KINDS) as Making[]).find((section) => KINDS[section].includes(kind)) ?? "image";
}

export const madeIn = (section: Making) => (job: JobView) => sectionOf(job) === section;
export const isMaking = (section: Section): section is Making => section in KINDS;
