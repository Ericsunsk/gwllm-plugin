export function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}

export const REFERENCE_TYPES = {
  input_reference: "image",
  image: "image",
  images: "image",
  reference_images: "image",
  videos: "video",
  reference_videos: "video",
  audios: "audio",
  reference_audios: "audio",
};

export function referenceType(field) {
  const name = field.endsWith("[]") ? field.slice(0, -2) : field;
  if (Object.prototype.hasOwnProperty.call(REFERENCE_TYPES, name)) return REFERENCE_TYPES[name];
}

export const VIDEO_DURATION_FIELDS = ["seconds", "duration"];

export function videoChannelConfig(models, { imageOnly = false, capabilities }) {
  function referenceField(type, title) {
    const names = Object.keys(REFERENCE_TYPES).filter((field) => REFERENCE_TYPES[field] === type);
    return { type: "string", title, enum: names.flatMap((field) => [field, field + "[]"]) };
  }

  const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const duration = { ...count, minimum: 1 };
  const sizeMode = { type: "string", title: { en: "Upstream size", zh: "上游尺寸" }, enum: ["omit", "pixels", "resolution"] };
  const imageField = referenceField("image", { en: "Upstream reference image field", zh: "上游参考图字段" });
  const otherMedia = {
    videoField: referenceField("video", { en: "Upstream reference video field", zh: "上游参考视频字段" }),
    audioField: referenceField("audio", { en: "Upstream reference audio field", zh: "上游参考音频字段" }),
    maxVideos: { ...count, title: { en: "Maximum reference videos", zh: "参考视频数量上限" } },
    maxAudios: { ...count, title: { en: "Maximum reference audio files", zh: "参考音频数量上限" } },
  };
  const modelProperties = {};
  for (const model of models) {
    const { seconds, requiresImage } = capabilities(model);
    const properties = {
      sizeMode,
      imageField,
      maxImages: { ...count, title: { en: "Maximum reference images", zh: "参考图数量上限" }, minimum: requiresImage ? 1 : 0 },
      ...(!imageOnly ? otherMedia : {}),
    };
    if (seconds) {
      const [min, max] = seconds;
      properties.durationField = { type: "string", title: { en: "Upstream duration field", zh: "上游时长字段" }, enum: VIDEO_DURATION_FIELDS };
      properties.minSeconds = { ...duration, title: { en: "Minimum duration (seconds)", zh: "最短时长（秒）" }, maximum: max };
      properties.maxSeconds = { ...duration, title: { en: "Maximum duration (seconds)", zh: "最长时长（秒）" }, minimum: min };
    }
    modelProperties[model] = { type: "object", title: model, properties };
  }
  const example = { [models[0]]: { sizeMode: "pixels" } };
  const exampleJSON = JSON.stringify({ models: example });
  return {
    type: "object",
    properties: {
      models: {
        type: "object",
        title: { en: "Upstream video settings", zh: "上游视频设置" },
        description: {
          en: `Use public model IDs under models, for example ${exampleJSON}`,
          zh: `在 models 下按公开模型 ID 设置参数，例如 ${exampleJSON}`,
        },
        examples: [example],
        properties: modelProperties,
      },
    },
  };
}

export function videoChannelOptions(config, model, durationRange, { seconds, counts }) {
  const options = config?.models?.[model];
  if (!options) return {};
  // A saved config that no longer passes the schema can still reach the driver.
  if (options.durationField !== undefined && (!durationRange || !VIDEO_DURATION_FIELDS.includes(options.durationField))) {
    throw new Error("Invalid channel durationField for " + model);
  }
  if (durationRange && (options.minSeconds !== undefined || options.maxSeconds !== undefined)) {
    const [modelMin, modelMax] = durationRange;
    const min = Math.max(modelMin, options.minSeconds ?? modelMin);
    const max = Math.min(modelMax, options.maxSeconds ?? modelMax);
    if (min > max) throw new Error("Channel duration limits for " + model + " do not allow any supported duration");
    if (seconds < min || seconds > max) {
      const allowed = min === max ? min + (min === 1 ? " second" : " seconds") : min + "–" + max + " seconds";
      throw new Error("Channel requires " + allowed + " for " + model + ". Adjust seconds or duration.");
    }
  }
  for (const [type, limitKey, label] of [
    ["image", "maxImages", "image"],
    ["video", "maxVideos", "video"],
    ["audio", "maxAudios", "audio file"],
  ]) {
    const fieldKey = type + "Field";
    const field = options[fieldKey];
    const count = counts[type];
    if (field !== undefined && (count === undefined || typeof field !== "string" || referenceType(field) !== type)) {
      throw new Error("Invalid channel " + fieldKey + " for " + model);
    }
    const limit = options[limitKey];
    if (limit !== undefined && count > limit) {
      throw new Error("The reference " + label + " limit for " + model + " on this channel is " + limit + ".");
    }
  }
  return options;
}

export function videoSubmitSize(mode, resolution, dimensions, defaultSize) {
  if (mode === "omit") return undefined;
  if (mode === "pixels") return dimensions;
  if (mode === "resolution") return resolution;
  return defaultSize;
}

export function validateResponsesInput(req) {
  if (req.input !== undefined && typeof req.input !== "string" && !Array.isArray(req.input)) throw new Error("input must be a string or array");
  for (const field of ["images", "images[]"]) {
    const value = req[field];
    if (value === undefined || Array.isArray(value) || (typeof value === "string" && !value.trim())) continue;
    throw new Error(field + " must be an array");
  }
}

export function validateReferenceMediaType(field, mimeType) {
  if (typeof mimeType !== "string") return;
  const declaredType = /^(image|video|audio)\//i.exec(mimeType.trim())?.[1]?.toLowerCase();
  const expectedType = referenceType(field);
  if (declaredType && declaredType !== expectedType) {
    throw new Error(field + " requires " + expectedType + " references, but received " + declaredType + " media.");
  }
}

export function validateReferenceURLType(field, url) {
  if (typeof url !== "string") return;
  const slash = url.indexOf("/");
  if (slash === -1) return;
  // Only the scheme and MIME category matter. URL parsing removes ASCII tabs and newlines.
  const prefix = url
    .slice(0, slash + 1)
    .trim()
    .replace(/[\t\r\n]/g, "");
  if (/^data:/i.test(prefix)) validateReferenceMediaType(field, prefix.slice(5));
}

export function responsesContent(input) {
  const texts = [];
  const images = [];
  let hasInvalidImage = false;
  const items = typeof input === "string" ? [input] : Array.isArray(input) ? input : [];
  for (const item of items) {
    if (typeof item === "string") {
      texts.push(item);
      continue;
    }
    if (!plainObject(item)) continue;
    const content = item.content === undefined ? [item] : Array.isArray(item.content) ? item.content : [item.content];
    for (const part of content) {
      if (typeof part === "string") texts.push(part);
      else if (part && ["input_text", "text"].includes(part.type) && typeof part.text === "string") texts.push(part.text);
      else if (part && ["input_image", "image_url"].includes(part.type)) {
        const image = part.image_url;
        const value = typeof image === "string" ? image : image?.url;
        const url = typeof value === "string" ? value.trim() : "";
        if (url) images.push(url);
        else hasInvalidImage = true;
      }
    }
  }
  return { prompt: texts.filter((value) => value.trim()).join("\n"), images, hasInvalidImage };
}

export function multipartMetadata(value) {
  try {
    return JSON.parse(value);
  } catch (e) {
    throw new Error("metadata must be a JSON object string", { cause: e });
  }
}
