import assert from "node:assert/strict";
import test from "node:test";
import * as openaiVideo from "../plugins/openai-video/plugin.js";
import * as videoGeneration from "../plugins/video-generation/plugin.js";

const models = ["minimax-h3", "seedance-2.0", "seedance-2.0-fast", "seedance-2.0-mini", "seedance-2.5", "veo-3.1", "wan-3.0", "happywan", "happywan-prime"];
const dimensions = {
  "480p": "854x480",
  "720p": "1280x720",
  "768p": "1280x768",
  "1080p": "1920x1080",
  "1440p": "2560x1440",
  "4k": "3840x2160",
};
const resolutions = Object.keys(dimensions);

test("Responses preserves each plugin's prompt priority and image limits for mixed input", () => {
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
  const decode = (plugin) => plugin.protocols.openai_responses.decodeRequest({ model: "happywan", body: { kind: "json", value } }).requestBody;
  assert.equal(decode(openaiVideo).prompt, "first\nsecond");
  assert.equal(decode(openaiVideo).input_reference, image);
  assert.equal(decode(videoGeneration).prompt, "explicit");
  assert.deepEqual(decode(videoGeneration).images, [image]);
  value.input.push({ type: "input_image", image_url: second });
  assert.throws(() => decode(openaiVideo), /Only one/);
  assert.deepEqual(decode(videoGeneration).images, [image, second]);
});

for (const plugin of [openaiVideo, videoGeneration]) {
  const { meta } = plugin;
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

  test(`${meta.key} routes and bills labels, landscape and portrait dimensions consistently`, () => {
    for (const model of models) {
      for (const [resolution, landscape] of Object.entries(dimensions)) {
        const portrait = landscape.split("x").reverse().join("x");
        for (const size of [resolution, landscape, portrait]) {
          const value = { prompt: "p", size, input_reference: "https://cdn.example/ref.jpg" };
          const intent = plugin.protocols.openai_video.decodeRequest({ model, body: { kind: "json", value } });
          const ctx = { model, requestBody: intent.requestBody, upstreamModel: "Vendor/Mapped-ID", baseUrl: "https://upstream.example" };
          const { body } = plugin.buildSubmitRequest(ctx);
          const label = `${model} at ${size}`;
          assert.equal(intent.modelVariant, resolution, label);
          assert.equal(plugin.extractUsage(ctx).resolution, resolution, label);
          assert.equal(body.model, ctx.upstreamModel, label);
          if (plugin === openaiVideo) assert.equal(body.size, size === resolution ? landscape : size, label);
          else assert.equal(body.size, model === "minimax-h3" ? resolution.toUpperCase() : resolution, label);
        }
      }
    }
  });
}
