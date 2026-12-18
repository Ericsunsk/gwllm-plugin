export function videoArtifacts(task) {
  return task.status === "SUCCESS" ? [{ key: "video", type: "video", mimeType: "video/mp4" }] : [];
}

export function responseVideoURLs(body) {
  const output = body?.output || body?.result || body?.video;
  return {
    nested: [output?.url, output?.video_url, output?.download_url],
    metadata: body?.metadata?.url,
    topLevel: [body?.video_url, body?.output_url, body?.url],
  };
}

export function videoCompletionSources(body) {
  return [body.output, body.result, body.video, body].filter((source) => source && typeof source === "object" && !Array.isArray(source));
}

export function firstVideoHttpURL(...values) {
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

export function videoDownloadSource(data) {
  const { nested, metadata, topLevel } = responseVideoURLs(data);
  return firstVideoHttpURL(data?.download_url, metadata, ...nested, ...topLevel);
}

export function videoRedirectTarget(source, location) {
  const url = firstVideoHttpURL(location);
  if (!url || url === source || (/^https:/i.test(source) && /^http:/i.test(url))) return "";
  return url;
}

export function videoCacheDirectives(value) {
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

export function videoCacheDeltaMilliseconds(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value.trim())) return NaN;
  const milliseconds = Number(value) * 1000;
  return Number.isSafeInteger(milliseconds) ? milliseconds : NaN;
}

export function videoCacheDate(value) {
  if (typeof value !== "string") return NaN;
  const date = value.trim();
  const timestamp = Date.parse(date);
  return new Date(timestamp).toUTCString() === date ? timestamp : NaN;
}

export function videoRedirectExpiresAt(headers, requestedAt, receivedAt) {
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

export function resolveVideoRedirect(source) {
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

export function savedVideoRedirect(state, source) {
  const saved = state?.videoDownload;
  if (!saved || saved.source !== source || !Number.isFinite(saved.expiresAt) || saved.expiresAt <= Date.now()) return "";
  const url = videoRedirectTarget(source, saved.url);
  return url.includes("?") ? "" : url;
}

export function withVideoDownloadState(state, data, result) {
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

export function videoContentRequest(ctx) {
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

export function videoResponseRenderer({ vendor, normalizeUrl, repeatedSuccess, artifactUnavailable, taskFailed }) {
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
