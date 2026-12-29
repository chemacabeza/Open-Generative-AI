import type { ComponentType } from "react";
import type { StudioId } from "@/lib/studios";

type Loader = () => Promise<{ default: ComponentType<Record<string, unknown>> }>;
export const STUDIO_LOADERS: Record<StudioId, Loader>;
export const AGENT_LOADERS: Record<"chat" | "create" | "edit" | "profile", Loader>;
