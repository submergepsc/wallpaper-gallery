export const LIMIT = { batch: 500, collections: 50, smartCollections: 30, presets: 30, shaders: 20, storage: 512 * 1024, shader: 16 * 1024 };
export const themes = ["anime_blue", "anime_serial", "black", "eyes"];
export const mediaTypes = ["video", "image", "shader"];
export const huePresets = ["any", "cool", "warm", "blue", "purple", "dark"];
export const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const validId = (value) => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value);
export const cleanText = (value, length = 100) => typeof value === "string" ? value.trim().slice(0, length) : "";
export const cleanId = (value) => validId(value) ? value : "";
export const cleanIds = (value, limit = LIMIT.batch) => Array.isArray(value)
  ? [...new Set(value.filter(validId))].slice(0, limit) : [];
export const cleanTags = (value) => Array.isArray(value)
  ? [...new Set(value.map((item) => cleanText(item, 32)).filter(Boolean))].slice(0, 24) : [];
export const validScore = (value) => value === null || (Number.isInteger(value) && value >= 1 && value <= 5);

const choice = (...values) => (value) => values.includes(value) ? value : undefined;
const bounded = (min, max) => (value) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined;
const integer = (min, max) => (value) => Number.isInteger(value) ? bounded(min, max)(value) : undefined;
const flag = (value) => typeof value === "boolean" ? value : undefined;
const string = (limit) => (value) => typeof value === "string" ? cleanText(value, limit) : undefined;
const id = (value) => value === "" || validId(value) ? value : undefined;
const ids = (value) => Array.isArray(value) ? cleanIds(value) : undefined;

function validated(value, shape) {
  const result = {};
  if (!isRecord(value)) return result;
  for (const [key, field] of Object.entries(shape)) {
    if (!Object.hasOwn(value, key)) continue;
    const item = typeof field === "function" ? field(value[key]) : validated(value[key], field);
    if (item !== undefined) result[key] = item;
  }
  return result;
}

export const defaultTuning = { fit: "cover", focusX: 50, focusY: 50, dimOffset: 0, speed: 1 };
const tuningShape = {
  fit: choice("cover", "contain", "blur-fill"), focusX: bounded(0, 100), focusY: bounded(0, 100),
  dimOffset: bounded(-50, 60), speed: bounded(0.25, 2),
};
export const cleanTuning = (value) => validated(value, tuningShape);
export const cleanPerWallpaperTuning = (value) => Object.fromEntries(Object.entries(isRecord(value) ? value : {})
  .filter(([id, tuning]) => validId(id) && isRecord(tuning)).slice(0, LIMIT.batch)
  .map(([id, tuning]) => [id, cleanTuning(tuning)]));

const visualDefaults = {
  fit: "blur-fill", blurPx: 0, dim: 0, textBandDim: 24, textBandPos: "bottom",
  vignette: 12, saturation: 100, contrast: 100, temperature: 0, filmGrain: 0,
  transition: "fade", transitionMs: 360, atmosphere: "none", parallaxStrength: 0, kenBurns: false,
};
const visualShape = {
  fit: tuningShape.fit, blurPx: bounded(0, 40), dim: bounded(0, 90),
  textBandDim: bounded(0, 80), textBandPos: choice("left", "center", "bottom"),
  vignette: bounded(0, 100), saturation: bounded(0, 200), contrast: bounded(50, 180),
  temperature: bounded(-100, 100), filmGrain: bounded(0, 100),
  transition: choice("fade", "zoom-fade", "blur-fade", "slide-up", "none"),
  transitionMs: integer(200, 800), atmosphere: choice("none", "snow", "rain", "dust"),
  parallaxStrength: bounded(0, 100), kenBurns: flag,
};
export const cleanVisual = (value) => validated(value, visualShape);

export const defaultShaderUniforms = { speed: 1, intensity: .7, energy: .22, accent: "#c7c2ff", pointer: true };
export const cleanShaderUniforms = (value) => validated(value, {
  speed: bounded(0, 3), intensity: bounded(0, 2), energy: bounded(0, 2),
  accent: (color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : undefined,
  pointer: flag,
});
export const cleanShaderSettings = (value) => validated(value, { enabled: flag, uniforms: cleanShaderUniforms });

export function cleanPresetConfig(value) {
  const visual = cleanVisual(value);
  return isRecord(value?.shaderUniforms) ? { ...visual, shaderUniforms: cleanShaderUniforms(value.shaderUniforms) } : visual;
}

export const defaultCarousel = {
  mode: "rotate", fixedWallpaperId: "", sourceType: "featured-top", sourceId: "30", customQueueIds: [],
  mediaMode: "auto", mediaQuality: "hd", strategy: "shuffle-bag", colorMatchMode: "smooth-chain",
  targetHue: 220, deterministicSeed: "daily", trigger: "interval", intervalValue: 30, intervalUnit: "seconds",
  videoPlayCount: 2, imageDurationValue: 20, imageDurationUnit: "seconds",
  pauseOnHover: true, pauseWhenOffscreen: true, pauseWhenHidden: true, preloadNext: true,
  showProgressBar: true, showFilmstrip: false, autoHideControls: true, cinemaClock: true, cinemaClockPos: "bottom-left",
  clockFormat: "24h", preventSleep: true,
  extendPageBackdrop: false, visual: visualDefaults,
  smart: { fpsLimit: 30, autoReadability: true, nightSoftDim: false, themeFollow: "off", motionEffects: "auto" },
  scenes: { enabled: false, dayStart: 7, nightStart: 19, dayPreset: "", nightPreset: "",
    daySource: "featured-top", nightSource: "builtin-night" },
};
const carouselShape = {
  mode: choice("rotate", "fixed", "off"), fixedWallpaperId: id,
  sourceType: choice("featured-top", "collection", "smart-collection", "favorites", "theme", "custom-queue", "all"),
  sourceId: string(80), customQueueIds: ids,
  mediaMode: choice("auto", "video-only", "image-only", "mixed-shader"), mediaQuality: choice("smart", "hd", "lite"),
  strategy: choice("shuffle-bag", "weighted-rating", "color-match", "deterministic", "sequential"),
  colorMatchMode: choice("smooth-chain", "fixed-hue"), targetHue: bounded(0, 359), deterministicSeed: string(80),
  trigger: choice("interval", "media", "hour", "manual"),
  intervalValue: integer(1, 1440), intervalUnit: choice("seconds", "minutes"), videoPlayCount: integer(1, 20),
  imageDurationValue: integer(1, 1440), imageDurationUnit: choice("seconds", "minutes"),
  pauseOnHover: flag, pauseWhenOffscreen: flag, pauseWhenHidden: flag, preloadNext: flag,
  showProgressBar: flag, showFilmstrip: flag, autoHideControls: flag, cinemaClock: flag,
  cinemaClockPos: choice("bottom-left", "center", "top-right"), clockFormat: choice("24h", "12h"), preventSleep: flag,
  extendPageBackdrop: flag,
  visual: visualShape,
  smart: { fpsLimit: choice(15, 30, 60), autoReadability: flag, nightSoftDim: flag, themeFollow: choice("off", "wallpaper"),
    motionEffects: choice("auto", "on") },
  scenes: { enabled: flag, dayStart: integer(0, 23), nightStart: integer(0, 23),
    dayPreset: id, nightPreset: id, daySource: string(80), nightSource: string(80) },
};
export const cleanCarousel = (value) => validated(value, carouselShape);

export function mergeCarousel(...sources) {
  const result = { ...defaultCarousel };
  for (const source of sources) {
    const partial = cleanCarousel(source);
    for (const [key, value] of Object.entries(partial)) {
      result[key] = isRecord(value) ? { ...result[key], ...value } : value;
    }
  }
  return result;
}

export const defaultGalleryPrefs = {
  paginationMode: "matrix", rowsPerPage: 6, defaultMedia: "video", defaultSort: "rating", hoverPreview: true,
  curationMode: true, reorderOnRate: false,
};
const galleryShape = {
  paginationMode: choice("matrix", "load-more"), rowsPerPage: choice(4, 6, 8, 10),
  defaultMedia: choice("all", ...mediaTypes), defaultSort: choice("rating", "featured", "desc", "asc", "hue"), hoverPreview: flag,
  curationMode: flag, reorderOnRate: flag,
};
export const cleanGalleryPrefs = (value) => ({ ...defaultGalleryPrefs, ...validated(value, galleryShape) });

const defaultPublicPolicy = { ratingVisibility: "order-only", catalogBlacklistFilter: true, showOwnerFavorites: false };
const publicPolicyShape = { ratingVisibility: choice("order-only", "tier-only", "exact"),
  catalogBlacklistFilter: flag, showOwnerFavorites: flag };

export function cleanPublicPolicy(value, { strict = false } = {}) {
  const policy = validated(value, publicPolicyShape);
  if (!strict) return { ...defaultPublicPolicy, ...policy };
  return policy.ratingVisibility && Object.hasOwn(policy, "catalogBlacklistFilter")
    && Object.keys(policy).length === Object.keys(value).length ? policy : null;
}

export function cleanRules(value) {
  const source = isRecord(value) ? value : {};
  return {
    themes: cleanIds(source.themes).filter((item) => themes.includes(item)),
    mediaTypes: cleanIds(source.mediaTypes).filter((item) => mediaTypes.includes(item)),
    tags: cleanTags(source.tags), query: cleanText(source.query, 100), onlyFavorites: source.onlyFavorites === true,
    minRating: [3, 4, 5].includes(source.minRating) ? source.minRating : 0,
    huePreset: huePresets.includes(source.huePreset) ? source.huePreset : "any",
  };
}

export function cleanMeta(value) {
  if (!isRecord(value)) return {};
  const result = {};
  if (Object.hasOwn(value, "title")) result.title = cleanText(value.title, 100);
  if (Object.hasOwn(value, "customTags")) result.customTags = cleanTags(value.customTags);
  if (Object.hasOwn(value, "tuning")) result.tuning = value.tuning === null ? null : cleanTuning(value.tuning);
  return result;
}
