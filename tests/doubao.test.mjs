import assert from "node:assert/strict";
import test from "node:test";
import { buildSubmitRequest, extractUsage, meta } from "../plugins/doubao/plugin.js";

const models = [
  { model: "doubao-seedance-2-5-flash-261115", resolutions: ["480p", "720p"], unsupported: "1080p" },
  { model: "doubao-seedance-2-6-261215", resolutions: ["720p", "1080p", "4k"], unsupported: "480p" },
  { model: "doubao-seedance-2-6-flash-261215", resolutions: ["480p", "720p", "1080p"], unsupported: "4k" },
];

function submitContext(model, resolution) {
  return {
    baseUrl: "https://ark.example",
    apiKey: "test-key",
    model: model,
    upstreamModel: model,
    requestBody: { model: model, prompt: "A quiet coastal scene", seconds: 30, metadata: { resolution: resolution } },
  };
}

test("Doubao publishes the official Seedance 2.5 Flash and 2.6 endpoint IDs with their profiles", () => {
  assert.equal(meta.version, "1.5.3");
  for (const entry of models) {
    assert.ok(meta.models.includes(entry.model));
    assert.ok(meta.protocols.find((protocol) => protocol.name === "openai_video").models.includes(entry.model));
    const profile = meta.usageProfiles.find((item) => item.models.includes(entry.model));
    assert.ok(profile);
    assert.deepEqual(profile.schema.resolution.enum, entry.resolutions);
    assert.deepEqual(profile.schema.video_input.enum, ["none", "video"]);
  }
});

test("Seedance 2.5 Flash and 2.6 models submit to Ark and reject unsupported resolutions", () => {
  for (const entry of models) {
    const context = submitContext(entry.model, entry.resolutions.at(-1));
    const request = buildSubmitRequest(context);

    assert.equal(request.url, "https://ark.example/api/v3/contents/generations/tasks");
    assert.equal(request.body.model, entry.model);
    assert.equal(request.body.resolution, entry.resolutions.at(-1));
    assert.equal(request.body.duration, 30);

    assert.throws(() => buildSubmitRequest(submitContext(entry.model, entry.unsupported)), /resolution must be one of/);
  }
});

test("Seedance 2.6 uses the 30-second reservation profile and records video input", () => {
  const model = "doubao-seedance-2-6-261215";
  const context = submitContext(model, "4k");
  delete context.requestBody.seconds;
  context.requestBody.metadata.content = [{ type: "video_url", video_url: { url: "https://media.example/ref.mp4" } }];

  assert.deepEqual(extractUsage(context), { tokens: 5_832_000, resolution: "4k", video_input: "video" });
});

test("Seedance Flash video input uses the official per-resolution token price ratios", () => {
  const ratios = [
    ["doubao-seedance-2-5-flash-261115", "480p", 28 / 46],
    ["doubao-seedance-2-5-flash-261115", "720p", 28 / 46],
    ["doubao-seedance-2-6-261215", "720p", 42 / 70],
    ["doubao-seedance-2-6-261215", "1080p", 46 / 77],
    ["doubao-seedance-2-6-261215", "4k", 19 / 31],
    ["doubao-seedance-2-6-flash-261215", "480p", 19 / 31],
    ["doubao-seedance-2-6-flash-261215", "720p", 17 / 28],
    ["doubao-seedance-2-6-flash-261215", "1080p", 15 / 25],
  ];

  for (const [model, resolution, ratio] of ratios) {
    const context = submitContext(model, resolution);
    context.upstreamModel = "custom-ark-endpoint";
    context.usagePurpose = "billing_ratios";
    context.requestBody.metadata.content = [{ type: "video_url", video_url: { url: "https://media.example/ref.mp4" } }];

    assert.deepEqual(extractUsage(context), { video_input_ratio: ratio });
  }
});
