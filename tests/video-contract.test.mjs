import assert from "node:assert/strict";
import test from "node:test";
import { canonicalModel, MODEL_NAMES, VIDEO_MODELS } from "../catalog/models.mjs";
import { parseVideoSize } from "../catalog/resolutions.mjs";
import { videoPluginKeys } from "../scripts/plugin-files.mjs";
import { responsesContent } from "../shared/video-input.mjs";
import { videoRequests } from "./helpers/video-requests.mjs";

const keys = await videoPluginKeys();

function mockHostFetch(t, implementation) {
  const fetch = t.mock.fn(implementation);
  globalThis.utils = { fetch };
  t.after(() => {
    delete globalThis.utils;
  });
  return fetch.mock;
}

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
  const downloadURL = "https://upstream.example/download";
  const completed = {
    id: "123",
    status: "completed",
    download_url: downloadURL,
    output: { url: "https://upstream.example/output/123" },
  };
  const content = { ...upstream, artifactKey: "video", upstreamTaskId: "task/id?variant=original", clientRequest: { method: "GET" } };
  const fallback = {
    url: "https://upstream.example/v1/videos/task%2Fid%3Fvariant%3Doriginal/content",
    method: "GET",
    headers: { Authorization: "Bearer test-key" },
  };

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

  test(`${key} requires arrays for non-empty Responses images and images[]`, () => {
    const model = "happywan";
    const image = "https://cdn.example/ref.jpg";
    const normalizedField = isOpenAI ? "input_reference" : "images";
    for (const field of ["images", "images[]"]) {
      for (const value of [image, null]) {
        assert.throws(() => surfaces.responses({ input: "p", [field]: value }, model), { message: field + " must be an array" });
      }
      for (const value of ["", " \t ", []]) {
        const intent = surfaces.responses({ input: "p", [field]: value }, model);
        assert.equal(intent.action, "text_to_video");
        assert.equal(Object.hasOwn(intent.requestBody, normalizedField), false);
      }
    }
    const responses = surfaces.responses({ input: "p", images: [image] }, model);
    const video = surfaces.video({ prompt: "p", images: image }, model);
    assert.equal(responses.action, "image_to_video");
    assert.equal(video.action, "image_to_video");
    const normalized = isOpenAI ? image : [image];
    assert.deepEqual(responses.requestBody[normalizedField], normalized);
    assert.deepEqual(video.requestBody.images, normalized);
  });

  test(`${key} preserves Responses prompt priority and deduplicates image input forms`, () => {
    const image = "https://cdn.example/first.jpg";
    const second = "https://cdn.example/second.jpg";
    const value = {
      prompt: "explicit",
      input_reference: image,
      image,
      images: [image],
      seconds: 7,
      input: [
        "first",
        {
          role: "user",
          content: [
            { type: "input_text", text: "second" },
            { type: "image_url", image_url: { url: image } },
            { type: "input_image", image_url: image },
          ],
        },
      ],
    };
    const body = surfaces.responses(value, "happywan").requestBody;
    const multiImage = surfaces.responses({ ...value, input: [...value.input, { type: "input_image", image_url: second }] }, "happywan").requestBody;
    if (isOpenAI) {
      assert.deepEqual(body, { model: "happywan", prompt: "first\nsecond", seconds: 7, size: "1280x720", input_reference: image });
      assert.deepEqual(multiImage.input_reference, [image, second]);
    } else {
      assert.equal(body.prompt, "explicit");
      assert.deepEqual(body.images, [image]);
      assert.deepEqual(multiImage.images, [image, second]);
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

  test(`${key} rejects malformed video download requests`, (t) => {
    const fetch = mockHostFetch(t);
    const ctx = { ...content, data: { download_url: downloadURL } };
    assert.throws(() => plugin.buildContentRequest({ ...ctx, artifactKey: "missing", clientRequest: undefined }), /artifact_not_found/);
    for (const clientRequest of [undefined, {}, { method: "POST" }]) {
      assert.throws(() => plugin.buildContentRequest({ ...ctx, clientRequest }), /Unsupported content method/);
    }
    assert.equal(fetch.callCount(), 0);
    for (const value of [undefined, "   ", { toString: null }]) {
      assert.throws(() => plugin.buildContentRequest({ ...content, baseUrl: value }), /baseUrl/);
      assert.throws(() => plugin.buildContentRequest({ ...content, upstreamTaskId: value }), /upstreamTaskId/);
    }
  });

  test(`${meta.key} exposes successful video artifacts through the host download path`, () => {
    for (const status of ["QUEUED", "IN_PROGRESS", "FAILURE"]) assert.deepEqual(plugin.listArtifacts({ status }), []);
    assert.deepEqual(plugin.listArtifacts({ status: "SUCCESS" }), [{ key: "video", type: "video", mimeType: "video/mp4" }]);
    for (const kind of [undefined, "vendor", "new_api"]) {
      for (const method of ["GET", "HEAD"]) {
        const ctx = { ...content, upstream: kind ? { kind } : undefined, clientRequest: { method } };
        assert.deepEqual(plugin.buildContentRequest(ctx), { ...fallback, method });
      }
    }
  });

  test(`${key} saves a stable redirect privately on successful polling and reuses it for GET and HEAD`, (t) => {
    const direct = "https://cdn.example/clip.mp4";
    const fetch = mockHostFetch(t, () => ({ status: 302, headers: { "Location": direct, "Cache-Control": "public" } }));
    const original = { ...completed, download_url: `  ${downloadURL}  ` };
    const data = structuredClone(original);
    const priorState = { counter: 2 };
    const { state, ...result } = plugin.parseTaskResult({ ...upstream, state: priorState }, data);
    assert.equal(result.status, "SUCCESS");
    assert.equal(result.url, isOpenAI ? undefined : original.output.url);
    assert.deepEqual(data, original);
    assert.equal(state.counter, 2);
    assert.deepEqual(priorState, { counter: 2 });
    const rendered = plugin.protocols.openai_video.render({}, { task_id: "public-id", status: result.status, data });
    assert.equal(JSON.stringify([result, rendered]).includes(direct), false);
    assert.equal(fetch.callCount(), 1);
    assert.deepEqual(fetch.calls[0].arguments, [{ url: downloadURL, method: "GET", headers: { Range: "bytes=0-0" } }]);

    fetch.resetCalls();
    const savedState = JSON.parse(JSON.stringify(state));
    for (const method of ["GET", "HEAD"]) {
      const ctx = { ...content, data, state: savedState, clientRequest: { method } };
      assert.deepEqual(plugin.buildContentRequest(ctx), { url: direct, method, credentialless: true });
    }
    assert.equal(plugin.parseTaskResult({ ...upstream, state: savedState }, data).state, undefined);
    assert.deepEqual(fetch.calls, []);
  });

  test(`${key} skips download probes during submission, unfinished polling and completion without a source`, (t) => {
    const fetch = mockHostFetch(t);
    for (const status of ["queued", "in_progress", "failed"]) {
      const result = plugin.parseTaskResult(upstream, { ...completed, status });
      assert.equal(result.state, undefined, status);
      assert.equal(result.url, isOpenAI ? undefined : completed.output.url, status);
    }
    const withoutSource = { id: completed.id, status: completed.status };
    assert.equal(plugin.parseTaskResult(upstream, withoutSource).state, undefined);
    const submitted = plugin.parseSubmitResponse(upstream, { body: structuredClone(completed) });
    assert.deepEqual(submitted.taskData, completed);
    assert.equal(submitted.state, undefined);
    assert.equal(submitted.immediate?.state, undefined);
    assert.equal(submitted.immediate?.url, undefined);
    assert.deepEqual(fetch.calls, []);
  });

  test(`${key} reuses private redirects for the original source for 30 minutes`, (t) => {
    const direct = "https://cdn.example/clip.mp4";
    const refreshed = "https://cdn.example/refreshed.mp4";
    const changedSource = "https://upstream.example/changed";
    const changedDirect = "https://cdn.example/changed.mp4";
    let now = 1000;
    t.mock.method(Date, "now", () => now);
    const fetch = mockHostFetch(t, ({ url }) => ({ status: 302, headers: { Location: url === changedSource ? changedDirect : refreshed } }));
    fetch.mockImplementationOnce(() => ({ status: 301, headers: { Location: direct } }));
    const { state } = plugin.parseTaskResult(upstream, completed);
    const upstreamData = { ...completed, ...state };
    assert.equal(plugin.buildContentRequest({ ...content, data: upstreamData }).url, refreshed, "ignore a state lookalike in upstream data");
    const changed = { ...content, data: { ...completed, download_url: changedSource }, state };
    assert.equal(plugin.buildContentRequest(changed).url, changedDirect);

    const saved = { ...content, data: completed, state };
    now += 30 * 60 * 1000 - 1;
    assert.equal(plugin.buildContentRequest(saved).url, direct);
    now += 1;
    assert.equal(plugin.buildContentRequest(saved).url, refreshed);
  });

  test(`${key} reuses redirects for their remaining HTTP freshness lifetime`, (t) => {
    const direct = "https://cdn.example/clip.mp4";
    const refreshed = "https://cdn.example/refreshed.mp4";
    const receivedAt = Date.UTC(2026, 11, 15, 12);
    const httpDate = (seconds) => new Date(receivedAt + seconds * 1000).toUTCString();
    let now = receivedAt;
    t.mock.method(Date, "now", () => now);
    const fetch = mockHostFetch(t, () => ({ status: 302, headers: { Location: refreshed } }));
    const cases = [
      [{ "cache-control": String.raw`public, example-extension="note\", no-store, max-age=0", MAX-AGE="60"`, "aGe": "10", "Date": httpDate(-5) }, 48, 2],
      [{ "Cache-Control": "s-maxage=60, max-age=0, must-revalidate", "Expires": "0", "Age": "5", "Date": httpDate(-20) }, 40],
      [{ "Cache-Control": "max-age=86401, proxy-revalidate", "Expires": "0" }, 86401],
      [{ Expires: httpDate(30), Date: httpDate(-20), Age: "25" }, 25],
      [{ Expires: httpDate(45) }, 45],
    ];
    for (const [headers, remainingSeconds, probeSeconds = 0] of cases) {
      const reason = JSON.stringify(headers);
      now = receivedAt - probeSeconds * 1000;
      fetch.resetCalls();
      fetch.mockImplementationOnce(() => {
        now = receivedAt;
        return { status: 302, headers: { Location: direct, ...headers } };
      });
      const { status, state } = plugin.parseTaskResult(upstream, completed);
      assert.equal(status, "SUCCESS", reason);
      assert.equal(fetch.callCount(), 1, reason);

      const saved = { ...content, data: completed, state };
      now += remainingSeconds * 1000 - 1;
      for (const method of ["GET", "HEAD"]) {
        const ctx = { ...saved, clientRequest: { method } };
        assert.deepEqual(plugin.buildContentRequest(ctx), { url: direct, method, credentialless: true }, reason);
      }
      assert.equal(fetch.callCount(), 1, reason);
      now += 1;
      assert.deepEqual(plugin.buildContentRequest(saved), { url: refreshed, method: "GET", credentialless: true }, reason);
      assert.equal(fetch.callCount(), 2, reason);
    }
  });

  test(`${key} uses non-reusable redirects for the current download only`, (t) => {
    const direct = "https://cdn.example/clip.mp4";
    const fetch = mockHostFetch(t);
    const redirectHeaders = [
      { Location: `${direct}?` },
      { "Location": `${direct}?signature=current`, "Cache-Control": "max-age=60" },
      ...["public, NO-STORE", "no-cache", "private"].map((value) => ({ "Cache-Control": `${value}, max-age=60` })),
      ...["must-revalidate", "proxy-revalidate", "s-maxage=0, max-age=60", "max-age=-1", "max-age=30, MAX-AGE=30"].map((value) => ({
        "Cache-Control": value,
      })),
      { "Pragma": "no-cache", "Cache-Control": "max-age=60" },
      { "Cache-Control": "max-age=60", "Age": "60" },
      { "Cache-Control": "max-age=60", "Age": "1.5" },
      { "Cache-Control": "max-age=60", "Date": "invalid" },
      { Expires: "0" },
      { Expires: "Thu, 01 Jan 1970 00:00:00 GMT" },
    ];
    for (const headers of redirectHeaders) {
      const location = headers.Location ?? direct;
      fetch.mockImplementation(() => ({ status: 302, headers: { Location: location, ...headers } }));
      const { status, state } = plugin.parseTaskResult(upstream, completed);
      const reason = JSON.stringify(headers);
      assert.equal(status, "SUCCESS", reason);
      assert.equal(state, undefined, reason);
      assert.deepEqual(plugin.buildContentRequest({ ...content, data: completed, state }), { url: location, method: "GET", credentialless: true }, reason);
    }
  });

  test(`${key} refreshes the signed download URL with one credentialless probe per GET or HEAD`, (t) => {
    const fetch = mockHostFetch(t);
    const data = { status: "completed", download_url: downloadURL, metadata: { url: "https://upstream.example/alternate" } };
    const headers = { Authorization: "Bearer client-key", Cookie: "session=client-cookie" };
    const probe = { url: downloadURL, method: "GET", headers: { Range: "bytes=0-0" } };
    for (const [method, signature] of [
      ["GET", "first%2Btoken"],
      ["HEAD", "second%2Ftoken"],
      ["GET", "third%3Dtoken"],
    ]) {
      const direct = `https://cdn.example/files/clip%201.mp4?part=1&signature=${signature}`;
      fetch.mockImplementationOnce(() => ({ status: 302, headers: { lOcAtIoN: direct } }));
      const ctx = { ...content, data, clientRequest: { method, headers } };
      assert.deepEqual(plugin.buildContentRequest(ctx), { url: direct, method, credentialless: true });
      assert.equal(fetch.callCount(), 1);
      assert.deepEqual(fetch.calls[0].arguments, [probe]);
      fetch.resetCalls();
    }
    assert.equal(data.download_url, downloadURL);
  });

  test(`${key} recognizes video URL aliases and standard download redirects`, (t) => {
    const direct = "https://cdn.example/clip.mp4";
    const fetch = mockHostFetch(t);
    const cases = [
      [301, { download_url: "data:video/mp4;base64,AA==", metadata: { url: downloadURL }, output: { url: direct } }],
      [302, { metadata: { url: "file:///clip.mp4" }, output: { download_url: downloadURL } }],
      [303, { result: { video_url: downloadURL } }],
      [307, { video: { url: downloadURL } }],
      [308, { video_url: downloadURL }],
    ];
    for (const [status, data] of cases) {
      fetch.mockImplementationOnce(() => ({ status, headers: { location: direct } }));
      assert.deepEqual(plugin.buildContentRequest({ ...content, data }), { url: direct, method: "GET", credentialless: true });
      assert.equal(fetch.callCount(), 1);
      assert.equal(fetch.calls[0].arguments[0].url, downloadURL);
      fetch.resetCalls();
    }
  });

  test(`${key} completes polling and keeps the original download path when probing fails or returns no usable redirect`, (t) => {
    const fetch = mockHostFetch(t, () => {
      throw new Error("upstream unavailable");
    });
    for (const data of [undefined, { download_url: [downloadURL] }, { metadata: { url: "file:///clip.mp4" } }]) {
      assert.deepEqual(plugin.buildContentRequest({ ...content, data }), fallback);
    }
    assert.deepEqual(fetch.calls, []);
    const invalidLocations = [
      downloadURL,
      "",
      "invalid",
      "file:///clip.mp4",
      "https://user@cdn.example/video",
      "http://cdn.example/video",
      "https://cdn.example/%zz",
      "https://cdn.example:99999/clip.mp4",
    ];
    const responses = [
      undefined,
      { status: 200, headers: { Location: "https://cdn.example/clip.mp4" } },
      { status: 403 },
      { status: 302, headers: {} },
      ...invalidLocations.map((Location) => ({ status: 302, headers: { Location } })),
    ];
    const ctx = { ...content, data: completed };
    for (const response of responses) {
      if (response) fetch.mockImplementation(() => response);
      const reason = response ? JSON.stringify(response) : "network error";
      const { status, state } = plugin.parseTaskResult(upstream, completed);
      assert.equal(status, "SUCCESS", reason);
      assert.equal(state, undefined, reason);
      assert.deepEqual(plugin.buildContentRequest({ ...ctx, state }), fallback, reason);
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

  test(`${meta.key} groups applicable channel options and valid limits by public model`, () => {
    const durationLimits = ["minSeconds", "maxSeconds"];
    const sharedFields = ["sizeMode", "imageField", "maxImages"];
    if (isOpenAI) sharedFields.push("videoField", "audioField", "maxVideos", "maxAudios");
    assert.deepEqual(Object.keys(meta.channelConfig.properties), ["models"]);
    const { properties: settings } = meta.channelConfig.properties.models;
    assert.deepEqual(Object.keys(settings), models);
    const requiresImage = isOpenAI ? "muse-video" : "minimax-h3";
    for (const [model, { properties }] of Object.entries(settings)) {
      const hasDuration = isOpenAI || model === "minimax-h3" || model.startsWith("seedance-");
      assert.deepEqual(Object.keys(properties).sort(), sharedFields.concat(hasDuration ? ["durationField", ...durationLimits] : []).sort(), model);
      assert.equal(properties.maxImages.minimum, Number(model === requiresImage), model);
      if (hasDuration) {
        for (const field of durationLimits) {
          const { type, minimum, maximum } = properties[field];
          assert.deepEqual({ type, minimum, maximum }, { type: "integer", minimum: 1, maximum: 3600 }, `${model}.${field}`);
        }
      }
    }
    if (isOpenAI) {
      const { maxVideos, maxAudios } = settings[requiresImage].properties;
      for (const field of [maxVideos, maxAudios]) {
        assert.equal(field.minimum, 0);
        assert.ok(field.maximum >= 1);
      }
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
        if ((model === "minimax-h3" && !isOpenAI) || (model === "muse-video" && isOpenAI)) value.input_reference = "https://cdn.example/ref.jpg";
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
