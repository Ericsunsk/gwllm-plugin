import assert from "node:assert/strict";
import test from "node:test";
import * as plugin from "../plugins/video-generation/plugin.js";

const base = { baseUrl: "https://upstream.example", apiKey: "test-key", model: "minimax-h3", upstreamModel: "mapped/provider-id" };
const image = "https://cdn.example/reference.jpg";

const surfaces = {
  native: (body, model) => plugin.native.createTask({ params: { model }, body: { kind: "json", value: body } }),
  responses: (body, model) => plugin.protocols.openai_responses.decodeRequest({ model, body: { kind: "json", value: body } }),
  video: (body, model) => plugin.protocols.openai_video.decodeRequest({ model, body: { kind: "json", value: body } }),
};

test("public model IDs are canonical, old Wan spelling is rejected and upstream identifiers stay opaque", () => {
  assert.equal(plugin.meta.version, "2.0.6");
  for (const decode of Object.values(surfaces)) {
    assert.throws(() => decode({ prompt: "p" }, "wan3.0"), /unsupported video generation model/);
    const intent = decode({ prompt: "p", images: [image] }, "MINIMAX-H3");
    assert.equal(intent.model, "minimax-h3");
    const upstreamModel = "Vendor/MiniMax-H3_Wan3.0";
    const ctx = { ...base, model: intent.model, upstreamModel, requestBody: intent.requestBody };
    assert.equal(plugin.buildSubmitRequest(ctx).body.model, upstreamModel);
    assert.match(plugin.buildSubmitRequest(ctx).url, /Vendor%2FMiniMax-H3_Wan3\.0$/);
    const wan = decode({ prompt: "p" }, "wan-3.0");
    assert.equal(wan.model, "wan-3.0");
  }
});

for (const [name, decode] of Object.entries(surfaces)) {
  test(`${name}: H3 resolution routing preserves mapped ID, normalized usage and request fields`, () => {
    for (const [input, resolution] of [
      ["768P", "768p"],
      ["1080P", "1080p"],
      ["1920x1080", "1080p"],
      ["1080x1920", "1080p"],
      ["1440P", "1440p"],
    ]) {
      const intent = decode({ prompt: "p", images: [image], size: input, duration: 10, metadata: { ratio: "16:9", seed: 0 } }, "minimax-h3");
      assert.equal(intent.model, "minimax-h3");
      assert.equal(intent.modelVariant, resolution);
      const ctx = { ...base, requestBody: intent.requestBody };
      const request = plugin.buildSubmitRequest(ctx);
      assert.equal(request.url, "https://upstream.example/v1/videos/generations/mapped%2Fprovider-id");
      assert.deepEqual(request.body, {
        model: base.upstreamModel,
        prompt: "p",
        seconds: 10,
        size: resolution.toUpperCase(),
        images: [image],
        ratio: "16:9",
        seed: 0,
      });
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: 10, resolution });
      assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { output: { seconds: 10, resolution: input } }), { seconds: 10, resolution });
    }
  });
}

test("model profiles normalize Seedance variants and enforce fixed duration and Veo quality", () => {
  for (const [model, resolutions] of Object.entries(plugin.meta.modelVariants)) {
    const profile = plugin.meta.usageProfiles.find((entry) => entry.models.includes(model));
    const defaultResolution = model === "minimax-h3" ? "768p" : "720p";
    for (const decode of Object.values(surfaces)) {
      const defaults = decode({ prompt: "p", images: model === "minimax-h3" ? [image] : [] }, model);
      assert.equal(defaults.modelVariant, defaultResolution);
      const ctx = { ...base, model, requestBody: defaults.requestBody };
      assert.equal(plugin.buildSubmitRequest(ctx).body.size, model === "minimax-h3" ? "768P" : "720p");
      assert.deepEqual(plugin.extractUsage(ctx), profile.examples[0].facts);
    }
    for (const resolution of resolutions) {
      const body = { prompt: "p", resolution, images: model === "minimax-h3" ? [image] : [] };
      if (model === "veo-3.1") body.quality = resolution;
      const intent = surfaces.video(body, model);
      const ctx = { ...base, model, requestBody: intent.requestBody };
      const request = plugin.buildSubmitRequest(ctx);
      assert.equal(intent.modelVariant, resolution);
      assert.equal(request.body.model, base.upstreamModel);
      assert.equal(plugin.extractUsage(ctx).resolution, resolution);
      if (model.startsWith("seedance")) assert.equal(request.body.seconds, 5);
      if (model === "veo-3.1") assert.equal(plugin.extractUsage(ctx).quality, resolution);
    }
  }
  assert.throws(() => surfaces.video({ prompt: "p", seconds: 6 }, "seedance-2.5"), /duration must be 5/);
  assert.equal(surfaces.video({ prompt: "p", size: "1080p" }, "seedance-2.0-fast").modelVariant, "1080p");
  assert.throws(() => surfaces.video({ prompt: "p", size: "1080p", quality: "720p" }, "veo-3.1"), /resolution must match quality/);
});

test("HappyWan models use Wan resolution-only billing across native and host protocols", () => {
  for (const model of ["happywan", "happywan-prime"]) {
    for (const decode of Object.values(surfaces)) {
      const intent = decode({ prompt: "p", size: "2160x3840", seconds: 10 }, model.toUpperCase());
      assert.equal(intent.model, model);
      assert.equal(intent.modelVariant, "4k");
      const ctx = { ...base, model: intent.model, requestBody: intent.requestBody };
      const request = plugin.buildSubmitRequest(ctx);
      assert.equal(request.url, "https://upstream.example/v1/videos/generations/mapped%2Fprovider-id");
      assert.deepEqual(request.body, { model: base.upstreamModel, prompt: "p", size: "4k" });
      assert.deepEqual(plugin.extractUsage(ctx), { resolution: "4k" });
      assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { output: { duration: 10, size: "1920x1080" } }), { resolution: "1080p" });
    }
  }
});

test("Wan 3.0 shares resolution candidates across native and host protocols and rejects unsupported sizes", () => {
  for (const decode of Object.values(surfaces)) {
    assert.equal(decode({ prompt: "p" }, "wan-3.0").modelVariant, "720p");
    for (const size of ["8K", "7680x4320", "4320x7680"]) {
      assert.throws(() => decode({ prompt: "p", size }, "wan-3.0"), /[Uu]nsupported video (size|resolution)/);
    }
    for (const size of ["480P", "854x480", "480x854"]) {
      const intent = decode({ prompt: "p", size }, "wan-3.0");
      const ctx = { ...base, model: intent.model, requestBody: intent.requestBody };
      const request = plugin.buildSubmitRequest(ctx);
      assert.equal(intent.modelVariant, "480p");
      assert.equal(request.body.model, base.upstreamModel);
      assert.equal(request.body.size, "480p");
      assert.deepEqual(plugin.extractUsage(ctx), { resolution: "480p" });
      assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { output: { size } }), { resolution: "480p" });
    }
  }
  const wan = { ...base, model: "wan-3.0", requestBody: { prompt: "p", size: "8k" } };
  assert.throws(() => plugin.buildSubmitRequest(wan), /[Uu]nsupported video (size|resolution)/);
  assert.throws(() => plugin.extractUsage(wan), /[Uu]nsupported video (size|resolution)/);
  assert.equal(plugin.extractUsageOnComplete(wan, {}, { output: { size: "8k" } }), null);
});

test("Seedance 2.5 accepts shared 1440p, and Veo 3.1 routes and bills 4k consistently", () => {
  const profile = plugin.meta.usageProfiles.find((entry) => entry.models.includes("veo-3.1"));
  assert.deepEqual(profile.schema.quality.enum, plugin.meta.modelVariants["veo-3.1"]);
  assert.equal(profile.schema.quality.modelVariant, true);
  assert.deepEqual(Object.keys(profile.schema), ["resolution", "quality"]);
  for (const decode of Object.values(surfaces)) {
    assert.equal(decode({ prompt: "p", size: "1440p" }, "seedance-2.5").modelVariant, "1440p");
    const defaults = decode({ prompt: "p" }, "veo-3.1");
    assert.equal(defaults.modelVariant, "720p");
    assert.deepEqual(plugin.extractUsage({ ...base, model: "veo-3.1", requestBody: defaults.requestBody }), profile.examples[0].facts);
    for (const size of ["4K", "3840x2160", "2160x3840"]) {
      const intent = decode({ prompt: "p", size }, "veo-3.1");
      const ctx = { ...base, model: intent.model, requestBody: intent.requestBody };
      assert.equal(intent.modelVariant, "4k");
      assert.deepEqual(plugin.buildSubmitRequest(ctx).body, { model: base.upstreamModel, prompt: "p", size: "4k", quality: "4k" });
      assert.deepEqual(plugin.extractUsage(ctx), { resolution: "4k", quality: "4k" });
      assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { output: { size } }), { resolution: "4k", quality: "4k" });
    }
    assert.throws(() => decode({ prompt: "p", size: "4k", quality: "1080p" }, "veo-3.1"), /resolution must match quality/);
  }
  const seedance = { ...base, model: "seedance-2.5", requestBody: { prompt: "p", size: "8k" } };
  assert.throws(() => plugin.buildSubmitRequest(seedance), /[Uu]nsupported video (size|resolution)/);
  assert.throws(() => plugin.extractUsage(seedance), /[Uu]nsupported video (size|resolution)/);
  assert.equal(plugin.extractUsageOnComplete(seedance, {}, { output: { size: "8k" } }), null);
});

test("billing quantities reject invalid durations and use only valid reported completion facts", () => {
  for (const seconds of [-1, 0, 4, 16, 1.5, "NaN", Infinity, 3601]) {
    assert.throws(() => surfaces.video({ prompt: "p", images: [image], seconds }, "minimax-h3"), /duration/);
  }
  assert.throws(() => surfaces.video({ prompt: "p" }, "minimax-h3"), /reference image/);
  assert.equal(plugin.extractUsage({ ...base, usagePurpose: "billing_ratios" }), null);
  assert.equal(plugin.extractUsageOnComplete(base, {}, { output: { seconds: 999999, resolution: "broken" } }), null);
  assert.deepEqual(plugin.extractUsageOnComplete({ model: "seedance-2.0" }, {}, { output: { seconds: 6, resolution: "720p" } }), { resolution: "720p" });
  const veo = { model: "veo-3.1", requestBody: { prompt: "p", size: "720p", quality: "720p" } };
  const reserved = plugin.extractUsage(veo);
  assert.deepEqual(reserved, { resolution: "720p", quality: "720p" });
  for (const [size, expected] of [
    ["1080p", { resolution: "1080p", quality: "1080p" }],
    ["720p", reserved],
    ["8k", null],
    [undefined, null],
  ]) {
    const completed = plugin.extractUsageOnComplete(veo, { status: "SUCCESS" }, { output: { size } });
    assert.deepEqual(completed, expected);
    assert.deepEqual({ ...reserved, ...completed }, expected || reserved);
  }
});

test("H3 settles duration and resolution independently across nested and top-level completion fields", () => {
  const task = { model: "minimax-h3" };
  const completed = (body) => plugin.extractUsageOnComplete(task, { status: "SUCCESS" }, body);
  for (const key of ["output", "result", "video"]) {
    for (const field of ["duration", "seconds", "output_seconds"]) {
      assert.deepEqual(completed({ [key]: { url: "https://cdn.example/clip.mp4" }, [field]: "12", size: "1080p" }), { seconds: 12, resolution: "1080p" });
    }
  }
  assert.deepEqual(completed({ output: { seconds: 9 }, seconds: 5, resolution: "768p" }), { seconds: 9, resolution: "768p" });
  assert.deepEqual(completed({ output: { seconds: 99, size: "720p" }, seconds: 12 }), { seconds: 12, resolution: "720p" });
  assert.deepEqual(completed({ output: { resolution: "invalid" }, video: { seconds: 8 }, size: "1080p" }), { seconds: 8, resolution: "1080p" });
  for (const seconds of [[12], true, {}, 4, 10.5, 16, ""]) {
    assert.deepEqual(completed({ output: { seconds, size: "720p" } }), { resolution: "720p" });
  }
});

test("resolution precedence is identical for routing and usage", () => {
  for (const decode of Object.values(surfaces)) {
    for (const [body, resolution] of [
      [{ metadata: { resolution: "1080p" } }, "1080p"],
      [{ resolution: "720p", metadata: { resolution: "1080p" } }, "720p"],
      [{ size: "480p", metadata: { resolution: "1080p" } }, "480p"],
    ]) {
      const intent = decode({ prompt: "p", ...body }, "seedance-2.0");
      const ctx = { ...base, model: "seedance-2.0", requestBody: intent.requestBody };
      assert.equal(intent.modelVariant, resolution);
      assert.equal(plugin.buildSubmitRequest(ctx).body.size, resolution);
      assert.equal(plugin.extractUsage(ctx).resolution, resolution);
    }
  }
});

test("multipart preserves multiple opaque file references and metadata without decoding file bytes", () => {
  const files = [
    { field: "input_reference", ref: "request_file:input_reference", filename: "one.png", mimeType: "image/png" },
    { field: "input_reference", ref: "request_file:input_reference#1", filename: "two.png", mimeType: "image/png" },
  ];
  const body = {
    kind: "multipart",
    fields: { prompt: ["p"], seconds: ["10"], size: ["1080P"], images: [image], metadata: ['{"ratio":"16:9","seed":0}'] },
    files,
  };
  const intent = plugin.protocols.openai_video.decodeRequest({ model: base.model, body });
  assert.equal(intent.action, "image_to_video");
  assert.equal(intent.modelVariant, "1080p");
  assert.deepEqual(
    intent.requestBody.images.filter((entry) => entry.__fileRef).map((entry) => entry.__fileRef),
    files.map((file) => file.ref)
  );
  const request = plugin.buildSubmitRequest({ ...base, requestBody: intent.requestBody, files });
  assert.equal(request.bodyType, "multipart");
  assert.deepEqual(
    request.parts.filter((part) => part.fileRef).map((part) => part.fileRef),
    files.map((file) => file.ref)
  );
  assert.deepEqual(
    request.parts.find((part) => part.name === "seed"),
    { name: "seed", value: 0 }
  );
  assert.deepEqual(
    request.parts.filter((part) => part.name === "images"),
    [{ name: "images", value: image }]
  );
  const gateway = { ...base, upstream: { kind: "new_api" }, upstreamModel: base.model, requestBody: intent.requestBody, files };
  const forwarded = plugin.buildSubmitRequest(gateway);
  assert.equal(forwarded.url, "https://upstream.example/video-generation/v1/videos/generations/minimax-h3");
  assert.equal(forwarded.bodyType, undefined);
  assert.equal(forwarded.headers["Content-Type"], "application/json");
  assert.deepEqual(forwarded.body, {
    model: base.model,
    prompt: "p",
    seconds: 10,
    size: "1080P",
    images: [{ __fileRef: files[0].ref, encoding: "dataUrl", maxBytes: 20971520 }, { __fileRef: files[1].ref, encoding: "dataUrl", maxBytes: 20971520 }, image],
    ratio: "16:9",
    seed: 0,
  });
  assert.deepEqual(plugin.extractUsage(gateway), { seconds: 10, resolution: "1080p" });
  assert.throws(
    () => plugin.protocols.openai_video.decodeRequest({ model: base.model, body: { ...body, fields: { ...body.fields, size: ["768P", "1080P"] } } }),
    /provided once/
  );
  assert.throws(() => plugin.protocols.openai_video.decodeRequest({ model: base.model, body: { ...body, files: [{ field: "wrong" }] } }), /unexpected file/);
});

test("multipart preserves an input_reference URL alongside an uploaded reference on both upstreams", () => {
  const file = { field: "input_reference", ref: "request_file:input_reference", filename: "last.png", mimeType: "image/png" };
  const body = { kind: "multipart", fields: { prompt: ["p"], input_reference: [image] }, files: [file] };
  const intent = plugin.protocols.openai_video.decodeRequest({ model: base.model, body });
  const ctx = { ...base, requestBody: intent.requestBody, files: body.files };
  const vendor = plugin.buildSubmitRequest(ctx);
  assert.deepEqual(
    vendor.parts.filter((part) => part.name === "images"),
    [{ name: "images", value: image }]
  );
  assert.deepEqual(
    vendor.parts.filter((part) => part.fileRef).map((part) => part.fileRef),
    [file.ref]
  );
  const gateway = plugin.buildSubmitRequest({ ...ctx, upstream: { kind: "new_api" }, upstreamModel: base.model });
  assert.deepEqual(gateway.body.images, [image, { __fileRef: file.ref, encoding: "dataUrl", maxBytes: 20971520 }]);
});

test("submission, polling and content URLs distinguish vendor and new_api upstreams", () => {
  for (const kind of [undefined, "vendor", "new_api"]) {
    const ctx = { ...base, upstream: kind ? { kind } : undefined, requestBody: { prompt: "p", images: [image], size: "1080P" } };
    const prefix = base.baseUrl + (kind === "new_api" ? "/video-generation" : "");
    assert.equal(plugin.buildSubmitRequest(ctx).url, `${prefix}/v1/videos/generations/mapped%2Fprovider-id`);
    assert.equal(plugin.buildQueryRequest({ ...ctx, taskId: "task/id" }).url, `${prefix}/v1/videos/task%2Fid`);
    for (const method of ["GET", "HEAD"]) {
      const content = plugin.buildContentRequest({ ...ctx, artifactKey: "video", upstreamTaskId: "task/id?variant=original", clientRequest: { method } });
      assert.equal(content.url, `${base.baseUrl}/v1/videos/task%2Fid%3Fvariant%3Doriginal/content`);
      assert.equal(content.method, method);
      assert.equal(content.headers.Authorization, "Bearer test-key");
    }
  }
  for (const field of ["id", "task_id", "taskId", "request_id"]) {
    assert.equal(plugin.parseSubmitResponse({}, { body: { [field]: "public-gateway-id", status: "queued" } }).taskId, "public-gateway-id");
  }
  assert.equal(plugin.native.taskCreated({}, { task_id: "public-id", data: { id: "private-id" } }).id, "public-id");
  assert.throws(() => plugin.parseSubmitResponse({}, { body: { status: "queued" } }), /task id/);
  assert.throws(() => plugin.parseSubmitResponse({}, { body: { id: "id", status: "failed", error: { message: "provider failed" } } }), /provider failed/);
});

test("polling failure and unknown statuses stay explicit, and only successful tasks expose artifacts", () => {
  for (const [status, expected] of [
    ["queued", "IN_PROGRESS"],
    ["processing", "IN_PROGRESS"],
    ["completed", "SUCCESS"],
    ["cancelled", "FAILURE"],
    ["failed", "FAILURE"],
    ["other", "UNKNOWN"],
    [undefined, "UNKNOWN"],
  ]) {
    const result = plugin.parseTaskResult({}, { status, progress: 25, output: { url: "https://cdn.example/video.mp4" }, error: { message: "vendor error" } });
    assert.equal(result.status, expected);
    assert.equal(result.progress, "25%");
    if (expected === "FAILURE") assert.equal(result.reason, "vendor error");
    if (expected === "UNKNOWN") assert.match(result.reason, /unrecognized status/);
  }
  assert.deepEqual(plugin.listArtifacts({ status: "IN_PROGRESS" }), []);
  assert.deepEqual(plugin.listArtifacts({ status: "SUCCESS" }), [{ key: "video", type: "video", mimeType: "video/mp4" }]);
  assert.throws(() => plugin.buildContentRequest({ artifactKey: "missing" }), /artifact_not_found/);
});

test("Responses uses host artifacts and emits terminal output once", () => {
  const ctx = { artifacts: { video: { url: 'https://gateway.example/content?a=1&b="q"' } } };
  const renderer = plugin.protocols.openai_responses;
  const event = renderer.renderEvents(ctx, { status: "SUCCESS", progress: "100%" }, null);
  assert.equal(event.done, true);
  assert.match(event.events[0].data, /&amp;b=&quot;q&quot;/);
  assert.deepEqual(renderer.renderEvents(ctx, { status: "SUCCESS" }, event.state).events, []);
  assert.equal(renderer.renderEvents({}, { status: "FAILURE", fail_reason: "failed" }, null).events[0].message, "failed");
  assert.equal(renderer.renderFinal(ctx, {}).output[0].content[0].text, event.events[0].data);
});
