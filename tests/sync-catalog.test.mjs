import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("catalog sync rejects module syntax before writing either plugin", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sync-catalog-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "catalog", "shared", "plugins"]) {
    await cp(new URL(`../${dir}`, import.meta.url), join(root, dir), { recursive: true });
  }
  const plugins = ["openai-video", "video-generation"].map((key) => join(root, "plugins", key, "plugin.js"));
  const snapshot = () => Promise.all(plugins.map((file) => readFile(file, "utf8")));
  const before = await snapshot();
  const source = join(root, "shared", "video-output.mjs");
  const original = await readFile(source, "utf8");
  for (const statement of ["export async function extra() {}", "export class Extra {}", "export { videoArtifacts };", 'import "./video-input.mjs";']) {
    await writeFile(source, original + statement + "\n");
    for (const args of [[], ["--check"]]) {
      const result = spawnSync(process.execPath, ["scripts/sync-catalog.mjs", ...args], { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 1, statement);
      assert.match(result.stderr, /shared\/video-output\.mjs:\d+/);
      assert.deepEqual(await snapshot(), before);
    }
  }
});
