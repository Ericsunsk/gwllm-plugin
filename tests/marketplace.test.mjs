import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parser } from "@lezer/javascript";
import { buildIndex } from "../scripts/build-index.mjs";
import { loadPlugins } from "../scripts/plugins.mjs";
import { readReleaseHistory } from "../scripts/release-history.mjs";

const plugins = await loadPlugins(fileURLToPath(new URL("../", import.meta.url)));
const meta = { key: "sample", version: "2.0.0", apiVersion: 1 };
const source = Buffer.from("original version");
const plugin = { meta, source, relativePath: "plugins/sample/plugin.js" };
const repository = "Ericsunsk/gwllm-plugin";
const revision = "a".repeat(40);

test("the marketplace can read the video model lists from static declarations", () => {
  for (const entry of plugins) {
    const key = entry.meta.key;
    const code = entry.source.toString("utf8");
    const tree = parser.parse(code);
    const text = (node) => node && code.slice(node.from, node.to);
    const references = [];
    tree.iterate({
      enter(node) {
        if (node.type.isError) assert.fail(`${key}: syntax error at ${node.from}`);
        if (node.name === "VariableName") references.push(text(node));
      },
    });
    // The host rejects references to the exported object and constants that escape it.
    assert.ok(!references.includes("meta"), `${key}: runtime code references meta`);
    const declaration = tree.topNode
      .getChildren("ExportDeclaration")
      .map((node) => node.getChild("VariableDeclaration"))
      .find((node) => node?.getChild("const") && text(node.getChild("VariableDefinition")) === "meta");
    const properties = declaration?.getChild("ObjectExpression")?.getChildren("Property");
    const models = properties?.find((property) => text(property.firstChild) === "models")?.lastChild;
    assert.ok(models, `${key}: expected a models property in the exported metadata`);
    let array = models;
    if (models.name === "VariableName") {
      const name = text(models);
      assert.equal(references.filter((reference) => reference === name).length, 1, `${key}: ${name} must only be used in metadata`);
      const list = tree.topNode.getChildren("VariableDeclaration").find((node) => node.getChild("const") && text(node.getChild("VariableDefinition")) === name);
      array = list?.getChild("ArrayExpression");
      assert.ok(array && array.to < models.from, `${key}: expected a literal model list declared before use`);
    }
    assert.equal(array.name, "ArrayExpression", key);
    const names = array.getChildren("String").map((item) => JSON.parse(text(item)));
    assert.deepEqual(names, entry.meta.models, key);
  }
});

test("an unreadable marketplace index identifies the revision and preserves the cause", () => {
  const missing = new Error("index.json does not exist");
  const noIndex = () => {
    throw missing;
  };
  assert.throws(() => readReleaseHistory(noIndex), { message: /marketplace.*HEAD:index\.json/, cause: missing });

  const corruptHistory = (command, ref) => {
    if (command === "log") return revision;
    return ref === "HEAD:index.json" ? '{"indexVersion":1,"plugins":[]}' : "invalid JSON";
  };
  assert.throws(
    () => readReleaseHistory(corruptHistory),
    (error) => error.message.includes(`${revision}:index.json`) && error.cause instanceof SyntaxError
  );
});

test("index v1 publishes every current plugin with its actual metadata, SHA256 and immutable source URL", async () => {
  const index = buildIndex(plugins, null, repository, revision);
  assert.equal(index.indexVersion, 1);
  assert.deepEqual(
    index.plugins.map((entry) => entry.key),
    plugins.map((entry) => entry.meta.key)
  );
  for (const entry of index.plugins) {
    const manifest = plugins.find((item) => item.meta.key === entry.key).meta;
    assert.deepEqual(entry.models, manifest.models);
    assert.deepEqual(entry.protocols, manifest.protocols);
    assert.equal(entry.latest, manifest.version);
    const path = `plugins/${entry.key}/plugin.js`;
    const bytes = await readFile(new URL(`../${path}`, import.meta.url));
    const version = entry.versions[0];
    assert.equal(version.sha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(version.kind, "task");
    assert.equal(version.minApiVersion, 1);
    assert.equal(version.path, `https://raw.githubusercontent.com/${repository}/${revision}/${path}`);
  }
});

test("republication preserves every path and hash and rejects a modified released version", () => {
  const previous = buildIndex([plugin], null, repository, revision);
  assert.deepEqual(buildIndex([plugin], previous, repository, "b".repeat(40)), previous);
  assert.throws(() => buildIndex([{ ...plugin, source: Buffer.concat([source, Buffer.from("\n")]) }], previous, repository, revision), /bump meta.version/);
  assert.throws(() => buildIndex([plugin], null, repository, "main"), /full commit SHA/);
});

test("a new version replaces the previous marketplace version without mutating the input", () => {
  const previous = buildIndex([plugin], null, repository, revision);
  const oldVersion = structuredClone(previous.plugins[0].versions[0]);
  const updated = { ...plugin, meta: { ...meta, version: "2.1.0" }, source: Buffer.from("new version") };
  const next = buildIndex([updated], previous, repository, "b".repeat(40));
  assert.equal(next.plugins[0].latest, "2.1.0");
  assert.deepEqual(next.plugins[0].versions, [
    {
      version: "2.1.0",
      path: `https://raw.githubusercontent.com/${repository}/${"b".repeat(40)}/plugins/sample/plugin.js`,
      sha256: createHash("sha256").update(updated.source).digest("hex"),
      minApiVersion: 1,
      kind: "task",
    },
  ]);
  assert.deepEqual(buildIndex([updated], next, repository, "c".repeat(40)), next);
  assert.deepEqual(previous.plugins[0].versions, [oldVersion]);
});

test("republishing a legacy index prunes old versions and preserves the current release reference", () => {
  const current = buildIndex([plugin], null, repository, revision);
  const previous = structuredClone(current);
  previous.plugins[0].versions.push({ ...previous.plugins[0].versions[0], version: "1.1.0" });
  const next = buildIndex([plugin], previous, repository, "b".repeat(40));
  assert.deepEqual(next, current);
  assert.equal(previous.plugins[0].versions.length, 2);
  assert.throws(() => buildIndex([{ ...plugin, source: Buffer.from("changed") }], previous, repository, revision), /bump meta.version/);
});

test("a plugin removed from the repository is delisted but its history still constrains republication", () => {
  const other = { ...plugin, meta: { ...meta, key: "other", version: "1.0.0" }, relativePath: "plugins/other/plugin.js" };
  const previous = buildIndex([plugin, other], null, repository, revision);
  const next = buildIndex([plugin], previous, repository, "b".repeat(40));
  assert.deepEqual(
    next.plugins.map((entry) => entry.key),
    [meta.key]
  );
  assert.throws(() => buildIndex([plugin, { ...other, meta: { ...other.meta, version: "0.9.0" } }], next, repository, "c".repeat(40), [previous]), /downgrade/);
  assert.throws(() => buildIndex([plugin, { ...other, source: Buffer.from("changed") }], next, repository, "c".repeat(40), [previous]), /bump meta.version/);
});

test("marketplace versions advance in SemVer order, including prereleases", () => {
  const versions = ["2.0.9", "2.0.10-rc.2", "2.0.10-rc.10", "2.0.10"];
  let previous = null;
  let last;
  for (const version of versions) {
    const current = { ...plugin, meta: { ...meta, version } };
    const next = buildIndex([current], previous, repository, revision);
    assert.equal(next.plugins[0].latest, version);
    if (last) assert.throws(() => buildIndex([last], next, repository, revision), /downgrade/);
    previous = next;
    last = current;
  }
});

test("pruned releases still constrain versions and preserve their immutable references per plugin", () => {
  const published = buildIndex([plugin], null, repository, revision);
  const other = { ...plugin, meta: { ...meta, key: "other", version: "1.0.0" }, relativePath: "plugins/other/plugin.js" };
  const previous = buildIndex([other], null, repository, revision);
  const rebuild = (candidate) => buildIndex([candidate, other], previous, repository, "b".repeat(40), [published]);
  assert.throws(() => rebuild({ ...plugin, meta: { ...meta, version: "1.0.0" } }), /downgrade/);
  assert.throws(() => rebuild({ ...plugin, source: Buffer.from("changed") }), /bump meta.version/);
  assert.deepEqual(rebuild(plugin).plugins, [previous.plugins[0], published.plugins[0]]);
  const conflict = buildIndex([{ ...plugin, source: Buffer.from("changed") }], null, repository, revision);
  assert.throws(() => buildIndex([plugin], published, repository, revision, [conflict]), /conflicting/i);
});
