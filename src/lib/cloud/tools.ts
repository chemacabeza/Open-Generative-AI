// Shared by the browser and the server. The catalogue itself stays on the server.

export type CloudKind = "image" | "edit" | "video" | "animate" | "video-edit" | "recast" | "motion" | "lipsync" | "audio";
export type MediaType = "image" | "video" | "audio";

export type CloudValue = string | number | boolean | CloudValue[] | { [key: string]: CloudValue };
export type CloudValues = Record<string, CloudValue>;

export interface CloudField {
  key: string;
  type: "text" | "choice" | "number" | "switch" | "list";
  label: string;
  required: boolean;
  help?: string;
  options?: (string | number)[];
  default?: CloudValue;
  min?: number;
  max?: number;
  step?: number;
  /** What each entry of a list is made of. */
  items?: CloudField[];
  /** The entries are single values instead of groups. */
  plain?: boolean;
}

export interface CloudSlot {
  key: string;
  type: MediaType;
  label: string;
  max: number;
  required: boolean;
}

export interface CloudTool {
  /** The kind and the model, such as "video/kling-v3.0". */
  id: string;
  kind: CloudKind;
  name: string;
  endpoint: string;
  provider: string;
  description: string | null;
  output: MediaType;
  prompt: { shown: boolean; required: boolean };
  media: CloudSlot[];
  fields: CloudField[];
}

/** What a cloud job was asked for. Files are named by their ID in the uploads folder. */
export interface CloudRequest {
  tool: string;
  values: CloudValues;
  files: Record<string, string[]>;
}

export const KIND_LABEL: Record<CloudKind, string> = {
  image: "Text to image",
  edit: "Edit an image",
  video: "Text to video",
  animate: "Image to video",
  "video-edit": "Edit a video",
  recast: "Recast a character",
  motion: "Motion control",
  lipsync: "Lip sync",
  audio: "Music, speech and sound",
};

export const startingValues = (tool: CloudTool): CloudValues =>
  Object.fromEntries(tool.fields.flatMap(({ key, default: value, required, options }) => (value !== undefined ? [[key, value]] : required && options ? [[key, options[0]]] : [])));
