import { readdir } from "node:fs/promises";
import { join } from "node:path";

// A missing directory delists a plugin. A directory without plugin.js is a broken release.
export async function pluginKeys(root) {
  const entries = await readdir(join(root, "plugins"), { withFileTypes: true });
  const keys = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  if (!keys.length) throw new Error("No plugins found");
  return keys.sort((a, b) => a.localeCompare(b, "en"));
}

export async function videoPluginKeys() {
  const keys = await pluginKeys(join(import.meta.dirname, ".."));
  return keys.filter((key) => key === "openai-video" || key === "video-generation");
}
