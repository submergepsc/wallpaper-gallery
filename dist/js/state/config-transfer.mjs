import { cleanLocalState } from "./local-store.mjs";
import { cleanCarousel, cleanGalleryPrefs, cleanIds, cleanMeta, cleanPerWallpaperTuning, cleanPresetConfig,
  cleanPublicPolicy, cleanRules, cleanShaderSettings, cleanText, cleanVisual, isRecord, LIMIT, validId, validScore } from "../shared/schema.mjs";
import { validateShader } from "../shared/shader-source.mjs";

const format = "wallpaper-gallery-config";
const ids = (value) => Array.isArray(value) ? value : [];
const foliaId = (value) => typeof value === "string" && validId(value.replaceAll(":", "-"))
  ? value.replaceAll(":", "-") : "";

function fromFolia(data) {
  const presets = ids(data.presets).map((item) => item && ({
    id: foliaId(item.id), name: item.name,
    config: cleanVisual({ ...item, textBandDim: item.lyricBandDim,
      textBandPos: item.lyricBandPos === "bottom" ? "bottom" : "center" }),
  }));
  const shaders = ids(data.customShaders).map((item) => item && ({
    id: foliaId(item.id), title: item.title, fragmentSource: item.fragmentSource,
  }));
  const smart = ids(data.smartCollections).filter((item) => item && isRecord(item.rules))
    .filter(({ rules }) => !ids(rules.kinds).length || ids(rules.kinds).some((kind) => ["image", "video", "shader"].includes(kind)))
    .map((item) => ({
      id: foliaId(item.id), name: item.name,
      rules: { mediaTypes: item.rules.kinds, tags: item.rules.tags, query: item.rules.query, onlyFavorites: item.rules.onlyFavorites },
    }));
  return cleanLocalState({ localPresets: presets, localShaders: shaders, localSmartCollections: smart });
}

export function readConfig(data) {
  if (data?.format === format && [1, 2].includes(data.schemaVersion) && isRecord(data.local)) {
    const site = isRecord(data.site) ? cleanSiteConfig(data.site, data.schemaVersion) : null;
    return { local: cleanLocalState(data.local), site, schemaVersion: data.schemaVersion,
      ...(data.schemaVersion === 2 && isRecord(data.personal) && { personal: cleanPersonalConfig(data.personal) }) };
  }
  if (["folia-wallpaper-enhanced-config", "folia-wallpaper-enhance-config"].includes(data?.format)
    && [2, 3].includes(data.schemaVersion)) return { local: fromFolia(data), site: null };
  throw new Error("无法识别此配置。请选择壁纸档案或 Folia Wallpaper Enhanced v2/v3 的 JSON。");
}

export function mergeLocal(current, incoming) {
  const union = (a, b) => [...new Set([...a, ...b])];
  const lists = (a, b) => [...new Map([...a, ...b].map((item) => [item.id, item])).values()];
  const override = { ...current.carouselOverride, ...incoming.carouselOverride };
  for (const key of ["visual", "smart", "scenes"]) {
    if (current.carouselOverride?.[key] || incoming.carouselOverride?.[key]) {
      override[key] = { ...current.carouselOverride?.[key], ...incoming.carouselOverride?.[key] };
    }
  }
  return cleanLocalState({
    ...current,
    favorites: union(current.favorites, incoming.favorites),
    localHidden: union(current.localHidden, incoming.localHidden),
    localCollections: lists(current.localCollections, incoming.localCollections),
    localSmartCollections: lists(current.localSmartCollections, incoming.localSmartCollections),
    localPresets: lists(current.localPresets, incoming.localPresets),
    localShaders: lists(current.localShaders, incoming.localShaders),
    localMeta: { ...current.localMeta, ...incoming.localMeta },
    localTuning: { ...current.localTuning, ...incoming.localTuning },
    carouselOverride: current.carouselOverride || incoming.carouselOverride ? override : null,
  });
}

function cleanPersonalConfig(state) {
  const config = {
    favorites: cleanIds(state.favorites, Infinity), hidden: cleanIds(state.hidden, Infinity),
    carouselConfig: cleanCarousel(state.carouselConfig), galleryPrefs: cleanGalleryPrefs(state.galleryPrefs),
    perWallpaperTuning: cleanPerWallpaperTuning(state.perWallpaperTuning),
  };
  return Object.fromEntries(Object.entries(config).filter(([key]) => Object.hasOwn(state, key)));
}

function cleanSiteConfig(state, importVersion) {
  // Reject malformed replacement data before cleaning can turn it into an empty table.
  const requireShape = (valid, message = "全站策展配置格式有误。") => {
    if (importVersion && !valid) throw new Error(message);
  };
  const records = (value, limit, clean) => {
    const items = ids(value);
    const portable = items.filter((item) => validId(item?.id) && !item.builtin);
    requireShape(Array.isArray(value) && items.length === portable.length && items.length <= limit);
    return portable.map(clean).filter(Boolean);
  };
  const byId = (value, limit, check, clean, validate = true) => {
    const entries = Object.entries(isRecord(value) ? value : {});
    const portable = entries.filter(([id, item]) => validId(id) && check(item));
    requireShape(!validate || (isRecord(value) && entries.length === portable.length && entries.length <= limit));
    return Object.fromEntries(portable.map(([id, item]) => [id, clean(item)]));
  };
  const object = (value, clean) => {
    requireShape(isRecord(value));
    return clean(value);
  };
  const named = ({ id, name, isPublic }) => ({ id, name: cleanText(name, 80), isPublic: isPublic !== false });
  const fields = {
    ratings: (value) => byId(value, LIMIT.batch, (score) => score !== null && validScore(score), (score) => score, importVersion === 2),
    blacklist: (value) => records(value, LIMIT.batch, ({ id, reason, createdAt }) => ({
      id, reason: cleanText(reason, 200), ...(Number.isSafeInteger(createdAt) && createdAt >= 0 && { createdAt }),
    })),
    meta: (value) => byId(value, LIMIT.batch, isRecord, cleanMeta),
    collections: (value) => records(value, LIMIT.collections, (item) => {
      const { wallpaperIds } = item;
      requireShape(Array.isArray(wallpaperIds) && wallpaperIds.length <= LIMIT.batch && wallpaperIds.every(validId));
      return { ...named(item), description: cleanText(item.description, 240), wallpaperIds: cleanIds(wallpaperIds) };
    }),
    smartCollections: (value) => records(value, LIMIT.smartCollections, (item) => ({ ...named(item), rules: object(item.rules, cleanRules) })),
    presets: (value) => records(value, LIMIT.presets, (item) => ({ ...named(item), config: object(item.config, cleanPresetConfig) })),
    shaders: (value) => records(value, LIMIT.shaders, ({ id, title, fragmentSource, isPublic }) => {
      const error = validateShader(fragmentSource);
      requireShape(!error, error);
      return !error && { id, title: cleanText(title, 80), fragmentSource, isPublic: isPublic !== false };
    }),
    shaderSettings: (value) => byId(value, Infinity, isRecord, cleanShaderSettings),
    carouselDefault: (value) => object(value, cleanCarousel),
    publicPolicy: (value) => {
      if (!importVersion) return cleanPublicPolicy(value);
      return object(value, (input) => {
        const portable = Object.fromEntries(Object.keys(cleanPublicPolicy()).filter((key) => Object.hasOwn(input, key))
          .map((key) => [key, input[key]]));
        const policy = cleanPublicPolicy(portable, { strict: true });
        requireShape(policy, "公开策略格式有误。");
        return policy;
      });
    },
  };
  return Object.fromEntries(Object.entries(fields).filter(([key]) => Object.hasOwn(state, key))
    .map(([key, clean]) => [key, clean(state[key])]));
}

export function buildConfig(localState, siteState, personalState) {
  const { history, mergedToCloudAt, localHidden, localTuning, ...local } = cleanLocalState(localState);
  const config = { format, schemaVersion: 2, exportedAt: new Date().toISOString(), local: { ...local, localHidden, localTuning } };
  if (siteState) config.site = cleanSiteConfig(siteState);
  if (personalState) config.personal = cleanPersonalConfig(personalState);
  return config;
}
