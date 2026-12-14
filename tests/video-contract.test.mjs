import assert from "node:assert/strict";
import test from "node:test";
import { canonicalModel, MODEL_NAMES, VIDEO_MODELS } from "../catalog/models.mjs";
import { parseVideoSize } from "../catalog/resolutions.mjs";
import { videoPluginKeys } from "../scripts/plugin-files.mjs";
import { responsesContent } from "../shared/video-input.mjs";
import { videoRequests } from "./helpers/video-requests.mjs";

const keys = await videoPluginKeys();
const models = [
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
const dimensions = {
  "480p": "854x480",
  "720p": "1280x720",
  "768p": "1280x768",
  "1080p": "1920x1080",
  "1440p": "2560x1440",
  "4k": "3840x2160",
};
const resolutions = Object.keys(dimensions);
const sizes = Object.entries(dimensions).flatMap(([resolution, landscape]) => {
  const portrait = landscape.split("x").reverse().join("x");
  return [resolution, resolution.toUpperCase(), landscape, portrait].map((size) => ({
    size,
    resolution,
    pixels: size === portrait ? portrait : landscape,
  }));
});

test("the runtime model catalog is immutable and independent of marketplace metadata", async () => {
  assert.ok(Object.isFrozen(MODEL_NAMES));
  assert.ok(Object.isFrozen(VIDEO_MODELS));
  for (const model of models) assert.ok(Object.isFrozen(VIDEO_MODELS[model]), model);
  for (const key of keys) {
    const isolated = await import(`../plugins/${key}/plugin.js?preview-isolation`);
    const [first] = isolated.meta.models;
    isolated.meta.models[0] = "preview-only";
    const decode = videoRequests(isolated).video;
    assert.throws(() => decode({ prompt: "p" }, "preview-only"), /unsupported .*model/i);
    assert.equal(decode({ prompt: "p", input_reference: "https://cdn.example/ref.jpg" }, first).model, first);
  }
});

test("catalog lookups trim strings and treat other types as unsupported", () => {
  assert.equal(canonicalModel("  HappyWan "), "happywan");
  assert.deepEqual(parseVideoSize(" 720X1280 "), { resolution: "720p", dimensions: "720x1280" });
  for (const value of [undefined, null, 720, false, ["720p"], { toString: null }]) {
    assert.equal(canonicalModel(value), undefined);
    assert.equal(parseVideoSize(value), null);
  }
});

for (const key of keys) {
  const plugin = await import(`../plugins/${key}/plugin.js`);
  const { meta } = plugin;
  const isOpenAI = key === "openai-video";
  const surfaces = videoRequests(plugin);
  const upstream = { baseUrl: "https://upstream.example", upstreamModel: "Vendor/Mapped-ID", apiKey: "test-key" };

  function assertUpstreamSize(body, model, resolution, pixels = dimensions[resolution]) {
    if (model === "muse-video") assert.equal(Object.hasOwn(body, "size"), false, model);
    else if (isOpenAI) assert.equal(body.size, pixels, model);
    else assert.equal(body.size, model === "minimax-h3" ? resolution.toUpperCase() : resolution, model);
  }

  test(`${key} applies its Responses image policy when only some URLs are valid`, () => {
    const url = "https://cdn.example/valid.jpg";
    for (const image_url of [undefined, {}, " ", { url: [url] }, { url: { toString: null } }]) {
      const input = ["p", { type: "input_image", image_url }, { type: "image_url", image_url: { url } }];
      assert.deepEqual(responsesContent(input).images, [url]);
      if (isOpenAI) assert.throws(() => surfaces.responses({ input }, "happywan"), /Reference images must be non-empty URL strings/);
      else assert.deepEqual(surfaces.responses({ input }, "happywan").requestBody.images, [url]);
    }
  });

  test(`${key} preserves Responses prompt priority and image limits for mixed input`, () => {
    const image = "https://cdn.example/first.jpg";
    const second = "https://cdn.example/second.jpg";
    const value = {
      prompt: "explicit",
      input_reference: image,
      input: [
        "first",
        {
          content: [
            { type: "input_text", text: "second" },
            { type: "image_url", image_url: { url: image } },
          ],
        },
      ],
    };
    const decode = () => surfaces.responses(value, "happywan").requestBody;
    const body = decode();
    value.input.push({ type: "input_image", image_url: second });
    if (isOpenAI) {
      assert.equal(body.prompt, "first\nsecond");
      assert.equal(body.input_reference, image);
      assert.throws(decode, /Only one/);
    } else {
      assert.equal(body.prompt, "explicit");
      assert.deepEqual(body.images, [image]);
      assert.deepEqual(decode().images, [image, second]);
    }
  });

  test(`${meta.key} canonicalizes public models and preserves mapped upstream IDs`, () => {
    const upstreamModel = "Vendor/MiniMax-H3_Wan3.0";
    for (const decode of Object.values(surfaces)) {
      assert.throws(() => decode({ prompt: "p" }, "wan3.0"), /unsupported .*model/i);
      assert.throws(() => decode({ prompt: "p" }, ["happywan"]), /unsupported .*model/i);
      assert.throws(() => decode({ prompt: "p" }, { toString: null }), /unsupported .*model/i);
      assert.equal(decode({ prompt: "p", size: " 1080P " }, " HappyWan ").modelVariant, "1080p");
      assert.equal(decode({ prompt: "p" }, "wan-3.0").model, "wan-3.0");
      const intent = decode({ prompt: "p", input_reference: "https://cdn.example/ref.jpg" }, "MINIMAX-H3");
      assert.equal(intent.model, "minimax-h3");
      const request = plugin.buildSubmitRequest({ ...upstream, model: intent.model, upstreamModel, requestBody: intent.requestBody });
      assert.equal(request.body.model, upstreamModel);
      if (!isOpenAI) assert.match(request.url, /Vendor%2FMiniMax-H3_Wan3\.0$/);
    }
  });

  test(`${meta.key} distinguishes invalid upstream mappings from absent mappings and unsupported public models`, () => {
    const ctx = { ...upstream, model: "HappyWan", requestBody: { prompt: "p" } };
    const body = { kind: "json", value: ctx.requestBody };
    for (const protocol of Object.values(plugin.protocols)) {
      const intent = protocol.decodeRequest({ model: ctx.model, upstreamModel: ctx.upstreamModel, body });
      assert.equal(intent.model, "happywan");
      assert.equal(intent.requestBody.model, isOpenAI ? "happywan" : ctx.upstreamModel);
    }
    for (const upstreamModel of [undefined, "", "   "]) {
      assert.equal(plugin.buildSubmitRequest({ ...ctx, upstreamModel }).body.model, "happywan");
    }
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, model: ["happywan"] }), /unsupported .*model/i);
    for (const upstreamModel of [null, 0, false, ["mapped"], { toString: null }]) {
      const invalid = { ...ctx, upstreamModel };
      for (const protocol of Object.values(plugin.protocols)) {
        assert.throws(() => protocol.decodeRequest({ model: ctx.model, upstreamModel, body }), /upstreamModel must be a string/);
      }
      assert.throws(() => plugin.buildSubmitRequest(invalid), /upstreamModel must be a string/);
      assert.throws(() => plugin.extractUsage(invalid), /upstreamModel must be a string/);
    }
  });

  test(`${meta.key} rejects malformed requests consistently at decode, submission and billing`, () => {
    const model = "happywan";
    const missing = isOpenAI ? /Request body must be an object/ : /input is required/;
    assert.throws(() => plugin.buildSubmitRequest({ model }), missing);
    assert.throws(() => plugin.extractUsage({ model }), missing);
    const unsupported = /unsupported video (size|resolution)/i;
    for (const value of [null, 0, false, ["720p"], { toString: null }]) {
      for (const field of ["size", "resolution"]) {
        const requestBody = { prompt: "p", [field]: value };
        const ctx = { ...upstream, model, requestBody };
        assert.throws(() => surfaces.video(requestBody, model), unsupported);
        assert.throws(() => surfaces.responses(requestBody, model), unsupported);
        assert.throws(() => plugin.buildSubmitRequest(ctx), unsupported);
        assert.throws(() => plugin.extractUsage(ctx), unsupported);
      }
    }
  });

  test(`${meta.key} rejects incomplete video download requests`, () => {
    const ctx = { ...upstream, artifactKey: "video", upstreamTaskId: "id", clientRequest: { method: "GET" } };
    for (const clientRequest of [undefined, {}, { method: "POST" }]) {
      assert.throws(() => plugin.buildContentRequest({ ...ctx, clientRequest }), /Unsupported content method/);
    }
    for (const value of [undefined, "   ", { toString: null }]) {
      assert.throws(() => plugin.buildContentRequest({ ...ctx, baseUrl: value }), /baseUrl/);
      assert.throws(() => plugin.buildContentRequest({ ...ctx, upstreamTaskId: value }), /upstreamTaskId/);
    }
  });

  test(`${meta.key} exposes successful video artifacts through the host download path`, () => {
    for (const status of ["QUEUED", "IN_PROGRESS", "FAILURE"]) assert.deepEqual(plugin.listArtifacts({ status }), []);
    assert.deepEqual(plugin.listArtifacts({ status: "SUCCESS" }), [{ key: "video", type: "video", mimeType: "video/mp4" }]);
    assert.throws(() => plugin.buildContentRequest({ artifactKey: "missing" }), /artifact_not_found/);
    for (const kind of [undefined, "vendor", "new_api"]) {
      for (const method of ["GET", "HEAD"]) {
        const ctx = {
          ...upstream,
          upstream: kind ? { kind } : undefined,
          artifactKey: "video",
          upstreamTaskId: "task/id?variant=original",
          clientRequest: { method },
        };
        assert.deepEqual(plugin.buildContentRequest(ctx), {
          url: "https://upstream.example/v1/videos/task%2Fid%3Fvariant%3Doriginal/content",
          method,
          headers: { Authorization: "Bearer test-key" },
        });
      }
    }
  });

  test(`${meta.key} deduplicates Responses progress and renders the same signed video in streaming and final output`, () => {
    const renderer = plugin.protocols.openai_responses;
    const progress = renderer.renderEvents({}, { status: "IN_PROGRESS", progress: "25%" }, null);
    assert.deepEqual(progress.events, [{ type: "progress", message: "in_progress", progress: 25 }]);
    assert.deepEqual(renderer.renderEvents({}, { status: "IN_PROGRESS", progress: "25%" }, progress.state).events, []);
    const ctx = { artifacts: { video: { url: 'https://gateway.example/content?a=1&b="<q>"' } } };
    const task = { status: "SUCCESS", progress: "100%" };
    const terminal = renderer.renderEvents(ctx, task, progress.state);
    assert.equal(terminal.done, true);
    assert.deepEqual(terminal.events, [
      { type: "output", data: '<video controls src="https://gateway.example/content?a=1&amp;b=&quot;&lt;q&gt;&quot;"></video>' },
    ]);
    assert.deepEqual(renderer.renderEvents(ctx, task, terminal.state).events, []);
    const final = renderer.renderFinal(ctx, task);
    assert.equal(final.output[0].content[0].text, terminal.events[0].data);
    assert.equal(final.metadata.vendor, meta.key);
    assert.equal(renderer.renderEvents({}, { status: "FAILURE", fail_reason: "upstream failed" }, null).events[0].message, "upstream failed");
    assert.throws(() => renderer.renderFinal({}, task), /artifact is unavailable/);
  });

  test(`${meta.key} exposes the public model order, resolution choices and usage profiles`, () => {
    assert.deepEqual(meta.models, models);
    assert.deepEqual(meta.modelVariants, Object.fromEntries(models.map((model) => [model, resolutions])));
    for (const model of models) {
      const profile = meta.usageProfiles.find((entry) => entry.models.includes(model));
      const field = profile.schema.resolution;
      assert.equal(field.modelVariant, true, model);
      assert.deepEqual(field.enum, resolutions, model);
      assert.deepEqual(Object.keys(field.enumLabels), resolutions, model);
      assert.equal(profile.examples[0].facts.resolution, model === "minimax-h3" ? "768p" : "720p", model);
    }
  });

  test(`${meta.key} rejects unsupported sizes at decode and submission and ignores invalid completion sizes`, () => {
    for (const model of ["wan-3.0", "seedance-2.5", "muse-video"]) {
      const unsupported = /[Uu]nsupported video (size|resolution)/;
      for (const decode of Object.values(surfaces)) {
        for (const size of ["8K", "7680x4320", "4320x7680"]) assert.throws(() => decode({ prompt: "p", size }, model), unsupported);
      }
      const ctx = { ...upstream, model, requestBody: { prompt: "p", size: "8k" } };
      assert.throws(() => plugin.buildSubmitRequest(ctx), unsupported);
      assert.throws(() => plugin.extractUsage(ctx), unsupported);
      assert.equal(plugin.extractUsageOnComplete(ctx, {}, { size: "7680x4320", output: { size: "8k" } }), null);
    }
  });

  test(`${key} omits size for Muse Video uploads while retaining the selected billing resolution`, () => {
    const file = { field: "input_reference", ref: "request_file:input_reference", filename: "ref.png", mimeType: "image/png" };
    const intent = surfaces.multipart({ prompt: "p", resolution: "1080p" }, "muse-video", [file]);
    assert.equal(intent.modelVariant, "1080p");
    for (const kind of ["vendor", "new_api"]) {
      const ctx = { ...upstream, upstream: { kind }, model: intent.model, requestBody: intent.requestBody, files: [file] };
      const request = plugin.buildSubmitRequest(ctx);
      if (!isOpenAI && kind === "new_api") {
        assert.equal(Object.hasOwn(request.body, "size"), false);
        assert.equal(request.body.images[0].__fileRef, file.ref);
      } else {
        assert.equal(request.bodyType, "multipart");
        assert.equal(
          request.parts.some((part) => part.name === "size"),
          false
        );
        assert.ok(request.parts.some((part) => part.fileRef === file.ref));
      }
      assert.equal(plugin.extractUsage(ctx).resolution, "1080p");
    }
  });

  for (const [name, decode] of Object.entries(surfaces)) {
    test(`${meta.key} ${name} defaults agree with usage examples`, () => {
      for (const model of models) {
        const value = { prompt: "p" };
        if (model === "minimax-h3" && !isOpenAI) value.input_reference = "https://cdn.example/ref.jpg";
        const intent = decode(value, model);
        const ctx = { ...upstream, model, requestBody: intent.requestBody };
        const profile = meta.usageProfiles.find((entry) => entry.models.includes(model));
        const facts = profile.examples[0].facts;
        assert.equal(intent.modelVariant, facts.resolution, model);
        assert.deepEqual(plugin.extractUsage(ctx), facts, model);
        const { body } = plugin.buildSubmitRequest(ctx);
        assertUpstreamSize(body, model, facts.resolution);
      }
    });

    test(`${meta.key} ${name} routes and bills labels, landscape and portrait dimensions consistently`, () => {
      for (const model of models) {
        for (const { size, resolution, pixels } of sizes) {
          const intent = decode({ prompt: "p", size, input_reference: "https://cdn.example/ref.jpg" }, model.toUpperCase());
          const ctx = { ...upstream, model, requestBody: intent.requestBody };
          const { body } = plugin.buildSubmitRequest(ctx);
          const label = `${model} at ${size}`;
          assert.equal(intent.model, model, label);
          assert.equal(intent.modelVariant, resolution, label);
          assert.equal(body.model, ctx.upstreamModel, label);
          const usage = plugin.extractUsage(ctx);
          assert.equal(usage.resolution, resolution, label);
          assertUpstreamSize(body, model, resolution, pixels);
          if (isOpenAI) {
            assert.deepEqual(usage, { seconds: 5, resolution }, label);
            assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { seconds: body.seconds, size: pixels }), usage, label);
          } else {
            assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { output: { size, seconds: 5 } }), usage, label);
          }
        }
      }
    });
  }
}
