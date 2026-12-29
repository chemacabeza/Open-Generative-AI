/** The studios, each fetched when it is opened. */
export const STUDIO_LOADERS = {
  layers: () => import("./studio/components/LayersStudio"),
  cinema: () => import("./studio/components/CinemaStudio"),
  marketing: () => import("./studio/components/MarketingStudio"),
  "ai-influencer": () => import("./studio/components/AiInfluencerStudio"),
  clipping: () => import("./studio/components/ClippingStudio"),
  "vibe-motion": () => import("./studio/components/VibeMotionStudio"),
  "design-agent": () => import("./studio/components/DesignAgentStudio"),
  agents: () => import("./studio/components/AgentStudio"),
  workflows: () => import("./studio/components/WorkflowStudio"),
  apps: () => import("./studio/components/AppsStudio"),
  "mcp-cli": () => import("./studio/components/McpCliStudio"),
};

/** The pages of one agent. */
export const AGENT_LOADERS = {
  chat: () => import("./agents/AiAgent"),
  create: () => import("./agents/CreatePage"),
  edit: () => import("./agents/EditPage"),
  profile: () => import("./agents/AgentProfile"),
};
