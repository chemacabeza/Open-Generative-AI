/*
 * Turns the catalogue of Open Generative AI into one list of tools, and a filled
 * in form into the request that MuAPI expects. The payload rules come from its
 * packages/studio/src/muapi.js (MIT, see LICENSE here), without its browser
 * networking: Open Generative AI's server sends the requests.
 */
import { audioModels, i2iModels, i2vModels, lipsyncModels, motionControlModels, recastModels, t2iModels, t2vModels, v2vModels } from "./models.js";
import { getModelMediaCapabilities, mapReferenceParams } from "./modelCapabilities.js";
import { buildSupplementalInputPayload, getSupplementalModelInputs } from "./modelParameters.js";
import { buildImageSizePayload, getAspectRatioOptions, I2I_DIMENSION_RATIOS, T2I_DIMENSION_RATIOS } from "./imageSizing.js";
import { buildImageInputPayload, getAuxiliaryImageInputs, getImageInputContract, normalizePrimaryImageUrls } from "./imageInputContracts.js";
import { buildVideoToolPayload, getVideoToolOptionDefinitions, getVideoToolPresentation, serializeVideoToolOptions } from "./videoToolCapabilities.js";
import { getGroupedVideoConfiguration } from "./groupedVideoModels.js";

const LISTS = { image: t2iModels, edit: i2iModels, video: t2vModels, animate: i2vModels, "video-edit": v2vModels, recast: recastModels, motion: motionControlModels, lipsync: lipsyncModels, audio: audioModels };
const OUTPUT = { image: "image", edit: "image", audio: "audio" };
const COMMON = ["name", "aspect_ratio", "resolution", "quality", "duration", "mode"];
const NUMBERS = ["int", "integer", "number", "float"];

/** Continuing an earlier video needs its MuAPI request, and one model wants another service's key. Neither fits a plain form. */
const unsupported = (model) => Boolean(model.requiresRequestId || model.inputs?.request_id || model.inputs?.api_key || model.inputs?.task_id);

const title = (key) => key.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase());

function field(key, schema, required) {
  const type = schema.enum ? "choice" : schema.type === "boolean" ? "switch" : NUMBERS.includes(schema.type) ? "number" : schema.type === "array" ? "list" : "text";
  const help = schema.description && schema.description.length < 260 ? schema.description : undefined;
  return {
    key, type, label: schema.title || title(key), required,
    ...(help && { help }),
    ...(schema.enum && { options: schema.enum }),
    ...(schema.default !== undefined && schema.default !== null && { default: schema.default }),
    ...(type === "number" && { min: schema.minValue ?? schema.minimum, max: schema.maxValue ?? schema.maximum, step: schema.step ?? (["int", "integer"].includes(schema.type) ? 1 : undefined) }),
    ...(type === "list" && {
      max: schema.maxItems ?? schema.max_items,
      items: schema.items?.type === "object" ? Object.entries(schema.items.properties ?? {}).map(([name, each]) => field(name, each, (schema.items.required ?? []).includes(name))) : [field("value", schema.items ?? { type: "string" }, true)],
      plain: schema.items?.type !== "object",
    }),
  };
}

function mediaOf(kind, model) {
  if (kind === "audio") {
    // Audio models name their files in the schema only.
    return Object.entries(model.inputs).filter(([key]) => /^(audio_url|audios_list|make_input|image_url|video_url)$/.test(key)).filter(([key]) => key !== "make_input")
      .map(([key, schema]) => ({ key, type: key.startsWith("image") ? "image" : key.startsWith("video") ? "video" : "audio", label: schema.title || title(key), max: schema.type === "array" ? (schema.maxItems ?? 1) : 1, required: (model.required ?? []).includes(key) }));
  }
  if (kind === "motion") return [
    { key: "video_url", type: "video", label: "Video with the motion", max: 1, required: true },
    { key: "images_list", type: "image", label: "Reference images", max: model.maxImages, required: true },
  ];
  if (kind === "lipsync") return [
    model.category === "video" ? { key: "video_url", type: "video", label: "Video", max: 1, required: true } : { key: "image_url", type: "image", label: "Portrait", max: 1, required: true },
    { key: "audio_url", type: "audio", label: "Speech", max: 1, required: true },
  ];
  if (kind === "recast") return [
    { key: model.videoField, type: "video", label: "Video with the motion", max: 1, required: true },
    { key: model.imageField, type: "image", label: "Character", max: 1, required: true },
  ];
  const slots = [];
  const { image, video, audio } = getModelMediaCapabilities(model);
  const required = model.required ?? [];
  if (kind === "edit") {
    slots.push({ key: model.imageField ?? image.field ?? "image_url", type: "image", label: getImageInputContract(model, "i2i").primaryImageLabel, max: model.maxImages ?? 1, required: !model.imageOptional });
    for (const each of getAuxiliaryImageInputs(model, "i2i")) slots.push({ key: each.field, type: "image", label: each.label, max: 1, required: each.required });
    return slots;
  }
  if (image.field) {
    const must = kind === "image" ? getImageInputContract(model, "t2i").primaryImageRequired : kind === "animate" ? !model.imageOptional : required.includes(image.field);
    slots.push({ key: image.field, type: "image", label: kind === "animate" ? "First image" : "Reference image", max: image.isArray ? image.maxItems : 1, required: must });
    if (image.lastField && image.lastField !== image.field) slots.push({ key: image.lastField, type: "image", label: "Last image", max: 1, required: Boolean(model.endImageRequired) });
  }
  if (video.field) slots.push({ key: video.field, type: "video", label: kind === "video-edit" ? "Video" : "Reference video", max: video.isArray ? video.maxItems : 1, required: kind === "video-edit" || required.includes(video.field) });
  else if (kind === "video-edit") slots.push({ key: "video_url", type: "video", label: "Video", max: 1, required: true });
  if (audio.field) slots.push({ key: audio.field, type: "audio", label: "Reference sound", max: audio.isArray ? audio.maxItems : 1, required: required.includes(audio.field) });
  return slots.map((slot) => ({ ...slot, max: slot.max || 1 }));
}

function promptOf(kind, model) {
  if (kind === "motion") return { shown: true, required: false };
  if (kind === "audio") return { shown: Boolean(model.inputs.prompt), required: Boolean(model.promptRequired || model.required?.includes("prompt")) };
  if (kind === "image" || kind === "edit") {
    const contract = getImageInputContract(model, kind === "image" ? "t2i" : "i2i");
    return { shown: kind === "image" || model.hasPrompt !== false || contract.promptRequired, required: contract.promptRequired || Boolean(model.required?.includes("prompt")) };
  }
  if (kind === "video-edit") {
    const { showPrompt, promptRequired } = getVideoToolPresentation(model);
    return { shown: showPrompt, required: promptRequired };
  }
  const shown = kind === "video" || model.hasPrompt === true;
  return { shown, required: shown && Boolean(model.promptRequired || model.required?.includes("prompt") || (kind === "video" && !getModelMediaCapabilities(model).image.field)) };
}

function fieldsOf(kind, model) {
  const required = model.required ?? [];
  if (kind === "motion") return [
    field("mode", { title: "What to do", enum: ["motion_transfer", "objects_swap"], default: "motion_transfer" }, true),
    field("aspect_ratio", { title: "Aspect ratio", enum: model.aspectRatios, default: model.defaultAspectRatio }, true),
    field("duration", { title: "Duration", description: "In seconds.", type: "int", minValue: model.minDuration, maxValue: model.maxDuration, default: model.defaultDuration }, true),
    field("generate_audio", { title: "Make sound", type: "boolean", default: false }, false),
    ...(model.supportsQuality ? [field("quality", { title: "Quality", enum: ["high", "basic"], default: "high" }, true)] : []),
    ...(model.supportsBitrate ? [field("high_bitrate", { title: "High bitrate", type: "boolean", default: false }, false)] : []),
  ];
  const inputs = model.inputs ?? {};
  const media = new Set(mediaOf(kind, model).map(({ key }) => key));
  const fields = [];
  if (kind === "audio") {
    for (const [key, schema] of Object.entries(inputs)) if (key !== "prompt" && key !== "make_input" && !media.has(key)) fields.push(field(key, schema, required.includes(key)));
    return fields;
  }
  const promptKeys = new Set(["prompt", ...(kind === "edit" ? [getImageInputContract(model, "i2i").promptField] : [])]);
  for (const key of COMMON) {
    if (key === "aspect_ratio" && (kind === "image" || kind === "edit")) {
      const ratios = getAspectRatioOptions(model, kind === "image" ? T2I_DIMENSION_RATIOS : I2I_DIMENSION_RATIOS);
      if (ratios.length > 0) fields.push(field(key, { title: "Aspect ratio", enum: ratios, default: inputs.aspect_ratio?.default ?? ratios[0] }, false));
    } else if (inputs[key] && !(key === "name" && kind === "image")) fields.push(field(key, inputs[key], required.includes(key)));
  }
  const sized = kind === "image" || kind === "edit" ? new Set(["width", "height"]) : new Set();
  const options = kind === "video-edit" || kind === "video" ? getVideoToolOptionDefinitions(model).map(({ key, ...schema }) => ({ key, schema })) : [];
  for (const { key, schema } of [...getSupplementalModelInputs(model), ...options]) {
    if (media.has(key) || promptKeys.has(key) || sized.has(key) || schema.field || fields.some((each) => each.key === key)) continue;
    if (/_url$|_urls$|^(audio|character)_ids$/.test(key)) continue; // links and IDs that only make sense on MuAPI's own site
    fields.push(field(key, schema, required.includes(key)));
  }
  return fields;
}

export const tools = Object.entries(LISTS).flatMap(([kind, models]) => {
  const seen = new Set();
  return models.filter((model) => !unsupported(model) && !seen.has(model.id) && seen.add(model.id)).map((model) => ({
    id: `${kind}/${model.id}`, kind, name: model.name, endpoint: model.endpoint || model.id,
    provider: model.provider_name || title(model.family ?? "muapi"),
    description: model.description ?? null,
    output: OUTPUT[kind] ?? "video",
    prompt: promptOf(kind, model), media: mediaOf(kind, model), fields: fieldsOf(kind, model),
  }));
});

const byId = new Map(tools.map((tool) => [tool.id, tool]));
export const findTool = (id) => byId.get(id);
const source = (tool) => LISTS[tool.kind].find((model) => `${tool.kind}/${model.id}` === tool.id);

const withArrays = (model, payload) => {
  for (const name of model.required ?? []) if (payload[name] === undefined && model.inputs?.[name]?.type === "array") payload[name] = [];
  return payload;
};
const pick = (params, names) => Object.fromEntries(names.filter((name) => params[name] !== undefined && params[name] !== "").map((name) => [name, params[name]]));

/** `values` are the form's fields, `media` the uploaded files' addresses by slot. */
export function buildRequest(id, prompt, values, media) {
  const tool = findTool(id);
  const model = source(tool);
  const params = { ...values, ...media, ...(prompt && { prompt }) };
  return { endpoint: tool.kind === "motion" ? model.id : tool.endpoint, payload: JSON.parse(JSON.stringify(payloadFor(tool, model, params))) };
}

function payloadFor({ kind, media: slots }, model, params) {
  const primary = slots[0] && params[slots[0].key];
  switch (kind) {
    case "image": {
      const images = [params.images_list, params.image_url].flat().filter(Boolean);
      const list = getModelMediaCapabilities(model).image.isArray;
      return {
        ...buildSupplementalInputPayload(model, params), prompt: params.prompt, ...buildImageSizePayload(model, params.aspect_ratio), ...pick(params, ["resolution", "quality"]),
        ...(images.length === 0 ? {} : list ? { images_list: images } : { image_url: images[0], strength: params.strength || 0.6 }),
      };
    }
    case "edit": {
      const images = normalizePrimaryImageUrls([primary].flat(), null);
      const key = model.imageField || "image_url";
      return {
        ...mapReferenceParams(model, params), ...buildSupplementalInputPayload(model, params), ...buildImageInputPayload(model, "i2i", params),
        ...(images.length > 0 && { [key]: key === "images_list" ? images : images[0] }),
        ...buildImageSizePayload(model, params.aspect_ratio), ...pick(params, ["resolution", "quality"]), ...(model.inputs?.name && { name: params.name || model.inputs.name.default }),
      };
    }
    case "video":
    case "animate":
      return withArrays(model, {
        ...mapReferenceParams(model, params), ...buildSupplementalInputPayload(model, params), ...pick(params, ["prompt", "aspect_ratio", "duration", "resolution", "generate_audio", "quality", "mode"]),
        ...(kind === "video" ? serializeVideoToolOptions(model, params) : model.inputs?.name && { name: params.name || model.inputs.name.default }),
      });
    case "video-edit":
      return withArrays(model, {
        ...buildSupplementalInputPayload(model, params), ...buildVideoToolPayload(model, { ...params, video_url: [primaryVideo(slots, params)].flat()[0], options: params }), ...mapReferenceParams(model, params),
        ...(model.hasPrompt && pick(params, ["prompt"])),
        ...(getGroupedVideoConfiguration(model.id) && pick(params, ["duration", "aspect_ratio", "resolution", "quality"].filter((name) => model.inputs?.[name]))),
      });
    case "recast":
      return { ...pick(params, [model.videoField, model.imageField, "aspect_ratio", "character_orientation"]), ...(model.hasPrompt && pick(params, ["prompt"])) };
    case "motion": {
      const rule = params.mode === "objects_swap"
        ? "Keep the rest of the scene as filmed, swap the characters, products, or clothes with the reference images."
        : "Extract motion from the reference video and rebuild the scene with the new characters and assets, preserving the original motion, choreography, and camera movements.";
      return {
        video_url: params.video_url, images_list: [params.images_list].flat().filter(Boolean).slice(0, model.maxImages), aspect_ratio: params.aspect_ratio || "16:9",
        duration: Math.min(model.maxDuration, Math.max(model.minDuration, Number(params.duration) || 5)), generate_audio: Boolean(params.generate_audio), prompt: params.prompt ? `${rule} ${params.prompt}` : rule,
        ...(model.id === "seedance-2-motion-control" ? { quality: params.quality === "basic" ? "basic" : "high" } : { high_bitrate: Boolean(params.high_bitrate) }),
      };
    }
    case "lipsync":
      return { ...pick(params, ["audio_url", "image_url", "video_url", "resolution"]), ...(model.hasPrompt && { prompt: params.prompt || "" }) };
    default:
      return pick(params, ["prompt", ...Object.keys(model.inputs)]);
  }
}

const primaryVideo = (slots, params) => params[slots.find(({ type }) => type === "video")?.key];
