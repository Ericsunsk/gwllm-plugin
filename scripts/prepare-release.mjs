import { execFileSync } from "node:child_process";
import { mkdir, readdir, writeFile, copyFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildIndex, DEFAULT_REPOSITORY } from "./build-index.mjs";
import { loadPlugins } from "./plugins.mjs";
import { readReleaseHistory } from "./release-history.mjs";

const toolsRoot = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({
  options: {
    revision: { type: "string" },
    source: { type: "string", default: "." },
    output: { type: "string", default: ".release/marketplace" },
    remote: { type: "string", default: `https://github.com/${DEFAULT_REPOSITORY}.git` },
  },
});
const root = resolve(toolsRoot, values.source);
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const head = git("rev-parse", "HEAD");
const revision = values.revision || head;
if (!/^[a-f0-9]{40}$/.test(revision) || head !== revision) throw new Error("Check out the exact release commit first");
if (git("status", "--porcelain", "--", "plugins", "catalog", "shared", "contract", "scripts", "package.json", "package-lock.json", "LICENSE", "NOTICE"))
  throw new Error("Commit release inputs before publication");
const plugins = await loadPlugins(root);
for (const plugin of plugins) {
  const committed = execFileSync("git", ["show", `${revision}:${plugin.relativePath}`], { cwd: root });
  if (!committed.equals(plugin.source)) throw new Error(`Source differs from commit: ${plugin.relativePath}`);
}
const directory = resolve(toolsRoot, values.output);
await mkdir(directory, { recursive: true });
if ((await readdir(directory)).length) throw new Error("Release output directory must be empty");
const branch = git("ls-remote", "--heads", values.remote, "refs/heads/marketplace");
const marketplace = (...args) => git("-C", directory, ...args);
marketplace("init", "--initial-branch=marketplace");
marketplace("remote", "add", "origin", values.remote);
if (branch) {
  marketplace("fetch", "--no-tags", "origin", "marketplace");
  marketplace("checkout", "-B", "marketplace", "FETCH_HEAD");
}
const { previous, history } = branch ? readReleaseHistory(marketplace) : { previous: null, history: [] };
const index = buildIndex(plugins, previous, DEFAULT_REPOSITORY, revision, history);
await writeFile(join(directory, "index.json"), JSON.stringify(index, null, 2) + "\n");
for (const file of ["LICENSE", "NOTICE"]) await copyFile(join(root, file), join(directory, file));
marketplace("add", "index.json", "LICENSE", "NOTICE");
if (!previous || marketplace("diff", "--cached", "--name-only")) {
  marketplace(
    "-c",
    "user.name=github-actions[bot]",
    "-c",
    "user.email=41898282+github-actions[bot]@users.noreply.github.com",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "-m",
    `Publish plugins from ${revision}`
  );
}
console.log(`Prepared marketplace at ${directory}; push HEAD:refs/heads/marketplace without force`);
