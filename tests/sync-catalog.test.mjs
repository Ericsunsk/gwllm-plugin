import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { videoPluginKeys } from "../scripts/plugin-files.mjs";

const keys = await videoPluginKeys();

async function fixture(t, pluginKeys) {
  const root = await mkdtemp(join(tmpdir(), "sync-catalog-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "catalog", "shared", ...pluginKeys.map((key) => `plugins/${key}`)]) {
    await cp(new URL(`../${dir}`, import.meta.url), join(root, dir), { recursive: true });
  }
  const run = (...args) => spawnSync(process.execPath, ["scripts/sync-catalog.mjs", ...args], { cwd: root, encoding: "utf8" });
  const plugins = pluginKeys.map((key) => join(root, "plugins", key, "plugin.js"));
  return { root, plugins, run };
}

for (const key of keys) {
  test(`catalog sync detects and repairs drift when only ${key} is listed`, async (t) => {
    const {
      plugins: [plugin],
      run,
    } = await fixture(t, [key]);
    const original = await readFile(plugin, "utf8");
    const drifted = original.replace("// END shared video definitions", "const DRIFT = 1;\n// END shared video definitions");
    assert.notEqual(drifted, original);
    await writeFile(plugin, drifted);
    const check = run("--check");
    assert.equal(check.status, 1);
    assert.ok(check.stderr.includes(`npm run sync:catalog to update plugins/${key}/plugin.js`), check.stderr);
    assert.equal(await readFile(plugin, "utf8"), drifted);
    assert.equal(run().status, 0);
    assert.equal(await readFile(plugin, "utf8"), original);
    assert.equal(run("--check").status, 0);
  });
}

test("catalog sync rejects a missing source in a listed plugin directory", async (t) => {
  const { plugins, run } = await fixture(t, keys);
  await rm(plugins[0]);
  const check = run("--check");
  assert.equal(check.status, 1);
  assert.match(check.stderr, /ENOENT.*plugin\.js/);
});

test("catalog sync rejects module syntax before writing any plugin", async (t) => {
  const { root, plugins, run } = await fixture(t, keys);
  const snapshot = () => Promise.all(plugins.map((file) => readFile(file, "utf8")));
  const before = await snapshot();
  const source = join(root, "shared", "video-output.mjs");
  const original = await readFile(source, "utf8");
  for (const statement of ["export async function extra() {}", "export class Extra {}", "export { videoArtifacts };", 'import "./video-input.mjs";']) {
    await writeFile(source, original + statement + "\n");
    for (const args of [[], ["--check"]]) {
      const result = run(...args);
      assert.equal(result.status, 1, statement);
      assert.match(result.stderr, /shared\/video-output\.mjs:\d+/);
      assert.deepEqual(await snapshot(), before);
    }
  }
});
