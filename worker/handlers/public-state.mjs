import catalog from "../catalog.json" with { type: "json" };
import { compareFeatured } from "../../dist/gallery-order.mjs";
import { indexCatalog } from "../../dist/js/shared/catalog.mjs";
import { matchesRules, matchesHue, builtinSmartCollections } from "../../dist/js/shared/collections.mjs";
import { builtinShaders } from "../../dist/js/shared/builtin-shaders.mjs";
import { cleanPublicPolicy, cleanShaderSettings, mergeCarousel, validId } from "../../dist/js/shared/schema.mjs";

const entries = indexCatalog(catalog);
export const baseIds = new Set([...entries, ...builtinShaders].map(({ id }) => id));

export function parseJson(text, fallback) {
  try {
    return JSON.parse(text) ?? fallback;
  } catch {
    return fallback;
  }
}

export async function readScores(db) {
  const { results } = await db.prepare("SELECT wallpaper_id, score FROM wallpaper_ratings").all();
  return Object.fromEntries(results.map((row) => [row.wallpaper_id, row.score]));
}

function fromMeta(row) {
  const tuning = {};
  for (const [key, value] of Object.entries({
    fit: row.fit, focusX: row.focus_x, focusY: row.focus_y, dimOffset: row.dim_offset, speed: row.speed,
  })) {
    if (value !== null) tuning[key] = value;
  }
  return { title: row.title ?? "", customTags: parseJson(row.custom_tags_json, []), tuning };
}

export function collectionFromRow(row) {
  return {
    id: row.id, name: row.name, description: row.description,
    wallpaperIds: parseJson(row.wallpaper_ids_json, []), isPublic: Boolean(row.is_public),
  };
}

export function orderedIds(ids, scores) {
  return [...ids].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || compareFeatured(a, b));
}

function shaderEntry(shader) {
  return { id: shader.id, title: shader.title, terms: shader.title, themes: [], media: { shader } };
}

export async function readCuration(db, { includeOwnerFavorites = false } = {}) {
  const [scoreRows, blocks, metaRows, lists, smart, presets, shaders, settings] = await db.batch([
    db.prepare("SELECT wallpaper_id, score FROM wallpaper_ratings"),
    db.prepare("SELECT wallpaper_id, reason, created_at FROM wallpaper_blacklist ORDER BY created_at, wallpaper_id"),
    db.prepare("SELECT * FROM wallpaper_meta"),
    db.prepare("SELECT * FROM wallpaper_collections ORDER BY sort_order, id"),
    db.prepare("SELECT * FROM wallpaper_smart_collections ORDER BY sort_order, id"),
    db.prepare("SELECT * FROM wallpaper_presets ORDER BY updated_at, id"),
    db.prepare("SELECT * FROM wallpaper_custom_shaders ORDER BY created_at, id"),
    db.prepare("SELECT key, value_json FROM site_settings WHERE key IN ('state_revision', 'carousel_default', 'public_policy') OR key GLOB 'shader:*'"),
  ]);
  const values = Object.fromEntries(settings.results.map(({ key, value_json }) => [key, parseJson(value_json, null)]));
  const publicPolicy = cleanPublicPolicy(values.public_policy);
  let ownerFavorites;
  if (includeOwnerFavorites && publicPolicy.showOwnerFavorites) {
    const { results } = await db.prepare("SELECT wallpaper_id FROM user_favorites WHERE user_id = ? " +
      "ORDER BY created_at DESC, wallpaper_id").bind("owner").all();
    ownerFavorites = results.map(({ wallpaper_id }) => wallpaper_id);
  }
  return {
    ratings: Object.fromEntries(scoreRows.results.map(({ wallpaper_id, score }) => [wallpaper_id, score])),
    blacklist: blocks.results.map(({ wallpaper_id, reason, created_at }) => ({ id: wallpaper_id, reason, createdAt: created_at })),
    revision: values.state_revision ?? 1,
    publicPolicy, ownerFavorites,
    meta: Object.fromEntries(metaRows.results.map((row) => [row.wallpaper_id, fromMeta(row)])),
    collections: lists.results.map(collectionFromRow),
    smartCollections: smart.results.map((row) => ({
      id: row.id, name: row.name, isPublic: Boolean(row.is_public), rules: parseJson(row.rules_json, {}),
    })),
    presets: presets.results.map((row) => ({
      id: row.id, name: row.name, isPublic: Boolean(row.is_public), config: parseJson(row.config_json, {}),
    })),
    shaders: shaders.results.map((row) => ({
      id: row.id, title: row.title, isPublic: Boolean(row.is_public), fragmentSource: row.fragment_source,
    })),
    shaderSettings: Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith("shader:") && validId(key.slice(7)))
      .map(([key, value]) => [key.slice(7), cleanShaderSettings(value)])),
    carouselDefault: mergeCarousel(values.carousel_default),
  };
}

export async function visibleCatalog(db, full = false, { requireUnblocked = false } = {}) {
  if (full) return catalog;
  const [settings, blocks] = await db.batch([
    db.prepare("SELECT value_json FROM site_settings WHERE key = 'public_policy'"),
    db.prepare("SELECT wallpaper_id FROM wallpaper_blacklist"),
  ]);
  const publicPolicy = cleanPublicPolicy(parseJson(settings.results[0]?.value_json, null));
  return requireUnblocked || publicPolicy.catalogBlacklistFilter ? filterCatalog(blocks.results) : catalog;
}

function filterCatalog(blocks) {
  const hidden = new Set(blocks.map((row) => row.wallpaper_id));
  return { ...catalog, entries: catalog.entries.filter(({ id }) => !hidden.has(id)) };
}

export function curationPayload(state, admin) {
  const blocked = new Set(state.blacklist.map(({ id }) => id));
  const settings = state.shaderSettings ?? {};
  const enabled = ({ id }) => settings[id]?.enabled !== false;
  const shaders = state.shaders.filter((shader) => admin || (shader.isPublic && !blocked.has(shader.id) && enabled(shader)));
  const candidates = [...entries, ...[...builtinShaders, ...shaders].map(shaderEntry)];
  const liveEntries = candidates.filter((entry) => !blocked.has(entry.id) && (!entry.media.shader || enabled(entry)));
  const idSet = new Set((admin ? candidates : liveEntries).map(({ id }) => id));
  const order = orderedIds(liveEntries.map(({ id }) => id), state.ratings);
  const meta = Object.fromEntries(Object.entries(state.meta).filter(([id]) => idSet.has(id)));
  const collections = state.collections.filter((collection) => admin || collection.isPublic).map((collection) =>
    admin ? collection : { ...collection, wallpaperIds: collection.wallpaperIds.filter((id) => idSet.has(id)) });
  const builtins = builtinSmartCollections.map((item) => ({
    id: item.id, name: item.name, builtin: true,
    wallpaperIds: item.top ? order.slice(0, item.top)
      : liveEntries.filter((entry) => matchesHue(entry.visual, item.huePreset)).map(({ id }) => id),
  }));
  const smartCollections = state.smartCollections
    .filter((item) => admin || (item.isPublic && !item.rules.minRating && !item.rules.onlyFavorites))
    .map(({ id, name, isPublic, rules }) => {
      const wallpaperIds = liveEntries.filter((entry) => matchesRules(entry, rules, { meta, ratings: state.ratings })).map((item) => item.id);
      return admin ? { id, name, isPublic, rules, wallpaperIds } : { id, name, wallpaperIds };
    });
  const carouselDefault = admin ? state.carouselDefault : {
    ...state.carouselDefault,
    fixedWallpaperId: idSet.has(state.carouselDefault.fixedWallpaperId) ? state.carouselDefault.fixedWallpaperId : "",
    customQueueIds: state.carouselDefault.customQueueIds.filter((id) => idSet.has(id)),
  };
  const { publicPolicy } = state;
  const ratingData = {};
  if (admin) ratingData.ratings = state.ratings;
  else if (publicPolicy.ratingVisibility === "exact") {
    ratingData.ratings = Object.fromEntries(Object.entries(state.ratings).filter(([id]) => idSet.has(id)));
  } else if (publicPolicy.ratingVisibility === "tier-only") {
    const gte3 = order.filter((id) => state.ratings[id] >= 3);
    ratingData.ratingTiers = { gte3, gte4: gte3.filter((id) => state.ratings[id] >= 4), eq5: gte3.filter((id) => state.ratings[id] === 5) };
  }
  return {
    revision: state.revision, publicPolicy, order, meta, collections,
    smartCollections: [...builtins, ...smartCollections],
    presets: state.presets.filter((preset) => admin || preset.isPublic), shaders, carouselDefault,
    shaderSettings: Object.fromEntries(Object.entries(settings).filter(([id]) => idSet.has(id))),
    ...ratingData,
    ...(admin && { admin: true, blacklist: state.blacklist }),
    ...(!admin && publicPolicy.showOwnerFavorites && { ownerFavorites: (state.ownerFavorites ?? []).filter((id) => idSet.has(id)) }),
  };
}

export async function publicOrder(db) {
  const [blocks, scores] = await Promise.all([db.prepare("SELECT wallpaper_id FROM wallpaper_blacklist").all(), readScores(db)]);
  return orderedIds(new Set(filterCatalog(blocks.results).entries.map(({ id }) => id)), scores);
}
