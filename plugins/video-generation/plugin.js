// Public profile names stay separate from the provider's model identifiers.

// BEGIN shared video definitions (npm run sync:catalog)

const SEEDANCE = Object.freeze({ family: "seedance", defaultResolution: "720p" });
const WAN = Object.freeze({ family: "wan", defaultResolution: "720p" });
const MUSE = Object.freeze({ family: "muse", defaultResolution: "720p", omitUpstreamSize: true });
const VIDEO_MODELS = Object.freeze({
  "minimax-h3": Object.freeze({ family: "h3", defaultResolution: "768p" }),
  "seedance-2.0": SEEDANCE,
  "seedance-2.0-fast": SEEDANCE,
  "seedance-2.0-mini": SEEDANCE,
  "seedance-2.5": SEEDANCE,
  "seedance-2.6": SEEDANCE,
  "seedance-2.6-flash": SEEDANCE,
  "veo-3.1": Object.freeze({ family: "veo", defaultResolution: "720p" }),
  "wan-3.0": WAN,
  "happywan": WAN,
  "happywan-prime": WAN,
  "muse-video": MUSE,
  "muse-video-2.0": MUSE,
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

function videoOutboundSchema(imageOnly) {
  const { image, video, audio } = VIDEO_REFERENCE_OPTIONS;
  return imageOnly ? { ...VIDEO_OUTBOUND_OPTIONS, ...image } : { ...VIDEO_OUTBOUND_OPTIONS, ...image, ...video, ...audio };
}

function videoSecondsInRange(seconds, [min, max] = VIDEO_DURATION_BOUNDS) {
  return Number.isInteger(seconds) && seconds >= min && seconds <= max;
}

function parseVideoSeconds(value) {
  const seconds = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  const [min, max] = VIDEO_DURATION_BOUNDS;
  if (!videoSecondsInRange(seconds)) throw new Error("Video duration must be an integer between " + min + " and " + max + " seconds");
  return seconds;
}

function videoChannelConfig(models, { imageOnly = false, capabilities, resolutions }) {
  function limitsByResolution(limit, title) {
    const properties = Object.fromEntries(resolutions.map((resolution) => [resolution, { ...limit, title: resolution }]));
    return { type: "object", title, properties };
  }

  const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const [minimum, maximum] = VIDEO_DURATION_BOUNDS;
  const duration = { type: "integer", minimum, maximum };
  const aspectRatio = { type: "string", pattern: VIDEO_ASPECT_RATIO_PATTERN.source, examples: ["16:9", "9:16", "1:1", "21:9", "auto"] };
  const outbound = videoOutboundSchema(imageOnly);
  const modelProperties = {};
  for (const model of models) {
    const { seconds, requiresImage } = capabilities(model);
    const imageCount = { ...count, minimum: requiresImage ? 1 : 0 };
    const properties = {
      ...outbound,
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
  if (!profile.seconds) return { settings };
  const configuredDefault = settings.defaultSeconds;
  if (configuredDefault !== undefined && !videoSecondsInRange(configuredDefault)) throw new Error("Invalid channel defaultSeconds for " + model);
  return { settings, configuredDefault, seconds: requested ?? configuredDefault ?? profile.defaultSeconds };
}

function videoChannelDurationLimits(config, model, profile, resolution, requested) {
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

function videoSubmitDuration(config, model, profile, { requested, resolution }, defaultDurationMessage) {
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

function validateVideoOutboundOption(value, key, model, definition) {
  if (value === undefined || definition?.enum?.includes(value)) return;
  if (definition?.pattern === VIDEO_AUDIO_FIELD_PATTERN.source && typeof value === "string" && VIDEO_AUDIO_FIELD_PATTERN.test(value)) return;
  throw new Error("Invalid channel " + key + " for " + model);
}

function videoSubmitOptions(config, model, profile, input, defaultDurationMessage) {
  const { resolution, counts, automaticMultipart } = input;
  const models = config?.models;
  if (models !== undefined && !plainObject(models)) throw new Error("Invalid channel models configuration");
  const settings = models?.[model];
  if (settings !== undefined && !plainObject(settings)) throw new Error("Invalid channel configuration for " + model);
  const defaults = config?.defaults;
  if (defaults !== undefined && !plainObject(defaults)) throw new Error("Invalid channel defaults configuration");
  const fallback = { ...input.outboundDefaults, ...defaults };
  const options = { ...settings };
  // A saved config that no longer passes the schema can still reach the driver.
  const outbound = videoOutboundSchema(counts.video === undefined);
  if (!profile.seconds) delete outbound.durationField;
  for (const key of Object.keys(outbound)) {
    if (options[key] === undefined) options[key] = fallback[key];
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

function validateVideoMinimumImages(model, minImages, imageCount) {
  if (imageCount >= minImages) return;
  const requirement = minImages === 1 ? "one reference image." : minImages + " reference images on this channel.";
  throw new Error(model + " requires at least " + requirement);
}

function validateVideoReferences(options, model, { references, referencesByResolution, requiresImage }, { counts, resolution, multipart }) {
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

function videoSubmitFrame(options, model, source, frame, { catalog, defaultSizeMode, defaultResolutionCase }) {
  const { resolution, dimensions, requestedSizes } = frame;
  const { sizeMode, resolutionCase, aspectRatioField, autoAspectRatioMode } = options;
  const mode = sizeMode ?? defaultSizeMode;
  let casing = resolutionCase;
  if (sizeMode === undefined && (casing === undefined || casing === "preserve")) casing = defaultResolutionCase;
  const label = casing === "upper" ? resolution.toUpperCase() : resolution;
  const sendsPixels = mode === "pixels";
  let size;
  if (mode === "resolution") size = label;
  if (sendsPixels) size = dimensions ?? catalog.dimensions[resolution];
  const channel = videoChannelAspectRatios(options, model);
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
  let pixels;
  let requestedLabel = false;
  for (const { resolution: requestedResolution, dimensions: requestedPixels } of requestedSizes) {
    if (!requestedResolution) throw new Error("Unsupported video pixel dimensions: " + requestedPixels);
    if (requestedResolution !== resolution) {
      const subject = requestedPixels ? "Requested pixel dimensions" : "Requested video resolution labels";
      throw new Error(subject + " must match the chosen resolution " + resolution);
    }
    if (requestedPixels) {
      if (pixels && pixels !== requestedPixels) throw new Error("Requested pixel dimensions must match each other");
      pixels = requestedPixels;
    } else {
      requestedLabel = true;
    }
  }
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

function videoResponseRenderer({ vendor, normalizeUrl, repeatedSuccess, artifactUnavailable, taskFailed }) {
  function videoUrl(ctx) {
    const url = normalizeUrl(ctx?.artifacts?.video?.url);
    if (!url) throw new Error(artifactUnavailable);
    return url;
  }

  function videoText(ctx) {
    const url = videoUrl(ctx);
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
      if (repeated) {
        if (repeatedSuccess === "validate-artifact") videoUrl(ctx);
        return { events: [], state, done: true };
      }
      return { events: [{ type: "output", data: videoText(ctx) }], state, done: true };
    }
    if (status === "FAILURE") {
      const message = task.fail_reason || taskFailed;
      return { events: [{ type: "error", code: "task_failed", message }], state, done: true };
    }
    if (repeated && previousState.progress === progress) return { events: [], state, done: false };
    const event = { type: "progress", message: status.toLowerCase() };
    if (progress !== null) event.progress = progress;
    return { events: [event], state, done: false };
  }

  function renderFinal(ctx) {
    const content = [{ type: "output_text", text: videoText(ctx), annotations: [], logprobs: [] }];
    return { output: [{ type: "message", status: "completed", role: "assistant", content }], metadata: { vendor } };
  }

  return { renderEvents, renderFinal };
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
];

// END shared video definitions

const H3_MODEL = "minimax-h3";
const SEEDANCE_SECONDS = 5;
const IMAGE_FILE_MAX_BYTES = 20 * 1024 * 1024;
const RULES_BY_FAMILY = {
  h3: { seconds: [5, 15], defaultSeconds: 5, requiresImage: true },
  seedance: { seconds: [SEEDANCE_SECONDS, SEEDANCE_SECONDS], defaultSeconds: SEEDANCE_SECONDS },
};
const PROFILES = Object.fromEntries(
  MODEL_NAMES.map((name) => {
    const model = VIDEO_MODELS[name];
    return [name, { ...model, ...RULES_BY_FAMILY[model.family] }];
  })
);

function modelSchema(model) {
  const profile = PROFILES[model];
  const schema = {};
  if (profile.seconds) schema.seconds = SECONDS_FIELD;
  schema.resolution = RESOLUTION_FIELD;
  if (profile.family === "veo") schema.quality = { modelVariant: true, enum: RESOLUTIONS, description: { en: "Video generation quality", zh: "视频生成画质" } };
  return schema;
}

function usageFacts(profile, resolution, seconds) {
  const facts = {};
  if (profile.seconds && seconds !== undefined) facts.seconds = seconds;
  if (resolution) {
    facts.resolution = resolution;
    if (profile.family === "veo") facts.quality = resolution;
  }
  return facts;
}

function defaultFacts(model) {
  const profile = PROFILES[model];
  return usageFacts(profile, profile.defaultResolution, profile.defaultSeconds);
}

const h3Defaults = defaultFacts(H3_MODEL);

export const meta = {
  apiVersion: 1,
  key: "video-generation",
  name: "Video Generation",
  description: {
    en: "Video generation",
    zh: "视频生成",
  },
  version: "2.0.21",
  author: { name: "QuantumNous" },
  models: PREVIEW_MODELS,
  modelVariants: Object.fromEntries(MODEL_NAMES.map((model) => [model, RESOLUTIONS])),
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  channelConfig: videoChannelConfig(MODEL_NAMES, { imageOnly: true, capabilities: (model) => PROFILES[model], resolutions: RESOLUTIONS }),
  usageSchema: modelSchema(H3_MODEL),
  usageExamples: [{ label: "H3 " + h3Defaults.resolution.toUpperCase() + " " + h3Defaults.seconds + "s", facts: h3Defaults }],
  usageProfiles: MODEL_NAMES.map((model) => ({ models: [model], schema: modelSchema(model), examples: [{ label: model, facts: defaultFacts(model) }] })),
  routes: [
    { method: "POST", path: "/video-generation/v1/videos/generations/:model", type: "submit", decode: "createTask", render: "taskCreated" },
    { method: "GET", path: "/video-generation/v1/videos/:task_id", type: "query", render: "taskStatus" },
  ],
  protocols: [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"],
};

function trimmed(value) {
  return String(value || "").trim();
}

function selectPublicModel(...candidates) {
  for (const value of candidates) {
    if (value === undefined) continue;
    if (typeof value !== "string") throw new Error("unsupported video generation model");
    const model = value.trim();
    if (model) return model;
  }
  throw new Error("model is required");
}

function viaGateway(ctx) {
  return Boolean(ctx && ctx.upstream && ctx.upstream.kind === "new_api");
}

function apiRoot(ctx) {
  return ctx.baseUrl + (viaGateway(ctx) ? "/video-generation" : "");
}

function requestDuration(req, profile) {
  if (!profile.seconds) return;
  const value = req.duration === "" ? req.seconds : (req.duration ?? req.seconds);
  if (value === undefined || value === null || value === "") return;
  return parseVideoSeconds(value);
}

function generationInput(req) {
  const content = responsesContent(req.input);
  // Keep usable Responses input even when hasInvalidImage is set. openai-video rejects the whole request.
  const prompt = trimmed(req.prompt) || content.prompt;
  const images = [];
  for (const source of [req.input_reference, req.image].concat(req.images || [])) {
    for (const value of Array.isArray(source) ? source : [source]) {
      if (value && typeof value === "object" ? value.__fileRef : trimmed(value)) images.push(value);
    }
  }
  const references = images.concat(content.images);
  if (!prompt && !references.length) throw new Error("input is required");
  return { prompt, images: references.filter((value, index) => references.indexOf(value) === index) };
}

function requestVideoSize(source, defaultResolution) {
  const metadataResolution = plainObject(source.metadata)?.resolution;
  const sizeFields = {};
  const requestedSizes = [];
  let preferred;
  let size;
  for (const [field, value] of Object.entries({ resolution: source.resolution, size: source.size, metadataResolution })) {
    if (value === undefined || value === "") continue;
    const raw = typeof value === "string" ? value.replace(/\s+/g, "").toLowerCase() : undefined;
    const parsed = parseVideoSize(raw);
    if (!preferred) {
      if (raw === undefined || (raw && !parsed)) throw new Error("unsupported video resolution");
      preferred = parsed ?? { resolution: defaultResolution };
      // A whitespace-only preferred field selects the model default under the legacy precedence.
      sizeFields[field] = raw || value;
    }
    if (parsed || (raw && /^[0-9]+x[0-9]+$/.test(raw))) {
      sizeFields[field] = raw;
      requestedSizes.push(parsed ?? { dimensions: raw });
    }
    if (field === "size") size = parsed;
  }
  const resolution = preferred?.resolution ?? defaultResolution;
  const dimensions = preferred?.dimensions ?? (size?.resolution === resolution ? size.dimensions : undefined);
  return { resolution, dimensions, requestedSizes, sizeFields };
}

function normalizeRequest(req, model, mappedModel) {
  const source = plainObject(req) || {};
  const canonical = canonicalModel(model);
  const profile = canonical ? PROFILES[canonical] : null;
  if (!profile) throw new Error("unsupported video generation model");
  const { prompt, images } = generationInput(source);
  const metadata = plainObject(source.metadata);
  const frame = requestVideoSize(source, profile.defaultResolution);
  const { resolution } = frame;
  if (profile.family === "veo" && source.quality !== undefined) {
    const quality = typeof source.quality === "string" ? source.quality.trim().toLowerCase() || resolution : null;
    if (!RESOLUTIONS.includes(quality)) throw new Error(canonical + " quality must be one of " + RESOLUTIONS.join(", "));
    if (resolution !== quality) throw new Error(canonical + " resolution must match quality");
  }
  const facts = usageFacts(profile, resolution, requestDuration(source, profile));
  const body = { model: resolveUpstreamModel(mappedModel, canonical), prompt };
  if (facts.seconds !== undefined) body.seconds = facts.seconds;
  if (facts.quality) body.quality = facts.quality;
  if (images.length) body.images = images;
  const seed = source.seed !== undefined ? source.seed : metadata?.seed;
  if (seed !== undefined) body.seed = seed;
  return {
    model: canonical,
    body,
    facts,
    frame,
    action: images.length ? "image_to_video" : "text_to_video",
  };
}

function submitIntent(req, model, mappedModel) {
  const request = normalizeRequest(req, model, mappedModel);
  if (PROFILES[request.model].requiresImage) validateVideoMinimumImages(model, 1, request.body.images?.length ?? 0);
  const { metadataResolution, ...sizeFields } = request.frame.sizeFields;
  Object.assign(request.body, sizeFields, videoAspectRatioFields(req));
  const metadataFields = videoAspectRatioFields(plainObject(req.metadata));
  if (metadataResolution !== undefined) metadataFields.resolution = metadataResolution;
  if (Object.keys(metadataFields).length) request.body.metadata = metadataFields;
  return { kind: "submit", model: request.model, modelVariant: request.facts.resolution, action: request.action, requestBody: request.body };
}

function taskID(body) {
  for (const field of ["id", "task_id", "taskId", "request_id"]) {
    const value = body?.[field];
    if (Number.isFinite(value)) return String(value);
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (id) return id;
  }
  return "";
}

function responseStatus(body) {
  const status = trimmed(body && (body.status || body.state || body.task_status)).toLowerCase();
  if (["queued", "pending", "created", "submitted", "processing", "running", "in_progress"].includes(status)) return "IN_PROGRESS";
  if (["success", "succeeded", "completed", "complete", "done"].includes(status)) return "SUCCESS";
  if (["failed", "failure", "cancelled", "canceled", "error"].includes(status)) return "FAILURE";
  return "UNKNOWN";
}

function completedSeconds(sources, limits) {
  for (const source of sources) {
    for (const value of [source.duration, source.seconds, source.output_seconds]) {
      if (typeof value !== "number" && typeof value !== "string") continue;
      const seconds = Number(value);
      if (videoSecondsInRange(seconds, limits)) return seconds;
    }
  }
}

export const native = {
  createTask: function (ctx) {
    if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
    const body = plainObject(ctx.body.value);
    if (!body) throw new Error("request body must be an object");
    const model = selectPublicModel(ctx.params?.model, body.model);
    return submitIntent(body, model, model);
  },
  taskCreated: function (_ctx, task) {
    return Object.assign({}, plainObject(task.data) || {}, { id: task.task_id });
  },
  taskStatus: function (_ctx, task) {
    const data = plainObject(task.data) || {};
    return Object.assign({}, data, { id: task.task_id, status: task.status === "SUCCESS" ? "completed" : task.status === "FAILURE" ? "failed" : "processing" });
  },
  error: function (_ctx, error) {
    return { error: { message: error.message, code: error.code || "video_generation_error" } };
  },
};

function imageFilePlaceholder(file) {
  return { __fileRef: file.ref, encoding: "dataUrl", maxBytes: IMAGE_FILE_MAX_BYTES };
}

function jsonReferenceImages(images, files) {
  const uploads = new Map();
  for (const file of files) {
    if (typeof file.ref !== "string" || !file.ref.trim() || uploads.has(file.ref)) throw new Error("Invalid or repeated file reference");
    if (file.size > IMAGE_FILE_MAX_BYTES) throw new Error("Reference image exceeds the 20 MiB file limit");
    uploads.set(file.ref, imageFilePlaceholder(file));
  }
  const references = images.map((image) => {
    if (typeof image === "string") {
      validateReferenceURLType("images", image);
      return image;
    }
    const upload = uploads.get(image?.__fileRef);
    if (!upload) throw new Error("Invalid or repeated file reference in images");
    uploads.delete(image.__fileRef);
    return upload;
  });
  return references.concat([...uploads.values()]);
}

export function buildSubmitRequest(ctx) {
  const source = plainObject(ctx.requestBody) ?? {};
  const { model, body: normalizedBody, frame, action } = normalizeRequest(source, selectPublicModel(ctx.model), ctx.upstreamModel);
  const { seconds: requested, images = [], ...body } = normalizedBody;
  const files = viaGateway(ctx) ? [] : (ctx.files ?? []);
  const references = files.length ? images.filter((image) => typeof image === "string" && image.trim()) : images;
  const profile = PROFILES[model];
  const { options, seconds, multipart } = videoSubmitOptions(
    ctx.config,
    model,
    profile,
    { requested, resolution: frame.resolution, counts: { image: references.length + files.length }, automaticMultipart: files.length > 0 },
    ([min, max]) =>
      min === max ? model + " duration must be " + min + " seconds" : "Video duration must be an integer between " + min + " and " + max + " seconds"
  );
  const { size, aspectRatioConfigured, ratioFields } = videoSubmitFrame(options, model, source, frame, {
    catalog: VIDEO_RESOLUTION_CATALOG,
    defaultSizeMode: profile.omitUpstreamSize ? "omit" : "resolution",
    defaultResolutionCase: profile.family === "h3" ? "upper" : "lower",
  });
  if (aspectRatioConfigured) Object.assign(body, ratioFields);
  else Object.assign(body, videoAspectRatioFields(plainObject(source.metadata)), videoAspectRatioFields(source));
  const sizeField = options.sizeField ?? "size";
  if (size !== undefined) body[sizeField] = size;
  const durationField = options.durationField ?? "seconds";
  if (seconds !== undefined) body[durationField] = seconds;
  const imageField = options.imageField ?? "images";
  const headers = { Accept: "application/json", Authorization: "Bearer " + ctx.apiKey };
  const request = { url: apiRoot(ctx) + "/v1/videos/generations/" + encodeURIComponent(body.model), method: "POST", headers, action };
  for (const file of files) {
    if (!file || file.field !== "input_reference") throw new Error("unexpected file field: " + (file && file.field));
    validateReferenceMediaType(file.field, file.mimeType);
  }
  if (multipart) {
    const parts = [];
    for (const key of ["model", "prompt", durationField, sizeField, "quality", "ratio", "aspect_ratio", "seed"]) {
      if (body[key] !== undefined && body[key] !== null) parts.push({ name: key, value: body[key] });
    }
    for (const image of references) {
      if (typeof image !== "string") throw new Error("Invalid reference image for multipart submission");
      validateReferenceURLType("images", image);
      parts.push({ name: imageField, value: image });
    }
    for (const file of files) {
      parts.push({ name: options.imageField ?? file.field, fileRef: file.ref, filename: file.filename, mimeType: file.mimeType });
    }
    return { ...request, bodyType: "multipart", parts };
  }
  if (options.submitFormat === "json") validateNoVideoFileReferences(body);
  const jsonImages = options.submitFormat === "json" ? jsonReferenceImages(images, files) : references;
  if (jsonImages.length) body[imageField] = videoSubmitReferences(jsonImages, options, imageField, "image");
  headers["Content-Type"] = "application/json";
  return { ...request, body };
}

export function parseSubmitResponse(ctx, resp) {
  const body = plainObject(resp.body);
  const id = taskID(body);
  if (!id) throw new Error("Video provider did not return a task id");
  const status = responseStatus(body);
  if (status === "FAILURE") throw new Error(trimmed(body.error && body.error.message) || "Video generation failed");
  const result = { taskId: id, taskData: body };
  const model = canonicalModel(ctx?.model);
  // Polling uses the duration range selected at submission even after a channel edit.
  if (model) {
    const profile = PROFILES[model];
    const { resolution } = requestVideoSize(ctx.requestBody ?? {}, profile.defaultResolution);
    const { range: durationRange } = videoChannelDurationLimits(ctx.config, model, profile, resolution);
    if (durationRange) result.state = { durationRange };
  }
  return result;
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const requestedModel = selectPublicModel(ctx.model);
  const { model, body, facts } = normalizeRequest(ctx.requestBody, requestedModel, ctx.upstreamModel);
  const profile = PROFILES[model];
  if (profile.requiresImage) validateVideoMinimumImages(requestedModel, 1, body.images?.length ?? 0);
  const { seconds } = videoDurationInput(ctx.config, model, profile, facts.seconds);
  return seconds === undefined ? facts : { ...facts, seconds };
}

export function buildQueryRequest(ctx) {
  return {
    url: apiRoot(ctx) + "/v1/videos/" + encodeURIComponent(ctx.taskId),
    method: "GET",
    headers: { Accept: "application/json", Authorization: "Bearer " + ctx.apiKey },
  };
}

function isIPv6Literal(address) {
  const sides = address.split("::");
  if (sides.length > 2) return false;
  const groups = sides.flatMap((side) => (side ? side.split(":") : []));
  if (groups[groups.length - 1]?.includes(".")) {
    const tail = groups.pop();
    const bytes = tail.split(".");
    if (!address.endsWith(tail) || bytes.length !== 4 || !bytes.every((byte) => /^(0|[1-9]\d{0,2})$/.test(byte) && Number(byte) <= 255)) return false;
    groups.push("0", "0");
  }
  return groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group)) && (sides.length === 2 ? groups.length < 8 : groups.length === 8);
}

function isVideoResultDomain(host) {
  try {
    // Check compatibility characters that can map to authority delimiters.
    const domain = decodeURIComponent(host).normalize("NFKC");
    return !/\s/.test(domain) && /^[a-z0-9\u00a0-\uffff][a-z0-9.\u00a0-\uffff-]*$/i.test(domain);
  } catch {
    return false;
  }
}

function firstVideoResultURL(...values) {
  for (const value of values) {
    const parsed = parseVideoHttpURL(value);
    // oxlint-disable-next-line no-control-regex -- Reject raw control characters in URLs.
    if (!parsed || /[\s\\\u0000-\u001f\u007f]/.test(parsed.url)) continue;
    const { url, host } = parsed;
    if (host.startsWith("[") ? isIPv6Literal(host.slice(1, -1)) : isVideoResultDomain(host)) return url;
  }
  return "";
}

export function parseTaskResult(ctx, body) {
  const status = responseStatus(body);
  const result = { status: status };
  if (status === "UNKNOWN") result.reason = "unrecognized status: " + String((body && (body.status || body.state)) || "");
  if (status === "FAILURE")
    result.reason = trimmed(body && body.error && body.error.message) || trimmed(body && (body.message || body.error_message)) || "video generation failed";
  const progress = Number(body && body.progress);
  if (Number.isFinite(progress) && progress >= 0 && progress < 100) result.progress = progress + "%";
  const { nested, metadata, topLevel } = responseVideoURLs(body);
  const url = firstVideoResultURL(...nested, metadata, ...topLevel);
  if (url) result.url = url;
  return withVideoDownloadState(ctx?.state, body, result);
}

export const listArtifacts = videoArtifacts;
export const buildContentRequest = videoContentRequest;

export function extractUsageOnComplete(task, _taskResult, body) {
  const model = canonicalModel(task?.model || task?.upstreamModel);
  if (!model || !plainObject(body)) return null;
  const profile = PROFILES[model];
  const sources = videoCompletionSources(body);
  const seconds = profile.seconds && completedSeconds(sources, task?.state?.durationRange ?? profile.seconds);
  const facts = usageFacts(profile, completedVideoResolution(sources), seconds);
  return Object.keys(facts).length ? facts : null;
}

function videoRequest(body) {
  if (!body || (body.kind !== "json" && body.kind !== "multipart")) throw new Error("JSON or multipart body required");
  if (body.kind === "json") {
    if (!plainObject(body.value)) throw new Error("JSON object required");
    return body.value;
  }
  const req = {};
  for (const [name, values] of Object.entries(body.fields || {})) {
    if (values.length !== 1) throw new Error(name + " must be provided once");
    req[name] = values[0];
  }
  const references = req.input_reference ? [req.input_reference] : [];
  for (const file of body.files || []) {
    if (file.field !== "input_reference") throw new Error("unexpected file field: " + file.field);
    validateReferenceMediaType(file.field, file.mimeType);
    references.push(imageFilePlaceholder(file));
  }
  if (references.length) req.input_reference = references;
  if (req.metadata !== undefined) {
    req.metadata = multipartMetadata(req.metadata);
    if (!plainObject(req.metadata)) throw new Error("metadata must be a JSON object string");
  }
  return req;
}

function protocolSubmitIntent(req, model, upstreamModel) {
  for (const [field, value] of Object.entries(req)) {
    if (!referenceType(field) || field === "input_reference" || field === "image" || field === "images") continue;
    if (value === undefined || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && !value.length)) continue;
    throw new Error("Video Generation does not support " + field);
  }
  const intent = submitIntent(req, model, upstreamModel);
  for (const image of intent.requestBody.images ?? []) validateReferenceURLType("images", image);
  return intent;
}

export const protocols = {
  openai_video: {
    decodeRequest: function (ctx) {
      return protocolSubmitIntent(videoRequest(ctx.body), ctx.model, ctx.upstreamModel);
    },
    render: openaiVideoRenderer,
  },
  openai_responses: {
    decodeRequest: function (ctx) {
      if (!ctx.body || ctx.body.kind !== "json") throw new Error("JSON body required");
      const req = plainObject(ctx.body.value);
      if (!req) throw new Error("request body must be an object");
      const model = selectPublicModel(ctx.model, req.model, resolveUpstreamModel(ctx.upstreamModel));
      validateResponsesInput(req);
      return protocolSubmitIntent(req, model, ctx.upstreamModel);
    },
    ...videoResponseRenderer({
      vendor: "video-generation",
      normalizeUrl: trimmed,
      repeatedSuccess: "validate-artifact",
      artifactUnavailable: "video artifact is unavailable",
      taskFailed: "task failed",
    }),
  },
};

function openaiVideoRenderer(_ctx, task) {
  const statuses = { NOT_START: "queued", SUBMITTED: "queued", QUEUED: "queued", IN_PROGRESS: "in_progress", SUCCESS: "completed", FAILURE: "failed" };
  const output = {
    id: task.task_id,
    object: "video",
    model: (task.properties || {}).origin_model_name || "",
    status: statuses[task.status] || "unknown",
    progress: Number(String(task.progress || "0").replace("%", "")),
    created_at: Number(task.created_at || 0),
  };
  if (task.finished_at || task.updated_at) output.completed_at = Number(task.finished_at || task.updated_at);
  if (task.status === "FAILURE") output.error = { code: "video_generation_failed", message: task.fail_reason || "video generation failed" };
  return output;
}
