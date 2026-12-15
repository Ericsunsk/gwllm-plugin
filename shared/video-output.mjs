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

export function resolveVideoRedirect(data) {
  const { nested, metadata, topLevel } = responseVideoURLs(data);
  const url = firstVideoHttpURL(data?.download_url, metadata, ...nested, ...topLevel);
  if (!url) return "";
  let response;
  try {
    // The host returns redirects as-is. A ranged GET also works on GET-only download routes.
    response = globalThis.utils.fetch({ url, method: "GET", headers: { Range: "bytes=0-0" } });
  } catch {
    return "";
  }
  if (![301, 302, 303, 307, 308].includes(response?.status)) return "";
  const direct = firstVideoHttpURL(response.headers?.Location ?? response.headers?.location);
  if (direct === url || (/^https:/i.test(url) && /^http:/i.test(direct))) return "";
  return direct;
}

export function videoContentRequest(ctx) {
  if (ctx?.artifactKey !== "video") throw new Error("artifact_not_found");
  const method = ctx.clientRequest?.method;
  if (method !== "GET" && method !== "HEAD") throw new Error("Unsupported content method");
  const url = resolveVideoRedirect(ctx.data);
  if (url) return { url, method, credentialless: true };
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
