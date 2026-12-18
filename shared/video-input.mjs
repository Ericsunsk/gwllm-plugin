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

export function referenceFieldName(field) {
  return field.endsWith("[]") ? field.slice(0, -2) : field;
}

export function referenceType(field) {
  const name = referenceFieldName(field);
  if (Object.prototype.hasOwnProperty.call(REFERENCE_TYPES, name)) return REFERENCE_TYPES[name];
}

export const VIDEO_DURATION_BOUNDS = [1, 3600];
export const VIDEO_REFERENCE_FORMATS = ["preserve", "array", "scalar"];

export function videoReferenceFieldSchema(type, title) {
  const names = Object.keys(REFERENCE_TYPES).filter((field) => REFERENCE_TYPES[field] === type);
  return { type: "string", title, enum: names.flatMap((field) => [field, field + "[]"]) };
}

export const VIDEO_OUTBOUND_OPTIONS = {
  sizeMode: { type: "string", title: { en: "Upstream size", zh: "上游尺寸" }, enum: ["omit", "pixels", "resolution"] },
  sizeField: { type: "string", title: { en: "Upstream size field", zh: "上游尺寸字段" }, enum: ["size", "resolution"] },
  resolutionCase: { type: "string", title: { en: "Upstream resolution case", zh: "上游分辨率大小写" }, enum: ["preserve", "lower", "upper"] },
  submitFormat: { type: "string", title: { en: "Upstream submit format", zh: "上游提交格式" }, enum: ["auto", "json", "multipart"] },
  durationField: { type: "string", title: { en: "Upstream duration field", zh: "上游时长字段" }, enum: ["seconds", "duration"] },
};

export const VIDEO_AUDIO_FIELD_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}(\[\])?$/;

export const VIDEO_REFERENCE_OPTIONS = {
  image: {
    imageField: videoReferenceFieldSchema("image", { en: "Upstream reference image field", zh: "上游参考图字段" }),
    imageFormat: { type: "string", enum: VIDEO_REFERENCE_FORMATS, title: { en: "JSON reference image format", zh: "JSON 参考图格式" } },
  },
  video: {
    videoField: videoReferenceFieldSchema("video", { en: "Upstream reference video field", zh: "上游参考视频字段" }),
    videoFormat: { type: "string", enum: VIDEO_REFERENCE_FORMATS, title: { en: "JSON reference video format", zh: "JSON 参考视频格式" } },
  },
  audio: {
    audioField: {
      type: "string",
      title: { en: "Upstream reference audio field", zh: "上游参考音频字段" },
      pattern: VIDEO_AUDIO_FIELD_PATTERN.source,
      examples: ["audios", "reference_audios", "audio_urls"],
    },
    audioFormat: { type: "string", enum: VIDEO_REFERENCE_FORMATS, title: { en: "JSON reference audio format", zh: "JSON 参考音频格式" } },
  },
};

export function videoOutboundSchema(imageOnly) {
  const { image, video, audio } = VIDEO_REFERENCE_OPTIONS;
  return imageOnly ? { ...VIDEO_OUTBOUND_OPTIONS, ...image } : { ...VIDEO_OUTBOUND_OPTIONS, ...image, ...video, ...audio };
}

export function videoSecondsInRange(seconds, [min, max] = VIDEO_DURATION_BOUNDS) {
  return Number.isInteger(seconds) && seconds >= min && seconds <= max;
}

export function parseVideoSeconds(value) {
  const seconds = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  const [min, max] = VIDEO_DURATION_BOUNDS;
  if (!videoSecondsInRange(seconds)) throw new Error("Video duration must be an integer between " + min + " and " + max + " seconds");
  return seconds;
}

export function videoChannelConfig(models, { imageOnly = false, capabilities, resolutions }) {
  function limitsByResolution(limit, title) {
    const properties = Object.fromEntries(resolutions.map((resolution) => [resolution, { ...limit, title: resolution }]));
    return { type: "object", title, properties };
  }

  const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const [minimum, maximum] = VIDEO_DURATION_BOUNDS;
  const duration = { type: "integer", minimum, maximum };
  const outbound = videoOutboundSchema(imageOnly);
  const modelProperties = {};
  for (const model of models) {
    const { seconds, requiresImage } = capabilities(model);
    const imageCount = { ...count, minimum: requiresImage ? 1 : 0 };
    const properties = {
      ...outbound,
      minImages: { ...imageCount, title: { en: "Minimum reference images", zh: "参考图数量下限" } },
      maxImages: { ...imageCount, title: { en: "Maximum reference images", zh: "参考图数量上限" } },
      maxReferencesByResolution: limitsByResolution(imageCount, { en: "Maximum references by resolution", zh: "按分辨率设置参考素材数量上限" }),
    };
    if (!imageOnly) {
      properties.maxVideos = { ...count, title: { en: "Maximum reference videos", zh: "参考视频数量上限" } };
      properties.maxAudios = { ...count, title: { en: "Maximum reference audio files", zh: "参考音频数量上限" } };
      properties.maxReferences = { ...imageCount, title: { en: "Maximum total references", zh: "参考素材总数上限" } };
    }
    if (seconds) {
      properties.minSeconds = { ...duration, title: { en: "Minimum duration (seconds)", zh: "最短时长（秒）" } };
      properties.maxSeconds = { ...duration, title: { en: "Maximum duration (seconds)", zh: "最长时长（秒）" } };
      properties.maxSecondsByResolution = limitsByResolution(duration, { en: "Maximum duration by resolution (seconds)", zh: "按分辨率设置最长时长（秒）" });
      properties.defaultSeconds = { ...duration, title: { en: "Default duration (seconds)", zh: "默认时长（秒）" } };
      properties.allowedSeconds = {
        type: "array",
        title: { en: "Allowed durations (seconds)", zh: "允许的时长（秒）" },
        items: { ...duration, title: { en: "Duration (seconds)", zh: "时长（秒）" } },
        minItems: 1,
        maxItems: maximum,
        uniqueItems: true,
      };
    } else delete properties.durationField;
    modelProperties[model] = { type: "object", title: model, properties };
  }
  const example = { [models[0]]: { sizeMode: "pixels" } };
  const exampleJSON = JSON.stringify({ models: example });
  return {
    type: "object",
    properties: {
      defaults: { type: "object", title: { en: "Default upstream video settings", zh: "默认上游视频设置" }, properties: outbound },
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

export function videoResolutionLimit(limits, key, model, resolution, minimum, maximum) {
  if (limits === undefined) return;
  const limit = limits?.[resolution];
  if (!plainObject(limits) || (limit !== undefined && (!Number.isSafeInteger(limit) || limit < minimum || limit > maximum))) {
    throw new Error("Invalid channel " + key + " for " + model);
  }
  return limit;
}

export function videoDurationInput(config, model, profile, requested) {
  const settings = config?.models?.[model] ?? {};
  if (!profile.seconds) return { settings };
  const configuredDefault = settings.defaultSeconds;
  if (configuredDefault !== undefined && !videoSecondsInRange(configuredDefault)) throw new Error("Invalid channel defaultSeconds for " + model);
  return { settings, configuredDefault, seconds: requested ?? configuredDefault ?? profile.defaultSeconds };
}

export function videoChannelDurationLimits(config, model, profile, resolution, requested) {
  const { settings, configuredDefault, seconds } = videoDurationInput(config, model, profile, requested);
  const modelRange = profile.seconds;
  if (!modelRange) {
    for (const key of ["minSeconds", "maxSeconds", "defaultSeconds", "allowedSeconds", "maxSecondsByResolution"]) {
      if (settings[key] !== undefined) throw new Error("Invalid channel " + key + " for " + model);
    }
    return {};
  }
  const { minSeconds, maxSeconds, maxSecondsByResolution, allowedSeconds: allowed } = settings;
  for (const [key, value] of Object.entries({ minSeconds, maxSeconds })) {
    if (value !== undefined && !videoSecondsInRange(value)) throw new Error("Invalid channel " + key + " for " + model);
  }
  let listMin;
  let listMax;
  if (allowed !== undefined) {
    const [min, max] = VIDEO_DURATION_BOUNDS;
    if (!Array.isArray(allowed) || !allowed.length || allowed.length > max) {
      throw new Error("Invalid channel allowedSeconds for " + model);
    }
    const bounds = [minSeconds ?? min, maxSeconds ?? max];
    const seen = new Set();
    for (const value of allowed) {
      if (!videoSecondsInRange(value, bounds) || seen.has(value)) {
        throw new Error("Invalid channel allowedSeconds for " + model);
      }
      seen.add(value);
      listMin = Math.min(listMin ?? value, value);
      listMax = Math.max(listMax ?? value, value);
    }
  }
  const min = minSeconds ?? listMin ?? modelRange[0];
  const configuredMax = maxSeconds ?? listMax;
  const max = configuredMax ?? modelRange[1];
  const variantMax = videoResolutionLimit(maxSecondsByResolution, "maxSecondsByResolution", model, resolution, ...VIDEO_DURATION_BOUNDS);
  const effectiveMax = variantMax ?? max;
  const modelMax =
    configuredMax ??
    Object.values(maxSecondsByResolution ?? {}).reduce((upper, limit) => {
      return videoSecondsInRange(limit) ? Math.max(upper, limit) : upper;
    }, max);
  if (min > modelMax) throw new Error("Channel duration limits for " + model + " do not allow any supported duration");
  if (configuredDefault !== undefined && (configuredDefault < min || configuredDefault > modelMax || (allowed && !allowed.includes(configuredDefault)))) {
    throw new Error("Invalid channel defaultSeconds for " + model);
  }
  if (min > effectiveMax) {
    const limits = allowed ? "allowedSeconds and duration limits" : "duration limits";
    throw new Error("Channel " + limits + " for " + model + " at " + resolution + " do not allow any supported duration. Adjust seconds or duration.");
  }
  return { seconds, range: [min, effectiveMax], allowed, channelBounds: minSeconds !== undefined || maxSeconds !== undefined || variantMax !== undefined };
}

export function videoSubmitDuration(config, model, profile, { requested, resolution }, defaultDurationMessage) {
  const { seconds, range, allowed, channelBounds } = videoChannelDurationLimits(config, model, profile, resolution, requested);
  if (!range) return;
  const withinDurationRange = videoSecondsInRange(seconds, range);
  if (allowed && (!withinDurationRange || !allowed.includes(seconds))) {
    const available = allowed.filter((value) => videoSecondsInRange(value, range));
    const subject = "Channel allowedSeconds for " + model;
    if (!available.length) throw new Error(subject + " does not allow any supported duration at " + resolution + ". Adjust seconds or duration.");
    const message = available.length <= 10 ? "requires one of " + available.join(", ") : "does not include " + seconds;
    throw new Error(subject + " " + message + " seconds. Adjust seconds or duration.");
  }
  if (!withinDurationRange) {
    if (!channelBounds) throw new Error(defaultDurationMessage(range));
    const [min, max] = range;
    const duration = min === max ? min + (min === 1 ? " second" : " seconds") : min + "–" + max + " seconds";
    throw new Error("Channel requires " + duration + " for " + model + ". Adjust seconds or duration.");
  }
  return seconds;
}

export function validateVideoOutboundOption(value, key, model, definition) {
  if (value === undefined || definition?.enum?.includes(value)) return;
  if (definition?.pattern === VIDEO_AUDIO_FIELD_PATTERN.source && typeof value === "string" && VIDEO_AUDIO_FIELD_PATTERN.test(value)) return;
  throw new Error("Invalid channel " + key + " for " + model);
}

export function videoSubmitOptions(config, model, profile, input, defaultDurationMessage) {
  const { resolution, counts, automaticMultipart } = input;
  const models = config?.models;
  if (models !== undefined && !plainObject(models)) throw new Error("Invalid channel models configuration");
  const settings = models?.[model];
  if (settings !== undefined && !plainObject(settings)) throw new Error("Invalid channel configuration for " + model);
  const defaults = config?.defaults;
  if (defaults !== undefined && !plainObject(defaults)) throw new Error("Invalid channel defaults configuration");
  const options = { ...settings };
  // A saved config that no longer passes the schema can still reach the driver.
  const outbound = videoOutboundSchema(counts.video === undefined);
  if (!profile.seconds) delete outbound.durationField;
  for (const key of Object.keys(outbound)) {
    if (options[key] === undefined) options[key] = defaults?.[key];
  }
  for (const key of Object.keys(VIDEO_OUTBOUND_OPTIONS)) {
    validateVideoOutboundOption(options[key], key, model, outbound[key]);
  }
  const seconds = videoSubmitDuration(config, model, profile, input, defaultDurationMessage);
  const { submitFormat = "auto" } = options;
  const multipart = submitFormat === "multipart" || (submitFormat === "auto" && automaticMultipart);
  validateVideoReferences(options, model, profile, { counts, resolution, multipart });
  return { options, seconds, multipart };
}

export function validateVideoMinimumImages(model, minImages, imageCount) {
  if (imageCount >= minImages) return;
  const requirement = minImages === 1 ? "one reference image." : minImages + " reference images on this channel.";
  throw new Error(model + " requires at least " + requirement);
}

export function validateVideoReferences(options, model, { references, referencesByResolution, requiresImage }, { counts, resolution, multipart }) {
  const variantLimits = referencesByResolution?.[resolution];
  const defaultCounts = variantLimits ?? references;
  const imageOnly = counts.video === undefined;
  const minimumImages = requiresImage ? 1 : 0;
  const { maxReferences, minImages = minimumImages } = options;
  const validCount = (count, minimum) => Number.isSafeInteger(count) && count >= minimum;
  const validMinimum = validCount(minImages, minimumImages);
  const validTotalLimit = imageOnly || maxReferences === undefined || validCount(maxReferences, minimumImages);
  const variantMaxReferences = videoResolutionLimit(
    options.maxReferencesByResolution,
    "maxReferencesByResolution",
    model,
    resolution,
    minimumImages,
    Number.MAX_SAFE_INTEGER
  );
  const totalLimit = imageOnly ? undefined : (variantMaxReferences ?? maxReferences);
  for (const [type, limitKey, label] of [
    ["image", "maxImages", "image"],
    ["video", "maxVideos", "video"],
    ["audio", "maxAudios", "audio file"],
  ]) {
    const count = counts[type];
    for (const [key, definition] of Object.entries(VIDEO_REFERENCE_OPTIONS[type])) {
      validateVideoOutboundOption(options[key], key, model, count === undefined ? undefined : definition);
    }
    const configuredLimit = options[limitKey];
    const minimum = type === "image" ? minimumImages : 0;
    if (configuredLimit !== undefined && (count === undefined || !validCount(configuredLimit, minimum))) {
      throw new Error("Invalid channel " + limitKey + " for " + model);
    }
    const variantOverride = imageOnly && type === "image" ? variantMaxReferences : undefined;
    const override = variantOverride ?? configuredLimit;
    const limit = override ?? defaultCounts?.[type];
    if (type === "image" && validMinimum && validTotalLimit) {
      const formatLimit = !multipart && options.imageFormat === "scalar" ? 1 : Infinity;
      const effectiveMax = Math.min(limit ?? Infinity, totalLimit ?? Infinity, formatLimit);
      if (minImages > effectiveMax) {
        let source = 'JSON imageFormat "scalar"';
        if (effectiveMax === limit) {
          source = variantOverride !== undefined ? "maxReferencesByResolution" : configuredLimit === undefined ? "the model image limit" : limitKey;
        } else if (effectiveMax === totalLimit) {
          source = variantMaxReferences === undefined ? "maxReferences" : "maxReferencesByResolution";
        }
        throw new Error(`Invalid channel configuration for ${model} at ${resolution}: minImages ${minImages} exceeds ${source} (${effectiveMax}).`);
      }
    }
    if (limit === undefined || count <= limit) continue;
    if (override !== undefined) {
      throw new Error("The reference " + label + " limit for " + model + " on this channel is " + limit + ".");
    }
    const media = "reference " + label + "s";
    if (limit === 0) throw new Error(model + " does not support " + media + ".");
    const variant = variantLimits ? " at " + resolution : "";
    throw new Error(model + " supports at most " + limit + " " + media + variant + ".");
  }
  if (!validMinimum) throw new Error("Invalid channel minImages for " + model);
  validateVideoMinimumImages(model, minImages, counts.image);
  if (!validTotalLimit) throw new Error("Invalid channel maxReferences for " + model);
  if (totalLimit !== undefined && counts.image + counts.video + counts.audio > totalLimit) {
    throw new Error("The total reference limit for " + model + " on this channel is " + totalLimit + ".");
  }
}

export function videoSubmitReferences(value, format, field) {
  if (format === "array") return Array.isArray(value) ? value : [value];
  if (format !== "scalar" || !Array.isArray(value)) return value;
  if (value.length !== 1) throw new Error(field + " must contain a single reference on this channel.");
  return value[0];
}

export function videoSubmitSize({ sizeMode, resolutionCase }, resolution, dimensions, defaultSize) {
  if (sizeMode === "omit") return undefined;
  if (sizeMode === "pixels") return dimensions;
  const size = sizeMode === "resolution" ? resolution : defaultSize;
  if (size?.toLowerCase() === resolution) {
    if (resolutionCase === "lower") return resolution;
    if (resolutionCase === "upper") return resolution.toUpperCase();
  }
  return size;
}

export function validateNoVideoFileReferences(value) {
  const pending = [value];
  while (pending.length) {
    const entry = pending.pop();
    if (!entry || typeof entry !== "object") continue;
    if (Object.prototype.hasOwnProperty.call(entry, "__fileRef")) throw new Error("__fileRef is reserved for uploaded files");
    for (const child of Object.values(entry)) pending.push(child);
  }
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
