import { cleanCarousel, cleanGalleryPrefs, cleanId, cleanIds, cleanMeta, cleanPerWallpaperTuning, cleanPresetConfig,
  cleanRules, cleanText, isRecord, LIMIT, validId } from "../shared/schema.mjs";
import { validateShader } from "../shared/shader-source.mjs";

export const stateKey = "wallpaper-archive:state:v2";
const previousKey = "wallpaper-archive:state:v1";
const legacyKey = "wallpaper-archive:favorites";
const asRecord = (value) => isRecord(value) ? value : {};
const asArray = (value) => Array.isArray(value) ? value : [];

function list(items, limit, convert) {
  const entries = new Map();
  for (const item of asArray(items)) {
    if (!item || !validId(item.id) || item.id.startsWith("builtin-")) continue;
    const value = convert(item);
    if (value) entries.set(item.id, { id: item.id, ...value });
    if (entries.size >= limit) break;
  }
  return [...entries.values()];
}

function byId(value, convert) {
  return Object.fromEntries(Object.entries(asRecord(value)).filter(([id]) => validId(id)).slice(0, LIMIT.batch)
    .map(([id, data]) => [id, convert(data)]));
}

export function cleanLocalState(value) {
  const state = asRecord(value);
  const localMeta = byId(state.localMeta, cleanMeta);
  const migratedTuning = {};
  for (const [id, meta] of Object.entries(localMeta)) {
    if (meta.tuning) migratedTuning[id] = meta.tuning;
    delete meta.tuning;
  }
  return {
    schemaVersion: 2, updatedAt: Number.isFinite(state.updatedAt) ? state.updatedAt : 0,
    mergedToCloudAt: Number.isFinite(state.mergedToCloudAt) ? state.mergedToCloudAt : null,
    favorites: cleanIds(state.favorites, Infinity), localHidden: cleanIds(state.localHidden ?? state.localBlacklist, Infinity),
    localCollections: list(state.localCollections, LIMIT.collections, (item) => {
      const name = cleanText(item.name, 80);
      return name && { name, description: cleanText(item.description, 240), wallpaperIds: cleanIds(item.wallpaperIds) };
    }),
    localSmartCollections: list(state.localSmartCollections, LIMIT.smartCollections, (item) => {
      const name = cleanText(item.name, 80);
      return name && { name, rules: cleanRules(item.rules) };
    }),
    localMeta, localTuning: cleanPerWallpaperTuning({ ...migratedTuning, ...state.localPerWallpaper, ...state.localTuning }),
    localPresets: list(state.localPresets, LIMIT.presets, (item) => {
      const name = cleanText(item.name, 80);
      return name && { name, config: cleanPresetConfig(item.config) };
    }),
    localShaders: list(state.localShaders, LIMIT.shaders, (item) => {
      const title = cleanText(item.title, 80);
      return title && !validateShader(item.fragmentSource) && { title, fragmentSource: item.fragmentSource };
    }),
    carouselOverride: isRecord(state.carouselOverride) ? cleanCarousel(state.carouselOverride) : null,
    history: asArray(state.history).map(cleanId).filter(Boolean).slice(-200),
    galleryPrefs: cleanGalleryPrefs(state.galleryPrefs),
  };
}

export function createLocalStore(storage, events = globalThis.window) {
  let value;
  let persisted = false;
  let bytes = 0;
  const listeners = new Set();
  const read = (key) => {
    try { return JSON.parse(storage?.getItem(key) ?? "null"); }
    catch { return null; }
  };

  function load(next) {
    value = cleanLocalState(next);
    const serialized = JSON.stringify(value);
    bytes = new TextEncoder().encode(serialized).byteLength;
    return serialized;
  }

  function save(next) {
    const serialized = load(next);
    try {
      if (!storage || bytes > LIMIT.storage) throw new Error("storage unavailable");
      storage.setItem(stateKey, serialized);
      persisted = true;
    } catch {
      persisted = false;
    }
    return value;
  }

  const existing = read(stateKey);
  if (existing?.schemaVersion === 2) {
    load(existing);
    persisted = true;
  } else {
    const previous = read(previousKey);
    save({
      ...asRecord(previous),
      favorites: [
        ...asArray(previous?.favorites),
        ...asArray(read(legacyKey)).filter((key) => typeof key === "string").map((key) => key.split("/").at(-1)),
      ],
    });
  }

  function onStorage(event) {
    if ((event.key !== stateKey && event.key !== null) || (event.storageArea && event.storageArea !== storage)) return;
    const latest = read(stateKey);
    if (latest?.schemaVersion === 2 || latest === null) {
      load(latest);
      persisted = latest !== null;
      for (const listener of listeners) listener(value);
    }
  }
  return {
    get value() { return value; },
    get persisted() { return persisted; },
    get bytes() { return bytes; },
    subscribe(listener) {
      if (!listeners.size) events?.addEventListener("storage", onStorage);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) events?.removeEventListener("storage", onStorage);
      };
    },
    update(mutator) {
      const latest = persisted ? read(stateKey) : null;
      const draft = latest?.schemaVersion === 2 ? cleanLocalState(latest) : structuredClone(value);
      mutator(draft);
      return save({ ...draft, updatedAt: Date.now() });
    },
    replace(next) { return save({ ...next, updatedAt: Date.now() }); },
  };
}

export function browserStorage() {
  try { return window.localStorage; }
  catch { return undefined; }
}
