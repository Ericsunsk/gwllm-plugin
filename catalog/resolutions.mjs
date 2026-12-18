export const RESOLUTION_DIMENSIONS = {
  "480p": "854x480",
  "720p": "1280x720",
  "768p": "1280x768",
  "1080p": "1920x1080",
  "1440p": "2560x1440",
  "4k": "3840x2160",
};
export const RESOLUTIONS = Object.keys(RESOLUTION_DIMENSIONS);
export const RESOLUTION_SHORT_SIDES = Object.fromEntries(
  Object.entries(RESOLUTION_DIMENSIONS).map(([resolution, dimensions]) => [resolution, Math.min(...dimensions.split("x").map(Number))])
);
export const MAX_VIDEO_PIXEL_SIDE = Math.max(...Object.values(RESOLUTION_DIMENSIONS).flatMap((dimensions) => dimensions.split("x").map(Number)));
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

export const VIDEO_RESOLUTION_CATALOG = {
  dimensions: RESOLUTION_DIMENSIONS,
  synthesizePixels(resolution, ratioWidth, ratioHeight) {
    const scale = RESOLUTION_SHORT_SIDES[resolution] / Math.min(ratioWidth, ratioHeight);
    const width = ratioWidth * scale;
    const height = ratioHeight * scale;
    if (Number.isInteger(scale) && Math.max(width, height) <= MAX_VIDEO_PIXEL_SIDE) return `${width}x${height}`;
  },
};

export function videoResolutionFromReportedPixels(value) {
  if (!/^[1-9][0-9]*x[1-9][0-9]*$/.test(value)) return;
  const [width, height] = value.split("x").map(Number);
  if (Math.max(width, height) > MAX_VIDEO_PIXEL_SIDE) return;
  const shortSide = Math.min(width, height);
  return RESOLUTIONS.find((resolution) => RESOLUTION_SHORT_SIDES[resolution] === shortSide);
}

export function completedVideoResolution(sources) {
  const normalize = (value) => (typeof value === "string" ? value.replace(/\s+/g, "").toLowerCase() : "");
  const reportedResolutions = sources.map((source) => normalize(source.resolution));
  const explicit = reportedResolutions.find((value) => RESOLUTIONS.includes(value));
  if (explicit) return explicit;
  for (const value of [...reportedResolutions, ...sources.map((source) => normalize(source.size))]) {
    const resolution = RESOLUTIONS.includes(value) ? value : videoResolutionFromReportedPixels(value);
    if (resolution) return resolution;
  }
  for (const { width, height } of sources) {
    if ((typeof width !== "number" && typeof width !== "string") || (typeof height !== "number" && typeof height !== "string")) continue;
    const resolution = videoResolutionFromReportedPixels(`${String(width).trim()}x${String(height).trim()}`);
    if (resolution) return resolution;
  }
}
