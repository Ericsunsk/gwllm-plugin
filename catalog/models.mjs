const DEFAULT_720P = Object.freeze({ defaultResolution: "720p" });
const DEFAULT_1080P = Object.freeze({ defaultResolution: "1080p" });
const MUSE = Object.freeze({ defaultResolution: "720p", omitUpstreamSize: true });
export const VIDEO_MODELS = Object.freeze({
  "minimax-h3": Object.freeze({ defaultResolution: "768p" }),
  "seedance-2.0": DEFAULT_720P,
  "seedance-2.0-fast": DEFAULT_720P,
  "seedance-2.0-mini": DEFAULT_720P,
  "seedance-2.5": DEFAULT_720P,
  "seedance-2.6": DEFAULT_720P,
  "seedance-2.6-flash": DEFAULT_720P,
  "veo-3.1": DEFAULT_720P,
  "wan-3.0": DEFAULT_720P,
  "happywan": DEFAULT_720P,
  "happywan-prime": DEFAULT_720P,
  "muse-video": MUSE,
  "muse-video-2.0": MUSE,
  "kling-4.0": DEFAULT_1080P,
  "kling-4.0-flash": DEFAULT_720P,
  "kling-4.5-preview": DEFAULT_1080P,
});
export const MODEL_NAMES = Object.freeze(Object.keys(VIDEO_MODELS));

export function canonicalModel(name) {
  if (typeof name !== "string") return undefined;
  const normalized = name.trim().toLowerCase();
  return MODEL_NAMES.find((model) => model.toLowerCase() === normalized);
}

export function resolveUpstreamModel(upstreamModel, publicModel) {
  if (upstreamModel === undefined) return publicModel;
  if (typeof upstreamModel !== "string") throw new Error("upstreamModel must be a string");
  return upstreamModel.trim() || publicModel;
}

export const SECONDS_FIELD = { type: "number", unit: "second", description: { en: "Video generation unit price", zh: "视频生成单价" } };
