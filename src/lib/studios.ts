import type { Section } from "./sections";

/** The studios that came from the first version of this app. Each is a client of a service hosted by MuAPI. */
export const STUDIOS = {
  layers: { label: "Layers Studio", about: "Take a picture apart into layers, then edit, upscale or extend them.", from: "layers" },
  cinema: { label: "Cinema Studio", about: "Film stills, set up by camera, lens and light.", from: "cinema" },
  marketing: { label: "Marketing Studio", about: "Product adverts as short videos.", from: "marketing" },
  "ai-influencer": { label: "AI Influencer Studio", about: "Invent a person from features you choose.", from: "aiInfluencer" },
  clipping: { label: "AI Clipping", about: "Cut a long video into short clips.", from: "clipping" },
  "vibe-motion": { label: "Vibe Motion", about: "Animated graphics from a description.", from: "vibeMotion" },
  "design-agent": { label: "Design Agent", about: "Design by talking, on an endless canvas.", from: "designAgent" },
  agents: { label: "Agents", about: "Chat with assistants, or build your own.", from: "agent" },
  workflows: { label: "Workflows", about: "Connect models into a chain of steps.", from: "workflow" },
  apps: { label: "Explore Apps", about: "Ready-made apps that use these models.", from: "apps" },
  "mcp-cli": { label: "MCP and CLI", about: "How to use MuAPI from other programs.", from: "mcpCli" },
} as const;

export type StudioId = keyof typeof STUDIOS;
export const STUDIO_IDS = Object.keys(STUDIOS) as StudioId[];
export const isStudio = (value: unknown): value is StudioId => typeof value === "string" && Object.hasOwn(STUDIOS, value);
export const studioPath = (id: StudioId) => (id === "agents" ? "/agents" : `/studio/${id}`);

/** Old tabs whose work the main sections do now, with the same models. */
export const MOVED: Record<string, Section> = { image: "image", video: "video", audio: "audio", lipsync: "video", "body-swap": "video", "motion-control": "video" };

/** What a page of a studio gives as its key. It only says which studio asks: the real key never leaves the server. */
export const askerOf = (id: StudioId) => `studio:${id}`;
export const studioOf = (asker: string | null) => {
  const id = /^studio:([a-z-]+)$/.exec(asker ?? "")?.[1];
  return isStudio(id) ? id : null;
};

export const LANGUAGES = { en: "English", zh: "中文", ar: "العربية" } as const;
export type Language = keyof typeof LANGUAGES;
export const LANGUAGE_COOKIE = "oga-language";
export const languageOf = (value: string | undefined): Language => (value && Object.hasOwn(LANGUAGES, value) ? (value as Language) : "en");
