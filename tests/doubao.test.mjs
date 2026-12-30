import assert from "node:assert/strict";
import test from "node:test";
import { buildSubmitRequest, describePublicInputs, extractUsage, meta, protocols } from "../plugins/doubao/plugin.js";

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
  assert.equal(meta.version, "1.5.4");
  assert.deepEqual(meta.usageSchema.video_input.enum, ["none", "video"]);
  assert.ok(meta.usageExamples.some(({ facts }) => facts.video_input === "video"));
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

test("Doubao describes the JSON Videos fields for each official Seedance model without routing tiers", () => {
  const upTo720p = ["480p", "720p"];
  const upTo1080p = [...upTo720p, "1080p"];
  const videoModels = [
    ["1-0-pro-250528", upTo1080p, 2, 12],
    ["1-0-lite-t2v", upTo1080p, 2, 12],
    ["1-0-lite-i2v", upTo1080p, 2, 12],
    ["1-5-pro-251215", upTo1080p, undefined, 12],
    ["2-0-260128", [...upTo1080p, "4k"], 4, 15, [9, 3, 3]],
    ["2-0-fast-260128", upTo720p, 4, 15, [9, 3, 3]],
    ["2-0-mini-260615", upTo720p, 4, 15, [9, 3, 3]],
    ["2-5-260628", upTo1080p, 4, 30, [30, 10, 10]],
    ["2-5-flash-261115", upTo720p, 4, 30, [10, 5, 5]],
    ["2-6-261215", ["720p", "1080p", "4k"], 4, 30, [30, 10, 10]],
    ["2-6-flash-261215", upTo1080p, 4, 30, [10, 5, 5]],
  ];
  assert.equal(meta.modelVariants, undefined);
  assert.deepEqual(
    videoModels.map(([suffix]) => `doubao-seedance-${suffix}`),
    meta.protocols.find((protocol) => protocol.name === "openai_video").models
  );
  for (const [suffix, resolutions, min, max, references] of videoModels) {
    const model = `doubao-seedance-${suffix}`;
    const { parameters } = describePublicInputs({ protocol: "openai_video", model });
    const byPath = Object.fromEntries(parameters.map((parameter) => [parameter.path, parameter]));
    const expectsImage = suffix === "1-0-lite-i2v";
    const hasPromptDescription = Boolean(references || expectsImage);
    const supportsFirstFrame = suffix !== "1-0-lite-t2v";
    const supportsAudioOutput = Boolean(references || suffix === "1-5-pro-251215");

    assert.deepEqual(
      parameters.map(({ path }) => path),
      [
        ...(hasPromptDescription ? ["prompt"] : []),
        "seconds",
        "metadata.resolution",
        ...(references ? ["metadata.ratio"] : []),
        ...(supportsFirstFrame ? ["input_reference", "images", "metadata.content"] : []),
        ...(supportsAudioOutput ? ["metadata.generate_audio"] : []),
        ...(references ? ["metadata.watermark"] : []),
        "metadata.seed",
      ],
      model
    );
    if (hasPromptDescription) {
      assert.deepEqual(Object.keys(byPath.prompt).sort(), ["description", "path", "type"], model);
      assert.equal(byPath.prompt.type, "string", model);
      assert.match(byPath.prompt.description.zh, expectsImage ? /提供首帧图片后可省略/ : /纯文本生成时必填.*有首帧或有效参考素材时可省略/, model);
    }
    assert.deepEqual(byPath["metadata.resolution"].options, resolutions, model);
    assert.equal(byPath.seconds.minimum, min, model);
    assert.equal(byPath.seconds.maximum, max, model);
    assert.deepEqual(byPath.seconds.special_values, suffix.startsWith("1-0-") ? undefined : [-1], model);
    assert.equal(byPath["metadata.seed"].type, "integer", model);
    assert.equal(byPath["metadata.seed"].example, undefined, model);
    assert.match(byPath["metadata.seed"].description.zh, /原样转发.*以实际上游模型为准/, model);
    assert.equal(byPath["metadata.generate_audio"]?.type, supportsAudioOutput ? "boolean" : undefined, model);
    assert.equal(byPath["metadata.watermark"]?.type, references ? "boolean" : undefined, model);
    if (supportsFirstFrame) {
      assert.equal(byPath.input_reference.type, "string", model);
      assert.equal(byPath.images.type, "string[]", model);
      assert.equal(byPath["metadata.content"].type, "array", model);
    }
    if (references) {
      const [images, videos, audios] = references;
      const isSeedance20 = suffix.startsWith("2-0-");
      assert.deepEqual(byPath["metadata.ratio"].options, ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"], model);
      const content = byPath["metadata.content"];
      assert.ok(content.description.en.includes(`${images} images, ${videos} videos, ${audios} audio clips`), model);
      assert.match(content.description.en, /first_frame\/last_frame.*reference_image.*reference_video.*reference_audio/, model);
      assert.match(content.description.zh, isSeedance20 ? /音频须与参考图或参考视频一起传入/ : /可只传参考音频/, model);
      assert.equal(byPath["metadata.ratio"].description.en.includes("require adaptive"), !isSeedance20, model);
      assert.equal(byPath.seconds.description.en.includes("editing requires -1"), !isSeedance20, model);
    }
    if (expectsImage) {
      assert.match(byPath.input_reference.description.en, /requires an input image/);
      assert.ok(parameters.every((parameter) => parameter.example === undefined));
    } else {
      assert.equal(byPath.seconds.example, 5, model);
      assert.equal(byPath["metadata.resolution"].example, "720p", model);
    }
    for (const parameter of parameters) {
      for (const language of ["en", "zh"]) {
        assert.ok(parameter.description[language].length > 0 && parameter.description[language].length <= 256, parameter.path);
      }
    }
    assert.equal(describePublicInputs({ protocol: "openai_responses", model }), undefined, model);
  }
  assert.equal(describePublicInputs({ protocol: "openai_video", model: "custom-ark-endpoint" }), undefined);
  assert.equal(describePublicInputs({ protocol: "openai_video", model: "doubao-seedream-4-5-251128" }), undefined);
});

test("Seedance Videos parameters and the discovered example are mapped to Ark's task body", () => {
  const model = "doubao-seedance-2-6-flash-261215";
  const { parameters } = describePublicInputs({ protocol: "openai_video", model });
  const values = Object.fromEntries(parameters.filter(({ example }) => example !== undefined).map(({ path, example }) => [path, example]));
  const example = {
    model,
    prompt: "A quiet coastal scene",
    seconds: values.seconds,
    metadata: { resolution: values["metadata.resolution"], ratio: values["metadata.ratio"] },
  };
  const build = (value) => {
    const intent = protocols.openai_video.decodeRequest({ model: value.model, body: { kind: "json", value } });
    return buildSubmitRequest({ ...submitContext(value.model, "720p"), requestBody: intent.requestBody }).body;
  };
  assert.deepEqual(build(example), {
    model,
    resolution: "720p",
    ratio: "16:9",
    duration: 5,
    content: [{ type: "text", text: example.prompt }],
  });

  const assetURL = "https://media.example/frame.png";
  const image = { type: "image_url", image_url: { url: assetURL } };
  const firstFrameExample = { model, seconds: example.seconds, metadata: { ...example.metadata, ratio: "adaptive" } };
  const firstFrame = { ...image, role: "first_frame" };
  assert.deepEqual(build({ ...firstFrameExample, input_reference: assetURL }).content, [firstFrame]);
  assert.deepEqual(build({ ...firstFrameExample, images: [assetURL] }).content, [image]);
  assert.deepEqual(build({ model: "doubao-seedance-1-0-lite-i2v", input_reference: assetURL }).content, [firstFrame]);

  const content = [
    { ...image, role: "reference_image" },
    { type: "video_url", video_url: { url: "https://media.example/ref.mp4" }, role: "reference_video" },
    { type: "audio_url", audio_url: { url: "https://media.example/ref.mp3" }, role: "reference_audio" },
  ];
  const metadata = { ...firstFrameExample.metadata, content, generate_audio: false, watermark: true, seed: 123 };
  assert.deepEqual(build({ ...example, seconds: -1, metadata }), {
    ...metadata,
    model,
    duration: -1,
    content: [...content, { type: "text", text: example.prompt }],
  });
  assert.deepEqual(build({ model, seconds: -1, metadata }).content, content);
});
