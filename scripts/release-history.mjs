import semver from "semver";

// The public index lists only the latest version. Older commits retain the release hashes.
export function readReleaseHistory(git) {
  const previous = JSON.parse(git("show", "HEAD:index.json"));
  const commits = git("log", "--format=%H", "--diff-filter=d", "--skip=1", "--", "index.json");
  const history = commits
    .split("\n")
    .filter(Boolean)
    .map((sha) => JSON.parse(git("show", `${sha}:index.json`)));
  return { previous, history };
}

export function releaseLookup(previous, history) {
  const indexes = previous ? [previous, ...history] : history;
  const releases = new Map();
  for (const index of indexes) {
    if (index.indexVersion !== 1 || !Array.isArray(index.plugins)) throw new Error("Invalid previous marketplace index");
    for (const { key, latest, versions } of index.plugins) {
      if (!versions.some((entry) => entry.version === latest)) throw new Error(`Missing release for ${key}@${latest}`);
      const plugin = releases.get(key) ?? { highest: latest, versions: new Map() };
      for (const entry of versions) {
        const existing = plugin.versions.get(entry.version);
        if (existing && existing.sha256 !== entry.sha256) throw new Error(`Conflicting release hashes for ${key}@${entry.version}`);
        if (!existing) plugin.versions.set(entry.version, entry);
        if (semver.gt(entry.version, plugin.highest)) plugin.highest = entry.version;
      }
      releases.set(key, plugin);
    }
  }
  return function findRelease({ key, version }, sha256) {
    const plugin = releases.get(key);
    if (!plugin) return undefined;
    const existing = plugin.versions.get(version);
    if (existing && existing.sha256 !== sha256) throw new Error(`${key}@${version} was already released with different source; bump meta.version`);
    if (semver.lt(version, plugin.highest)) throw new Error(`Cannot downgrade ${key} from ${plugin.highest} to ${version}`);
    return existing;
  };
}
