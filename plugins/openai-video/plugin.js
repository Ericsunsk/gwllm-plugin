// Adapted from QuantumNous / new-api's Sora plugin under AGPL-3.0-or-later.
// This independently maintained plugin defines its own model and request contract.

// BEGIN shared video definitions (npm run sync:catalog)

const DEFAULT_720P = Object.freeze({ defaultResolution: "720p" });
const DEFAULT_1080P = Object.freeze({ defaultResolution: "1080p" });
const MUSE = Object.freeze({ defaultResolution: "720p", omitUpstreamSize: true });
const VIDEO_MODELS = Object.freeze({
  "minimax-h3": Object.freeze({ defaultResolution: "768p" }),
  "seedance-2.0": DEFAULT_720P,
  "seedance-2.0-fast": DEFAULT_720P,
  "seedance-2.0-mini": DEFAULT_720P,
  "seedance-2.5": DEFAULT_720P,
  "seedance-2.6": DEFAULT_720P,
  "seedance-2.6-flash": DEFAULT_720P,
  "veo-3.1": DEFAULT_720P,
  "wan-3.0": DEFAULT_720P,
  "happywan": DEFAULT_720P,
  "happywan-prime": DEFAULT_720P,
  "muse-video": MUSE,
  "muse-video-2.0": MUSE,
  "kling-4.0": DEFAULT_1080P,
  "kling-4.0-flash": DEFAULT_720P,
  "kling-4.5-preview": DEFAULT_1080P,
});
const MODEL_NAMES = Object.freeze(Object.keys(VIDEO_MODELS));

function canonicalModel(name) {
  if (typeof name !== "string") return undefined;
  const normalized = name.trim().toLowerCase();
  return MODEL_NAMES.find((model) => model.toLowerCase() === normalized);
}

function resolveUpstreamModel(upstreamModel, publicModel) {
  if (upstreamModel === undefined) return publicModel;
  if (typeof upstreamModel !== "string") throw new Error("upstreamModel must be a string");
  return upstreamModel.trim() || publicModel;
}

const SECONDS_FIELD = { type: "number", unit: "second", description: { en: "Video generation unit price", zh: "视频生成单价" } };

const RESOLUTION_DIMENSIONS = {
  "480p": "854x480",
  "720p": "1280x720",
  "768p": "1280x768",
  "1080p": "1920x1080",
  "1440p": "2560x1440",
  "4k": "3840x2160",
};
const RESOLUTIONS = Object.keys(RESOLUTION_DIMENSIONS);
const RESOLUTION_SHORT_SIDES = Object.fromEntries(
  Object.entries(RESOLUTION_DIMENSIONS).map(([resolution, dimensions]) => [resolution, Math.min(...dimensions.split("x").map(Number))])
);
const MAX_VIDEO_PIXEL_SIDE = Math.max(...Object.values(RESOLUTION_DIMENSIONS).flatMap((dimensions) => dimensions.split("x").map(Number)));
const RESOLUTION_FIELD = {
  enum: RESOLUTIONS,
  modelVariant: true,
  enumLabels: Object.fromEntries(RESOLUTIONS.map((resolution) => [resolution, { en: resolution.toUpperCase(), zh: resolution.toUpperCase() }])),
  description: { en: "Output video resolution", zh: "输出视频分辨率" },
};

function parseVideoSize(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  for (const [resolution, dimensions] of Object.entries(RESOLUTION_DIMENSIONS)) {
    if (normalized === resolution) return { resolution };
    if (normalized === dimensions || normalized === dimensions.split("x").reverse().join("x")) return { resolution, dimensions: normalized };
  }
  return null;
}

const VIDEO_RESOLUTION_CATALOG = {
  dimensions: RESOLUTION_DIMENSIONS,
  synthesizePixels(resolution, ratioWidth, ratioHeight) {
    const scale = RESOLUTION_SHORT_SIDES[resolution] / Math.min(ratioWidth, ratioHeight);
    const width = ratioWidth * scale;
    const height = ratioHeight * scale;
    if (Number.isInteger(scale) && Math.max(width, height) <= MAX_VIDEO_PIXEL_SIDE) return `${width}x${height}`;
  },
};

function videoResolutionFromReportedPixels(value) {
  if (!/^[1-9][0-9]*x[1-9][0-9]*$/.test(value)) return;
  const [width, height] = value.split("x").map(Number);
  if (Math.max(width, height) > MAX_VIDEO_PIXEL_SIDE) return;
  const shortSide = Math.min(width, height);
  return RESOLUTIONS.find((resolution) => RESOLUTION_SHORT_SIDES[resolution] === shortSide);
}

function completedVideoResolution(sources) {
  const normalize = (value) => (typeof value === "string" ? value.replace(/\s+/g, "").toLowerCase() : "");
  const reportedResolutions = sources.map((source) => normalize(source.resolution));
  const explicit = reportedResolutions.find((value) => RESOLUTIONS.includes(value));
  if (explicit) return explicit;
  for (const value of [...reportedResolutions, ...sources.map((source) => normalize(source.size))]) {
    const resolution = RESOLUTIONS.includes(value) ? value : videoResolutionFromReportedPixels(value);
    if (resolution) return resolution;
  }
  for (const { width, height } of sources) {
    if ((typeof width !== "number" && typeof width !== "string") || (typeof height !== "number" && typeof height !== "string")) continue;
    const resolution = videoResolutionFromReportedPixels(`${String(width).trim()}x${String(height).trim()}`);
    if (resolution) return resolution;
  }
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}

const REFERENCE_TYPES = {
  input_reference: "image",
  image: "image",
  images: "image",
  reference_images: "image",
  videos: "video",
  reference_videos: "video",
  audios: "audio",
  reference_audios: "audio",
};

function referenceFieldName(field) {
  return field.endsWith("[]") ? field.slice(0, -2) : field;
}

function referenceType(field) {
  const name = referenceFieldName(field);
  if (Object.prototype.hasOwnProperty.call(REFERENCE_TYPES, name)) return REFERENCE_TYPES[name];
}

const VIDEO_DURATION_BOUNDS = [1, 3600];
const VIDEO_REFERENCE_FORMATS = ["preserve", "array", "scalar", "urlObjects"];
const VIDEO_ASPECT_RATIO_FIELDS = ["aspect_ratio", "ratio"];
const VIDEO_ASPECT_RATIO_PATTERN = /^(auto|[1-9][0-9]*:[1-9][0-9]*)$/;

function videoReferenceFieldSchema(type, title) {
  const names = Object.keys(REFERENCE_TYPES).filter((field) => REFERENCE_TYPES[field] === type);
  return { type: "string", title, enum: names.flatMap((field) => [field, field + "[]"]) };
}

const VIDEO_OUTBOUND_OPTIONS = {
  sizeMode: { type: "string", title: { en: "Upstream size", zh: "上游尺寸" }, enum: ["omit", "pixels", "resolution"] },
  sizeField: { type: "string", title: { en: "Upstream size field", zh: "上游尺寸字段" }, enum: ["size", "resolution"] },
  resolutionCase: { type: "string", title: { en: "Upstream resolution case", zh: "上游分辨率大小写" }, enum: ["preserve", "lower", "upper"] },
  submitFormat: { type: "string", title: { en: "Upstream submit format", zh: "上游提交格式" }, enum: ["auto", "json", "multipart"] },
  durationField: { type: "string", title: { en: "Upstream duration field", zh: "上游时长字段" }, enum: ["seconds", "duration"] },
  aspectRatioField: { type: "string", title: { en: "Upstream aspect ratio field", zh: "上游宽高比字段" }, enum: VIDEO_ASPECT_RATIO_FIELDS },
  autoAspectRatioMode: { type: "string", title: { en: "Upstream automatic aspect ratio", zh: "上游自动宽高比" }, enum: ["send", "omit"] },
};

const VIDEO_AUDIO_FIELD_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}(\[\])?$/;

const VIDEO_REFERENCE_OPTIONS = {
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

const VIDEO_OUTBOUND_SCHEMA = {
  ...VIDEO_OUTBOUND_OPTIONS,
  ...VIDEO_REFERENCE_OPTIONS.image,
  ...VIDEO_REFERENCE_OPTIONS.video,
  ...VIDEO_REFERENCE_OPTIONS.audio,
};

function videoSecondsInRange(seconds, [min, max] = VIDEO_DURATION_BOUNDS) {
  return Number.isInteger(seconds) && seconds >= min && seconds <= max;
}

function parseVideoSeconds(value) {
  const seconds = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  const [min, max] = VIDEO_DURATION_BOUNDS;
  if (!videoSecondsInRange(seconds)) throw new Error("Video duration must be an integer between " + min + " and " + max + " seconds");
  return seconds;
}

function videoChannelConfig(models, { capabilities, resolutions }) {
  function limitsByResolution(limit, title) {
    const properties = Object.fromEntries(resolutions.map((resolution) => [resolution, { ...limit, title: resolution }]));
    return { type: "object", title, properties };
  }

  const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const [minimum, maximum] = VIDEO_DURATION_BOUNDS;
  const duration = { type: "integer", minimum, maximum };
  const aspectRatio = { type: "string", pattern: VIDEO_ASPECT_RATIO_PATTERN.source, examples: ["16:9", "9:16", "1:1", "21:9", "auto"] };
  const modelProperties = {};
  for (const model of models) {
    const { requiresImage } = capabilities(model);
    const imageCount = { ...count, minimum: requiresImage ? 1 : 0 };
    const properties = {
      ...VIDEO_OUTBOUND_SCHEMA,
      defaultAspectRatio: { ...aspectRatio, title: { en: "Default aspect ratio", zh: "默认宽高比" } },
      allowedAspectRatios: {
        type: "array",
        title: { en: "Allowed aspect ratios", zh: "允许的宽高比" },
        items: { ...aspectRatio, title: { en: "Aspect ratio", zh: "宽高比" } },
        minItems: 1,
        uniqueItems: true,
      },
      minImages: { ...imageCount, title: { en: "Minimum reference images", zh: "参考图数量下限" } },
      maxImages: { ...imageCount, title: { en: "Maximum reference images", zh: "参考图数量上限" } },
      maxReferencesByResolution: limitsByResolution(imageCount, { en: "Maximum references by resolution", zh: "按分辨率设置参考素材数量上限" }),
      maxVideos: { ...count, title: { en: "Maximum reference videos", zh: "参考视频数量上限" } },
      maxAudios: { ...count, title: { en: "Maximum reference audio files", zh: "参考音频数量上限" } },
      maxReferences: { ...imageCount, title: { en: "Maximum total references", zh: "参考素材总数上限" } },
      minSeconds: { ...duration, title: { en: "Minimum duration (seconds)", zh: "最短时长（秒）" } },
      maxSeconds: { ...duration, title: { en: "Maximum duration (seconds)", zh: "最长时长（秒）" } },
      maxSecondsByResolution: limitsByResolution(duration, { en: "Maximum duration by resolution (seconds)", zh: "按分辨率设置最长时长（秒）" }),
      defaultSeconds: { ...duration, title: { en: "Default duration (seconds)", zh: "默认时长（秒）" } },
      allowedSeconds: {
        type: "array",
        title: { en: "Allowed durations (seconds)", zh: "允许的时长（秒）" },
        items: { ...duration, title: { en: "Duration (seconds)", zh: "时长（秒）" } },
        minItems: 1,
        maxItems: maximum,
        uniqueItems: true,
      },
    };
    modelProperties[model] = { type: "object", title: model, properties };
  }
  const example = { [models[0]]: { sizeMode: "pixels" } };
  const exampleJSON = JSON.stringify({ models: example });
  return {
    type: "object",
    properties: {
      defaults: { type: "object", title: { en: "Default upstream video settings", zh: "默认上游视频设置" }, properties: { ...VIDEO_OUTBOUND_SCHEMA } },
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

function videoResolutionLimit(limits, key, model, resolution, minimum, maximum) {
  if (limits === undefined) return;
  const limit = limits?.[resolution];
  if (!plainObject(limits) || (limit !== undefined && (!Number.isSafeInteger(limit) || limit < minimum || limit > maximum))) {
    throw new Error("Invalid channel " + key + " for " + model);
  }
  return limit;
}

function videoDurationInput(config, model, profile, requested) {
  const settings = config?.models?.[model] ?? {};
  const configuredDefault = settings.defaultSeconds;
  if (configuredDefault !== undefined && !videoSecondsInRange(configuredDefault)) throw new Error("Invalid channel defaultSeconds for " + model);
  return { settings, configuredDefault, seconds: requested ?? configuredDefault ?? profile.defaultSeconds };
}

function videoChannelDurationLimits(config, model, profile, resolution) {
  const { settings, configuredDefault, seconds: secondsWhenOmitted } = videoDurationInput(config, model, profile);
  const modelRange = profile.seconds;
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
  const range = [min, effectiveMax];
  const available = allowed?.filter((seconds) => videoSecondsInRange(seconds, range));
  const accepts = (seconds) => (available ? available.includes(seconds) : videoSecondsInRange(seconds, range));
  return {
    range,
    available,
    accepts,
    secondsWhenOmitted,
    defaultSeconds: accepts(secondsWhenOmitted) ? secondsWhenOmitted : undefined,
    channelBounds: minSeconds !== undefined || maxSeconds !== undefined || variantMax !== undefined,
  };
}

function videoSubmitDuration(config, model, profile, { requested, resolution }) {
  const { range, available, accepts, secondsWhenOmitted, channelBounds } = videoChannelDurationLimits(config, model, profile, resolution);
  const seconds = requested ?? secondsWhenOmitted;
  if (accepts(seconds)) return seconds;
  if (available) {
    const subject = "Channel allowedSeconds for " + model;
    if (!available.length) throw new Error(subject + " does not allow any supported duration at " + resolution + ". Adjust seconds or duration.");
    const message = available.length <= 10 ? "requires one of " + available.join(", ") : "does not include " + seconds;
    throw new Error(subject + " " + message + " seconds. Adjust seconds or duration.");
  }
  const [min, max] = range;
  if (!channelBounds) throw new Error(model + " supports " + min + "–" + max + " seconds. Adjust seconds or duration.");
  const duration = min === max ? min + (min === 1 ? " second" : " seconds") : min + "–" + max + " seconds";
  throw new Error("Channel requires " + duration + " for " + model + ". Adjust seconds or duration.");
}

function validateVideoOutboundOption(value, key, model, definition) {
  if (value === undefined || definition?.enum?.includes(value)) return;
  if (definition?.pattern === VIDEO_AUDIO_FIELD_PATTERN.source && typeof value === "string" && VIDEO_AUDIO_FIELD_PATTERN.test(value)) return;
  throw new Error("Invalid channel " + key + " for " + model);
}

function videoOutboundOptions(config, model, { outboundDefaults, automaticMultipart = false }) {
  const models = config?.models;
  if (models !== undefined && !plainObject(models)) throw new Error("Invalid channel models configuration");
  const settings = models?.[model];
  if (settings !== undefined && !plainObject(settings)) throw new Error("Invalid channel configuration for " + model);
  const defaults = config?.defaults;
  if (defaults !== undefined && !plainObject(defaults)) throw new Error("Invalid channel defaults configuration");
  const fallback = { ...outboundDefaults, ...defaults };
  const options = { ...settings };
  // A saved config that no longer passes the schema can still reach the driver.
  for (const key of Object.keys(VIDEO_OUTBOUND_SCHEMA)) {
    if (options[key] === undefined) options[key] = fallback[key];
  }
  for (const key of Object.keys(VIDEO_OUTBOUND_OPTIONS)) {
    validateVideoOutboundOption(options[key], key, model, VIDEO_OUTBOUND_OPTIONS[key]);
  }
  const { submitFormat = "auto" } = options;
  const multipart = submitFormat === "multipart" || (submitFormat === "auto" && automaticMultipart);
  return { options, multipart };
}

function videoSubmitOptions(config, model, profile, input) {
  const { options, multipart } = videoOutboundOptions(config, model, input);
  const seconds = videoSubmitDuration(config, model, profile, input);
  validateVideoReferences(options, model, profile, { counts: input.counts, resolution: input.resolution, multipart });
  return { options, seconds, multipart };
}

function validateVideoMinimumImages(model, minImages, imageCount) {
  if (imageCount >= minImages) return;
  const requirement = minImages === 1 ? "one reference image." : minImages + " reference images on this channel.";
  throw new Error(model + " requires at least " + requirement);
}

function validateVideoReferences(options, model, { references, referencesByResolution, requiresImage }, { counts, resolution, multipart }) {
  const variantLimits = referencesByResolution?.[resolution];
  const defaultCounts = variantLimits ?? references;
  const minimumImages = requiresImage ? 1 : 0;
  const { maxReferences, minImages = minimumImages } = options;
  const referenceCounts = counts ?? { image: minImages, video: 0, audio: 0 };
  const validCount = (count, minimum) => Number.isSafeInteger(count) && count >= minimum;
  const validMinimum = validCount(minImages, minimumImages);
  const validTotalLimit = maxReferences === undefined || validCount(maxReferences, minimumImages);
  const variantMaxReferences = videoResolutionLimit(
    options.maxReferencesByResolution,
    "maxReferencesByResolution",
    model,
    resolution,
    minimumImages,
    Number.MAX_SAFE_INTEGER
  );
  const totalLimit = variantMaxReferences ?? maxReferences;
  const limits = {};
  for (const [type, limitKey, label] of [
    ["image", "maxImages", "image"],
    ["video", "maxVideos", "video"],
    ["audio", "maxAudios", "audio file"],
  ]) {
    const count = referenceCounts[type];
    for (const [key, definition] of Object.entries(VIDEO_REFERENCE_OPTIONS[type])) {
      validateVideoOutboundOption(options[key], key, model, definition);
    }
    const configuredLimit = options[limitKey];
    const minimum = type === "image" ? minimumImages : 0;
    if (configuredLimit !== undefined && !validCount(configuredLimit, minimum)) {
      throw new Error("Invalid channel " + limitKey + " for " + model);
    }
    const limit = configuredLimit ?? defaultCounts?.[type];
    const scalar = !multipart && options[type + "Format"] === "scalar";
    limits[type] = scalar ? Math.min(limit ?? Infinity, 1) : limit;
    if (type === "image" && validMinimum && validTotalLimit) {
      const effectiveMax = Math.min(limits.image ?? Infinity, totalLimit ?? Infinity);
      if (minImages > effectiveMax) {
        let source = 'JSON imageFormat "scalar"';
        if (effectiveMax === limit) {
          source = configuredLimit === undefined ? "the model image limit" : limitKey;
        } else if (effectiveMax === totalLimit) {
          source = variantMaxReferences === undefined ? "maxReferences" : "maxReferencesByResolution";
        }
        throw new Error(`Invalid channel configuration for ${model} at ${resolution}: minImages ${minImages} exceeds ${source} (${effectiveMax}).`);
      }
    }
    if (limit === undefined || count <= limit) continue;
    if (configuredLimit !== undefined) {
      throw new Error("The reference " + label + " limit for " + model + " on this channel is " + limit + ".");
    }
    const media = "reference " + label + "s";
    if (limit === 0) throw new Error(model + " does not support " + media + ".");
    const variant = variantLimits ? " at " + resolution : "";
    throw new Error(model + " supports at most " + limit + " " + media + variant + ".");
  }
  if (!validMinimum) throw new Error("Invalid channel minImages for " + model);
  validateVideoMinimumImages(model, minImages, referenceCounts.image);
  if (!validTotalLimit) throw new Error("Invalid channel maxReferences for " + model);
  if (totalLimit !== undefined && referenceCounts.image + referenceCounts.video + referenceCounts.audio > totalLimit) {
    throw new Error("The total reference limit for " + model + " on this channel is " + totalLimit + ".");
  }
  return { minImages, limits, totalLimit };
}

function videoSubmitReferences(value, options, field, type) {
  const format = options[type + "Format"];
  if (format === "urlObjects") {
    const urls = Array.isArray(value) ? value : [value];
    return urls.map((url) => ({ [type + "_url"]: url }));
  }
  if (format === "array") return Array.isArray(value) ? value : [value];
  if (format !== "scalar" || !Array.isArray(value)) return value;
  if (value.length !== 1) throw new Error(field + " must contain a single reference on this channel.");
  return value[0];
}

function videoAspectRatioFields(source) {
  const fields = {};
  for (const key of VIDEO_ASPECT_RATIO_FIELDS) {
    if (source?.[key] !== undefined) fields[key] = source[key];
  }
  return fields;
}

function parseVideoAspectRatio(value) {
  if (typeof value !== "string" || value.trim() !== value || !VIDEO_ASPECT_RATIO_PATTERN.test(value)) return;
  if (value === "auto") return { value, key: value };
  const [width, height] = value.split(":").map(Number);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return;
  let divisor = width;
  let remainder = height;
  while (remainder) {
    const next = divisor % remainder;
    divisor = remainder;
    remainder = next;
  }
  const reducedWidth = width / divisor;
  const reducedHeight = height / divisor;
  return { value, key: `${reducedWidth}:${reducedHeight}`, width: reducedWidth, height: reducedHeight };
}

function videoPixelAspectRatio(dimensions) {
  const exact = parseVideoAspectRatio(dimensions.replace("x", ":"));
  // 854 is the even-pixel approximation of 480 * 16 / 9.
  const conventional = dimensions === "854x480" ? "16:9" : dimensions === "480x854" ? "9:16" : undefined;
  if (!conventional) return { ...exact, value: exact.key };
  return { ...parseVideoAspectRatio(conventional), exactKey: exact.key };
}

function videoAspectRatiosMatch(candidate, ratio) {
  return candidate.key === ratio.key || candidate.exactKey === ratio.key;
}

function videoPixelsForAspectRatio(dimensions, ratio, resolution, catalog) {
  if (videoAspectRatiosMatch(videoPixelAspectRatio(dimensions), ratio)) return dimensions;
  const reversed = dimensions.split("x").reverse().join("x");
  if (videoAspectRatiosMatch(videoPixelAspectRatio(reversed), ratio)) return reversed;
  const synthesized = catalog.synthesizePixels(resolution, ratio.width, ratio.height);
  if (synthesized) return synthesized;
  throw new Error("Video aspect ratio " + ratio.value + " cannot be represented by " + resolution + " pixels. Use a resolution label or omit upstream size.");
}

function matchAllowedVideoAspectRatio(allowed, ratio) {
  if (!ratio) return;
  const exact = allowed.get(ratio.value);
  if (exact) return exact;
  for (const item of allowed.values()) {
    if (videoAspectRatiosMatch(ratio, item)) return item;
  }
}

function videoChannelAspectRatios(options, model) {
  const { aspectRatioField, allowedAspectRatios, defaultAspectRatio } = options;
  if (aspectRatioField === undefined && allowedAspectRatios === undefined && defaultAspectRatio === undefined) return;
  const allowed = new Map();
  if (allowedAspectRatios !== undefined) {
    if (!Array.isArray(allowedAspectRatios) || !allowedAspectRatios.length) throw new Error("Invalid channel allowedAspectRatios for " + model);
    for (const value of allowedAspectRatios) {
      const ratio = parseVideoAspectRatio(value);
      if (!ratio || allowed.has(value)) throw new Error("Invalid channel allowedAspectRatios for " + model);
      allowed.set(value, ratio);
    }
  }
  const defaultRatio = parseVideoAspectRatio(defaultAspectRatio);
  if (defaultAspectRatio !== undefined && !defaultRatio) throw new Error("Invalid channel defaultAspectRatio for " + model);
  if (defaultRatio && allowed.size && !matchAllowedVideoAspectRatio(allowed, defaultRatio))
    throw new Error("Invalid channel defaultAspectRatio for " + model + ": defaultAspectRatio must be listed in allowedAspectRatios");
  return { allowed, defaultRatio };
}

function requestedVideoAspectRatio(sources) {
  let requested;
  let field;
  for (const source of sources) {
    for (const key of VIDEO_ASPECT_RATIO_FIELDS) {
      const value = source?.[key];
      if (value === undefined) continue;
      const ratio = parseVideoAspectRatio(value);
      if (!ratio) throw new Error(key + ' must be "auto" or an aspect ratio with positive integers in W:H format');
      if (requested && requested.key !== ratio.key) throw new Error("Video aspect ratio fields must match");
      requested ??= ratio;
      field ??= key;
    }
  }
  return { requested, field };
}

function videoSubmitFrame(options, model, source, { resolution, requestedSize }, { catalog, defaultSizeMode, channel }) {
  const { sizeMode, resolutionCase, aspectRatioField, autoAspectRatioMode } = options;
  const mode = sizeMode ?? defaultSizeMode;
  const label = resolutionCase === "upper" ? resolution.toUpperCase() : resolution;
  const pixels = requestedSize?.dimensions;
  const sendsPixels = mode === "pixels";
  let size;
  if (mode === "resolution") size = label;
  if (sendsPixels) size = pixels ?? catalog.dimensions[resolution];
  const sources = [source, plainObject(source.metadata)];
  const autoDisabled = `Video aspect ratio "auto" must be enabled in allowedAspectRatios or defaultAspectRatio for ${model}`;
  if (!channel) {
    if (autoAspectRatioMode !== undefined && sources.some((entry) => VIDEO_ASPECT_RATIO_FIELDS.some((key) => entry?.[key] === "auto"))) {
      throw new Error(autoDisabled);
    }
    return { size, aspectRatioConfigured: false, ratioFields: {} };
  }
  const { requested, field } = requestedVideoAspectRatio(sources);
  const { allowed, defaultRatio } = channel;
  const requestsAuto = requested?.key === "auto";
  if (requestsAuto && defaultRatio?.key !== "auto" && !allowed.has("auto")) {
    throw new Error(autoDisabled);
  }
  const requestedLabel = requestedSize && !pixels;
  const pixelRatio = pixels ? videoPixelAspectRatio(pixels) : undefined;
  const preferred = requestsAuto && pixelRatio ? pixelRatio : requested;
  const selected = preferred ?? pixelRatio ?? defaultRatio ?? (sendsPixels ? videoPixelAspectRatio(size) : undefined);
  const allowedRatio = matchAllowedVideoAspectRatio(allowed, selected);
  const ratio = allowedRatio ?? selected;
  if (ratio && pixelRatio && !videoAspectRatiosMatch(pixelRatio, ratio)) throw new Error("Video aspect ratio must match the requested pixel dimensions");
  if (allowed.size && !allowedRatio) {
    throw new Error("Channel allowedAspectRatios for " + model + " requires one of " + [...allowed.keys()].join(", "));
  }
  const automatic = ratio?.key === "auto";
  if (sendsPixels && ratio) {
    if (!automatic) {
      size = pixels ?? videoPixelsForAspectRatio(size, ratio, resolution, catalog);
    } else if (sizeMode === "pixels" && requestedLabel) {
      throw new Error(`Video aspect ratio "auto" cannot be represented by ${resolution} pixels. Use sizeMode "resolution" or "omit".`);
    } else {
      size = requestedLabel ? label : undefined;
    }
  }
  const sendsRatio = ratio && (automatic ? autoAspectRatioMode !== "omit" : !sendsPixels || aspectRatioField !== undefined);
  const ratioFields = sendsRatio ? { [aspectRatioField ?? field ?? "aspect_ratio"]: ratio.value } : {};
  return { size, aspectRatioConfigured: true, ratioFields };
}

function validateNoVideoFileReferences(value) {
  const pending = [value];
  while (pending.length) {
    const entry = pending.pop();
    if (!entry || typeof entry !== "object") continue;
    if (Object.prototype.hasOwnProperty.call(entry, "__fileRef")) throw new Error("__fileRef is reserved for uploaded files");
    for (const child of Object.values(entry)) pending.push(child);
  }
}

function validateResponsesInput(req) {
  if (req.input !== undefined && typeof req.input !== "string" && !Array.isArray(req.input)) throw new Error("input must be a string or array");
  for (const field of ["images", "images[]"]) {
    const value = req[field];
    if (value === undefined || Array.isArray(value) || (typeof value === "string" && !value.trim())) continue;
    throw new Error(field + " must be an array");
  }
}

function validateReferenceMediaType(field, mimeType) {
  if (typeof mimeType !== "string") return;
  const declaredType = /^(image|video|audio)\//i.exec(mimeType.trim())?.[1]?.toLowerCase();
  const expectedType = referenceType(field);
  if (declaredType && declaredType !== expectedType) {
    throw new Error(field + " requires " + expectedType + " references, but received " + declaredType + " media.");
  }
}

function validateReferenceURLType(field, url) {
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

function responsesContent(input) {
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

function multipartMetadata(value) {
  try {
    return JSON.parse(value);
  } catch (e) {
    throw new Error("metadata must be a JSON object string", { cause: e });
  }
}

function videoArtifacts(task) {
  return task.status === "SUCCESS" ? [{ key: "video", type: "video", mimeType: "video/mp4" }] : [];
}

function responseVideoURLs(body) {
  const output = body?.output || body?.result || body?.video;
  return {
    nested: [output?.url, output?.video_url, output?.download_url],
    metadata: body?.metadata?.url,
    topLevel: [body?.video_url, body?.output_url, body?.url],
  };
}

function videoCompletionSources(body) {
  return [body.output, body.result, body.video, body].filter((source) => source && typeof source === "object" && !Array.isArray(source));
}

function parseVideoHttpURL(value) {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url.length > 64 * 1024 || /%(?![a-f0-9]{2})/i.test(url)) return null;
  // MoeJS has no URL constructor. Read the authority without rewriting the original URL.
  const match = /^https?:\/\/(\[[0-9a-f:.]+\]|[^:/?#[\]]+)(?::(\d{1,5}))?(?=[/?#]|$)/i.exec(url);
  if (!match || Number(match[2]) > 65535) return null;
  return { url, host: match[1] };
}

function parseVideoDownloadURL(value) {
  const parsed = parseVideoHttpURL(value);
  if (!parsed || !/^[a-z0-9][a-z0-9.-]*$/i.test(parsed.host) || /[\s\\#]/.test(parsed.url)) return null;
  return parsed;
}

function firstVideoHttpURL(...values) {
  for (const value of values) {
    const parsed = parseVideoDownloadURL(value);
    if (parsed) return parsed.url;
  }
  return "";
}

function videoDownloadSource(data) {
  const { nested, metadata, topLevel } = responseVideoURLs(data);
  return firstVideoHttpURL(data?.download_url, metadata, ...nested, ...topLevel);
}

// Loopback, link-local, private and unspecified addresses. A name that resolves to one is not detectable here.
function videoInternalHost(host) {
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  // The resolver reads decimal, octal and hexadecimal parts, and lets the last part fill the remaining bytes.
  const parts = host.split(".");
  if (parts.length > 4) return false;
  let address = 0;
  for (const [index, part] of parts.entries()) {
    let number;
    if (/^0[0-7]+$/.test(part)) {
      number = parseInt(part, 8);
    } else if (/^(?:0x[0-9a-f]+|0|[1-9]\d*)$/i.test(part)) {
      number = Number(part);
    } else {
      return false;
    }
    const byteCount = index === parts.length - 1 ? 4 - index : 1;
    const base = 256 ** byteCount;
    if (number >= base) return false;
    address = address * base + number;
  }
  const first = Math.floor(address / 2 ** 24);
  const second = Math.floor(address / 2 ** 16) % 256;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function videoRedirectTarget(source, location) {
  const target = parseVideoDownloadURL(location);
  if (!target || target.url === source || (/^https:/i.test(source) && /^http:/i.test(target.url))) return "";
  // A redirect may leave the source host only for a public address; a private source host keeps its own redirects.
  const host = target.host.toLowerCase();
  if (videoInternalHost(host) && host !== parseVideoHttpURL(source)?.host.toLowerCase()) return "";
  return target.url;
}

function videoCacheDirectives(value) {
  const directives = new Map();
  if (value === undefined) return directives;
  if (typeof value !== "string") return null;
  const control = value.trim();
  // Read quoted values as a unit so commas inside extensions cannot introduce directives.
  const directive = /[ \t]*(?:,|([!#$%&'*+.^_`|~\da-z-]+)(?:[ \t]*=[ \t]*("(?:[^"\\]|\\.)*"|[^,\s"]*))?[ \t]*(?:,|$))/iy;
  while (directive.lastIndex < control.length) {
    const match = directive.exec(control);
    if (!match) return null;
    if (!match[1]) continue;
    const name = match[1].toLowerCase();
    directives.set(name, directives.has(name) ? "" : (match[2] ?? ""));
  }
  return directives;
}

function videoCacheDeltaMilliseconds(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return NaN;
  const milliseconds = Number(value) * 1000;
  return Number.isSafeInteger(milliseconds) ? milliseconds : NaN;
}

function videoCacheDate(value) {
  if (typeof value !== "string") return NaN;
  const date = value.trim();
  const timestamp = Date.parse(date);
  return new Date(timestamp).toUTCString() === date ? timestamp : NaN;
}

function videoRedirectExpiresAt(headers, requestedAt, receivedAt) {
  const cacheHeaders = new Map();
  for (const [key, value] of Object.entries(headers)) cacheHeaders.set(key.toLowerCase(), value);
  if (/(?:^|,)\s*no-cache\s*(?:[=,]|$)/i.test(cacheHeaders.get("pragma"))) return null;
  const directives = videoCacheDirectives(cacheHeaders.get("cache-control"));
  if (!directives || directives.has("no-store") || directives.has("no-cache") || directives.has("private")) return null;

  const dateHeader = cacheHeaders.get("date");
  const date = dateHeader === undefined ? receivedAt : videoCacheDate(dateHeader);
  const ageHeader = cacheHeaders.get("age");
  const age = ageHeader === undefined ? 0 : videoCacheDeltaMilliseconds(ageHeader) + Math.max(0, receivedAt - requestedAt);
  if (!Number.isFinite(date) || !Number.isFinite(age)) return null;
  const responseAge = Math.max(0, receivedAt - date, age);

  const maxAge = directives.get("s-maxage") ?? directives.get("max-age");
  const expiresHeader = cacheHeaders.get("expires");
  let lifetime = 30 * 60 * 1000;
  let deadline = Infinity;
  if (maxAge !== undefined) {
    lifetime = videoCacheDeltaMilliseconds(maxAge.replace(/^"(\d+)"$/, "$1"));
  } else if (expiresHeader !== undefined) {
    deadline = videoCacheDate(expiresHeader);
    lifetime = deadline - date;
  } else if (directives.has("must-revalidate") || directives.has("proxy-revalidate")) {
    return null;
  }
  const expiresAt = Math.min(deadline, receivedAt + (lifetime - responseAge));
  return Number.isSafeInteger(expiresAt) && expiresAt > receivedAt ? expiresAt : null;
}

function resolveVideoRedirect(source) {
  let response;
  try {
    // The host returns redirects as-is. A ranged GET also works on GET-only download routes.
    response = globalThis.utils.fetch({ url: source, method: "GET", headers: { Range: "bytes=0-0" } });
  } catch {
    return null;
  }
  if (![301, 302, 303, 307, 308].includes(response?.status)) return null;
  const headers = response.headers ?? {};
  let location = headers.Location;
  if (location === undefined) {
    const key = Object.keys(headers).find((name) => name.toLowerCase() === "location");
    if (key !== undefined) location = headers[key];
  }
  const url = videoRedirectTarget(source, location);
  return url ? { url, headers } : null;
}

function savedVideoRedirect(state, source) {
  const saved = state?.videoDownload;
  if (!saved || saved.source !== source || !Number.isFinite(saved.expiresAt) || saved.expiresAt <= Date.now()) return "";
  const url = videoRedirectTarget(source, saved.url);
  return url.includes("?") ? "" : url;
}

function withVideoDownloadState(state, data, result) {
  if (result.status !== "SUCCESS") return result;
  const source = videoDownloadSource(data);
  if (!source || savedVideoRedirect(state, source)) return result;
  const requestedAt = Date.now();
  const redirect = resolveVideoRedirect(source);
  if (!redirect || redirect.url.includes("?")) return result;
  const expiresAt = videoRedirectExpiresAt(redirect.headers, requestedAt, Date.now());
  if (expiresAt === null) return result;
  return {
    ...result,
    state: { ...state, videoDownload: { source, url: redirect.url, expiresAt } },
  };
}

function videoContentRequest(ctx) {
  if (ctx?.artifactKey !== "video") throw new Error("artifact_not_found");
  const method = ctx.clientRequest?.method;
  if (method !== "GET" && method !== "HEAD") throw new Error("Unsupported content method");
  const source = videoDownloadSource(ctx.data);
  if (source) {
    const url = savedVideoRedirect(ctx.state, source) || resolveVideoRedirect(source)?.url;
    if (url) return { url, method, credentialless: true };
  }
  if (typeof ctx.baseUrl !== "string" || !ctx.baseUrl.trim()) throw new Error("Video content requires baseUrl");
  if (typeof ctx.upstreamTaskId !== "string" || !ctx.upstreamTaskId.trim()) throw new Error("Video content requires upstreamTaskId");
  return {
    url: ctx.baseUrl.trim() + "/v1/videos/" + encodeURIComponent(ctx.upstreamTaskId) + "/content",
    method,
    headers: { Authorization: "Bearer " + ctx.apiKey },
  };
}

const PREVIEW_MODELS = [
  "minimax-h3",
  "seedance-2.0",
  "seedance-2.0-fast",
  "seedance-2.0-mini",
  "seedance-2.5",
  "seedance-2.6",
  "seedance-2.6-flash",
  "veo-3.1",
  "wan-3.0",
  "happywan",
  "happywan-prime",
  "muse-video",
  "muse-video-2.0",
  "kling-4.0",
  "kling-4.0-flash",
  "kling-4.5-preview",
];

// END shared video definitions

const SEEDANCE_REFERENCE_LIMITS = { image: 9, video: 3, audio: 3 };
const KLING_4_REFERENCE_LIMITS = { image: 10, video: 5, audio: 0 };
const SUBMIT_CAPABILITIES = {
  "happywan": { seconds: [4, 45], references: { image: 50, video: 10, audio: 10 } },
  "wan-3.0": { seconds: [4, 30], references: { image: 10, video: 5, audio: 5 } },
  "seedance-2.0": { seconds: [4, 15], references: SEEDANCE_REFERENCE_LIMITS },
  "seedance-2.0-fast": { seconds: [4, 15] },
  "seedance-2.0-mini": { seconds: [4, 15], references: SEEDANCE_REFERENCE_LIMITS },
  "seedance-2.5": { seconds: [4, 30] },
  "seedance-2.6": { seconds: [4, 30], references: { image: 30, video: 10, audio: 10 } },
  "seedance-2.6-flash": { seconds: [4, 30], references: { image: 10, video: 5, audio: 5 } },
  "muse-video": { seconds: [2, 10], references: { image: 9, video: 0, audio: 0 }, requiresImage: true },
  "muse-video-2.0": {
    seconds: [4, 30],
    defaultSeconds: 10,
    references: { image: 20, video: 5, audio: 5 },
    outbound: {
      vendor: {
        durationField: "duration",
        aspectRatioField: "ratio",
        submitFormat: "json",
        imageField: "reference_images",
        videoField: "reference_videos",
        audioField: "reference_audios",
        imageFormat: "urlObjects",
        videoFormat: "urlObjects",
        audioFormat: "urlObjects",
      },
      new_api: { sizeMode: "resolution", sizeField: "resolution", aspectRatioField: "ratio" },
    },
  },
  "kling-4.0": { seconds: [3, 30], references: KLING_4_REFERENCE_LIMITS },
  "kling-4.0-flash": { seconds: [3, 20], references: KLING_4_REFERENCE_LIMITS },
  "kling-4.5-preview": { seconds: [3, 45], references: { image: 9, video: 0, audio: 0 } },
  "minimax-h3": { seconds: [5, 15], referencesByResolution: { "768p": { image: 9, video: 3, audio: 3 } } },
};
const UNSUPPORTED_PARAMETERS = ["n", "quality", "count", "batch_size"];
const RESERVED_METADATA_KEYS = [...VIDEO_OUTBOUND_OPTIONS.durationField.enum, ...VIDEO_OUTBOUND_OPTIONS.sizeField.enum, ...UNSUPPORTED_PARAMETERS];
const RESERVED_AUDIO_FIELDS = new Set([
  "model",
  "prompt",
  "metadata",
  "input",
  "stream",
  "background",
  "constructor",
  "prototype",
  ...RESERVED_METADATA_KEYS,
  ...Object.keys(REFERENCE_TYPES).filter((field) => REFERENCE_TYPES[field] !== "audio"),
]);

function submitCapabilities(model) {
  return { seconds: VIDEO_DURATION_BOUNDS, defaultSeconds: 5, ...SUBMIT_CAPABILITIES[model] };
}

export const meta = {
  apiVersion: 1,
  key: "openai-video",
  name: "OpenAI Video",
  icon: "OpenAI",
  version: "1.0.22",
  author: { name: "QuantumNous" },
  description: { en: "Custom video models via the OpenAI Videos API", zh: "通过 OpenAI Videos 接口调用自定义视频模型" },
  models: PREVIEW_MODELS,
  modelVariants: Object.fromEntries(MODEL_NAMES.map((model) => [model, RESOLUTIONS])),
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  channelConfig: videoChannelConfig(MODEL_NAMES, { capabilities: submitCapabilities, resolutions: RESOLUTIONS }),
  usageSchema: {},
  usageProfiles: MODEL_NAMES.map((model) => ({
    models: [model],
    schema: { seconds: SECONDS_FIELD, resolution: RESOLUTION_FIELD },
    examples: [{ label: model, facts: { seconds: submitCapabilities(model).defaultSeconds, resolution: VIDEO_MODELS[model].defaultResolution } }],
  })),
  protocols: [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"],
};

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function videoSize(value, field) {
  const size = parseVideoSize(value);
  if (!size) {
    throw new Error(
      "Unsupported video size or resolution in " +
        field +
        ". Use a resolution label (" +
        RESOLUTIONS.join(", ") +
        ") or its pixel dimensions with x, for example 1280x720 or 720x1280. Available resolutions depend on the configured channel."
    );
  }
  return size;
}

function requestVideoSize(req) {
  const fromSize = req.size === undefined ? null : videoSize(req.size, "size");
  const fromResolution = req.resolution === undefined ? null : videoSize(req.resolution, "resolution");
  if (fromSize && fromResolution) {
    const conflict = fromSize.dimensions && fromResolution.dimensions && fromSize.dimensions !== fromResolution.dimensions;
    if (fromSize.resolution !== fromResolution.resolution || conflict) throw new Error("size and resolution must match");
  }
  return fromSize?.dimensions ? fromSize : (fromResolution ?? fromSize);
}

function requestSeconds(req) {
  const value = req.seconds === undefined ? req.duration : req.seconds;
  if (value === undefined) return;
  const seconds = parseVideoSeconds(value);
  if (req.seconds !== undefined && req.duration !== undefined && seconds !== parseVideoSeconds(req.duration))
    throw new Error("seconds and duration must match");
  return seconds;
}

function referenceStrings(value, name) {
  if (typeof value === "string") return text(value);
  if (Array.isArray(value)) {
    const urls = Array.from(value, text);
    if (urls.every(Boolean)) return urls;
  }
  throw new Error(name + " must be a non-empty URL string or an array of non-empty URL strings");
}

function conflictingReferences(type, first, second) {
  return new Error("Use only one " + type + " reference field: " + first + " or " + second);
}

function normalizeReferences(req, files) {
  const fields = {};
  const names = {};
  const counts = { image: 0, video: 0, audio: 0 };
  function countReferences(name, type, count) {
    if (names[type] && names[type] !== name) throw conflictingReferences(type, names[type], name);
    names[type] = name;
    counts[type] += count;
  }
  for (const [name, value] of Object.entries(req)) {
    const type = referenceType(name);
    if (!type) continue;
    const urls = referenceStrings(value, name);
    if (!urls.length) continue;
    fields[name] = urls;
    countReferences(name, type, Array.isArray(urls) ? urls.length : 1);
  }
  const fileRefs = new Set();
  for (const file of files) {
    if (typeof file?.field !== "string") throw new Error("Invalid file reference");
    const { field, ref, size } = file;
    const type = referenceType(field);
    if (!type) throw new Error("Unexpected file field: " + field);
    if (!ref || text(ref) !== ref || fileRefs.has(ref)) throw new Error("Invalid or repeated file reference");
    if (size !== undefined && (!Number.isSafeInteger(size) || size <= 0)) throw new Error("Invalid file size in " + field);
    // The host preserves each list separately and loses the order between URLs and files.
    if (fields[field] !== undefined) throw new Error("Cannot mix URL strings and files in " + field);
    fileRefs.add(ref);
    countReferences(field, type, 1);
  }
  return { fields, counts };
}

function normalizeRequest({ requestBody: req, model, upstreamModel, files }) {
  if (!plainObject(req)) throw new Error("Request body must be an object");
  const canonical = canonicalModel(model);
  if (!canonical) throw new Error("Unsupported OpenAI Video model");
  for (const key of UNSUPPORTED_PARAMETERS) {
    if (req[key] !== undefined) throw new Error("Unsupported generation parameter: " + key);
  }
  const prompt = text(req.prompt);
  if (!prompt) throw new Error("Video prompt is required");
  const seconds = requestSeconds(req);
  const requestedSize = requestVideoSize(req);
  const references = normalizeReferences(req, files ?? []);
  const body = {
    model: canonical,
    prompt,
    ...(seconds === undefined ? {} : { seconds }),
    ...(requestedSize ? { size: requestedSize.dimensions ?? requestedSize.resolution } : {}),
    ...references.fields,
    ...videoAspectRatioFields(req),
  };
  if (req.metadata !== undefined) {
    if (!plainObject(req.metadata)) throw new Error("metadata must be an object");
    // Only the aspect ratio aliases may be used as generation parameters in metadata.
    for (const key of RESERVED_METADATA_KEYS) {
      if (Object.prototype.hasOwnProperty.call(req.metadata, key)) throw new Error("Unsupported generation parameter in metadata: " + key);
    }
    body.metadata = req.metadata;
  }
  let action = "text_to_video";
  if (references.counts.video || references.counts.audio) action = "reference_to_video";
  else if (references.counts.image) action = "image_to_video";
  const intent = {
    kind: "submit",
    model: canonical,
    modelVariant: requestedSize?.resolution ?? VIDEO_MODELS[canonical].defaultResolution,
    action,
    requestBody: body,
  };
  return { intent, references, requestedSize, upstreamModel: resolveUpstreamModel(upstreamModel, canonical) };
}

function videoReferenceField(options, field) {
  return options[referenceType(field) + "Field"] ?? field;
}

function videoFrameRules(options, model) {
  const channel = videoChannelAspectRatios(options, model);
  const sizing = { catalog: VIDEO_RESOLUTION_CATALOG, defaultSizeMode: VIDEO_MODELS[model].omitUpstreamSize ? "omit" : "pixels", channel };
  const { audioField } = options;
  const audioName = audioField === undefined ? undefined : referenceFieldName(audioField).toLowerCase();
  const reservedAudioField = RESERVED_AUDIO_FIELDS.has(audioName) || (channel && VIDEO_ASPECT_RATIO_FIELDS.includes(audioName));
  return {
    channel,
    submit(requestBody, size) {
      const frame = videoSubmitFrame(options, model, requestBody, size, sizing);
      if (reservedAudioField) throw new Error("Invalid channel audioField for " + model + ": " + audioField + " is reserved");
      return frame;
    },
  };
}

const MAX_PUBLIC_VIDEO_OPTIONS = 128;
const COMMON_ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];

function publicVideoAspectRatio({ channel, submit }, resolution) {
  const size = { resolution, requestedSize: videoSize(resolution, "resolution") };
  function accepts(value) {
    try {
      submit(value === undefined ? {} : { aspect_ratio: value }, size);
      return true;
    } catch (e) {
      return false;
    }
  }
  const required = !accepts(undefined);
  if (!channel) return { options: [], required };
  const choices = channel.allowed.size
    ? [...channel.allowed.values()].map((ratio) => ratio.key)
    : [channel.defaultRatio?.key, videoPixelAspectRatio(VIDEO_RESOLUTION_CATALOG.dimensions[resolution]).key, ...COMMON_ASPECT_RATIOS];
  const verified = [];
  for (const choice of new Set(choices)) {
    if (choice && accepts(choice)) verified.push(choice);
    if (verified.length === MAX_PUBLIC_VIDEO_OPTIONS) break;
  }
  return { options: verified, required };
}

export function describePublicInputs({ protocol, model, config, availableVariants }) {
  if (protocol !== "openai_video" || canonicalModel(model) !== model) return;
  const profile = submitCapabilities(model);
  let outbound;
  let frameRules;
  try {
    outbound = videoOutboundOptions(config, model, { outboundDefaults: profile.outbound?.vendor });
    frameRules = videoFrameRules(outbound.options, model);
  } catch (e) {
    return [];
  }
  const { options, multipart } = outbound;
  const tiers = [];
  for (const resolution of availableVariants) {
    if (!RESOLUTIONS.includes(resolution)) continue;
    try {
      const { defaultSeconds, range, available } = videoChannelDurationLimits(config, model, profile, resolution);
      if (available && !available.length) continue;
      const references = validateVideoReferences(options, model, profile, { resolution, multipart });
      const aspectRatio = publicVideoAspectRatio(frameRules, resolution);
      if ((aspectRatio.required && !aspectRatio.options.length) || references.minImages > MAX_PUBLIC_VIDEO_OPTIONS) continue;
      tiers.push({
        resolution,
        preferred: resolution === VIDEO_MODELS[model].defaultResolution,
        aspect_ratio: aspectRatio,
        references: Object.fromEntries(
          Object.entries({
            min_images: references.minImages,
            max_images: references.limits.image,
            max_videos: references.limits.video,
            max_audios: references.limits.audio,
            max_total: references.totalLimit,
          }).filter(([, count]) => count !== undefined)
        ),
        duration: {
          ...(available ? { allowed_seconds: [...available].sort((a, b) => a - b) } : { min_seconds: range[0], max_seconds: range[1] }),
          ...(defaultSeconds === undefined ? {} : { default_seconds: defaultSeconds }),
          required: defaultSeconds === undefined,
        },
      });
    } catch (e) {
      // This tier cannot satisfy the same checks as a local submission.
    }
  }
  return tiers;
}

export function buildSubmitRequest(ctx) {
  const { intent, references, requestedSize, upstreamModel } = normalizeRequest(ctx);
  const { model, modelVariant, requestBody } = intent;
  const { prompt, metadata } = requestBody;
  const files = ctx.files ?? [];
  const fields = Object.entries(references.fields);
  const clientMultipart = /^multipart\/form-data(?:\s*;|$)/i.test(text(ctx.requestHeaders?.["Content-Type"]));
  // A legacy form with one input_reference URL has always submitted JSON.
  const automaticMultipart = files.length > 0 || (clientMultipart && fields.some(([field, urls]) => field !== "input_reference" || Array.isArray(urls)));
  const { config, upstream } = ctx;
  const profile = submitCapabilities(model);
  const { options, seconds, multipart } = videoSubmitOptions(config, model, profile, {
    requested: requestBody.seconds,
    resolution: modelVariant,
    counts: references.counts,
    automaticMultipart,
    outboundDefaults: profile.outbound?.[upstream?.kind ?? "vendor"],
  });
  const { size, aspectRatioConfigured, ratioFields } = videoFrameRules(options, model).submit(requestBody, { resolution: modelVariant, requestedSize });

  const body = { model: upstreamModel, prompt, [options.durationField ?? "seconds"]: seconds };
  if (size !== undefined) body[options.sizeField ?? "size"] = size;
  Object.assign(body, ratioFields);
  function setJSONReference(field, value) {
    const type = referenceType(field);
    const name = videoReferenceField(options, field);
    body[name] = videoSubmitReferences(value, options, name, type);
  }
  for (const [field, urls] of fields) {
    for (const url of Array.isArray(urls) ? urls : [urls]) validateReferenceURLType(field, url);
    if (multipart) body[videoReferenceField(options, field)] = urls;
    else setJSONReference(field, urls);
  }
  if (metadata !== undefined) {
    if (options.submitFormat === "json") validateNoVideoFileReferences(metadata);
    const upstreamMetadata = aspectRatioConfigured
      ? Object.fromEntries(Object.entries(metadata).filter(([key]) => !VIDEO_ASPECT_RATIO_FIELDS.includes(key)))
      : metadata;
    if (Object.keys(upstreamMetadata).length || !Object.keys(metadata).length) body.metadata = upstreamMetadata;
  }
  const jsonFiles = {};
  for (const file of files) {
    validateReferenceMediaType(file.field, file.mimeType);
    if (!multipart) (jsonFiles[file.field] ??= []).push({ __fileRef: file.ref, encoding: "dataUrl" });
  }
  for (const [field, uploads] of Object.entries(jsonFiles)) {
    setJSONReference(field, uploads.length === 1 ? uploads[0] : uploads);
  }
  const headers = { Authorization: "Bearer " + ctx.apiKey, Accept: "application/json" };
  const request = { url: ctx.baseUrl + "/v1/videos", method: "POST", headers, action: intent.action };
  if (multipart) {
    const parts = [];
    for (const [name, value] of Object.entries(body)) {
      for (const entry of Array.isArray(value) ? value : [value]) {
        parts.push({ name, value: name === "metadata" ? JSON.stringify(entry) : entry });
      }
    }
    for (const file of files) {
      parts.push({ name: videoReferenceField(options, file.field), fileRef: file.ref, filename: file.filename, mimeType: file.mimeType });
    }
    return { ...request, bodyType: "multipart", parts };
  }
  headers["Content-Type"] = "application/json";
  return { ...request, body };
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const { intent } = normalizeRequest(ctx);
  const { model, modelVariant, requestBody } = intent;
  const { seconds } = videoDurationInput(ctx.config, model, submitCapabilities(model), requestBody.seconds);
  return { seconds, resolution: modelVariant };
}

export function parseSubmitResponse(_ctx, response) {
  const body = plainObject(response.body);
  const id = body && text(body.id);
  if (!id) throw new Error("Video provider did not return a video id");
  const parsed = videoTaskResult(body);
  const result = { taskId: id, taskData: body };
  if (parsed.status === "SUCCESS" || parsed.status === "FAILURE") result.immediate = parsed;
  return result;
}

export function buildQueryRequest(ctx) {
  return {
    url: ctx.baseUrl + "/v1/videos/" + encodeURIComponent(ctx.taskId),
    method: "GET",
    headers: { Authorization: "Bearer " + ctx.apiKey, Accept: "application/json" },
  };
}

export function parseTaskResult(ctx, body) {
  return withVideoDownloadState(ctx?.state, body, videoTaskResult(body));
}

function videoTaskResult(body) {
  const statuses = {
    queued: "QUEUED",
    pending: "QUEUED",
    processing: "IN_PROGRESS",
    in_progress: "IN_PROGRESS",
    completed: "SUCCESS",
    failed: "FAILURE",
    cancelled: "FAILURE",
    canceled: "FAILURE",
  };
  const status = text(body && body.status).toLowerCase();
  const result = { status: Object.prototype.hasOwnProperty.call(statuses, status) ? statuses[status] : "UNKNOWN" };
  if (result.status === "UNKNOWN") result.reason = "Unrecognized video status: " + status;
  if (result.status === "FAILURE") result.reason = text(body && body.error && body.error.message) || "Video generation failed";
  const progress = body && body.progress;
  if (typeof progress === "number" && Number.isFinite(progress) && progress >= 0 && progress < 100) result.progress = progress + "%";
  return result;
}

export function extractUsageOnComplete(task, _result, body) {
  const facts = {};
  if (!plainObject(body)) return null;
  // Providers can report fractional seconds; a zero report is omitted so the host keeps the reserved seconds.
  const reported = body.seconds === undefined ? body.duration : body.seconds;
  if (typeof reported === "number" || text(reported)) {
    const seconds = Number(reported);
    if (Number.isFinite(seconds) && seconds > 0 && seconds <= VIDEO_DURATION_BOUNDS[1]) facts.seconds = seconds;
  }
  if (canonicalModel(task?.model)) {
    const resolution = completedVideoResolution(videoCompletionSources(body));
    if (resolution) facts.resolution = resolution;
  }
  return Object.keys(facts).length ? facts : null;
}

export const listArtifacts = videoArtifacts;
export const buildContentRequest = videoContentRequest;

function videoRequest(body) {
  if (!body || (body.kind !== "json" && body.kind !== "multipart")) throw new Error("JSON or multipart body required");
  if (body.kind === "json") return body.value;
  const req = Object.create(null);
  for (const [name, values] of Object.entries(body.fields || {})) {
    if (values.length !== 1 && !referenceType(name)) throw new Error(name + " must be provided once");
    req[name] = values.length === 1 ? values[0] : values;
  }
  if (req.metadata !== undefined) req.metadata = multipartMetadata(req.metadata);
  return req;
}

function responsesRequest(req) {
  if (!plainObject(req)) throw new Error("Request body must be an object");
  validateResponsesInput(req);
  const content = responsesContent(req.input);
  if (content.hasInvalidImage) throw new Error("Reference images must be non-empty URL strings");
  const normalized = { ...req, prompt: content.prompt || req.prompt };
  let source;
  let topLevelImages = [];
  for (const [field, rawValue] of Object.entries(req)) {
    if (referenceType(field) !== "image") continue;
    delete normalized[field];
    const value = referenceStrings(rawValue, field);
    if (!value.length) continue;
    const images = [...new Set(Array.isArray(value) ? value : [value])];
    if (source && (images.length !== topLevelImages.length || images.some((image, index) => image !== topLevelImages[index]))) {
      throw conflictingReferences("image", source, field);
    }
    source ??= field;
    topLevelImages = images;
  }
  const images = [...new Set([...topLevelImages, ...content.images])];
  if (images.length === 1) normalized.input_reference = images[0];
  else if (images.length > 1) normalized.input_reference = images;
  return normalized;
}

function videoText(ctx) {
  const url = text(ctx?.artifacts?.video?.url);
  if (!url) throw new Error("Video artifact is unavailable");
  const escaped = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return '<video controls src="' + escaped + '"></video>';
}

function renderEvents(ctx, task, previousState) {
  const status = String(task.status || "UNKNOWN").toUpperCase();
  const value = Number(String(task.progress || "").replace("%", ""));
  const progress = Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  const state = { status, progress };
  const repeated = previousState?.status === status;
  if (status === "SUCCESS") {
    if (repeated) return { events: [], state, done: true };
    return { events: [{ type: "output", data: videoText(ctx) }], state, done: true };
  }
  if (status === "FAILURE") {
    const message = task.fail_reason || "Task failed";
    return { events: [{ type: "error", code: "task_failed", message }], state, done: true };
  }
  if (repeated && previousState.progress === progress) return { events: [], state, done: false };
  const event = { type: "progress", message: status.toLowerCase() };
  if (progress !== null) event.progress = progress;
  return { events: [event], state, done: false };
}

function renderFinal(ctx) {
  const content = [{ type: "output_text", text: videoText(ctx), annotations: [], logprobs: [] }];
  return { output: [{ type: "message", status: "completed", role: "assistant", content }], metadata: { vendor: "openai-video" } };
}

export const protocols = {
  openai_video: {
    decodeRequest: function ({ body, model, upstreamModel }) {
      const requestBody = videoRequest(body);
      const files = body.kind === "multipart" ? body.files : undefined;
      return normalizeRequest({ requestBody, model, upstreamModel, files }).intent;
    },
    render: function (_ctx, task) {
      // The host overwrites public identity and status and redacts inline video data.
      return plainObject(task.data) || {};
    },
  },
  openai_responses: {
    decodeRequest: function ({ body, model, upstreamModel }) {
      if (!body || body.kind !== "json") throw new Error("JSON body required");
      return normalizeRequest({ requestBody: responsesRequest(body.value), model, upstreamModel }).intent;
    },
    renderEvents,
    renderFinal,
  },
};
