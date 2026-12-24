import assert from "node:assert/strict";
import { videoTestSuite } from "./helpers/video-requests.mjs";

const base = { baseUrl: "https://upstream.example", apiKey: "test-key", model: "minimax-h3", upstreamModel: "mapped/provider-id" };
const image = "https://cdn.example/reference.jpg";
const { test, plugin, surfaces } = await videoTestSuite("video-generation", base.model);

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

test("channel defaults and model overrides preserve explicit orientation, mapped model and usage", () => {
  const config = {
    defaults: { sizeMode: "resolution", sizeField: "resolution", durationField: "duration", imageField: "reference_images[]", imageFormat: "scalar" },
    models: { [base.model]: { sizeMode: "pixels", minSeconds: 9, maxSeconds: 12 } },
  };
  const input = { prompt: "p", resolution: "1080p", image, seconds: 10 };
  for (const [surface, dimensions, expected] of [
    ["video", { size: "1920x1080" }, "1920x1080"],
    ["native", { size: "1080x1920" }, "1080x1920"],
    ["responses", {}, "1920x1080"],
  ]) {
    const { requestBody, modelVariant } = surfaces[surface]({ ...input, ...dimensions });
    const ctx = { ...base, requestBody, config };
    const request = plugin.buildSubmitRequest(ctx);
    assert.equal(modelVariant, "1080p", surface);
    assert.equal(request.url, "https://upstream.example/v1/videos/generations/mapped%2Fprovider-id", surface);
    assert.deepEqual(
      request.body,
      {
        "model": base.upstreamModel,
        "prompt": "p",
        "duration": 10,
        "resolution": expected,
        "reference_images[]": image,
      },
      surface
    );
    assert.deepEqual(plugin.extractUsage(ctx), { seconds: 10, resolution: "1080p" }, surface);
  }
  const { requestBody } = surfaces.video({ ...input, image: [image, "https://cdn.example/second.jpg"] });
  assert.throws(() => plugin.buildSubmitRequest({ ...base, config, requestBody }), /must contain a single reference/);
});

test("channel configuration does not add duration semantics to resolution-only models", () => {
  const model = "muse-video";
  const { requestBody } = surfaces.responses({ input: "p", images: [image], size: "720x1280", seconds: 10 }, model);
  const ctx = { ...base, model, requestBody, config: { defaults: { sizeMode: "resolution", durationField: "duration", imageFormat: "array" } } };
  assert.deepEqual(plugin.buildSubmitRequest(ctx).body, { model: base.upstreamModel, prompt: "p", size: "720p", images: [image] });
  assert.deepEqual(plugin.extractUsage(ctx), { resolution: "720p" });
  assert.equal(plugin.parseSubmitResponse(ctx, { body: { id: "upstream-task" } }).state?.durationRange, undefined);
  const invalid = { models: { [model]: { maxSecondsByResolution: { "720p": 10 } } } };
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: invalid }), /maxSecondsByResolution/);
});

test("configured multipart counts URLs and files together against model and resolution limits", () => {
  const model = base.model;
  const files = [
    { field: "input_reference", ref: "request_file:input_reference", filename: "one.png", mimeType: "image/png" },
    { field: "input_reference", ref: "request_file:input_reference#1", filename: "two.png", mimeType: "image/png" },
  ];
  const input = { prompt: "p", input_reference: image, seconds: 20 };
  const { requestBody } = surfaces.multipart({ ...input, size: "768x1280" }, model, files);
  const config = {
    defaults: { sizeMode: "pixels", sizeField: "resolution", durationField: "duration", imageField: "images[]", imageFormat: "scalar" },
    models: { [model]: { minImages: 2, maxImages: 2, maxReferencesByResolution: { "768p": 3 }, maxSeconds: 20 } },
  };
  const ctx = { ...base, requestBody, files, config };
  const request = plugin.buildSubmitRequest(ctx);
  assert.equal(request.bodyType, "multipart");
  assert.deepEqual(request.parts, [
    { name: "model", value: base.upstreamModel },
    { name: "prompt", value: "p" },
    { name: "duration", value: 20 },
    { name: "resolution", value: "768x1280" },
    { name: "images[]", value: image },
    ...files.map(({ ref, filename, mimeType }) => ({ name: "images[]", fileRef: ref, filename, mimeType })),
  ]);
  assert.deepEqual(plugin.extractUsage(ctx), { seconds: 20, resolution: "768p" });
  const otherSize = surfaces.multipart({ ...input, size: "1080p" }, model, files);
  assert.throws(
    () => plugin.buildSubmitRequest({ ...ctx, requestBody: otherSize.requestBody }),
    /The reference image limit for minimax-h3 on this channel is 2/
  );
  const oneFile = files.slice(0, 1);
  const withoutURL = surfaces.multipart({ prompt: "p", seconds: 20 }, model, oneFile);
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, requestBody: withoutURL.requestBody, files: oneFile }), /at least 2 reference images/);
  for (const [options, message] of [
    [{ maxSeconds: 9 }, /requires 5–9 seconds/],
    [{ minSeconds: 12 }, /requires 12–15 seconds/],
    [{ imageField: "metadata", maxSeconds: 20 }, /Invalid channel imageField for minimax-h3/],
  ]) {
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: { models: { [model]: options } } }), message);
  }
});

test("model profiles normalize Seedance variants and enforce fixed duration and Veo quality", () => {
  assert.equal(plugin.meta.version, "2.0.21");
  for (const [model, resolutions] of Object.entries(plugin.meta.modelVariants)) {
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
  const model = "seedance-2.0";
  const { requestBody } = surfaces.video({ prompt: "p", seconds: 5 }, model);
  const config = { models: { [model]: { durationField: "duration", minSeconds: 5, maxSeconds: 5 } } };
  assert.equal(plugin.buildSubmitRequest({ ...base, model, requestBody, config }).body.duration, 5);
  assert.throws(() => surfaces.video({ prompt: "p", size: "1080p", quality: "720p" }, "veo-3.1"), /resolution must match quality/);
});

test("H3 and Seedance settle within the duration range for the submitted resolution", () => {
  for (const [model, seconds, limits, measuredSeconds, outOfRange, defaultError] of [
    ["minimax-h3", 20, { maxSeconds: 19, maxSecondsByResolution: { "720p": 22, "1080p": 18 } }, 22, 23, /duration must be an integer between 5 and 15/],
    ["seedance-2.5", 3, { minSeconds: 2 }, 4, 6, /duration must be 5/],
    ["seedance-2.6", 30, { minSeconds: 4, maxSeconds: 30 }, 4, 3, /duration must be 5/],
    ["seedance-2.6-flash", 4, { minSeconds: 4, maxSeconds: 30 }, 30, 31, /duration must be 5/],
  ]) {
    const input = { prompt: "p", input_reference: image, seconds, size: "720p" };
    const config = { models: { [model]: limits } };
    const submission = { ...base, model, requestBody: surfaces.video(input, model).requestBody, config };
    assert.throws(() => plugin.buildSubmitRequest({ ...submission, config: undefined }), defaultError, model);
    const reserved = { seconds, resolution: "720p" };
    for (const [surface, decode] of Object.entries(surfaces)) {
      const { requestBody } = decode(input, model);
      const label = `${model} ${surface}`;
      const ctx = { ...submission, requestBody };
      assert.equal(requestBody.seconds, seconds, label);
      assert.equal(plugin.buildSubmitRequest(ctx).body.seconds, seconds, label);
      assert.deepEqual(plugin.extractUsage(ctx), reserved, label);
    }
    const { state } = plugin.parseSubmitResponse(submission, { body: { id: "upstream-task", status: "queued" } });
    const task = { model, upstreamModel: base.upstreamModel, state: JSON.parse(JSON.stringify(state ?? null)) };
    const response = { status: "completed", output: { seconds: measuredSeconds, resolution: "1080p" } };
    const result = plugin.parseTaskResult(task, response);
    assert.equal(result.status, "SUCCESS", model);
    assert.deepEqual(plugin.extractUsageOnComplete(task, result, response), { seconds: measuredSeconds, resolution: "1080p" }, model);
    const invalid = { ...response, output: { ...response.output, seconds: outOfRange } };
    const completed = plugin.extractUsageOnComplete(task, result, invalid);
    assert.deepEqual({ ...reserved, ...completed }, { seconds, resolution: "1080p" }, model);
  }
});

test("Seedance retains its omitted duration and rejects incompatible channel limits before submission", () => {
  const model = "seedance-2.0";
  const { requestBody } = surfaces.video({ prompt: "p" }, model);
  const ctx = { ...base, model, requestBody };
  const response = { body: { id: "upstream-task" } };
  const { state } = plugin.parseSubmitResponse(ctx, response);
  assert.deepEqual(state?.durationRange, [5, 5]);
  for (const [limits, message] of [
    [{ minSeconds: 6 }, /do not allow any supported duration/],
    [{ maxSeconds: 4 }, /do not allow any supported duration/],
    [{ minSeconds: 6, maxSeconds: 9 }, /requires 6–9 seconds/],
  ]) {
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: { models: { [model]: limits } } }), message);
  }
  const config = { models: { [model]: { minSeconds: 2, maxSeconds: 9, maxImages: 0 } } };
  assert.equal(plugin.buildSubmitRequest({ ...ctx, config }).body.seconds, 5);
  assert.deepEqual(plugin.extractUsage({ ...ctx, config }), { seconds: 5, resolution: "720p" });
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config, requestBody: { ...requestBody, images: [image] } }), /reference image limit.*0/);

  const settings = { defaultSeconds: 8, maxSecondsByResolution: { "720p": 10 } };
  const widened = { ...ctx, config: { models: { [model]: settings } } };
  assert.equal(plugin.buildSubmitRequest(widened).body.seconds, 8);
  assert.deepEqual(plugin.extractUsage(widened), { seconds: 8, resolution: "720p" });
  assert.deepEqual(plugin.parseSubmitResponse(widened, response).state?.durationRange, [5, 10]);
  const otherSize = { ...widened, requestBody: surfaces.video({ prompt: "p", size: "1080p", seconds: 5 }, model).requestBody };
  assert.equal(plugin.buildSubmitRequest(otherSize).body.seconds, 5);
  assert.deepEqual(plugin.extractUsage(otherSize), { seconds: 5, resolution: "1080p" });
  assert.deepEqual(plugin.parseSubmitResponse(otherSize, response).state?.durationRange, [5, 5]);
  const omitted = surfaces.video({ prompt: "p", size: "1080p" }, model);
  assert.throws(() => plugin.buildSubmitRequest({ ...widened, requestBody: omitted.requestBody }), /5 seconds/);
  const explicitMax = { models: { [model]: { ...settings, maxSeconds: 6 } } };
  assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: explicitMax }), /defaultSeconds/);
});

test("shared protocols reject populated reference fields that Video Generation cannot forward", () => {
  const legacyFields = ["input_reference", "image", "images"];
  const extensionFields = ["reference_images", "videos", "reference_videos", "audios", "reference_audios"];
  const bracketedFields = [...legacyFields, ...extensionFields].map((field) => field + "[]");
  const unsupportedFields = [...extensionFields, ...bracketedFields];
  const model = "happywan";
  const prompt = { prompt: "p" };
  for (const decode of [surfaces.video, surfaces.responses]) {
    for (const field of unsupportedFields) {
      assert.throws(() => decode({ ...prompt, [field]: [image] }, model), { message: "Video Generation does not support " + field });
    }
    for (const empty of ["", " \t ", []]) {
      const emptyReferences = Object.fromEntries(unsupportedFields.map((field) => [field, empty]));
      assert.equal(decode({ ...prompt, ...emptyReferences, unrelated: image }, model).action, "text_to_video");
    }
    for (const field of ["input_reference", "image"]) {
      assert.deepEqual(decode({ ...prompt, [field]: image }, model).requestBody.images, [image]);
    }
  }
  assert.throws(() => surfaces.multipart({ ...prompt, "images[]": image }, model), { message: "Video Generation does not support images[]" });
  assert.deepEqual(surfaces.native({ ...prompt, reference_videos: [image] }, model), surfaces.native(prompt, model));
  assert.deepEqual(surfaces.native({ prompt: "p", images: image }, model).requestBody.images, [image]);
});

test("Video Generation shared protocols reject images declared as other media", () => {
  const model = "happywan";
  const dataImage = "data:image/png;base64,YQ==";
  const dataAudio = "DATA:Au\tdio/MPEG;base64,Yg==";
  const dataVideo = "data:video/mp4;base64,Yw==";
  for (const decode of [surfaces.video, surfaces.responses]) {
    for (const field of ["input_reference", "image", "images"]) {
      assert.throws(() => decode({ prompt: "p", [field]: [dataImage, dataAudio] }, model), /requires image references, but received audio media/);
    }
    const images = [dataImage, "data:application/octet-stream;base64,YQ==", "data:,abc", "https://cdn.example/misleading.mp4"];
    assert.deepEqual(decode({ prompt: "p", images }, model).requestBody.images, images);
  }
  const input = ["p", { type: "input_image", image_url: dataVideo }];
  assert.throws(() => surfaces.responses({ input }, model), /requires image references, but received video media/);
  const file = { field: "input_reference", ref: "request_file:input_reference", filename: "one.png" };
  assert.throws(() => surfaces.multipart({ prompt: "p" }, model, [{ ...file, mimeType: "audio/mpeg" }]), /input_reference requires image references/);
  for (const mimeType of ["image/png", "application/octet-stream", undefined]) {
    assert.equal(surfaces.multipart({ prompt: "p" }, model, [{ ...file, mimeType }]).action, "image_to_video");
  }
  assert.deepEqual(surfaces.native({ input, images: [dataAudio] }, model).requestBody.images, [dataAudio, dataVideo]);
});

test("Wan, HappyWan and Muse Video use resolution-only billing across native and host protocols", () => {
  for (const model of ["wan-3.0", "happywan", "happywan-prime", "muse-video", "muse-video-2.0"]) {
    const profile = plugin.meta.usageProfiles.find((entry) => entry.models.includes(model));
    assert.deepEqual(Object.keys(profile.schema), ["resolution"], model);
    for (const decode of Object.values(surfaces)) {
      const intent = decode({ prompt: "p", size: "2160x3840", seconds: 10 }, model.toUpperCase());
      assert.equal(intent.model, model);
      assert.equal(intent.modelVariant, "4k");
      const ctx = { ...base, model: intent.model, requestBody: intent.requestBody };
      const request = plugin.buildSubmitRequest(ctx);
      assert.equal(request.url, "https://upstream.example/v1/videos/generations/mapped%2Fprovider-id");
      const expected = { model: base.upstreamModel, prompt: "p" };
      if (!model.startsWith("muse-video")) expected.size = "4k";
      assert.deepEqual(request.body, expected);
      assert.deepEqual(plugin.extractUsage(ctx), { resolution: "4k" });
      assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { output: { duration: 10, size: "1920x1080" } }), { resolution: "1080p" });
    }
  }
});

test("Veo 3.1 routes and bills matching resolution and quality", () => {
  const profile = plugin.meta.usageProfiles.find((entry) => entry.models.includes("veo-3.1"));
  assert.deepEqual(profile.schema.quality.enum, plugin.meta.modelVariants["veo-3.1"]);
  assert.equal(profile.schema.quality.modelVariant, true);
  assert.deepEqual(Object.keys(profile.schema), ["resolution", "quality"]);
  for (const decode of Object.values(surfaces)) {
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
});

test("billing quantities reject invalid durations and use only valid reported completion facts", () => {
  for (const seconds of [-1, 0, 1.5, "NaN", Infinity, 3601]) {
    assert.throws(() => surfaces.video({ prompt: "p", images: [image], seconds }, "minimax-h3"), /duration/);
  }
  for (const seconds of [4, 16]) {
    const { requestBody } = surfaces.video({ prompt: "p", images: [image], seconds }, "minimax-h3");
    assert.throws(() => plugin.buildSubmitRequest({ ...base, requestBody }), /duration must be an integer between 5 and 15 seconds/);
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

test("model and resolution fallbacks reject non-string values before coercion", () => {
  for (const decode of [surfaces.native, surfaces.responses]) {
    assert.throws(() => decode({ prompt: "p", model: ["happywan"] }, ""), /unsupported video generation model/);
    assert.throws(() => decode({ prompt: "p", metadata: { resolution: ["720p"] } }, "happywan"), /unsupported video resolution/);
    assert.throws(() => decode({ prompt: "p", quality: ["720p"] }, "veo-3.1"), /quality must be one of/);
    assert.equal(decode({ prompt: "p", size: " 1080 x 1920 " }, "happywan").modelVariant, "1080p");
  }
  assert.equal(plugin.extractUsageOnComplete({ model: { toString: null } }, {}, { size: "720p" }), null);
});

test("resolution precedence is identical for routing and usage", () => {
  for (const decode of Object.values(surfaces)) {
    for (const [body, resolution] of [
      [{ metadata: { resolution: "1080p" } }, "1080p"],
      [{ size: "  " }, "720p"],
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

test("multipart requires one value per duration field and empty aliases preserve explicit seconds", () => {
  const decode = (seconds) =>
    plugin.protocols.openai_video.decodeRequest({
      model: base.model,
      body: { kind: "multipart", fields: { prompt: ["p"], images: [image], seconds } },
    });
  assert.throws(() => decode([]), /seconds must be provided once/);
  assert.throws(() => decode(["5", "10"]), /seconds must be provided once/);
  const { requestBody } = decode([""]);
  assert.equal(Object.hasOwn(requestBody, "seconds"), false);
  assert.equal(plugin.buildSubmitRequest({ ...base, requestBody }).body.seconds, 5);
  assert.deepEqual(plugin.extractUsage({ ...base, requestBody }), { seconds: 5, resolution: "768p" });
  const config = { models: { [base.model]: { defaultSeconds: 8 } } };
  const input = { prompt: "p", image };
  for (const [body, seconds] of [
    [requestBody, 8],
    [surfaces.video({ ...input, seconds: null }).requestBody, 8],
    [surfaces.video({ ...input, seconds: 5, duration: null }).requestBody, 5],
    [surfaces.multipart({ ...input, seconds: 5, duration: "" }).requestBody, 5],
    [surfaces.video({ ...input, seconds: 5, duration: 10 }).requestBody, 10],
  ]) {
    const ctx = { ...base, requestBody: body, config };
    assert.equal(plugin.buildSubmitRequest(ctx).body.seconds, seconds);
    assert.deepEqual(plugin.extractUsage(ctx), { seconds, resolution: "768p" });
  }
  assert.equal(decode(["10"]).requestBody.seconds, 10);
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
  assert.throws(
    () => plugin.protocols.openai_video.decodeRequest({ model: base.model, body: { ...body, fields: { ...body.fields, size: [] } } }),
    /provided once/
  );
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
  const upload = { __fileRef: file.ref, encoding: "dataUrl", maxBytes: 20971520 };
  const references = [image, upload];
  const gateway = plugin.buildSubmitRequest({ ...ctx, upstream: { kind: "new_api" }, upstreamModel: base.model });
  assert.deepEqual(gateway.body.images, references);
  assert.equal(gateway.body.size, "768P");

  const config = { defaults: { submitFormat: "json", resolutionCase: "lower" } };
  const forced = plugin.buildSubmitRequest({ ...ctx, config });
  assert.equal(forced.headers["Content-Type"], "application/json");
  assert.deepEqual(forced.body, { model: base.upstreamModel, prompt: "p", seconds: 5, size: "768p", images: references });
  const uploadOnly = surfaces.multipart({ prompt: "p" }, base.model, [file]);
  const preserve = { defaults: { ...config.defaults, imageFormat: "preserve" } };
  assert.deepEqual(plugin.buildSubmitRequest({ ...ctx, requestBody: uploadOnly.requestBody, config: preserve }).body.images, [upload]);

  const urls = [image, "https://cdn.example/second.jpg"];
  const decoded = surfaces.native({ prompt: "p", images: urls, metadata: { seed: 0 } });
  const uploadConfig = { defaults: { submitFormat: "json", imageFormat: "scalar" }, models: { [base.model]: { submitFormat: "multipart" } } };
  const multipart = plugin.buildSubmitRequest({ ...base, requestBody: decoded.requestBody, config: uploadConfig });
  assert.equal(multipart.bodyType, "multipart");
  assert.deepEqual(
    multipart.parts.filter(({ name }) => name === "images" || name === "seed"),
    [{ name: "seed", value: 0 }, ...urls.map((value) => ({ name: "images", value }))]
  );
});

test("submission and polling URLs distinguish vendor and new_api upstreams", () => {
  for (const kind of [undefined, "vendor", "new_api"]) {
    const ctx = { ...base, upstream: kind ? { kind } : undefined, requestBody: { prompt: "p", images: [image], size: "1080P" } };
    const prefix = base.baseUrl + (kind === "new_api" ? "/video-generation" : "");
    assert.equal(plugin.buildSubmitRequest(ctx).url, `${prefix}/v1/videos/generations/mapped%2Fprovider-id`);
    assert.equal(plugin.buildQueryRequest({ ...ctx, taskId: "task/id" }).url, `${prefix}/v1/videos/task%2Fid`);
  }
});

test("submission selects the first valid upstream task id and preserves the public task id", () => {
  const cases = [
    ...["id", "task_id", "taskId", "request_id"].map((field) => [{ [field]: "upstream-id" }, "upstream-id"]),
    [{ id: 12345 }, "12345"],
    [{ id: 0, task_id: "fallback" }, "0"],
    [{ id: {}, task_id: " task-id ", taskId: "other", request_id: "fallback" }, "task-id"],
    [{ id: true, task_id: "  ", taskId: "other", request_id: "fallback" }, "other"],
    [{ id: { toString: null }, task_id: [], taskId: Infinity, request_id: "fallback" }, "fallback"],
  ];
  for (const [aliases, expected] of cases) {
    assert.equal(plugin.parseSubmitResponse({}, { body: { ...aliases, status: "queued" } }).taskId, expected, JSON.stringify(aliases));
  }
  assert.equal(plugin.native.taskCreated({}, { task_id: "public-id", data: { id: "private-id" } }).id, "public-id");
});

test("submission rejects invalid task ids and reports upstream failures", () => {
  const invalid = [{}, ...[{}, [], true, { toString: null }].map((id) => ({ id }))];
  for (const aliases of invalid) {
    assert.throws(() => plugin.parseSubmitResponse({}, { body: { ...aliases, status: "queued" } }), /task id/, JSON.stringify(aliases));
  }
  assert.throws(() => plugin.parseSubmitResponse({}, { body: null }), /task id/);
  assert.throws(() => plugin.parseSubmitResponse({}, { body: { id: "id", status: "failed", error: { message: "provider failed" } } }), /provider failed/);
});

test("polling failure and unknown statuses stay explicit", () => {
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
});

test("Video Generation still requires the artifact for a repeated success", () => {
  const task = { status: "SUCCESS" };
  assert.throws(() => plugin.protocols.openai_responses.renderEvents({}, task, task), /artifact is unavailable/);
});

test("polling returns only valid HTTP(S) video URLs", () => {
  for (const url of [
    "javascript:alert(1)",
    "data:video/mp4;base64,AA==",
    "file:///clip.mp4",
    "https://user@cdn.example/video",
    "https://user%40cdn.example/video",
    "https://cdn.example%2Fvideo.mp4",
    "https://cdn.example%3A443/video.mp4",
    "https://cdn%EF%BC%A0.example/video.mp4",
    "https://cdn%C2%A0.example/video.mp4",
    "https://cdn%C3%28.example/video.mp4",
    "  ",
    "https://cdn.example/%zz",
    "https://cdn.example/video.mp4#%zz",
    "https://cdn.example/video\u0000.mp4",
    "https://cdn.example:port/video.mp4",
    "https://cdn.example:65536/video.mp4",
    "https://[2001:::1]/video.mp4",
  ]) {
    const result = plugin.parseTaskResult({}, { status: "completed", output: { url } });
    assert.equal(result.status, "SUCCESS", url);
    assert.equal(result.url, undefined, url);
  }
  assert.equal(plugin.parseTaskResult({}, { status: "completed", output: { url: " https://cdn.example/video.mp4 " } }).url, "https://cdn.example/video.mp4");
  assert.equal(plugin.parseTaskResult({}, { status: "completed", metadata: { url: "https://cdn.example/meta.mp4" } }).url, "https://cdn.example/meta.mp4");
});

test("polling preserves display video URLs and selects the first valid alias", (t) => {
  t.mock.property(globalThis, "URL", undefined);
  const ipv6 = "https://[2001:db8::1]/clip.mp4";
  const idn = "https://例子.测试/video.mp4";
  const encodedIDN = "https://%E4%BE%8B%E5%AD%90.%E6%B5%8B%E8%AF%95:8443/video.mp4?sig=%FF%2Fa#t=2";
  const fragment = "https://cdn.example/video.mp4?sig=a%2Fb#t=2";
  const cases = [
    [{ output: { url: `  ${ipv6}  `, video_url: idn }, metadata: { url: fragment } }, ipv6],
    [{ output: { url: "javascript:alert(1)", video_url: idn }, metadata: { url: fragment } }, idn],
    [{ output: { url: encodedIDN, video_url: idn } }, encodedIDN],
    [{ output: { url: " " }, metadata: { url: fragment }, video_url: ipv6 }, fragment],
    [{ metadata: { url: "https://cdn.example:65536/video.mp4" }, video_url: idn, url: ipv6 }, idn],
    [{ result: { download_url: "http://[::ffff:192.0.2.1]:8080/clip.mp4" } }, "http://[::ffff:192.0.2.1]:8080/clip.mp4"],
  ];
  for (const [data, expected] of cases) {
    assert.equal(plugin.parseTaskResult({}, { status: "completed", ...data }).url, expected, JSON.stringify(data));
  }
});

test("submission rejects a missing model and non-scalar durations instead of falling back", () => {
  assert.throws(() => plugin.buildSubmitRequest({ ...base, model: undefined, requestBody: { prompt: "p" } }), /model is required/);
  assert.throws(() => plugin.extractUsage({ ...base, model: "", requestBody: { prompt: "p" } }), /model is required/);
  for (const duration of [[10], { value: 10 }, true]) {
    assert.throws(() => plugin.buildSubmitRequest({ ...base, requestBody: { prompt: "p", images: [image], duration } }), /duration/);
  }
});
