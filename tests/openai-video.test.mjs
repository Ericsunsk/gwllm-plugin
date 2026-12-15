import assert from "node:assert/strict";
import { videoTestSuite } from "./helpers/video-requests.mjs";

const base = { baseUrl: "https://upstream.example", apiKey: "test-key", model: "seedance-2.0", upstreamModel: "provider/mapped-id" };
const image = "https://cdn.example/reference.png";
const { test, plugin, surfaces } = await videoTestSuite("openai-video", base.model);

test("OpenAI Video manifest uses the host video protocols without native routes or legacy channels", () => {
  assert.equal(plugin.meta.version, "1.0.10");
  assert.equal(plugin.meta.author.name, "QuantumNous");
  assert.equal(plugin.meta.icon, "OpenAI");
  assert.equal(plugin.meta.routes, undefined);
  assert.equal(plugin.meta.channelTypes, undefined);
  assert.deepEqual(plugin.meta.protocols, [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"]);
});

test("OpenAI Video uses the requested seconds for every resolution", () => {
  for (const model of plugin.meta.models) {
    const profile = plugin.meta.usageProfiles.find((entry) => entry.models.includes(model));
    assert.equal(profile.schema.seconds.unit, "second");
    assert.equal(profile.schema.seconds.description.en, "Video generation unit price");
    for (const resolution of plugin.meta.modelVariants[model]) {
      const intent = surfaces.video({ prompt: "p", resolution, seconds: 6 }, model.toUpperCase());
      assert.equal(intent.model, model);
      assert.equal(intent.modelVariant, resolution);
      const ctx = { ...base, model: intent.model, requestBody: intent.requestBody };
      assert.equal(plugin.buildSubmitRequest(ctx).body.model, base.upstreamModel);
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: 6, resolution });
    }
  }
  assert.throws(() => surfaces.video({ prompt: "p" }, "unknown"), /Unsupported.*model/);
});

test("HappyWan and Muse Video accept the OpenAI Video duration range across all request formats", () => {
  for (const model of ["happywan", "happywan-prime", "muse-video"]) {
    for (const decode of Object.values(surfaces)) {
      assert.deepEqual(decode({ prompt: "p" }, model).requestBody, { model, prompt: "p", seconds: 5, size: "1280x720" });
      for (const seconds of [1, 3600]) {
        const intent = decode({ prompt: "p", seconds, size: "4k" }, model);
        const ctx = { ...base, model, requestBody: intent.requestBody };
        const request = plugin.buildSubmitRequest(ctx);
        const expected = { model: base.upstreamModel, prompt: "p", seconds };
        if (model !== "muse-video") expected.size = "3840x2160";
        assert.deepEqual(request.body, expected);
        const reserved = plugin.extractUsage(ctx);
        assert.deepEqual(reserved, { seconds, resolution: "4k" });
        const completed = plugin.extractUsageOnComplete(ctx, {}, request.body);
        assert.deepEqual(completed, model === "muse-video" ? { seconds } : reserved);
        assert.deepEqual({ ...reserved, ...completed }, reserved);
      }
      for (const seconds of [0, 1.5, 3601]) assert.throws(() => decode({ prompt: "p", seconds }, model), /duration must be an integer/);
    }
  }
});

test("Veo 3.1 preserves explicit 4k dimensions and measured duration", () => {
  for (const decode of Object.values(surfaces)) {
    const defaults = decode({ prompt: "p" }, "veo-3.1");
    assert.equal(defaults.requestBody.seconds, 5);
    for (const [size, expectedSize] of [
      ["4K", "3840x2160"],
      ["3840x2160", "3840x2160"],
      ["2160x3840", "2160x3840"],
    ]) {
      const intent = decode({ prompt: "p", size, seconds: 8 }, "veo-3.1");
      const ctx = { ...base, model: intent.model, requestBody: intent.requestBody };
      assert.equal(intent.modelVariant, "4k");
      assert.deepEqual(plugin.buildSubmitRequest(ctx).body, { model: base.upstreamModel, prompt: "p", seconds: 8, size: expectedSize });
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: 8, resolution: "4k" });
      assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { seconds: 8, size }), { seconds: 8, resolution: "4k" });
    }
  }
});

for (const [name, decode] of Object.entries(surfaces)) {
  test(`${name}: emitted dimensions, mapped model and billed duration derive from the same normalized request`, () => {
    for (const [input, resolution, size] of [
      ["720P", "720p", "1280x720"],
      ["720x1280", "720p", "720x1280"],
      ["854x480", "480p", "854x480"],
      ["1080x1920", "1080p", "1080x1920"],
      ["4K", "4k", "3840x2160"],
    ]) {
      const value = { prompt: "p", size: input, resolution, duration: 8, input_reference: image, metadata: { note: "kept", seed: 0 } };
      const intent = decode(value);
      const ctx = { ...base, requestBody: intent.requestBody };
      const request = plugin.buildSubmitRequest(ctx);
      assert.equal(intent.modelVariant, resolution);
      assert.equal(intent.action, "image_to_video");
      assert.equal(request.url, "https://upstream.example/v1/videos");
      assert.equal(request.method, "POST");
      assert.equal(request.headers.Authorization, "Bearer test-key");
      assert.deepEqual(request.body, { model: base.upstreamModel, prompt: "p", seconds: 8, size, input_reference: image, metadata: { note: "kept", seed: 0 } });
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: 8, resolution });
      assert.deepEqual(plugin.extractUsageOnComplete(base, {}, request.body), { seconds: 8, resolution });
    }
    const defaultIntent = decode({ prompt: "p" });
    assert.deepEqual(defaultIntent.requestBody, { model: base.model, prompt: "p", seconds: 5, size: "1280x720" });
    for (const seconds of [1, 3600]) assert.equal(decode({ prompt: "p", seconds }).requestBody.seconds, seconds);
    assert.equal(decode({ prompt: "p", seconds: 8, duration: 8 }).requestBody.seconds, 8);
    assert.throws(() => decode({ prompt: "p", seconds: 8, duration: 9 }), /must match/);
    assert.throws(() => decode({ prompt: "p", size: "1920x1080", resolution: "720p" }), /must match/);
    assert.throws(() => decode({ prompt: "p", size: "1000x720" }), /Unsupported video size/);
    for (const seconds of [0, -1, 3601, 1.5, "NaN", "", Infinity, null, true, [], {}]) {
      assert.throws(() => decode({ prompt: "p", seconds }), /duration must be an integer/);
    }
    for (const key of ["seconds", "duration", "size", "resolution", "n", "quality", "count", "batch_size"]) {
      assert.throws(() => decode({ prompt: "p", metadata: { [key]: "999999" } }), /Unsupported generation parameter in metadata/);
    }
    for (const key of ["n", "quality", "count", "batch_size"]) assert.throws(() => decode({ prompt: "p", [key]: 2 }), /Unsupported generation parameter/);
  });
}

test("explicit orientation wins over a resolution label and contradictory dimensions are rejected", () => {
  for (const decode of Object.values(surfaces)) {
    for (const [size, resolution] of [
      ["720p", "720x1280"],
      ["720x1280", "720P"],
      ["720x1280", "720x1280"],
    ]) {
      const intent = decode({ prompt: "p", size, resolution });
      assert.equal(intent.modelVariant, "720p");
      const ctx = { ...base, requestBody: intent.requestBody };
      assert.equal(plugin.buildSubmitRequest(ctx).body.size, "720x1280");
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: 5, resolution: "720p" });
    }
    assert.throws(() => decode({ prompt: "p", size: "1280x720", resolution: "720x1280" }), /size and resolution must match/);
  }
});

test("multipart streams one opaque reference file with normalized and billed scalar parts", () => {
  const file = { field: "input_reference", ref: "request_file:input_reference", filename: "one.png", mimeType: "image/png" };
  const intent = surfaces.multipart({ prompt: "p", duration: 9, size: "1080x1920", metadata: { note: "keep", seed: 0 } }, base.model, [file]);
  assert.equal(intent.action, "image_to_video");
  const ctx = { ...base, requestBody: intent.requestBody, files: [file] };
  const request = plugin.buildSubmitRequest(ctx);
  assert.equal(request.bodyType, "multipart");
  assert.equal(request.headers["Content-Type"], undefined);
  assert.deepEqual(Object.fromEntries(request.parts.filter((part) => !part.fileRef).map(({ name, value }) => [name, value])), {
    model: base.upstreamModel,
    prompt: "p",
    seconds: 9,
    size: "1080x1920",
    metadata: '{"note":"keep","seed":0}',
  });
  assert.deepEqual(
    request.parts.filter((part) => part.fileRef),
    [{ name: "input_reference", fileRef: file.ref, filename: file.filename, mimeType: file.mimeType }]
  );
  assert.deepEqual(plugin.extractUsage(ctx), { seconds: 9, resolution: "1080p" });
  assert.throws(() => surfaces.multipart({ prompt: "p" }, base.model, [file, { ...file, ref: file.ref + "#1" }]), /Only one/);
  assert.throws(() => surfaces.multipart({ prompt: "p", input_reference: image }, base.model, [file]), /Only one/);
  assert.throws(() => surfaces.multipart({ prompt: "p" }, base.model, [{ ...file, field: "wrong" }]), /Unexpected file field/);
  assert.throws(
    () => plugin.protocols.openai_video.decodeRequest({ model: base.model, body: { kind: "multipart", fields: { prompt: ["p"], seconds: ["5", "6"] } } }),
    /provided once/
  );
  assert.throws(
    () => plugin.protocols.openai_video.decodeRequest({ model: base.model, body: { kind: "multipart", fields: { prompt: ["p"], metadata: ["broken"] } } }),
    /JSON object string/
  );
});

test("Responses extracts one image and text without dropping extra reference images silently", () => {
  const intent = surfaces.responses({
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: "first" },
          { type: "input_text", text: "second" },
          { type: "input_image", image_url: image },
        ],
      },
    ],
    seconds: 7,
  });
  assert.deepEqual(intent.requestBody, { model: base.model, prompt: "first\nsecond", seconds: 7, size: "1280x720", input_reference: image });
  assert.throws(() => surfaces.responses({ input: "p", images: [image, "https://cdn.example/second.png"] }), /Only one/);
  assert.throws(() => surfaces.responses({ input: "p", images: "wrong" }), /images must be an array/);
  assert.throws(() => surfaces.responses({ input: { text: "wrong" } }), /input must be a string or array/);
  assert.throws(() => surfaces.responses({ input: "p", input_reference: [image] }), /non-empty URL/);
  assert.throws(() => surfaces.video({ prompt: "p", input_reference: [image, image] }), /non-empty URL/);
  assert.throws(() => surfaces.video({ prompt: "p", images: [image, image] }), /single input_reference/);
  assert.throws(() => surfaces.video({ prompt: "p", metadata: [] }), /metadata must be an object/);
  assert.throws(() => surfaces.video([]), /body must be an object/);
  assert.throws(() => surfaces.video({}), /prompt is required/);
});

test("OpenAI Video uses the same submission and polling paths for vendor and new_api", () => {
  for (const kind of [undefined, "vendor", "new_api"]) {
    const ctx = { ...base, upstream: kind ? { kind } : undefined, requestBody: surfaces.video({ prompt: "p" }).requestBody };
    assert.equal(plugin.buildSubmitRequest(ctx).url, `${base.baseUrl}/v1/videos`);
    assert.equal(plugin.buildQueryRequest({ ...ctx, taskId: "task/id" }).url, `${base.baseUrl}/v1/videos/task%2Fid`);
  }
  assert.deepEqual(plugin.parseSubmitResponse({}, { body: { id: "video-id", status: "queued" } }), {
    taskId: "video-id",
    taskData: { id: "video-id", status: "queued" },
  });
  assert.equal(plugin.parseSubmitResponse({}, { body: { id: "id", status: "completed" } }).immediate.status, "SUCCESS");
  assert.equal(
    plugin.parseSubmitResponse({}, { body: { id: "id", status: "failed", error: { message: "failed upstream" } } }).immediate.reason,
    "failed upstream"
  );
  assert.throws(() => plugin.parseSubmitResponse({}, { body: { task_id: "nonstandard" } }), /video id/);
  for (const [status, expected] of [
    ["queued", "QUEUED"],
    ["pending", "QUEUED"],
    ["processing", "IN_PROGRESS"],
    ["in_progress", "IN_PROGRESS"],
    ["completed", "SUCCESS"],
    ["failed", "FAILURE"],
    ["cancelled", "FAILURE"],
    ["future-status", "UNKNOWN"],
    ["constructor", "UNKNOWN"],
    [undefined, "UNKNOWN"],
  ]) {
    const result = plugin.parseTaskResult({}, { status, progress: 25, error: { message: "upstream failed" } });
    assert.equal(result.status, expected);
    assert.equal(result.progress, "25%");
    if (expected === "UNKNOWN") assert.match(result.reason, /Unrecognized/);
    if (expected === "FAILURE") assert.equal(result.reason, "upstream failed");
  }
  assert.throws(() => plugin.buildContentRequest({ artifactKey: "video", clientRequest: { method: "POST" } }), /Unsupported content method/);
});

test("completion accepts positive fractional seconds and preserves reserved seconds for zero, invalid or missing durations", () => {
  for (const seconds of [2.5, "8", 3600]) assert.deepEqual(plugin.extractUsageOnComplete(base, {}, { seconds }), { seconds: Number(seconds) });
  for (const seconds of [0, "0", -1, 3601, Infinity, "NaN", "", null, true, [], {}]) assert.equal(plugin.extractUsageOnComplete(base, {}, { seconds }), null);
  assert.equal(plugin.extractUsageOnComplete(base, {}, {}), null);
  const reserved = plugin.extractUsage({ ...base, requestBody: { prompt: "p", seconds: 6, size: "720p" } });
  const completed = plugin.extractUsageOnComplete(base, {}, { seconds: 0, duration: 8, size: "1080x1920" });
  assert.deepEqual(completed, { resolution: "1080p" });
  assert.deepEqual({ ...reserved, ...completed }, { seconds: 6, resolution: "1080p" });
  assert.deepEqual(plugin.extractUsageOnComplete(base, {}, { duration: 8, size: "bad" }), { seconds: 8 });
  assert.equal(plugin.extractUsageOnComplete({ model: "seedance-2.0-fast", upstreamModel: "provider/id" }, {}, { size: "7680x4320" }), null);
  assert.equal(plugin.extractUsage({ ...base, usagePurpose: "billing_ratios" }), null);
  assert.throws(() => plugin.buildSubmitRequest({ ...base, requestBody: { prompt: "p", seconds: 999999 } }), /duration must be an integer/);
  assert.throws(() => plugin.extractUsage({ ...base, requestBody: { prompt: "p", seconds: 999999 } }), /duration must be an integer/);
});

test("OpenAI Video suppresses repeated success even after the artifact expires", () => {
  const renderer = plugin.protocols.openai_responses;
  const task = { status: "SUCCESS" };
  assert.deepEqual(renderer.renderEvents({}, task, task).events, []);
  assert.deepEqual(plugin.protocols.openai_video.render({}, { data: { id: "public-id", metadata: { info: "kept" } } }), {
    id: "public-id",
    metadata: { info: "kept" },
  });
});
