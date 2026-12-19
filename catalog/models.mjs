const SEEDANCE = Object.freeze({ family: "seedance", defaultResolution: "720p" });
const WAN = Object.freeze({ family: "wan", defaultResolution: "720p" });
const MUSE = Object.freeze({ family: "muse", defaultResolution: "720p", omitUpstreamSize: true });
export const VIDEO_MODELS = Object.freeze({
  "minimax-h3": Object.freeze({ family: "h3", defaultResolution: "768p" }),
  "seedance-2.0": SEEDANCE,
  "seedance-2.0-fast": SEEDANCE,
  "seedance-2.0-mini": SEEDANCE,
  "seedance-2.5": SEEDANCE,
  "seedance-2.6": SEEDANCE,
  "seedance-2.6-flash": SEEDANCE,
  "veo-3.1": Object.freeze({ family: "veo", defaultResolution: "720p" }),
  "wan-3.0": WAN,
  "happywan": WAN,
  "happywan-prime": WAN,
  "muse-video": MUSE,
  "muse-video-2.0": MUSE,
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
