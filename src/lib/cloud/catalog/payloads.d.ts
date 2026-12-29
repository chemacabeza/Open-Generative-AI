import type { CloudTool, CloudValues } from "../tools";

export const tools: readonly CloudTool[];
export const findTool: (id: string) => CloudTool | undefined;
export const buildRequest: (id: string, prompt: string, values: CloudValues, media: Record<string, string | string[]>) => { endpoint: string; payload: Record<string, unknown> };
