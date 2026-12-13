export const RESOLUTION_DIMENSIONS = {
  "480p": "854x480",
  "720p": "1280x720",
  "768p": "1280x768",
  "1080p": "1920x1080",
  "1440p": "2560x1440",
  "4k": "3840x2160",
};
export const RESOLUTIONS = Object.keys(RESOLUTION_DIMENSIONS);
export const RESOLUTION_FIELD = {
  enum: RESOLUTIONS,
  modelVariant: true,
  enumLabels: Object.fromEntries(RESOLUTIONS.map((resolution) => [resolution, { en: resolution.toUpperCase(), zh: resolution.toUpperCase() }])),
  description: { en: "Output video resolution", zh: "输出视频分辨率" },
};

export function parseVideoSize(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  for (const [resolution, dimensions] of Object.entries(RESOLUTION_DIMENSIONS)) {
    if (normalized === resolution) return { resolution };
    if (normalized === dimensions || normalized === dimensions.split("x").reverse().join("x")) return { resolution, dimensions: normalized };
  }
  return null;
}
