import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFile, cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/prepare-release.mjs", import.meta.url));
const inputs = ["plugins", "catalog", "shared", "contract", "scripts", "package.json", "package-lock.json", "LICENSE", "NOTICE"];
const identity = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), "prepare-release-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const source = join(base, "source");
  const remote = join(base, "remote.git");
  for (const input of inputs) await cp(new URL(`../${input}`, import.meta.url), join(source, input), { recursive: true });
  const git = (cwd, ...args) => execFileSync("git", [...identity, ...args], { cwd, encoding: "utf8" }).trim();
  git(source, "init", "--initial-branch=main");
  git(source, "add", ".");
  git(source, "commit", "-m", "fixture");
  execFileSync("git", ["init", "--bare", remote]);
  const revision = git(source, "rev-parse", "HEAD");
  const release = (output) =>
    spawnSync(process.execPath, [script, "--source", source, "--revision", revision, "--remote", remote, "--output", join(base, output)], { encoding: "utf8" });
  return { base, source, remote, revision, git, release };
}

test("prepare-release builds a pinned index, and republishing unchanged sources keeps it", async (t) => {
  const { base, source, remote, revision, git, release } = await fixture(t);
  const first = release("first");
  assert.equal(first.status, 0, first.stderr);
  const index = JSON.parse(await readFile(join(base, "first", "index.json"), "utf8"));
  assert.deepEqual(
    index.plugins.map((entry) => entry.key),
    git(source, "ls-tree", "-d", "--name-only", `${revision}:plugins`).split("\n")
  );
  for (const entry of index.plugins) assert.match(entry.versions[0].path, new RegExp(`/${revision}/plugins/${entry.key}/plugin\\.js$`));
  git(join(base, "first"), "push", remote, "HEAD:refs/heads/marketplace");

  const second = release("second");
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(JSON.parse(await readFile(join(base, "second", "index.json"), "utf8")), index);
  assert.equal(git(join(base, "second"), "rev-list", "--count", "HEAD"), "1");
});

test("prepare-release refuses uncommitted published files and a non-empty output directory", async (t) => {
  const { source, release } = await fixture(t);
  const occupied = release("out");
  assert.equal(occupied.status, 0, occupied.stderr);
  assert.match(release("out").stderr, /must be empty/);
  await appendFile(join(source, "NOTICE"), "uncommitted\n");
  const dirty = release("dirty");
  assert.equal(dirty.status, 1);
  assert.match(dirty.stderr, /Commit release inputs/);
});
