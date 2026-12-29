import assert from "node:assert/strict";
import { videoTestSuite } from "./helpers/video-requests.mjs";

const base = { baseUrl: "https://upstream.example", apiKey: "test-key", model: "seedance-2.0", upstreamModel: "provider/mapped-id" };
const image = "https://cdn.example/reference.png";
const secondImage = "https://cdn.example/second.png";
const mediaURLs = (kind, count) => Array.from({ length: count }, (_, index) => `https://cdn.example/${kind}/${index}`);
const multipartHeaders = { "Content-Type": "multipart/form-data; boundary=fixture" };
const { test, plugin, surfaces } = await videoTestSuite("openai-video", base.model);

test("OpenAI Video manifest uses the host video protocols without native routes or legacy channels", () => {
  assert.equal(plugin.meta.version, "1.0.22");
  assert.equal(plugin.meta.author.name, "QuantumNous");
  assert.equal(plugin.meta.icon, "OpenAI");
  assert.equal(plugin.meta.routes, undefined);
  assert.equal(plugin.meta.channelTypes, undefined);
  assert.deepEqual(plugin.meta.protocols, [{ name: "openai_responses", supports: ["stream", "sync", "background"] }, "openai_video"]);
});

test("HappyWan Video JSON preserves reference field names, URL shapes and order", () => {
  for (const [fields, action, urls] of [
    [["input_reference", "image", "images", "reference_images", "images[]"], "image_to_video", [image, secondImage]],
    [["videos", "reference_videos"], "reference_to_video", mediaURLs("video", 2)],
    [["audios", "reference_audios"], "reference_to_video", mediaURLs("audio", 2)],
  ]) {
    for (const field of fields) {
      for (const reference of [urls[0], urls.slice(0, 1), urls]) {
        const intent = surfaces.video({ "prompt": "p", [field]: reference, "unrelated": "ignored", "images[][]": [image] }, "happywan");
        const request = plugin.buildSubmitRequest({ ...base, model: intent.model, requestBody: intent.requestBody });
        assert.equal(intent.action, action, field);
        assert.equal(request.action, action, field);
        assert.deepEqual(request.body, { model: base.upstreamModel, prompt: "p", seconds: 5, size: "1280x720", [field]: reference }, field);
      }
    }
  }
});

test("channel defaults and model overrides reshape Videos and Responses JSON while keeping submission usage", () => {
  const model = "happywan";
  const [video] = mediaURLs("video", 1);
  const [audio] = mediaURLs("audio", 1);
  const metadata = { note: "keep" };
  const input = { prompt: "p", size: "1080x1920", seconds: 7, images: [image, secondImage], videos: video, reference_audios: [audio], metadata };
  const config = {
    defaults: {
      sizeMode: "resolution",
      sizeField: "resolution",
      resolutionCase: "upper",
      durationField: "duration",
      imageField: "images",
      imageFormat: "scalar",
      videoField: "reference_videos[]",
      videoFormat: "array",
      audioField: "audio_urls",
      audioFormat: "scalar",
    },
    models: {
      [model]: {
        imageField: "reference_images[]",
        imageFormat: "array",
        audioField: "sourceTrack",
        maxImages: 2,
        minSeconds: 6,
        maxSeconds: 8,
      },
    },
  };
  const expected = {
    "model": base.upstreamModel,
    "prompt": "p",
    "duration": 7,
    "resolution": "1080P",
    "reference_images[]": [image, secondImage],
    "reference_videos[]": [video],
    "sourceTrack": audio,
    metadata,
  };
  for (const surface of ["video", "responses"]) {
    const { requestBody, modelVariant } = surfaces[surface](input, model);
    const ctx = { ...base, model, requestBody, config };
    const { action, body } = plugin.buildSubmitRequest(ctx);
    assert.equal(modelVariant, "1080p", surface);
    assert.equal(action, "reference_to_video", surface);
    assert.deepEqual(body, expected, surface);
    assert.deepEqual(plugin.extractUsage(ctx), { seconds: 7, resolution: "1080p" }, surface);
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: { defaults: config.defaults } }), /must contain a single reference/, surface);
  }
});

test("audio field mappings reject invalid names and collisions before building the upstream request", () => {
  const { requestBody } = surfaces.video({ prompt: "p", audios: mediaURLs("audio", 1) });
  const collisions = ["model", "prompt", "metadata", "seconds", "duration[]", "SIZE", "resolution", "count", "n", "stream", "images[]", "reference_videos"];
  const invalidNames = ["__proto__", "prototype", "constructor", "__fileRef", "metadata.audio", "tracks[0]", "tracks\r\n", "a".repeat(65), "", 1, ["sound"]];
  for (const audioField of [...collisions, ...invalidNames]) {
    const config = { defaults: { audioField } };
    assert.throws(() => plugin.buildSubmitRequest({ ...base, requestBody, config }), /Invalid channel audioField/, JSON.stringify(audioField));
  }
});

test("Muse channel settings preserve explicit pixels and scalar or array image URLs", () => {
  const model = "muse-video";
  const options = { sizeMode: "pixels", resolutionCase: "upper", durationField: "duration", imageField: "images", maxImages: 5 };
  const config = { defaults: { imageFormat: "array" }, models: { [model]: { ...options, imageFormat: "preserve" } } };
  const input = { prompt: "p", size: "720x1280", seconds: 7 };
  const { requestBody: defaultBody } = surfaces.video({ ...input, input_reference: image }, model);
  const otherModel = { ...base, model, requestBody: defaultBody, config: { models: { happywan: options } } };
  assert.deepEqual(plugin.buildSubmitRequest(otherModel).body, { model: base.upstreamModel, prompt: "p", seconds: 7, input_reference: image });
  for (const reference of [image, [image]]) {
    const { requestBody } = surfaces.video({ ...input, input_reference: reference }, model);
    const ctx = { ...base, model, requestBody, config };
    assert.deepEqual(plugin.buildSubmitRequest(ctx).body, { model: base.upstreamModel, prompt: "p", duration: 7, size: "720x1280", images: reference });
  }
});

test("multipart renames preserve references subject to image and resolution-specific total limits", () => {
  const model = "wan-3.0";
  const videos = mediaURLs("video", 6);
  const files = [
    { field: "images[]", ref: "request_file:images[]", filename: "one.png", mimeType: "image/png" },
    { field: "images[]", ref: "request_file:images[]#1", filename: "two.png", mimeType: "image/png" },
  ];
  const fields = { prompt: ["p"], videos, duration: ["7"], size: ["720x1280"] };
  const { requestBody } = plugin.protocols.openai_video.decodeRequest({ model, body: { kind: "multipart", fields, files } });
  const config = {
    defaults: {
      sizeField: "resolution",
      durationField: "duration",
      imageField: "reference_images[]",
      imageFormat: "scalar",
      videoField: "reference_videos[]",
      videoFormat: "scalar",
    },
    models: { [model]: { minImages: 2, maxVideos: 6, maxReferences: 7, maxReferencesByResolution: { "720p": 8, "1080p": 6 } } },
  };
  const ctx = { ...base, model, requestBody, requestHeaders: multipartHeaders, files, config };
  const request = plugin.buildSubmitRequest(ctx);
  assert.equal(request.bodyType, "multipart");
  assert.deepEqual(request.parts, [
    { name: "model", value: base.upstreamModel },
    { name: "prompt", value: "p" },
    { name: "duration", value: 7 },
    { name: "resolution", value: "720x1280" },
    ...videos.map((value) => ({ name: "reference_videos[]", value })),
    ...files.map(({ ref, filename, mimeType }) => ({ name: "reference_images[]", fileRef: ref, filename, mimeType })),
  ]);
  assert.deepEqual(plugin.extractUsage(ctx), { seconds: 7, resolution: "720p" });
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: undefined }), /at most 5 reference videos/);
  for (const [size, limit] of [
    ["1080x1920", 6],
    ["2560x1440", 7],
  ]) {
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, requestBody: { ...requestBody, size } }), new RegExp(`total reference limit.*${limit}`));
  }
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, files: files.slice(0, 1) }), /at least 2 reference images/);
  assert.throws(
    () => plugin.buildSubmitRequest({ ...ctx, config: { models: { [model]: { ...config.models[model], maxVideos: 5 } } } }),
    /reference video limit.*5/
  );
  assert.throws(
    () => plugin.buildSubmitRequest({ ...ctx, config: { models: { [model]: { maxImages: 1, maxVideos: 6 } } } }),
    /The reference image limit for wan-3.0 on this channel is 1/
  );
});

test("forced JSON preserves normalized reference shapes across Videos and Responses", () => {
  const [video] = mediaURLs("video", 1);
  const [audio] = mediaURLs("audio", 1);
  const config = {
    defaults: { submitFormat: "json", imageField: "reference_images[]", videoField: "videos", audioField: "sound-urls[]" },
  };
  for (const [surface, input, images, audios] of [
    ["video", { "images[]": [image], "audios": [audio] }, [image], [audio]],
    ["multipart", { "images[]": image, "audios": audio }, image, audio],
    ["responses", { "images[]": [image], "audios": [audio] }, image, [audio]],
  ]) {
    const { requestBody } = surfaces[surface]({ "prompt": "p", "reference_videos[]": video, ...input });
    const { body, headers } = plugin.buildSubmitRequest({ ...base, requestBody, requestHeaders: surface === "multipart" ? multipartHeaders : {}, config });
    assert.equal(headers["Content-Type"], "application/json", surface);
    assert.deepEqual(body["reference_images[]"], images, surface);
    assert.equal(body.videos, video, surface);
    assert.deepEqual(body["sound-urls[]"], audios, surface);
  }
});

test("configured submission format converts uploads to JSON or sends a text-only multipart body", () => {
  const files = ["one.png", "two.png"].map((filename, index) => ({
    field: "input_reference",
    ref: `request_file:input_reference${index ? `#${index}` : ""}`,
    filename,
    mimeType: "image/png",
  }));
  const metadata = { note: "keep" };
  for (const [uploads, imageField, imageFormat, array] of [
    [files.slice(0, 1), "images[]", "preserve", false],
    [[{ ...files[0], field: "images[]", ref: "request_file:images[]" }], "images", "preserve", false],
    [files, "input_reference", "preserve", true],
    [files.slice(0, 1), "input_reference", "array", true],
    [files.slice(0, 1), "images[]", "scalar", false],
  ]) {
    const { requestBody } = surfaces.multipart({ prompt: "p", metadata }, base.model, uploads);
    const config = { defaults: { submitFormat: "multipart" }, models: { [base.model]: { submitFormat: "json", imageField, imageFormat } } };
    const { body, headers } = plugin.buildSubmitRequest({ ...base, requestBody, files: uploads, requestHeaders: multipartHeaders, config });
    const references = uploads.map(({ ref }) => ({ __fileRef: ref, encoding: "dataUrl" }));
    assert.equal(headers["Content-Type"], "application/json");
    assert.deepEqual(body, {
      model: base.upstreamModel,
      prompt: "p",
      seconds: 5,
      size: "1280x720",
      [imageField]: array ? references : references[0],
      metadata,
    });
  }
  const { requestBody } = surfaces.multipart({ prompt: "p" }, base.model, files);
  const config = { defaults: { submitFormat: "json", imageFormat: "scalar" } };
  assert.throws(() => plugin.buildSubmitRequest({ ...base, requestBody, files, config }), /must contain a single reference/);

  const textOnly = surfaces.responses({ input: "p", metadata });
  const multipartConfig = { defaults: { submitFormat: "multipart" } };
  const request = plugin.buildSubmitRequest({ ...base, requestBody: textOnly.requestBody, config: multipartConfig });
  assert.equal(request.bodyType, "multipart");
  assert.equal(request.headers["Content-Type"], undefined);
  assert.deepEqual(Object.fromEntries(request.parts.map(({ name, value }) => [name, value])), {
    model: base.upstreamModel,
    prompt: "p",
    seconds: 5,
    size: "1280x720",
    metadata: JSON.stringify(metadata),
  });
});

test("channel limits can tighten defaults and invalid saved configuration fails closed", () => {
  const model = "happywan";
  const input = { prompt: "p", input_reference: image, videos: mediaURLs("video", 2), audios: mediaURLs("audio", 2) };
  const { requestBody } = surfaces.video(input, model);
  const submission = { ...base, model, requestBody };
  for (const [options, message] of [
    [{ maxImages: 0 }, /The reference image limit for happywan on this channel is 0/],
    [{ maxVideos: 1 }, /The reference video limit for happywan on this channel is 1/],
    [{ maxAudios: 1 }, /The reference audio file limit for happywan on this channel is 1/],
    [{ minSeconds: 6 }, /requires 6–45 seconds/],
    [{ maxSeconds: 4 }, /requires 4 seconds for happywan/],
    [{ durationField: "prompt" }, /Invalid channel durationField for happywan/],
    [{ imageField: "model" }, /Invalid channel imageField for happywan/],
    [{ imageField: "videos" }, /Invalid channel imageField for happywan/],
    [{ audioField: "audios[][]" }, /Invalid channel audioField for happywan/],
    [{ audioFormat: "object" }, /Invalid channel audioFormat for happywan/],
    [{ audioField: "audio_urls", audioFormat: "scalar" }, /audio_urls must contain a single reference/],
    [{ maxReferences: 4 }, /total reference limit.*4/],
    [{ maxImages: -1 }, /Invalid channel maxImages for happywan/],
    [{ maxImages: "2" }, /Invalid channel maxImages for happywan/],
    [{ maxSeconds: 3601 }, /Invalid channel maxSeconds for happywan/],
  ]) {
    assert.throws(() => plugin.buildSubmitRequest({ ...submission, config: { models: { [model]: options } } }), message);
  }
  const conflicting = { ...submission, config: { models: { [model]: { minSeconds: 8, maxSeconds: 6 } } } };
  assert.throws(() => plugin.buildSubmitRequest(conflicting), /do not allow any supported duration/);
  assert.deepEqual(plugin.extractUsage(conflicting), { seconds: 5, resolution: "720p" });
});

test("Wan channel overrides reference and duration limits by public model", () => {
  const model = "wan-3.0";
  const limits = { maxImages: 15, maxVideos: 3, maxAudios: 0, minSeconds: 5, maxSeconds: 60 };
  const config = { models: { [model]: limits } };
  const images = mediaURLs("image", 15);
  const videos = mediaURLs("video", 3);
  const { requestBody } = surfaces.video({ prompt: "p", seconds: 60, images, videos }, model);
  const ctx = { ...base, model, requestBody, config };
  assert.deepEqual(plugin.buildSubmitRequest(ctx).body, { model: base.upstreamModel, prompt: "p", seconds: 60, size: "1280x720", images, videos });
  const reserved = plugin.extractUsage(ctx);
  assert.deepEqual(reserved, { seconds: 60, resolution: "720p" });
  const completed = plugin.extractUsageOnComplete({ model, upstreamModel: base.upstreamModel }, {}, { seconds: 60.5 });
  assert.deepEqual({ ...reserved, ...completed }, { seconds: 60.5, resolution: "720p" });
  assert.throws(
    () => plugin.buildSubmitRequest({ ...ctx, config: { models: { happywan: limits } }, requestBody: { ...requestBody, seconds: 5 } }),
    /at most 10 reference images/
  );

  for (const [change, message] of [
    [{ images: mediaURLs("image", 16) }, /reference image limit.*15/],
    [{ videos: mediaURLs("video", 4) }, /reference video limit.*3/],
    [{ audios: mediaURLs("audio", 1) }, /reference audio file limit.*0/],
    [{ seconds: 4 }, /requires 5–60 seconds/],
    [{ seconds: 61 }, /requires 5–60 seconds/],
  ]) {
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, requestBody: { ...requestBody, ...change } }), message);
  }
});

test("Wan channel duration endpoints replace their defaults independently", () => {
  const model = "wan-3.0";
  const submit = (limits, seconds) => {
    const requestBody = seconds === undefined ? { prompt: "p" } : { prompt: "p", seconds };
    return plugin.buildSubmitRequest({ ...base, model, requestBody, config: { models: { [model]: limits } } }).body;
  };
  const minOnly = { minSeconds: 1 };
  const maxOnly = { maxSeconds: 3600 };
  const shifted = { minSeconds: 31, maxSeconds: 60 };
  assert.equal(submit(minOnly, 1).seconds, 1);
  assert.equal(submit(maxOnly, 3600).seconds, 3600);
  assert.equal(submit(maxOnly).seconds, 5);
  assert.equal(submit(shifted, 31).seconds, 31);
  for (const [limits, seconds, message] of [
    [minOnly, 31, /requires 1–30 seconds/],
    [maxOnly, 3, /requires 4–3600 seconds/],
    [shifted, undefined, /requires 31–60 seconds/],
    [{ minSeconds: 31 }, undefined, /do not allow any supported duration/],
  ]) {
    assert.throws(() => submit(limits, seconds), message);
  }
  const outOfBounds = { ...base, model, requestBody: { prompt: "p", seconds: 3601 }, config: { models: { [model]: maxOnly } } };
  assert.throws(() => plugin.extractUsage(outOfBounds), /duration must be an integer between 1 and 3600/);
});

test("Muse channel can enable default-disabled media and still requires an image", () => {
  const model = "muse-video";
  const [audio] = mediaURLs("audio", 1);
  const references = { videos: mediaURLs("video", 1), audios: audio };
  const { requestBody } = surfaces.video({ prompt: "p", input_reference: image, ...references }, model);
  const ctx = { ...base, model, requestBody };
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: { models: { [model]: { maxVideos: 1 } } } }), /does not support reference audio files/);
  const config = { defaults: { audioField: "audio_urls", audioFormat: "array" }, models: { [model]: { maxVideos: 1, maxAudios: 1 } } };
  assert.deepEqual(plugin.buildSubmitRequest({ ...ctx, config }).body, {
    model: base.upstreamModel,
    prompt: "p",
    seconds: 5,
    input_reference: image,
    videos: references.videos,
    audio_urls: [audio],
  });
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config, requestBody: { prompt: "p", ...references } }), /requires at least one reference image/);
});

test("H3 keeps resolution-specific defaults for reference types without a channel override", () => {
  const model = "minimax-h3";
  const images = mediaURLs("image", 10);
  const videos = mediaURLs("video", 4);
  const submit = (size, references, limits = { maxImages: 10 }) => {
    const { requestBody } = surfaces.video({ prompt: "p", size, ...references }, model);
    return plugin.buildSubmitRequest({ ...base, model, requestBody, config: { models: { [model]: limits } } }).body;
  };
  assert.deepEqual(submit("768p", { images }).images, images);
  assert.throws(() => submit("768p", { images, videos }), /at most 3 reference videos at 768p/);
  assert.deepEqual(submit("1080p", { images, videos }).videos, videos);
  assert.throws(() => submit("1080p", { images: mediaURLs("image", 11), videos }), /reference image limit.*10/);

  const limits = { minImages: 10, maxReferences: 12 };
  assert.throws(() => submit("768p", { images }, limits), /(?=.*[Cc]onfiguration)(?=.*minImages)(?=.*minimax-h3)(?=.*768p)/);
  assert.throws(() => submit("1080p", { images }, { ...limits, maxImages: 9 }), /(?=.*[Cc]onfiguration)(?=.*minImages)(?=.*minimax-h3)(?=.*1080p)/);
  assert.deepEqual(submit("1080p", { images }, limits).images, images);
});

test("Video JSON ignores empty references and rejects malformed values and same-type aliases", () => {
  const intent = surfaces.video({ prompt: "p", input_reference: "", images: [], videos: " \t ", reference_audios: [] });
  const request = plugin.buildSubmitRequest({ ...base, requestBody: intent.requestBody });
  assert.equal(intent.action, "text_to_video");
  assert.equal(request.action, "text_to_video");
  assert.deepEqual(request.body, { model: base.upstreamModel, prompt: "p", seconds: 5, size: "1280x720" });
  const populated = surfaces.video({ prompt: "p", input_reference: image, images: [], reference_images: " " });
  assert.equal(populated.requestBody.input_reference, image);
  for (const field of ["input_reference", "reference_videos", "audios"]) {
    for (const value of [null, 5, false, {}, [image, " "], [image, null], [[image]]]) {
      assert.throws(() => surfaces.video({ prompt: "p", [field]: value }), /non-empty URL string/);
    }
  }
  for (const [first, second, type] of [
    ["input_reference", "images", "image"],
    ["videos", "reference_videos", "video"],
    ["audios", "reference_audios", "audio"],
  ]) {
    assert.throws(() => surfaces.video({ prompt: "p", [first]: image, [second]: [image] }), new RegExp(`only one ${type} reference field`, "i"));
  }
});

test("OpenAI Video uses the requested seconds for every resolution", () => {
  for (const model of plugin.meta.models) {
    const profile = plugin.meta.usageProfiles.find((entry) => entry.models.includes(model));
    assert.equal(profile.schema.seconds.unit, "second");
    assert.equal(profile.schema.seconds.description.en, "Video generation unit price");
    for (const resolution of plugin.meta.modelVariants[model]) {
      const value = { prompt: "p", resolution, seconds: 6 };
      if (model === "muse-video") value.input_reference = image;
      const intent = surfaces.video(value, model.toUpperCase());
      assert.equal(intent.model, model);
      assert.equal(intent.modelVariant, resolution);
      const ctx = { ...base, model: intent.model, requestBody: intent.requestBody };
      assert.equal(plugin.buildSubmitRequest(ctx).body.model, base.upstreamModel);
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: 6, resolution });
    }
  }
  assert.throws(() => surfaces.video({ prompt: "p" }, "unknown"), /Unsupported.*model/);
});

test("public Videos inputs reflect channel limits and valid ratios for each mapped resolution", () => {
  const model = "minimax-h3";
  const config = {
    defaults: { aspectRatioField: "aspect_ratio" },
    models: {
      [model]: {
        allowedAspectRatios: ["1:1", "4:1", "auto"],
        minImages: 2,
        maxAudios: 0,
        maxReferencesByResolution: { "768p": 4, "1080p": 2 },
      },
    },
  };
  const report = (settings) => plugin.describePublicInputs({ protocol: "openai_video", model, config: settings, availableVariants: ["768p", "1080p"] });
  const submit = (resolution, aspect_ratio, references, settings = config) => {
    const { requestBody } = surfaces.video({ prompt: "p", resolution, aspect_ratio, ...references }, model);
    return plugin.buildSubmitRequest({ ...base, model, requestBody, config: settings });
  };
  const tiers = report(config);
  assert.deepEqual(
    tiers.map(({ resolution, aspect_ratio, references }) => ({ resolution, aspect_ratio, references })),
    [
      {
        resolution: "768p",
        aspect_ratio: { options: ["1:1", "4:1", "auto"], required: true },
        references: { min_images: 2, max_images: 9, max_videos: 3, max_audios: 0, max_total: 4 },
      },
      { resolution: "1080p", aspect_ratio: { options: ["1:1", "auto"], required: true }, references: { min_images: 2, max_audios: 0, max_total: 2 } },
    ]
  );
  const images = [image, secondImage];
  for (const { resolution, aspect_ratio } of tiers) {
    for (const ratio of aspect_ratio.options) submit(resolution, ratio, { images });
    assert.throws(() => submit(resolution, "1:1", { images: [image] }), /at least 2/);
    assert.throws(() => submit(resolution, "1:1", { images, audios: mediaURLs("audio", 1) }), /reference audio file limit/);
  }
  submit("768p", "4:1", { images, videos: mediaURLs("video", 2) });
  assert.throws(() => submit("768p", "4:1", { images, videos: mediaURLs("video", 3) }), /total reference limit/);
  assert.throws(() => submit("1080p", "4:1", { images }), /cannot be represented/);
  assert.throws(() => submit("1080p", "1:1", { images, videos: mediaURLs("video", 1) }), /total reference limit/);
  const pixels = { ...config, defaults: { ...config.defaults, sizeMode: "pixels" } };
  assert.deepEqual(
    report(pixels).map((tier) => tier.aspect_ratio.options),
    [["1:1", "4:1"], ["1:1"]]
  );
  assert.throws(() => submit("768p", "auto", { images }, pixels), /cannot be represented/);
  const automaticOnly = { ...pixels, models: { [model]: { ...config.models[model], allowedAspectRatios: ["auto"] } } };
  assert.deepEqual(report(automaticOnly), []);
  const scalar = { ...config, defaults: { ...config.defaults, videoFormat: "scalar" } };
  assert.equal(report(scalar)[0].references.max_videos, 1);
  assert.throws(() => submit("768p", "4:1", { images, videos: mediaURLs("video", 2) }, scalar), /must contain a single reference/);
  const multipart = { ...scalar, defaults: { ...scalar.defaults, submitFormat: "multipart" } };
  assert.equal(report(multipart)[0].references.max_videos, 3);
  assert.equal(submit("768p", "4:1", { images, videos: mediaURLs("video", 2) }, multipart).bodyType, "multipart");
});

test("public duration rules and samples describe the effective mapped Videos requests", () => {
  const model = "kling-4.0";
  const report = (config, availableVariants = ["1080p"]) => plugin.describePublicInputs({ protocol: "openai_video", model, config, availableVariants });
  const range = (min, max, defaultSeconds) => ({ min_seconds: min, max_seconds: max, default_seconds: defaultSeconds, required: defaultSeconds === undefined });
  const timing = (tiers) => tiers.map(({ resolution, preferred, duration }) => ({ resolution, preferred, duration }));
  const original = report({});
  assert.deepEqual(timing(original), [{ resolution: "1080p", preferred: true, duration: range(3, 30, 5) }]);
  assert.deepEqual(original[0].aspect_ratio, { options: [], required: false });
  assert.deepEqual(original[0].references, { min_images: 0, max_images: 10, max_videos: 5, max_audios: 0 });
  const config = {
    defaults: { durationField: "duration" },
    models: { [model]: { minSeconds: 6, maxSeconds: 18, maxSecondsByResolution: { "720p": 8 }, defaultSeconds: 12, allowedSeconds: [7, 9, 12, 18] } },
  };
  assert.deepEqual(timing(report(config, ["720p", "1080p"])), [
    { resolution: "720p", preferred: false, duration: { allowed_seconds: [7], required: true } },
    { resolution: "1080p", preferred: true, duration: { allowed_seconds: [7, 9, 12, 18], default_seconds: 12, required: false } },
  ]);
  const submit = (resolution, seconds, settings = config) => {
    const { requestBody } = surfaces.video({ prompt: "p", resolution, ...(seconds === undefined ? {} : { seconds }) }, model);
    return plugin.buildSubmitRequest({ ...base, model, requestBody, config: settings }).body;
  };
  assert.deepEqual(report(config, []), []);
  assert.equal(plugin.describePublicInputs({ protocol: "openai_responses", model, config, availableVariants: ["1080p"] }), undefined);
  assert.equal(submit("1080p").duration, 12);
  assert.throws(() => submit("720p"), /requires one of 7 seconds/);
  for (const { resolution, duration } of report(config, ["720p", "1080p"])) {
    for (const seconds of duration.allowed_seconds) {
      const body = submit(resolution, seconds);
      assert.equal(body.duration, seconds);
      assert.equal(body.seconds, undefined);
    }
    assert.throws(() => submit(resolution, 8), /requires one of/);
  }
  const override = { models: { [model]: { minSeconds: 11, maxSeconds: 15 } } };
  const [rule] = report(override);
  assert.equal(rule.duration.required, true);
  assert.equal(rule.duration.default_seconds, undefined);
  assert.equal(rule.duration.min_seconds, 11);
  assert.equal(rule.duration.max_seconds, 15);
  assert.equal(submit("1080p", 11, override).seconds, 11);
  assert.throws(() => submit("1080p", undefined, override), /requires 11–15 seconds/);
});

const durationRanges = [
  ["happywan", 4, 45],
  ["wan-3.0", 4, 30],
  ["seedance-2.0", 4, 15],
  ["seedance-2.0-fast", 4, 15],
  ["seedance-2.0-mini", 4, 15],
  ["seedance-2.5", 4, 30],
  ["seedance-2.6", 4, 30],
  ["seedance-2.6-flash", 4, 30],
  ["muse-video", 2, 10],
  ["muse-video-2.0", 4, 30, 10, "duration"],
  ["minimax-h3", 5, 15],
  ["happywan-prime", 1, 3600],
  ["veo-3.1", 1, 3600],
  ["kling-4.0", 3, 30],
  ["kling-4.0-flash", 3, 20],
  ["kling-4.5-preview", 3, 45],
];

for (const [name, decode] of Object.entries(surfaces)) {
  test(`${name}: model duration limits apply at submission and valid durations retain billing facts`, () => {
    for (const [model, min, max, defaultSeconds = 5, durationField = "seconds"] of durationRanges) {
      const omitSize = model.startsWith("muse-video");
      const references = model === "muse-video" ? { input_reference: image } : {};
      const value = { prompt: "p", size: "4k", ...references };
      for (const seconds of [undefined, min, max]) {
        const expectedSeconds = seconds ?? defaultSeconds;
        const intent = decode(seconds === undefined ? value : { ...value, duration: String(seconds) }, model);
        if (seconds === undefined) assert.equal(Object.hasOwn(intent.requestBody, "seconds"), false, model);
        else assert.equal(intent.requestBody.seconds, seconds, model);
        const ctx = { ...base, model, requestBody: intent.requestBody };
        const request = plugin.buildSubmitRequest(ctx);
        assert.deepEqual(
          request.body,
          {
            model: base.upstreamModel,
            prompt: "p",
            [durationField]: expectedSeconds,
            ...references,
            ...(!omitSize && { size: "3840x2160" }),
          },
          model
        );
        const reserved = { seconds: expectedSeconds, resolution: "4k" };
        assert.deepEqual(plugin.extractUsage(ctx), reserved, model);
        assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, request.body), omitSize ? { seconds: expectedSeconds } : reserved, model);
      }
      if (min === 1) continue;
      for (const seconds of [min - 1, max + 1]) {
        const intent = decode({ ...value, seconds }, model);
        assert.equal(intent.requestBody.seconds, seconds);
        const message = new RegExp(`${model} supports ${min}–${max} seconds.*seconds or duration`);
        assert.throws(() => plugin.buildSubmitRequest({ ...base, model, requestBody: intent.requestBody }), message);
      }
    }
  });
}

test("Veo 3.1 preserves explicit 4k dimensions and measured duration", () => {
  for (const decode of Object.values(surfaces)) {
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
    assert.deepEqual(defaultIntent.requestBody, { model: base.model, prompt: "p" });
    assert.equal(plugin.buildSubmitRequest({ ...base, requestBody: defaultIntent.requestBody }).body.size, "1280x720");
    for (const seconds of [1, 3600]) assert.equal(decode({ prompt: "p", seconds }).requestBody.seconds, seconds);
    assert.equal(decode({ prompt: "p", seconds: 8, duration: 8 }).requestBody.seconds, 8);
    assert.throws(() => decode({ prompt: "p", seconds: 8, duration: 9 }), /must match/);
    assert.throws(() => decode({ prompt: "p", size: "1920x1080", resolution: "720p" }), /must match/);
    for (const field of ["size", "resolution"]) {
      assert.throws(
        () => decode({ prompt: "p", [field]: "1000x720" }),
        new RegExp(`Unsupported video size or resolution in ${field}.*480p, 720p, 768p, 1080p, 1440p, 4k.*1280x720.*720x1280.*configured channel`)
      );
    }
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

test("legacy multipart with one input_reference URL still submits JSON", () => {
  const intent = surfaces.multipart({ prompt: "p", input_reference: image });
  const request = plugin.buildSubmitRequest({ ...base, requestBody: intent.requestBody, requestHeaders: multipartHeaders });
  assert.equal(request.action, "image_to_video");
  assert.equal(request.headers["Content-Type"], "application/json");
  assert.deepEqual(request.body, { model: base.upstreamModel, prompt: "p", seconds: 5, size: "1280x720", input_reference: image });
});

test("multipart repeats reference text and file parts in order and preserves field names with brackets", () => {
  const videoURLs = mediaURLs("video", 2);
  const audioURLs = mediaURLs("audio", 2);
  const fields = { "prompt": ["p"], "reference_videos": videoURLs, "audios[]": audioURLs, "image": [" "] };
  const field = "images[]";
  const files = ["one.png", "two.png"].map((filename, index) => ({
    field,
    ref: `request_file:${field}#${index}`,
    filename,
    mimeType: "image/png",
  }));
  const referenceParts = [...videoURLs.map((value) => ({ name: "reference_videos", value })), ...audioURLs.map((value) => ({ name: "audios[]", value }))];
  for (const uploaded of [[], files]) {
    const intent = plugin.protocols.openai_video.decodeRequest({ model: base.model, body: { kind: "multipart", fields, files: uploaded } });
    assert.equal(intent.action, "reference_to_video");
    const ctx = { ...base, requestBody: intent.requestBody, requestHeaders: multipartHeaders, files: uploaded };
    const request = plugin.buildSubmitRequest(ctx);
    assert.equal(request.action, intent.action);
    assert.equal(request.bodyType, "multipart");
    assert.equal(request.headers["Content-Type"], undefined);
    const fileParts = uploaded.map(({ ref, filename, mimeType }) => ({ name: field, fileRef: ref, filename, mimeType }));
    const references = request.parts.filter(({ name }) => !["model", "prompt", "seconds", "size"].includes(name));
    assert.deepEqual(references, [...referenceParts, ...fileParts]);

    const audioField = "sound-urls[]";
    const config = { defaults: { audioField } };
    const renamed = plugin.buildSubmitRequest({ ...ctx, config });
    assert.deepEqual(
      renamed.parts,
      request.parts.map((part) => (part.name === "audios[]" ? { ...part, name: audioField } : part))
    );
  }
});

test("multipart rejects mixed sources, alias collisions and invalid files", () => {
  const file = { field: "images[]", ref: "request_file:images[]", filename: "one.png", mimeType: "image/png" };
  assert.throws(() => surfaces.multipart({ prompt: "p", [file.field]: image }, base.model, [file]), /mix.*URL.*files.*images/i);
  assert.throws(() => surfaces.multipart({ prompt: "p", images: image }, base.model, [file]), /only one image reference field/i);
  assert.throws(() => surfaces.multipart({ prompt: "p" }, base.model, [file, file]), /repeated file reference/i);
  assert.throws(() => surfaces.multipart({ prompt: "p" }, base.model, [{ ...file, ref: "" }]), /invalid.*file reference/i);
  assert.throws(() => surfaces.multipart({ prompt: "p" }, base.model, [{ ...file, size: 0 }]), /invalid file size/i);
});

test("OpenAI Video checks explicitly declared reference media types during submission", () => {
  const model = "muse-video";
  const file = { field: "input_reference", ref: "request_file:input_reference", filename: "one.png" };
  for (const mimeType of ["audio/mpeg", "ViDeO/mp4; charset=utf-8"]) {
    const files = [{ ...file, mimeType }];
    const intent = surfaces.multipart({ prompt: "p" }, model, files);
    assert.equal(intent.action, "image_to_video");
    assert.throws(() => plugin.buildSubmitRequest({ ...base, model, requestBody: intent.requestBody, files }), /input_reference requires image references/);
  }
  for (const mimeType of [" IMAGE/PNG ", "application/octet-stream", undefined]) {
    const files = [{ ...file, mimeType }];
    const intent = surfaces.multipart({ prompt: "p" }, model, files);
    const request = plugin.buildSubmitRequest({ ...base, model, requestBody: intent.requestBody, files });
    assert.deepEqual(request.parts.at(-1), { name: file.field, fileRef: file.ref, filename: file.filename, mimeType });
  }

  const dataImage = "DA\nTA:Im\tage/PNG;base64,YQ==";
  const dataVideo = "data:video/mp4;base64,Yg==";
  const dataAudio = "da\rta:au\tdio/mpeg;base64,Yw==";
  for (const [field, media, url, wrongMedia, wrongURL] of [
    ["images[]", "image", dataImage, "audio", dataAudio],
    ["reference_videos", "video", dataVideo, "image", dataImage],
    ["audios", "audio", dataAudio, "video", dataVideo],
  ]) {
    const values = [url, "data:application/octet-stream;base64,YQ==", "data:,abc", "https://cdn.example/misleading.mp3"];
    const intent = surfaces.video({ prompt: "p", [field]: values }, "happywan");
    assert.deepEqual(plugin.buildSubmitRequest({ ...base, model: intent.model, requestBody: intent.requestBody }).body[field], values);
    const invalid = surfaces.video({ prompt: "p", [field]: [url, wrongURL] }, "happywan");
    assert.throws(() => plugin.buildSubmitRequest({ ...base, model: invalid.model, requestBody: invalid.requestBody }), {
      message: `${field} requires ${media} references, but received ${wrongMedia} media.`,
    });
  }

  const input = ["p", { type: "input_image", image_url: dataAudio }];
  const intent = surfaces.responses({ input }, model);
  assert.equal(intent.action, "image_to_video");
  assert.throws(() => plugin.buildSubmitRequest({ ...base, model, requestBody: intent.requestBody }), {
    message: "input_reference requires image references, but received audio media.",
  });
});

test("OpenAI Video rejects malformed reference aliases and request payloads", () => {
  assert.throws(() => surfaces.responses({ input: "p", image, images: [secondImage] }), /only one image reference field/i);
  assert.throws(() => surfaces.responses({ input: "p", images: [image, {}] }), /non-empty URL/);
  assert.throws(() => surfaces.responses({ input: { text: "wrong" } }), /input must be a string or array/);
  assert.throws(() => surfaces.video({ prompt: "p", metadata: [] }), /metadata must be an object/);
  assert.throws(() => surfaces.video([]), /body must be an object/);
  assert.throws(() => surfaces.video({}), /prompt is required/);
});

test("Responses combines unique images into input_reference and forwards top-level video and audio fields", () => {
  const reference_videos = mediaURLs("video", 2);
  const [audios] = mediaURLs("audio", 1);
  for (const field of ["input_reference", "images", "images[]", "reference_images"]) {
    const intent = surfaces.responses({
      input: ["p", { type: "input_image", image_url: image }],
      [field]: [secondImage, image],
      reference_videos,
      audios,
    });
    assert.equal(intent.action, "reference_to_video");
    const request = plugin.buildSubmitRequest({ ...base, requestBody: intent.requestBody });
    assert.equal(request.action, intent.action);
    assert.deepEqual(request.body, {
      model: base.upstreamModel,
      prompt: "p",
      seconds: 5,
      size: "1280x720",
      input_reference: [secondImage, image],
      reference_videos,
      audios,
    });
  }
});

test("published reference count limits apply at submission and allow different media types together", () => {
  for (const [model, images, videos, audios] of [
    ["happywan", 50, 10, 10],
    ["wan-3.0", 10, 5, 5],
    ["seedance-2.0", 9, 3, 3],
    ["seedance-2.0-mini", 9, 3, 3],
    ["seedance-2.6", 30, 10, 10],
    ["seedance-2.6-flash", 10, 5, 5],
    ["muse-video-2.0", 20, 5, 5],
    ["minimax-h3", 9, 3, 3],
    ["kling-4.0", 10, 5, 0],
    ["kling-4.0-flash", 10, 5, 0],
    ["kling-4.5-preview", 9, 0, 0],
  ]) {
    const limits = { images, videos, audios };
    const fields = Object.fromEntries(Object.entries(limits).map(([field, count]) => [field, mediaURLs(field, count)]));
    const intent = surfaces.video({ prompt: "p", ...fields }, model);
    const ctx = { ...base, model, requestBody: intent.requestBody };
    const request = plugin.buildSubmitRequest(ctx);
    assert.equal(intent.action, videos || audios ? "reference_to_video" : "image_to_video", model);
    for (const [field, count] of Object.entries(limits)) {
      if (model === "muse-video-2.0") {
        const urlKey = field.slice(0, -1) + "_url";
        assert.deepEqual(
          request.body["reference_" + field],
          fields[field].map((url) => ({ [urlKey]: url })),
          model
        );
      } else assert.deepEqual(request.body[field], count ? fields[field] : undefined, model);
      const references = mediaURLs(field, count + 1);
      const excessive = surfaces.video({ prompt: "p", ...fields, [field]: references }, model);
      const constraint = count ? `supports at most ${count}` : "does not support";
      const message = new RegExp(`${model} ${constraint} reference ${field === "audios" ? "audio files" : field}`);
      const overLimit = { ...ctx, requestBody: excessive.requestBody };
      assert.throws(() => plugin.buildSubmitRequest(overLimit), message);
      if (model.startsWith("kling-")) {
        const option = { images: "maxImages", videos: "maxVideos", audios: "maxAudios" }[field];
        const config = { models: { [model]: { [option]: references.length } } };
        assert.deepEqual(plugin.buildSubmitRequest({ ...overLimit, config }).body[field], references, model);
      }
    }
  }
});

test("reference counts remain open where the model or resolution has no published hard limit", () => {
  const fields = { images: mediaURLs("image", 10), videos: mediaURLs("video", 4), audios: mediaURLs("audio", 4) };
  for (const [model, size] of [
    ["seedance-2.0-fast", "720p"],
    ["seedance-2.5", "720p"],
    ["minimax-h3", "1080p"],
    ["minimax-h3", "1440p"],
  ]) {
    const intent = surfaces.video({ prompt: "p", ...fields, size }, model);
    const { body } = plugin.buildSubmitRequest({ ...base, model, requestBody: intent.requestBody });
    for (const [field, refs] of Object.entries(fields)) assert.deepEqual(body[field], refs, `${model} at ${size}`);
  }
});

test("Muse Video 2 maps references and portrait pixels to vendor JSON and preserves them across a gateway hop", () => {
  const model = "muse-video-2.0";
  const prompt = "@Image1 @Video1 @Audio1";
  const [video] = mediaURLs("video", 1);
  const [audio] = mediaURLs("audio", 1);
  const value = { prompt, size: "720x1280", input_reference: image, videos: video, audios: audio };
  const expected = {
    model,
    prompt,
    duration: 10,
    ratio: "9:16",
    reference_images: [{ image_url: image }],
    reference_videos: [{ video_url: video }],
    reference_audios: [{ audio_url: audio }],
  };
  for (const decode of Object.values(surfaces)) {
    const { requestBody } = decode(value, model);
    const ctx = { ...base, model, upstreamModel: model, requestBody };
    assert.deepEqual(plugin.buildSubmitRequest(ctx).body, expected);
    const reserved = { seconds: 10, resolution: "720p" };
    assert.deepEqual(plugin.extractUsage(ctx), reserved);
    assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { seconds: "10", size: "720x1280" }), reserved);
    const gateway = plugin.buildSubmitRequest({ ...ctx, upstream: { kind: "new_api" } });
    const next = surfaces.video(gateway.body, model);
    assert.deepEqual(plugin.buildSubmitRequest({ ...ctx, requestBody: next.requestBody }).body, expected);
  }
});

test("Muse Video 2 channel defaults and model options override vendor fields, reference format and billed duration", () => {
  const model = "muse-video-2.0";
  const [audio] = mediaURLs("audio", 1);
  const { requestBody } = surfaces.video({ prompt: "p", aspect_ratio: "21:9", audios: audio }, model);
  const config = {
    defaults: { durationField: "seconds", aspectRatioField: "aspect_ratio", audioField: "audio_urls", audioFormat: "array" },
    models: { [model]: { defaultSeconds: 8, audioFormat: "scalar" } },
  };
  const ctx = { ...base, model, config, requestBody };
  assert.deepEqual(plugin.buildSubmitRequest(ctx).body, { model: base.upstreamModel, prompt: "p", seconds: 8, aspect_ratio: "21:9", audio_urls: audio });
  assert.deepEqual(plugin.extractUsage(ctx), { seconds: 8, resolution: "720p" });
});

test("Muse requires one to nine images and rejects video and audio references at submission", () => {
  const model = "muse-video";
  const [video] = mediaURLs("video", 1);
  const [audio] = mediaURLs("audio", 1);
  for (const [fields, message] of [
    [{}, /requires at least one reference image/],
    [{ images: mediaURLs("image", 10) }, /supports at most 9 reference images/],
    [{ input_reference: image, videos: [video] }, /does not support reference videos/],
    [{ input_reference: image, audios: [audio] }, /does not support reference audio/],
  ]) {
    const intent = surfaces.video({ prompt: "p", ...fields }, model);
    assert.throws(() => plugin.buildSubmitRequest({ ...base, model, requestBody: intent.requestBody }), message);
  }
  const files = Array.from({ length: 10 }, (_, index) => ({
    field: "input_reference",
    ref: `request_file:input_reference#${index}`,
    filename: `reference-${index}.png`,
    mimeType: "image/png",
  }));
  const submissionContext = (uploaded) => {
    const intent = surfaces.multipart({ prompt: "p", size: "720x1280" }, model, uploaded);
    return { ...base, model, requestBody: intent.requestBody, files: uploaded };
  };
  const allowed = files.slice(0, 9);
  const request = plugin.buildSubmitRequest(submissionContext(allowed));
  assert.equal(request.bodyType, "multipart");
  assert.equal(
    request.parts.some(({ name }) => name === "size"),
    false
  );
  assert.deepEqual(
    request.parts.filter(({ fileRef }) => fileRef).map(({ fileRef }) => fileRef),
    allowed.map(({ ref }) => ref)
  );
  const excessive = submissionContext(files);
  assert.throws(() => plugin.buildSubmitRequest(excessive), /supports at most 9 reference images/);
});

test("OpenAI Video uses the same submission and polling paths for vendor and new_api", () => {
  const { requestBody } = surfaces.video({ prompt: "p", size: "720x1280" });
  for (const kind of [undefined, "vendor", "new_api"]) {
    const ctx = { ...base, upstream: kind ? { kind } : undefined, requestBody };
    const request = plugin.buildSubmitRequest(ctx);
    assert.equal(request.url, `${base.baseUrl}/v1/videos`);
    assert.deepEqual(request.body, { model: base.upstreamModel, prompt: "p", seconds: 5, size: "720x1280" });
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
