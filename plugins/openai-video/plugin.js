// Adapted from QuantumNous / new-api's Sora plugin under AGPL-3.0-or-later.
// This independently maintained plugin defines its own model and request contract.

// BEGIN shared video definitions (npm run sync:catalog)

const SEEDANCE = Object.freeze({ family: "seedance", defaultResolution: "720p" });
const WAN = Object.freeze({ family: "wan", defaultResolution: "720p" });
const VIDEO_MODELS = Object.freeze({
  "minimax-h3": Object.freeze({ family: "h3", defaultResolution: "768p" }),
  "seedance-2.0": SEEDANCE,
  "seedance-2.0-fast": SEEDANCE,
  "seedance-2.0-mini": SEEDANCE,
  "seedance-2.5": SEEDANCE,
  "veo-3.1": Object.freeze({ family: "veo", defaultResolution: "720p" }),
  "wan-3.0": WAN,
  "happywan": WAN,
  "happywan-prime": WAN,
  "muse-video": Object.freeze({ family: "muse", defaultResolution: "720p", omitUpstreamSize: true }),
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

function referenceType(field) {
  const name = field.endsWith("[]") ? field.slice(0, -2) : field;
  if (Object.prototype.hasOwnProperty.call(REFERENCE_TYPES, name)) return REFERENCE_TYPES[name];
}

const VIDEO_DURATION_FIELDS = ["seconds", "duration"];
const VIDEO_DURATION_BOUNDS = [1, 3600];

function videoSecondsInRange(seconds, [min, max] = VIDEO_DURATION_BOUNDS) {
  return Number.isInteger(seconds) && seconds >= min && seconds <= max;
}

function parseVideoSeconds(value) {
  const seconds = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  const [min, max] = VIDEO_DURATION_BOUNDS;
  if (!videoSecondsInRange(seconds)) throw new Error("Video duration must be an integer between " + min + " and " + max + " seconds");
  return seconds;
}

function videoChannelConfig(models, { imageOnly = false, capabilities }) {
  function referenceField(type, title) {
    const names = Object.keys(REFERENCE_TYPES).filter((field) => REFERENCE_TYPES[field] === type);
    return { type: "string", title, enum: names.flatMap((field) => [field, field + "[]"]) };
  }

  const count = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const [minimum, maximum] = VIDEO_DURATION_BOUNDS;
  const duration = { type: "integer", minimum, maximum };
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
      properties.durationField = { type: "string", title: { en: "Upstream duration field", zh: "上游时长字段" }, enum: VIDEO_DURATION_FIELDS };
      properties.minSeconds = { ...duration, title: { en: "Minimum duration (seconds)", zh: "最短时长（秒）" } };
      properties.maxSeconds = { ...duration, title: { en: "Maximum duration (seconds)", zh: "最长时长（秒）" } };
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

function videoChannelDurationRange(options, model, defaultDuration) {
  for (const key of ["minSeconds", "maxSeconds"]) {
    const value = options?.[key];
    if (value !== undefined && (!defaultDuration || !videoSecondsInRange(value))) throw new Error("Invalid channel " + key + " for " + model);
  }
  if (!defaultDuration) return;
  const min = options?.minSeconds ?? defaultDuration[0];
  const max = options?.maxSeconds ?? defaultDuration[1];
  if (min > max) throw new Error("Channel duration limits for " + model + " do not allow any supported duration");
  return [min, max];
}

function videoChannelOptions(config, model, capabilities, { seconds, counts, resolution }, defaultDurationMessage) {
  const models = config?.models;
  if (models !== undefined && !plainObject(models)) throw new Error("Invalid channel models configuration");
  const settings = models?.[model];
  const options = settings === undefined ? {} : plainObject(settings);
  if (!options) throw new Error("Invalid channel configuration for " + model);
  // A saved config that no longer passes the schema can still reach the driver.
  const { seconds: defaultDuration, references, referencesByResolution, requiresImage } = capabilities;
  if (options.durationField !== undefined && (!defaultDuration || !VIDEO_DURATION_FIELDS.includes(options.durationField))) {
    throw new Error("Invalid channel durationField for " + model);
  }
  const durationRange = videoChannelDurationRange(options, model, defaultDuration);
  if (durationRange && !videoSecondsInRange(seconds, durationRange)) {
    if (options.minSeconds === undefined && options.maxSeconds === undefined) throw new Error(defaultDurationMessage(durationRange));
    const [min, max] = durationRange;
    const allowed = min === max ? min + (min === 1 ? " second" : " seconds") : min + "–" + max + " seconds";
    throw new Error("Channel requires " + allowed + " for " + model + ". Adjust seconds or duration.");
  }
  const variantLimits = referencesByResolution?.[resolution];
  const defaultCounts = variantLimits ?? references;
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
    const override = options[limitKey];
    const minimum = type === "image" && requiresImage ? 1 : 0;
    if (override !== undefined && (count === undefined || !Number.isSafeInteger(override) || override < minimum)) {
      throw new Error("Invalid channel " + limitKey + " for " + model);
    }
    const limit = override ?? defaultCounts?.[type];
    if (limit === undefined || count <= limit) continue;
    if (override !== undefined) {
      throw new Error("The reference " + label + " limit for " + model + " on this channel is " + limit + ".");
    }
    const media = "reference " + label + "s";
    if (limit === 0) throw new Error(model + " does not support " + media + ".");
    const variant = variantLimits ? " at " + resolution : "";
    throw new Error(model + " supports at most " + limit + " " + media + variant + ".");
  }
  return options;
}

function videoSubmitSize(mode, resolution, dimensions, defaultSize) {
  if (mode === "omit") return undefined;
  if (mode === "pixels") return dimensions;
  if (mode === "resolution") return resolution;
  return defaultSize;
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

function firstVideoHttpURL(...values) {
  // MoeJS has no URL constructor. Accept absolute media URLs without userinfo or fragments.
  for (const value of values) {
    if (typeof value !== "string") continue;
    const url = value.trim();
    if (url.length > 64 * 1024 || /%(?![a-f0-9]{2})/i.test(url)) continue;
    const match = /^https?:\/\/[a-z0-9][a-z0-9.-]*(?::(\d{1,5}))?(?:[/?][^\s\\#]*)?$/i.exec(url);
    if (!match || (match[1] && Number(match[1]) > 65535)) continue;
    return url;
  }
  return "";
}

function videoDownloadSource(data) {
  const { nested, metadata, topLevel } = responseVideoURLs(data);
  return firstVideoHttpURL(data?.download_url, metadata, ...nested, ...topLevel);
}

function videoRedirectTarget(source, location) {
  const url = firstVideoHttpURL(location);
  if (!url || url === source || (/^https:/i.test(source) && /^http:/i.test(url))) return "";
  return url;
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
  "veo-3.1",
  "wan-3.0",
  "happywan",
  "happywan-prime",
  "muse-video",
];

// END shared video definitions

const DEFAULT_SECONDS = 5;
const SEEDANCE_REFERENCE_LIMITS = { image: 9, video: 3, audio: 3 };
const SUBMIT_CAPABILITIES = {
  "happywan": { seconds: [4, 45], references: { image: 50, video: 10, audio: 10 } },
  "wan-3.0": { seconds: [4, 30], references: { image: 10, video: 5, audio: 5 } },
  "seedance-2.0": { seconds: [4, 15], references: SEEDANCE_REFERENCE_LIMITS },
  "seedance-2.0-fast": { seconds: [4, 15] },
  "seedance-2.0-mini": { seconds: [4, 15], references: SEEDANCE_REFERENCE_LIMITS },
  "seedance-2.5": { seconds: [4, 30] },
  "muse-video": { seconds: [2, 10], references: { image: 9, video: 0, audio: 0 }, requiresImage: true },
  "minimax-h3": { seconds: [5, 15], referencesByResolution: { "768p": { image: 9, video: 3, audio: 3 } } },
};
const UNSUPPORTED_PARAMETERS = ["n", "quality", "count", "batch_size"];
const RESERVED_METADATA_KEYS = ["seconds", "duration", "size", "resolution", ...UNSUPPORTED_PARAMETERS];

function submitCapabilities(model) {
  return SUBMIT_CAPABILITIES[model] ?? { seconds: VIDEO_DURATION_BOUNDS };
}

export const meta = {
  apiVersion: 1,
  key: "openai-video",
  name: "OpenAI Video",
  icon: "OpenAI",
  version: "1.0.13",
  author: { name: "QuantumNous" },
  description: { en: "Custom video models via the OpenAI Videos API", zh: "通过 OpenAI Videos 接口调用自定义视频模型" },
  models: PREVIEW_MODELS,
  modelVariants: Object.fromEntries(MODEL_NAMES.map((model) => [model, RESOLUTIONS])),
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
  channelConfig: videoChannelConfig(MODEL_NAMES, { capabilities: submitCapabilities }),
  usageSchema: {},
  usageProfiles: MODEL_NAMES.map((model) => ({
    models: [model],
    schema: { seconds: SECONDS_FIELD, resolution: RESOLUTION_FIELD },
    examples: [{ label: model, facts: { seconds: DEFAULT_SECONDS, resolution: VIDEO_MODELS[model].defaultResolution } }],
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

function requestVideoSize(req, defaultResolution) {
  const fromSize = req.size === undefined ? null : videoSize(req.size, "size");
  const fromResolution = req.resolution === undefined ? null : videoSize(req.resolution, "resolution");
  if (fromSize && fromResolution) {
    const conflict = fromSize.dimensions && fromResolution.dimensions && fromSize.dimensions !== fromResolution.dimensions;
    if (fromSize.resolution !== fromResolution.resolution || conflict) throw new Error("size and resolution must match");
  }
  const resolution = fromSize?.resolution ?? fromResolution?.resolution ?? defaultResolution;
  return { resolution, size: fromSize?.dimensions ?? fromResolution?.dimensions ?? RESOLUTION_DIMENSIONS[resolution] };
}

function requestSeconds(req) {
  const value = req.seconds === undefined ? req.duration : req.seconds;
  if (value === undefined) return DEFAULT_SECONDS;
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
  const output = requestVideoSize(req, VIDEO_MODELS[canonical].defaultResolution);
  const references = normalizeReferences(req, files ?? []);
  const body = { model: canonical, prompt, seconds, size: output.size, ...references.fields };
  if (req.metadata !== undefined) {
    if (!plainObject(req.metadata)) throw new Error("metadata must be an object");
    // Metadata is descriptive, never an alternative source of generation parameters.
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
    modelVariant: output.resolution,
    action,
    requestBody: body,
  };
  return { intent, references, upstreamModel: resolveUpstreamModel(upstreamModel, canonical) };
}

function videoReferenceField(options, field) {
  return options[referenceType(field) + "Field"] ?? field;
}

export function buildSubmitRequest(ctx) {
  const { intent, references, upstreamModel } = normalizeRequest(ctx);
  const { model, modelVariant } = intent;
  const { prompt, seconds, size, metadata } = intent.requestBody;
  const capabilities = submitCapabilities(model);
  const options = videoChannelOptions(
    ctx.config,
    model,
    capabilities,
    { seconds, counts: references.counts, resolution: modelVariant },
    ([min, max]) => model + " supports " + min + "–" + max + " seconds. Adjust seconds or duration."
  );
  if (capabilities.requiresImage && !references.counts.image) throw new Error(model + " requires at least one reference image.");
  const body = { model: upstreamModel, prompt, [options.durationField ?? "seconds"]: seconds };
  const upstreamSize = videoSubmitSize(options.sizeMode, modelVariant, size, VIDEO_MODELS[model].omitUpstreamSize ? undefined : size);
  if (upstreamSize !== undefined) body.size = upstreamSize;
  let formReferences = false;
  for (const [field, urls] of Object.entries(references.fields)) {
    const isArray = Array.isArray(urls);
    for (const url of isArray ? urls : [urls]) validateReferenceURLType(field, url);
    if (field !== "input_reference" || isArray) formReferences = true;
    body[videoReferenceField(options, field)] = urls;
  }
  if (metadata !== undefined) body.metadata = metadata;
  const files = ctx.files ?? [];
  for (const file of files) validateReferenceMediaType(file.field, file.mimeType);
  const headers = { Authorization: "Bearer " + ctx.apiKey, Accept: "application/json" };
  const request = { url: ctx.baseUrl + "/v1/videos", method: "POST", headers, action: intent.action };
  const clientMultipart = /^multipart\/form-data(?:\s*;|$)/i.test(text(ctx.requestHeaders?.["Content-Type"]));
  // A legacy form with one input_reference URL has always submitted JSON.
  if (files.length || (clientMultipart && formReferences)) {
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
  return { seconds: intent.requestBody.seconds, resolution: intent.modelVariant };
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
  const size = parseVideoSize(body.size);
  if (size && canonicalModel(task?.model)) facts.resolution = size.resolution;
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
    ...videoResponseRenderer({
      vendor: "openai-video",
      normalizeUrl: text,
      repeatedSuccess: "ignore",
      artifactUnavailable: "Video artifact is unavailable",
      taskFailed: "Task failed",
    }),
  },
};
