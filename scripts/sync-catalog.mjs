import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createScript } from "node:vm";
import { videoPluginKeys } from "./plugin-files.mjs";

const { values } = parseArgs({ options: { check: { type: "boolean" } } });
const root = new URL("../", import.meta.url);
const begin = "// BEGIN shared video definitions (npm run sync:catalog)";
const end = "// END shared video definitions";
const modules = ["catalog/models.mjs", "catalog/resolutions.mjs", "shared/video-input.mjs", "shared/video-output.mjs"];

// Inline the shared declarations so the host can load each plugin from a single immutable URL.
const blocks = await Promise.all(
  modules.map(async (path) => {
    const source = await readFile(new URL(path, root), "utf8");
    const block = source.replace(/^export (?=const |function )/gm, "").trimEnd();
    // Parse without executing. A standalone script rejects any remaining module declarations.
    createScript(block, { filename: path });
    return block;
  })
);
// The marketplace can read a literal array used only by the exported metadata.
const { MODEL_NAMES } = await import("../catalog/models.mjs");
const previewModels = ["const PREVIEW_MODELS = [", ...MODEL_NAMES.map((model) => `  ${JSON.stringify(model)},`), "];"].join("\n");
const definitions = [begin, ...blocks, previewModels, end].join("\n\n");
const updates = [];
for (const key of await videoPluginKeys()) {
  const path = `plugins/${key}/plugin.js`;
  const file = new URL(path, root);
  const source = await readFile(file, "utf8");
  const start = source.indexOf(begin);
  const finish = source.indexOf(end);
  if (start === -1 || finish < start || start !== source.lastIndexOf(begin) || finish !== source.lastIndexOf(end))
    throw new Error(`${path}: expected one shared video definitions block`);
  const updated = source.slice(0, start) + definitions + source.slice(finish + end.length);
  if (updated !== source) updates.push({ path, file, updated });
}
if (values.check && updates.length) throw new Error(`Run npm run sync:catalog to update ${updates.map(({ path }) => path).join(", ")}`);
for (const { file, updated } of updates) await writeFile(file, updated);
