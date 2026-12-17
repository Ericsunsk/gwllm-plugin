// Public profile names stay separate from the provider's model identifiers.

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

const H3_MODEL = "minimax-h3";
const SECONDS_BY_FAMILY = {
  h3: { min: 5, max: 15, default: 5 },
  seedance: { fixed: 5 },
};

const PROFILES = Object.fromEntries(
  MODEL_NAMES.map((name) => {
    const model = VIDEO_MODELS[name];
    return [name, { ...model, seconds: SECONDS_BY_FAMILY[model.family] }];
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

function defaultSeconds(rule) {
  return rule.fixed ?? rule.default;
}

function defaultFacts(model) {
  const profile = PROFILES[model];
  return usageFacts(profile, profile.defaultResolution, profile.seconds && defaultSeconds(profile.seconds));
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
  version: "2.0.13",
  author: { name: "QuantumNous" },
  models: PREVIEW_MODELS,
  modelVariants: Object.fromEntries(MODEL_NAMES.map((model) => [model, RESOLUTIONS])),
  fetchMode: "per_task",
  upstreams: ["vendor", "new_api"],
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

function normalizeResolution(value, defaultResolution) {
  if (value === undefined) return defaultResolution;
  if (typeof value !== "string") return undefined;
  const raw = value.replace(/\s+/g, "");
  return raw ? parseVideoSize(raw)?.resolution : defaultResolution;
}

function validSeconds(seconds, rule) {
  if (rule.fixed !== undefined) return seconds === rule.fixed;
  return Number.isInteger(seconds) && seconds >= rule.min && seconds <= rule.max;
}

function requestDuration(req, model, rule) {
  if (!rule) return undefined;
  const value = req.duration !== undefined ? req.duration : req.seconds;
  if (value === undefined || value === null || value === "") return defaultSeconds(rule);
  const seconds = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (validSeconds(seconds, rule)) return seconds;
  if (rule.fixed !== undefined) throw new Error(model + " duration must be " + rule.fixed + " seconds");
  throw new Error("Video duration must be an integer between " + rule.min + " and " + rule.max + " seconds");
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

function normalizeRequest(req, model, mappedModel) {
  const source = plainObject(req) || {};
  const canonical = canonicalModel(model);
  const profile = canonical ? PROFILES[canonical] : null;
  if (!profile) throw new Error("unsupported video generation model");
  const { prompt, images } = generationInput(source);
  const metadata = plainObject(source.metadata);
  const requested = [source.resolution, source.size, metadata?.resolution].find((value) => value !== undefined && value !== "");
  const resolution = normalizeResolution(requested, profile.defaultResolution);
  if (!resolution) throw new Error("unsupported video resolution");
  if (profile.family === "veo" && source.quality !== undefined) {
    const quality = typeof source.quality === "string" ? source.quality.trim().toLowerCase() || resolution : null;
    if (!RESOLUTIONS.includes(quality)) throw new Error(canonical + " quality must be one of " + RESOLUTIONS.join(", "));
    if (resolution !== quality) throw new Error(canonical + " resolution must match quality");
  }
  if (profile.family === "h3" && !images.length) throw new Error(model + " requires at least one reference image");
  const facts = usageFacts(profile, resolution, requestDuration(source, model, profile.seconds));
  const body = { model: resolveUpstreamModel(mappedModel, canonical), prompt };
  if (facts.seconds !== undefined) body.seconds = facts.seconds;
  body.size = profile.family === "h3" ? resolution.toUpperCase() : resolution;
  if (facts.quality) body.quality = facts.quality;
  if (images.length) body.images = images;
  for (const key of ["aspect_ratio", "ratio", "seed"]) {
    if (source[key] !== undefined) body[key] = source[key];
    else if (metadata && metadata[key] !== undefined) body[key] = metadata[key];
  }
  return { model: canonical, body, facts, action: images.length ? "image_to_video" : "text_to_video" };
}

function submitIntent(req, model, mappedModel) {
  const request = normalizeRequest(req, model, mappedModel);
  return { kind: "submit", model: request.model, modelVariant: request.facts.resolution, action: request.action, requestBody: request.body };
}

function taskID(body) {
  const value = body && (body.id || body.task_id || body.taskId || body.request_id);
  return trimmed(value);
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
      if (validSeconds(seconds, limits)) return seconds;
    }
  }
}

function completedResolution(sources) {
  for (const field of ["resolution", "size"]) {
    for (const source of sources) {
      const resolution = normalizeResolution(source[field]);
      if (resolution) return resolution;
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

export function buildSubmitRequest(ctx) {
  const { model, body, action } = normalizeRequest(ctx.requestBody, selectPublicModel(ctx.model), ctx.upstreamModel);
  if (VIDEO_MODELS[model].omitUpstreamSize) delete body.size;
  const headers = { Accept: "application/json", Authorization: "Bearer " + ctx.apiKey };
  const request = { url: apiRoot(ctx) + "/v1/videos/generations/" + encodeURIComponent(body.model), method: "POST", headers, action };
  const files = Array.isArray(ctx.files) ? ctx.files : [];
  if (files.length && !viaGateway(ctx)) {
    const parts = [];
    for (const key of ["model", "prompt", "seconds", "size", "quality", "ratio", "aspect_ratio", "seed"]) {
      if (body[key] !== undefined && body[key] !== null) parts.push({ name: key, value: body[key] });
    }
    for (const image of body.images || []) {
      if (typeof image === "string" && image.trim()) parts.push({ name: "images", value: image });
    }
    for (const file of files) {
      if (!file || file.field !== "input_reference") throw new Error("unexpected file field: " + (file && file.field));
      parts.push({ name: "input_reference", fileRef: file.ref, filename: file.filename, mimeType: file.mimeType });
    }
    return { ...request, bodyType: "multipart", parts };
  }
  headers["Content-Type"] = "application/json";
  return { ...request, body };
}

export function parseSubmitResponse(_ctx, resp) {
  const body = plainObject(resp.body);
  const id = taskID(body);
  if (!id) throw new Error("Video provider did not return a task id");
  const status = responseStatus(body);
  if (status === "FAILURE") throw new Error(trimmed(body.error && body.error.message) || "Video generation failed");
  return { taskId: id, taskData: body };
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  return normalizeRequest(ctx.requestBody, selectPublicModel(ctx.model), ctx.upstreamModel).facts;
}

export function buildQueryRequest(ctx) {
  return {
    url: apiRoot(ctx) + "/v1/videos/" + encodeURIComponent(ctx.taskId),
    method: "GET",
    headers: { Accept: "application/json", Authorization: "Bearer " + ctx.apiKey },
  };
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
  const url = trimmed([...nested, metadata, ...topLevel].find(Boolean));
  if (url) result.url = url;
  return withVideoDownloadState(ctx?.state, body, result);
}

export const listArtifacts = videoArtifacts;
export const buildContentRequest = videoContentRequest;

export function extractUsageOnComplete(task, _taskResult, body) {
  const model = canonicalModel(task?.model || task?.upstreamModel);
  if (!model || !plainObject(body)) return null;
  const profile = PROFILES[model];
  const sources = [body.output, body.result, body.video, body].filter(plainObject);
  const seconds = profile.seconds && completedSeconds(sources, profile.seconds);
  const facts = usageFacts(profile, completedResolution(sources), seconds);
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
    references.push({ __fileRef: file.ref, encoding: "dataUrl", maxBytes: 20971520 });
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
