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
  "seedance-2.6",
  "seedance-2.6-flash",
  "veo-3.1",
  "wan-3.0",
  "happywan",
  "happywan-prime",
  "muse-video",
  "muse-video-2.0",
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
    if (model.startsWith("muse-video")) assert.equal(Object.hasOwn(body, "size"), false, model);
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
      assert.deepEqual(body, { model: "happywan", prompt: "first\nsecond", seconds: 7, input_reference: image });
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

  test(`${key} recognizes video URL aliases, standard redirects and same-host private redirects`, (t) => {
    const cdnDirect = "https://cdn.example/clip.mp4";
    const privateSource = "http://10.0.0.5/download";
    const fetch = mockHostFetch(t);
    const cases = [
      [301, { download_url: "data:video/mp4;base64,AA==", metadata: { url: downloadURL }, output: { url: cdnDirect } }],
      [302, { metadata: { url: "file:///clip.mp4" }, output: { download_url: downloadURL } }],
      [303, { result: { video_url: downloadURL } }],
      [307, { video: { url: downloadURL } }],
      [308, { video_url: downloadURL }],
      [302, { download_url: privateSource }, privateSource, "http://10.0.0.5/clip.mp4"],
    ];
    for (const [status, data, source = downloadURL, direct = cdnDirect] of cases) {
      const reason = JSON.stringify(data);
      fetch.mockImplementationOnce(() => ({ status, headers: { location: direct } }));
      assert.deepEqual(plugin.buildContentRequest({ ...content, data }), { url: direct, method: "GET", credentialless: true }, reason);
      assert.equal(fetch.callCount(), 1, reason);
      assert.equal(fetch.calls[0].arguments[0].url, source, reason);
      fetch.resetCalls();
    }
  });

  test(`${key} accepts equivalent public IPv4 redirect addresses`, (t) => {
    const fetch = mockHostFetch(t);
    const ctx = { ...content, data: completed };
    for (const host of ["8.8.8.8", "8.8.2056", "8.526344", "134744072"]) {
      const url = `https://${host}/clip.mp4`;
      fetch.mockImplementation(() => ({ status: 302, headers: { Location: url } }));
      const request = { url, method: "GET", credentialless: true };
      assert.deepEqual(plugin.buildContentRequest(ctx), request, host);

      const { state } = plugin.parseTaskResult(upstream, completed);
      assert.equal(state?.videoDownload?.url, url, host);
      fetch.resetCalls();
      assert.deepEqual(plugin.buildContentRequest({ ...ctx, state }), request, host);
      assert.equal(fetch.callCount(), 0, host);
    }
  });

  test(`${key} completes polling and keeps the original download path when probing fails or returns no usable redirect`, (t) => {
    const fetch = mockHostFetch(t, () => {
      throw new Error("upstream unavailable");
    });
    const displayURLs = [
      "https://[2001:db8::1]/clip.mp4",
      "https://例子.测试/video.mp4",
      "https://%E4%BE%8B%E5%AD%90.%E6%B5%8B%E8%AF%95/video.mp4",
      "https://cdn.example/video.mp4#t=2",
    ];
    const invalidSources = [undefined, { download_url: [downloadURL] }, { metadata: { url: "file:///clip.mp4" } }];
    for (const data of [...invalidSources, ...displayURLs.map((url) => ({ output: { url } }))]) {
      const reason = JSON.stringify(data);
      assert.equal(plugin.parseTaskResult(upstream, { ...data, status: "completed" }).state, undefined, reason);
      assert.deepEqual(plugin.buildContentRequest({ ...content, data }), fallback, reason);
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
      "https://127.0.0.1/clip.mp4",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.1.2.3/clip.mp4",
      "https://172.16.0.1/clip.mp4",
      "https://192.168.1.1/clip.mp4",
      "https://0.0.0.0/clip.mp4",
      "https://localhost/clip.mp4",
      "https://0177.0.0.1/clip.mp4",
      "https://0x7f.0.0.1/clip.mp4",
      "https://2130706433/clip.mp4",
      "https://127.1/clip.mp4",
      ...displayURLs,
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
    for (const url of displayURLs) {
      const state = { videoDownload: { source: downloadURL, url, expiresAt: Date.now() + 60_000 } };
      assert.deepEqual(plugin.buildContentRequest({ ...ctx, state }), fallback, url);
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
    const durationLimits = ["minSeconds", "maxSeconds", "defaultSeconds"];
    const secondsSchema = { type: "integer", minimum: 1, maximum: 3600 };
    const referenceFormats = ["array", "preserve", "scalar", "urlObjects"];
    const configEnums = {
      sizeMode: ["omit", "pixels", "resolution"],
      sizeField: ["resolution", "size"],
      aspectRatioField: ["aspect_ratio", "ratio"],
      autoAspectRatioMode: ["omit", "send"],
      resolutionCase: ["lower", "preserve", "upper"],
      submitFormat: ["auto", "json", "multipart"],
      imageFormat: referenceFormats,
      ...(isOpenAI ? { videoFormat: referenceFormats, audioFormat: referenceFormats } : {}),
    };
    const outputFields = [...Object.keys(configEnums), "imageField", ...(isOpenAI ? ["videoField", "audioField"] : [])];
    const referenceLimits = ["minImages", "maxImages", "maxReferencesByResolution", ...(isOpenAI ? ["maxVideos", "maxAudios", "maxReferences"] : [])];
    const { properties: config } = meta.channelConfig;
    const { properties: defaults } = config.defaults;
    assert.deepEqual(Object.keys(config).sort(), ["defaults", "models"]);
    assert.deepEqual(Object.keys(defaults).sort(), [...outputFields, "durationField"].sort());
    for (const [field, values] of Object.entries(configEnums)) {
      assert.deepEqual([...defaults[field].enum].sort(), values, field);
    }
    const { properties: settings } = config.models;
    assert.deepEqual(Object.keys(settings), models);
    const requiresImage = isOpenAI ? "muse-video" : "minimax-h3";
    for (const [model, { properties }] of Object.entries(settings)) {
      const hasDuration = isOpenAI || model === "minimax-h3" || model.startsWith("seedance-");
      const durationFields = hasDuration ? ["durationField", ...durationLimits, "allowedSeconds", "maxSecondsByResolution"] : [];
      const modelFields = outputFields.concat(referenceLimits, durationFields, ["allowedAspectRatios", "defaultAspectRatio"]);
      assert.deepEqual(Object.keys(properties).sort(), modelFields.sort(), model);
      for (const [field, values] of Object.entries(configEnums)) {
        assert.deepEqual([...properties[field].enum].sort(), values, `${model}.${field}`);
      }
      if (isOpenAI) assert.deepEqual(properties.audioField, defaults.audioField, `${model}.audioField`);
      const { type: listType, minItems: minRatios, uniqueItems: uniqueRatios, items: allowedRatioSchema } = properties.allowedAspectRatios;
      assert.deepEqual([listType, minRatios, uniqueRatios], ["array", 1, true], model);
      const ratioSchema = properties.defaultAspectRatio;
      assert.equal(ratioSchema.type, "string", model);
      assert.equal(allowedRatioSchema.type, ratioSchema.type, model);
      assert.equal(allowedRatioSchema.pattern, ratioSchema.pattern, model);
      const ratioPattern = new RegExp(ratioSchema.pattern);
      for (const ratio of ["1:1", "16:9", "5:3", "21:9", "32:9", "auto"]) assert.match(ratio, ratioPattern, model);
      for (const ratio of ["0:1", "1:0", "-1:1", "1.5:2", "1/1", "21:9:1", "wide", "AUTO", " auto", "auto ", "auto\n"]) {
        assert.doesNotMatch(ratio, ratioPattern, model);
      }
      const countLimits = { type: "integer", minimum: Number(model === requiresImage), maximum: Number.MAX_SAFE_INTEGER };
      for (const field of ["minImages", "maxImages", ...(isOpenAI ? ["maxReferences"] : [])]) {
        const { type, minimum, maximum } = properties[field];
        assert.deepEqual({ type, minimum, maximum }, countLimits, `${model}.${field}`);
      }
      for (const [field, limits] of [["maxReferencesByResolution", countLimits], ...(hasDuration ? [["maxSecondsByResolution", secondsSchema]] : [])]) {
        assert.equal(properties[field].type, "object", `${model}.${field}`);
        assert.deepEqual(Object.keys(properties[field].properties).sort(), [...resolutions].sort(), `${model}.${field}`);
        for (const [resolution, { type, minimum, maximum }] of Object.entries(properties[field].properties)) {
          assert.deepEqual({ type, minimum, maximum }, limits, `${model}.${field}.${resolution}`);
        }
      }
      if (hasDuration) {
        for (const field of durationLimits) {
          const { type, minimum, maximum } = properties[field];
          assert.deepEqual({ type, minimum, maximum }, secondsSchema, `${model}.${field}`);
        }
        const { type, minItems, uniqueItems, items } = properties.allowedSeconds;
        assert.deepEqual({ type, minItems, uniqueItems }, { type: "array", minItems: 1, uniqueItems: true }, model);
        assert.deepEqual({ type: items.type, minimum: items.minimum, maximum: items.maximum }, secondsSchema, model);
      }
    }
    if (isOpenAI) {
      const { type, pattern, enum: choices } = defaults.audioField;
      assert.equal(type, "string");
      assert.equal(choices, undefined);
      const fieldName = new RegExp(pattern);
      assert.match("studioTrack[]", fieldName);
      assert.doesNotMatch("audio.urls", fieldName);
      const { maxVideos, maxAudios } = settings[requiresImage].properties;
      for (const field of [maxVideos, maxAudios]) {
        assert.equal(field.minimum, 0);
        assert.ok(field.maximum >= 1);
      }
    }
  });

  test(`${key} defaults only omitted durations and settles using the submitted range independently of the allowed list`, () => {
    const model = "seedance-2.0";
    const config = { defaults: { durationField: "duration" }, models: { [model]: { allowedSeconds: [10, 5, 8], defaultSeconds: 8 } } };
    for (const [surface, decode] of Object.entries(surfaces)) {
      for (const seconds of [undefined, 5, 10]) {
        const expected = seconds ?? 8;
        const input = seconds === undefined ? { prompt: "p" } : { prompt: "p", duration: seconds };
        const { requestBody } = decode(input, model);
        const ctx = { ...upstream, model, requestBody, config };
        assert.equal(Object.hasOwn(requestBody, "seconds"), seconds !== undefined, surface);
        assert.deepEqual(
          plugin.buildSubmitRequest(ctx).body,
          { model: upstream.upstreamModel, prompt: "p", duration: expected, size: isOpenAI ? "1280x720" : "720p" },
          surface
        );
        assert.deepEqual(plugin.extractUsage(ctx), { seconds: expected, resolution: "720p" }, surface);
      }
      const { requestBody } = decode({ prompt: "p", seconds: 6 }, model);
      assert.throws(() => plugin.buildSubmitRequest({ ...upstream, model, requestBody, config }), /allowedSeconds/, surface);
    }
    const ctx = { ...upstream, model, requestBody: surfaces.video({ prompt: "p" }, model).requestBody, config };
    const { state } = plugin.parseSubmitResponse(ctx, { body: { id: "upstream-task" } });
    const task = { ...upstream, model, state: JSON.parse(JSON.stringify(state ?? null)) };
    for (const [seconds, expected] of [
      [6, { seconds: 6 }],
      [10, { seconds: 10 }],
      [11, isOpenAI ? { seconds: 11 } : null],
      [8.5, isOpenAI ? { seconds: 8.5 } : null],
    ]) {
      assert.deepEqual(plugin.extractUsageOnComplete(task, {}, { seconds }), expected, String(seconds));
    }
  });

  test(`${key} validates configured duration and reference limits before submission`, () => {
    const model = "seedance-2.0";
    const ctx = { ...upstream, model, requestBody: surfaces.video({ prompt: "p", seconds: 8 }, model).requestBody };
    for (const [options, message] of [
      [{ allowedSeconds: [] }, /allowedSeconds/],
      [{ allowedSeconds: [8, 8] }, /allowedSeconds/],
      [{ allowedSeconds: [8, 0] }, /allowedSeconds/],
      [{ allowedSeconds: [8, 3601] }, /allowedSeconds/],
      [{ allowedSeconds: [8, 8.5] }, /allowedSeconds/],
      [{ allowedSeconds: [8, "10"] }, /allowedSeconds/],
      [{ allowedSeconds: [8, 10], minSeconds: 9 }, /allowedSeconds/],
      [{ allowedSeconds: [8, 10], maxSeconds: 9 }, /allowedSeconds/],
      [{ allowedSeconds: [8, 10], defaultSeconds: 9 }, /defaultSeconds/],
      [{ minSeconds: 5, maxSeconds: 10, defaultSeconds: 11 }, /defaultSeconds/],
      [{ maxSecondsByResolution: [10] }, /maxSecondsByResolution/],
      [{ maxSecondsByResolution: { "720p": 10.5 } }, /maxSecondsByResolution/],
      [{ maxSeconds: 10, maxReferencesByResolution: { "720p": -1 } }, /maxReferencesByResolution/],
      [{ maxSeconds: 10, minImages: 0.5 }, /minImages/],
    ]) {
      const config = { models: { [model]: options } };
      assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config }), message, JSON.stringify(options));
    }
    const config = { models: { [model]: { allowedSeconds: [8, 10] } } };
    assert.equal(plugin.buildSubmitRequest({ ...ctx, config }).body.seconds, 8);
    assert.deepEqual(plugin.extractUsage({ ...ctx, config }), { seconds: 8, resolution: "720p" });
    const { requestBody } = surfaces.video({ prompt: "p" }, model);
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config, requestBody }), /seconds/i);
  });

  test(`${key} reports invalid duration and image limits before later invalid reference field names`, () => {
    const model = "minimax-h3";
    const { requestBody } = surfaces.video({ prompt: "p", size: "768p", seconds: 8, images: ["https://cdn.example/one.png"] }, model);
    for (const [options, message] of [
      [{ minSeconds: 9, maxSeconds: 7, imageField: "model" }, /do not allow any supported duration/],
      [{ maxImages: 0, videoField: "model" }, isOpenAI ? /reference image limit/ : /Invalid channel maxImages/],
    ]) {
      const config = { models: { [model]: options } };
      assert.throws(() => plugin.buildSubmitRequest({ ...upstream, model, requestBody, config }), message);
    }
  });

  test(`${key} applies duration limits per resolution with a shared allowed list and default`, () => {
    const model = "seedance-2.0";
    const settings = { minSeconds: 5, maxSeconds: 15, defaultSeconds: 10, allowedSeconds: [5, 8, 10, 15], maxSecondsByResolution: { "1080p": 8 } };
    const config = { models: { [model]: settings } };
    for (const [size, seconds] of [
      ["1080x1920", 5],
      ["1080x1920", 8],
      ["720p", undefined],
    ]) {
      const expected = seconds ?? 10;
      const input = seconds === undefined ? { prompt: "p", size } : { prompt: "p", size, seconds };
      const { requestBody, modelVariant } = surfaces.responses(input, model);
      const ctx = { ...upstream, model, requestBody, config };
      assert.equal(plugin.buildSubmitRequest(ctx).body.seconds, expected);
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: expected, resolution: modelVariant });
    }
    for (const seconds of [undefined, 10, 7]) {
      const input = seconds === undefined ? { prompt: "p", size: "1080p" } : { prompt: "p", size: "1080p", seconds };
      const { requestBody } = surfaces.video(input, model);
      const ctx = { ...upstream, model, requestBody, config };
      assert.throws(() => plugin.buildSubmitRequest(ctx), /requires one of 5, 8 seconds/);
      assert.deepEqual(plugin.extractUsage(ctx), { seconds: seconds ?? settings.defaultSeconds, resolution: "1080p" });
    }
  });

  test(`${key} applies channel defaults and model output overrides independently of routing and usage`, () => {
    const model = "veo-3.1";
    const input = { prompt: "p", size: "2160x3840", ...(isOpenAI ? {} : { quality: "4K" }) };
    const { modelVariant, requestBody } = surfaces.video(input, model);
    const config = {
      defaults: { sizeMode: "resolution", sizeField: "resolution", resolutionCase: "upper", submitFormat: "multipart", autoAspectRatioMode: "omit" },
    };
    const ctx = { ...upstream, model, requestBody, config };
    const multipart = plugin.buildSubmitRequest(ctx);
    assert.equal(multipart.bodyType, "multipart");
    assert.ok(multipart.parts.some(({ name, value }) => name === "resolution" && value === "4K"));
    const options = { aspectRatioField: "aspect_ratio", resolutionCase: "preserve", submitFormat: "json" };
    const override = { ...config, models: { [model]: options } };
    const { body } = plugin.buildSubmitRequest({ ...ctx, config: override });
    assert.equal(body.resolution, "4k");
    if (!isOpenAI) assert.equal(body.quality, "4k");
    assert.equal(modelVariant, "4k");
    assert.deepEqual(plugin.extractUsage(ctx), isOpenAI ? { seconds: 5, resolution: "4k" } : { resolution: "4k", quality: "4k" });
    for (const [field, value] of [
      ["sizeMode", "automatic"],
      ["sizeField", "prompt"],
      ["aspectRatioField", "prompt"],
      ["autoAspectRatioMode", "automatic"],
      ["resolutionCase", "title"],
      ["submitFormat", "form"],
    ]) {
      const message = new RegExp(`Invalid channel ${field} for ${model}`);
      const defaults = { ...config.defaults, [field]: value };
      const invalidModel = { ...override, models: { [model]: { ...options, [field]: value } } };
      assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: { defaults } }), message);
      assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: invalidModel }), message);
      const overrides = { [model]: { ...options, [field]: options[field] ?? config.defaults[field] } };
      assert.equal(plugin.buildSubmitRequest({ ...ctx, config: { defaults, models: overrides } }).body.resolution, "4k");
    }
  });

  const frameFile = { field: "input_reference", ref: "request_file:input_reference", filename: "frame.png", mimeType: "image/png", size: 4096 };
  const frameFields = ["size", "resolution", "ratio", "aspect_ratio"];

  test(`${key} sends or omits aspect ratios across decoded requests without changing billing`, () => {
    const model = "seedance-2.0";
    const defaults = { aspectRatioField: "aspect_ratio", autoAspectRatioMode: "omit", sizeMode: "resolution" };
    const modelOptions = { aspectRatioField: "ratio", allowedAspectRatios: ["1:1", "21:9", "auto"], defaultAspectRatio: "1:1" };
    for (const [ratio, expected, override] of [
      ["7:3", "21:9", {}],
      ["auto", "auto", { autoAspectRatioMode: "send" }],
      ["auto", undefined, {}],
    ]) {
      const cases = {
        video: { ratio },
        responses: { metadata: { aspect_ratio: ratio, ...(isOpenAI ? { note: "keep" } : { seed: 0 }) } },
        multipart: { ratio, metadata: { aspect_ratio: expected ?? ratio, note: "keep" } },
        native: { aspect_ratio: ratio },
      };
      const config = { defaults, models: { [model]: { ...modelOptions, ...override } } };
      const expectedFields = [["size", "1080p"]];
      if (expected !== undefined) expectedFields.unshift(["ratio", expected]);
      for (const [surface, decode] of Object.entries(surfaces)) {
        const label = `${surface}: ${ratio} -> ${expected}`;
        const multipart = surface === "multipart";
        const files = multipart ? [frameFile] : [];
        const { requestBody, modelVariant } = decode({ prompt: "p", size: "1080p", seconds: 5, ...cases[surface] }, model, files);
        const ctx = { ...upstream, model, requestBody, files, config };
        const request = plugin.buildSubmitRequest(ctx);
        if (multipart) {
          assert.equal(request.bodyType, "multipart", label);
          assert.equal(request.parts.find(({ fileRef }) => fileRef === frameFile.ref)?.name, frameFile.field, label);
          if (isOpenAI) assert.equal(request.parts.find(({ name }) => name === "metadata")?.value, '{"note":"keep"}', label);
        }
        const fields = multipart ? request.parts.map(({ name, value }) => [name, value]) : Object.entries(request.body);
        assert.deepEqual(fields.filter(([name]) => frameFields.includes(name)).sort(), expectedFields, label);
        if (surface === "responses") {
          if (isOpenAI) assert.deepEqual(request.body.metadata, { note: "keep" }, label);
          else assert.equal(request.body.seed, 0, label);
        }
        assert.equal(modelVariant, "1080p", label);
        assert.deepEqual(plugin.extractUsage(ctx), { seconds: 5, resolution: "1080p" }, label);
      }
    }
  });

  test(`${key} preserves an explicit tier when selecting automatic aspect ratio across decoded requests`, () => {
    const model = "seedance-2.0";
    const defaults = { sizeField: "resolution", resolutionCase: "upper" };
    const config = { defaults, models: { [model]: { defaultAspectRatio: "auto" } } };
    const pixels = { ...config, defaults: { ...defaults, sizeMode: "pixels" } };
    for (const [surface, decode] of Object.entries(surfaces)) {
      const files = surface === "multipart" ? [frameFile] : [];
      const field = surface === "responses" ? "size" : "resolution";
      for (const [input, tier, expected] of [
        [{ [field]: "4k" }, "4k", "4K"],
        [{}, "720p", isOpenAI ? undefined : "720P"],
      ]) {
        const { requestBody, modelVariant } = decode({ prompt: "p", ...input }, model, files);
        const ctx = { ...upstream, model, requestBody, files, config };
        const request = plugin.buildSubmitRequest(ctx);
        const fields = files.length ? request.parts.map(({ name, value }) => [name, value]) : Object.entries(request.body);
        const label = `${surface}: ${JSON.stringify(input)}`;
        const expectedFields = [["aspect_ratio", "auto"]];
        if (expected !== undefined) expectedFields.push(["resolution", expected]);
        assert.deepEqual(fields.filter(([name]) => frameFields.includes(name)).sort(), expectedFields, label);
        assert.equal(modelVariant, tier, label);
        assert.deepEqual(plugin.extractUsage(ctx), { seconds: 5, resolution: tier }, label);
        if (input[field]) assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: pixels }), /auto.*resolution.*omit/i, label);
      }
    }
  });

  if (!isOpenAI) {
    test("video-generation reconciles tier and dimension aliases when aspect ratios are enabled", () => {
      const model = "seedance-2.0";
      const modelSettings = { [model]: { defaultAspectRatio: "auto" } };
      const pixelConfig = { defaults: { sizeMode: "pixels" }, models: modelSettings };
      const resolutionConfig = { defaults: { sizeMode: "resolution" }, models: modelSettings };
      const ctx = { ...upstream, model };
      for (const [surface, decode] of Object.entries(surfaces)) {
        const vertical = decode({ prompt: "p", resolution: "720p", metadata: { resolution: "720x1280" } }, model);
        const verticalCtx = { ...ctx, requestBody: vertical.requestBody };
        assert.equal(vertical.modelVariant, "720p", surface);
        assert.equal(plugin.buildSubmitRequest(verticalCtx).body.size, "720p", surface);
        assert.equal(plugin.buildSubmitRequest({ ...verticalCtx, config: pixelConfig }).body.size, "720x1280", surface);
        assert.deepEqual(plugin.extractUsage({ ...verticalCtx, config: pixelConfig }), { seconds: 5, resolution: "720p" }, surface);
        const sameTier = decode({ prompt: "p", resolution: "720P", size: "720p", metadata: { resolution: "720p" } }, model);
        const tiers = plugin.buildSubmitRequest({ ...ctx, requestBody: sameTier.requestBody, config: resolutionConfig });
        assert.equal(tiers.body.size, "720p", surface);
        assert.equal(tiers.body.aspect_ratio, "auto", surface);

        for (const [input, tier] of [
          [{ resolution: "720p", size: "1080p" }, "720p"],
          [{ resolution: "720p", metadata: { resolution: "1080p" } }, "720p"],
          [{ resolution: "720p", size: "1080x1920" }, "720p"],
          [{ resolution: "1920x1080", size: "1280x720" }, "1080p"],
          [{ resolution: "1280x720", size: "720x1280" }, "720p"],
        ]) {
          const { requestBody } = decode({ prompt: "p", ...input }, model);
          const conflicting = { ...ctx, requestBody };
          assert.equal(plugin.buildSubmitRequest(conflicting).body.size, tier, surface);
          for (const sizeMode of ["pixels", "resolution", "omit"]) {
            assert.throws(
              () => plugin.buildSubmitRequest({ ...conflicting, config: { defaults: { sizeMode }, models: modelSettings } }),
              /resolution labels|pixel dimensions/i,
              `${surface}: ${JSON.stringify(input)} (${sizeMode})`
            );
          }
        }
      }
    });
  }

  test(`${key} infers an aspect ratio from explicit pixels before applying a model default`, () => {
    const model = "seedance-2.0";
    const config = {
      defaults: { aspectRatioField: "aspect_ratio", sizeMode: "resolution" },
      models: { [model]: { allowedAspectRatios: ["1:1", "16:9", "9:16", "5:3", "3:5"], defaultAspectRatio: "1:1" } },
    };
    for (const [input, resolution, expected] of [
      [{ size: "854x480" }, "480p", "16:9"],
      [{ resolution: "480x854" }, "480p", "9:16"],
      [{ size: "1280x768", resolution: "768p" }, "768p", "5:3"],
      [{ size: "768x1280", aspect_ratio: "3:5" }, "768p", "3:5"],
      [{ resolution: "1080p" }, "1080p", "1:1"],
      [{}, "720p", "1:1"],
    ]) {
      const { requestBody } = surfaces.video({ prompt: "p", ...input }, model);
      const { body } = plugin.buildSubmitRequest({ ...upstream, model, requestBody, config });
      assert.equal(body.aspect_ratio, expected, JSON.stringify(input));
      assert.equal(body.size, resolution, JSON.stringify(input));
      assert.equal(Object.hasOwn(body, "ratio"), false, JSON.stringify(input));
    }
    const { requestBody } = surfaces.video({ prompt: "p", size: "1280x720" }, model);
    const fieldOnly = { defaults: { aspectRatioField: "ratio" } };
    assert.equal(plugin.buildSubmitRequest({ ...upstream, model, requestBody, config: fieldOnly }).body.ratio, "16:9");
  });

  test(`${key} uses pixel sizes or an implicit ratio field when no ratio output name is configured`, () => {
    const model = "seedance-2.0";
    for (const [defaults, options, input, expected] of [
      [{ sizeMode: "pixels" }, { allowedAspectRatios: ["16:9"] }, {}, { size: "1280x720" }],
      [{ sizeMode: "pixels" }, { defaultAspectRatio: "9:16" }, {}, { size: "720x1280" }],
      [{ sizeMode: "pixels" }, { defaultAspectRatio: "21:9" }, {}, { size: "1680x720" }],
      [{ sizeMode: "omit" }, { defaultAspectRatio: "1:1" }, {}, { aspect_ratio: "1:1" }],
      [{ sizeMode: "resolution" }, { allowedAspectRatios: ["1:1"] }, { ratio: "1:1" }, { size: "720p", ratio: "1:1" }],
      [{}, { defaultAspectRatio: "auto" }, {}, { ...(isOpenAI ? {} : { size: "720p" }), aspect_ratio: "auto" }],
      [{ sizeMode: "pixels" }, { defaultAspectRatio: "auto" }, {}, { aspect_ratio: "auto" }],
      [{ sizeMode: "pixels", autoAspectRatioMode: "omit" }, { defaultAspectRatio: "auto" }, {}, {}],
      [{ sizeMode: "omit" }, { allowedAspectRatios: ["auto"] }, { ratio: "auto" }, { ratio: "auto" }],
      [{ sizeMode: "omit" }, { allowedAspectRatios: ["auto"] }, { ratio: "auto", size: "1080p" }, { ratio: "auto" }],
      [{ sizeMode: "omit", autoAspectRatioMode: "send" }, { defaultAspectRatio: "auto", autoAspectRatioMode: "omit" }, {}, {}],
      [{ sizeMode: "pixels", autoAspectRatioMode: "omit" }, { defaultAspectRatio: "auto" }, { ratio: "9:16" }, { size: "720x1280" }],
      [{ sizeMode: "resolution" }, { defaultAspectRatio: "auto" }, { size: "720x1280" }, { size: "720p", aspect_ratio: "9:16" }],
      [
        { sizeMode: "pixels", autoAspectRatioMode: "omit" },
        { allowedAspectRatios: ["auto", "9:16"] },
        { ratio: "auto", size: "720x1280" },
        { size: "720x1280" },
      ],
    ]) {
      const config = { defaults, models: { [model]: options } };
      const { requestBody } = surfaces.video({ prompt: "p", ...input }, model);
      const { body } = plugin.buildSubmitRequest({ ...upstream, model, requestBody, config });
      assert.deepEqual(body, { model: upstream.upstreamModel, prompt: "p", seconds: 5, ...expected }, JSON.stringify({ defaults, options, input }));
    }
  });

  test(`${key} rejects aspect-ratio conflicts and invalid channel limits before submission`, () => {
    const model = "seedance-2.0";
    const defaults = { aspectRatioField: "aspect_ratio", sizeMode: "resolution" };
    for (const [input, options, message] of [
      [{ ratio: "1:1", metadata: { aspect_ratio: "21:9" } }, {}, /aspect.?ratio|ratio/i],
      [{ aspect_ratio: "1:1", size: "720x1280" }, {}, /aspect.?ratio|ratio/i],
      [{ aspect_ratio: "2:0" }, {}, /aspect.?ratio/i],
      [{ ratio: "21:9" }, { allowedAspectRatios: ["1:1"] }, /allowedAspectRatios|not allowed/i],
      [{ size: "720x1280" }, { allowedAspectRatios: ["16:9"] }, /allowedAspectRatios|not allowed/i],
      [{}, { allowedAspectRatios: ["16:9"] }, /aspect.?ratio/i],
      [{}, { allowedAspectRatios: [] }, /allowedAspectRatios/i],
      [{}, { allowedAspectRatios: ["1:1", "1:1"] }, /allowedAspectRatios/i],
      [{}, { allowedAspectRatios: ["0:1"] }, /allowedAspectRatios/i],
      [{}, { allowedAspectRatios: ["21:9"], defaultAspectRatio: "1:1" }, /defaultAspectRatio/i],
      [{ ratio: "auto" }, {}, /aspect.?ratio|auto/i],
      [{ ratio: "auto", size: "720x1280" }, {}, /aspect.?ratio|auto/i],
      [{ ratio: "auto" }, { allowedAspectRatios: ["1:1"] }, /allowedAspectRatios|not allowed/i],
      [{ ratio: "1:1" }, { allowedAspectRatios: ["auto"], defaultAspectRatio: "auto" }, /allowedAspectRatios|not allowed/i],
      [{ ratio: "auto", size: "720x1280" }, { allowedAspectRatios: ["auto"] }, /allowedAspectRatios|not allowed/i],
      [{ ratio: "AUTO" }, { allowedAspectRatios: ["auto"] }, /aspect.?ratio/i],
      [{ ratio: "auto " }, { allowedAspectRatios: ["auto"] }, /aspect.?ratio/i],
      [{ ratio: "auto", metadata: { aspect_ratio: "1:1" } }, { allowedAspectRatios: ["auto", "1:1"] }, /aspect.?ratio.*match/i],
      [{}, { allowedAspectRatios: ["auto", "auto"] }, /allowedAspectRatios/i],
      [{}, { allowedAspectRatios: ["AUTO"] }, /allowedAspectRatios/i],
      [{}, { defaultAspectRatio: "AUTO" }, /defaultAspectRatio/i],
      [{}, { allowedAspectRatios: ["21:9"], defaultAspectRatio: "auto" }, /defaultAspectRatio/i],
    ]) {
      const { requestBody } = surfaces.video({ prompt: "p", ...input }, model);
      const config = { defaults, models: { [model]: options } };
      assert.throws(() => plugin.buildSubmitRequest({ ...upstream, model, config, requestBody }), message, JSON.stringify({ input, options }));
    }
    const input = { prompt: "p", resolution: "720p", size: "1024x1024", ratio: "16:9" };
    if (isOpenAI) {
      assert.throws(() => surfaces.video(input, model), /Unsupported video size/);
    } else {
      const { requestBody } = surfaces.video(input, model);
      const ctx = { ...upstream, model, requestBody };
      assert.equal(plugin.buildSubmitRequest(ctx).body.size, "720p");
      assert.throws(() => plugin.buildSubmitRequest({ ...ctx, config: { defaults } }), /pixel dimensions|unsupported video (?:size|resolution)/i);
    }
  });

  test(`${key} preserves legacy aspect-ratio handling without ratio configuration`, () => {
    const model = "seedance-2.0";
    const aliases = { ratio: "upstream-specific", aspect_ratio: "auto" };
    const { requestBody } = surfaces.video({ prompt: "p", size: "720x1280", ...aliases }, model);
    const ctx = { ...upstream, model, requestBody };
    for (const config of [undefined, { defaults: { sizeMode: "pixels" } }]) {
      const { body } = plugin.buildSubmitRequest({ ...ctx, config });
      assert.equal(body.size, isOpenAI || config ? "720x1280" : "720p");
      assert.deepEqual(Object.fromEntries(Object.entries(body).filter(([name]) => Object.hasOwn(aliases, name))), isOpenAI ? {} : aliases);
    }
    const autoMode = { defaults: { autoAspectRatioMode: "omit" } };
    const auto = surfaces.video({ prompt: "p", ratio: "auto" }, model).requestBody;
    assert.throws(() => plugin.buildSubmitRequest({ ...ctx, requestBody: auto, config: autoMode }), /aspect.?ratio|auto/i);
    const numeric = surfaces.video({ prompt: "p", ratio: "1:1" }, model).requestBody;
    assert.deepEqual(
      plugin.buildSubmitRequest({ ...ctx, requestBody: numeric, config: autoMode }),
      plugin.buildSubmitRequest({ ...ctx, requestBody: numeric })
    );
  });

  test(`${key} distinguishes impossible image minima from requests outside a valid tier's limits`, () => {
    const model = "seedance-2.0";
    const images = ["https://cdn.example/one.png", "https://cdn.example/two.png", "https://cdn.example/three.png"];
    const modelLimit = isOpenAI ? { maxReferences: 1 } : { maxImages: 1 };
    const config = { models: { [model]: { minImages: 2, ...modelLimit, maxReferencesByResolution: { "1080p": 1, "720p": 2 } } } };
    const submit = (size, count) => {
      const { requestBody } = surfaces.video({ prompt: "p", size, images: images.slice(0, count) }, model);
      return plugin.buildSubmitRequest({ ...upstream, model, requestBody, config });
    };
    for (const [size, count] of [
      ["1080p", 1],
      ["1080p", 2],
      ["480p", 2],
    ]) {
      assert.throws(() => submit(size, count), new RegExp(`(?=.*[Cc]onfiguration)(?=.*minImages)(?=.*seedance-2\\.0)(?=.*${size})`));
    }
    assert.deepEqual(submit("720p", 2).body.images, images.slice(0, 2));
    assert.throws(() => submit("720p", 1), /requires at least 2 reference images/);
    assert.throws(() => submit("720p", 3), /reference limit.*2|reference image limit.*2/);
  });

  test(`${key} applies the scalar image ceiling only when the actual submission is JSON`, () => {
    const model = "seedance-2.0";
    const files = ["one.png", "two.png"].map((filename, index) => ({
      field: "input_reference",
      ref: index ? "request_file:input_reference#1" : "request_file:input_reference",
      filename,
      mimeType: "image/png",
    }));
    const config = { defaults: { submitFormat: "auto", imageFormat: "scalar" }, models: { [model]: { minImages: 2 } } };
    const requestHeaders = { "Content-Type": "multipart/form-data; boundary=fixture" };
    const { requestBody } = surfaces.multipart({ prompt: "p", input_reference: "https://cdn.example/one.png" }, model);
    const conflict = /(?=.*[Cc]onfiguration)(?=.*minImages)(?=.*seedance-2\.0)(?=.*720p)/;
    const ctx = { ...upstream, model, requestBody, requestHeaders, config };
    assert.throws(() => plugin.buildSubmitRequest(ctx), conflict);
    const upload = { ...ctx, requestBody: surfaces.multipart({ prompt: "p" }, model, files).requestBody, files };
    const multipart = plugin.buildSubmitRequest(upload);
    assert.equal(multipart.bodyType, "multipart");
    assert.deepEqual(
      multipart.parts.filter(({ fileRef }) => fileRef).map(({ fileRef }) => fileRef),
      files.map(({ ref }) => ref)
    );
    const json = { ...config, defaults: { ...config.defaults, submitFormat: "json" } };
    assert.throws(() => plugin.buildSubmitRequest({ ...upload, config: json }), conflict);
  });

  test(`${key} wraps uploaded image references in JSON URL objects in submission order`, () => {
    const model = "muse-video-2.0";
    const files = ["request_file:input_reference", "request_file:input_reference#1"].map((ref) => ({
      field: "input_reference",
      ref,
      mimeType: "image/png",
    }));
    const { requestBody } = surfaces.multipart({ prompt: "p" }, model, files);
    const config = isOpenAI ? {} : { defaults: { submitFormat: "json", imageField: "reference_images", imageFormat: "urlObjects" } };
    const { body } = plugin.buildSubmitRequest({ ...upstream, model, requestBody, files, config });
    assert.equal(Object.hasOwn(body, "size"), false);
    assert.deepEqual(
      body.reference_images,
      files.map(({ ref }) => ({ image_url: { __fileRef: ref, encoding: "dataUrl", ...(!isOpenAI && { maxBytes: 20 * 1024 * 1024 }) } }))
    );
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
    const config = { defaults: { sizeMode: "resolution", sizeField: "resolution", resolutionCase: "upper" }, models: { "muse-video": { sizeMode: "omit" } } };
    assert.equal(intent.modelVariant, "1080p");
    for (const kind of ["vendor", "new_api"]) {
      const ctx = { ...upstream, upstream: { kind }, model: intent.model, requestBody: intent.requestBody, files: [file] };
      const request = plugin.buildSubmitRequest(kind === "vendor" ? { ...ctx, config } : ctx);
      if (!isOpenAI && kind === "new_api") {
        assert.equal(Object.hasOwn(request.body, "size"), false);
        assert.equal(request.body.images[0].__fileRef, file.ref);
      } else {
        assert.equal(request.bodyType, "multipart");
        assert.equal(
          request.parts.some(({ name }) => name === "size" || name === "resolution"),
          false
        );
        assert.ok(request.parts.some((part) => part.fileRef === file.ref));
      }
      assert.equal(plugin.extractUsage(ctx).resolution, "1080p");
    }
    const { requestBody } = surfaces.video({ prompt: "p", resolution: "1080p", input_reference: "https://cdn.example/ref.jpg" }, intent.model);
    const { body } = plugin.buildSubmitRequest({ ...upstream, model: intent.model, requestBody, config });
    assert.equal(Object.hasOwn(body, "size"), false);
    assert.equal(Object.hasOwn(body, "resolution"), false);
    const autoConfig = { models: { "muse-video": { defaultAspectRatio: "auto" } } };
    const automatic = plugin.buildSubmitRequest({ ...upstream, model: intent.model, requestBody, config: autoConfig });
    assert.equal(automatic.body.aspect_ratio, "auto");
    assert.equal(Object.hasOwn(automatic.body, "size"), false);
  });

  test(`${key} updates reserved usage from completed output dimensions and keeps the existing seconds rules`, () => {
    const model = "seedance-2.0";
    const config = { defaults: { sizeMode: "resolution" }, models: { [model]: { defaultAspectRatio: "auto", allowedSeconds: [5, 10] } } };
    const { requestBody } = surfaces.video({ prompt: "p", resolution: "1080p" }, model);
    const ctx = { ...upstream, model, config, requestBody };
    assert.equal(plugin.buildSubmitRequest(ctx).body.size, "1080p");
    assert.deepEqual(plugin.extractUsage(ctx), { seconds: 5, resolution: "1080p" });
    const { state } = plugin.parseSubmitResponse(ctx, { body: { id: "upstream-task" } });
    const task = { ...upstream, model, state };
    const cases = [
      [{ size: "720x720" }, { resolution: "720p" }],
      [{ output: { size: "1680x720" } }, { resolution: "720p" }],
      [{ result: { size: "720x1680" } }, { resolution: "720p" }],
      [{ video: { size: "768x768" } }, { resolution: "768p" }],
      [{ resolution: "4K", output: { size: "1680x720" } }, { resolution: "4k" }],
      [{ resolution: "8k", result: { size: "1680x720" } }, { resolution: "720p" }],
      [{ video: { width: 1680, height: "720" } }, { resolution: "720p" }],
      [
        { seconds: 6, duration: 7, output: { duration: 9, seconds: 8, resolution: "720p" } },
        { seconds: isOpenAI ? 6 : 9, resolution: "720p" },
      ],
      [{ seconds: 0, duration: 8, result: { output_seconds: 7 } }, isOpenAI ? null : { seconds: 7 }],
      [{ size: "8k", video: { width: 720 }, output: { height: 720 }, result: { size: "1000x1000" } }, null],
      [{}, null],
    ];
    for (const [output, expected] of cases) {
      const body = { status: "completed", ...output };
      const result = plugin.parseTaskResult(task, body);
      const label = JSON.stringify(output);
      assert.equal(result.status, "SUCCESS", label);
      assert.deepEqual(plugin.extractUsageOnComplete(task, result, body), expected, label);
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
            assert.deepEqual(usage, { seconds: model === "muse-video-2.0" ? 10 : 5, resolution }, label);
            assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { seconds: body.seconds ?? body.duration, size: pixels }), usage, label);
          } else {
            assert.deepEqual(plugin.extractUsageOnComplete(ctx, {}, { output: { size, seconds: 5 } }), usage, label);
          }
        }
      }
    });
  }
}
