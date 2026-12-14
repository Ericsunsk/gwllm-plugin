import test from "node:test";
import { videoPluginKeys } from "../../scripts/plugin-files.mjs";

export async function videoTestSuite(key, defaultModel) {
  const keys = await videoPluginKeys();
  if (!keys.includes(key)) return { test: test.skip, surfaces: {} };
  const plugin = await import(`../../plugins/${key}/plugin.js`);
  return { test, plugin, surfaces: videoRequests(plugin, defaultModel) };
}

export function videoRequests(plugin, defaultModel) {
  const { openai_video: video, openai_responses: responses } = plugin.protocols;
  const requests = {
    video: (value, model = defaultModel) => video.decodeRequest({ model, body: { kind: "json", value } }),
    responses: (value, model = defaultModel) => responses.decodeRequest({ model, body: { kind: "json", value } }),
    multipart(value, model = defaultModel, files = []) {
      const fields = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, [key === "metadata" ? JSON.stringify(entry) : String(entry)]]));
      return video.decodeRequest({ model, body: { kind: "multipart", fields, files } });
    },
  };
  if (plugin.native) requests.native = (value, model = defaultModel) => plugin.native.createTask({ params: { model }, body: { kind: "json", value } });
  return requests;
}
