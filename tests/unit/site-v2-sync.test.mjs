import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { AuthClient } from "../../dist/js/state/auth.mjs";
import { createLocalStore, stateKey } from "../../dist/js/state/local-store.mjs";
import { GalleryStore } from "../../dist/js/state/store.mjs";

const owner = { authenticated: true, userId: "owner", role: "owner", provider: "wrangler-ticket", displayName: "站长",
  sessionExpiresAt: 2_000_000_000, capabilities: { cloudSyncPersonal: true, curateSite: true, managePolicy: true } };
const catalog = { mediaOrigin: "https://example.test/", collections: { eyes: "眼眸" }, entries: ["a", "b", "c"].map((id) => ({
  id, collection: "eyes", cover: "cover.webp", assets: [{ kind: "image", path: id + ".webp" }],
})) };

function memoryStorage(entries = []) {
  const contents = new Map(entries);
  return { getItem: (key) => contents.get(key) ?? null, setItem: (key, value) => contents.set(key, value) };
}

function backend({ me = {}, site = {}, session = owner, onRequest = () => {} } = {}) {
  const requests = [];
  const personal = { userId: "owner", favorites: [], hidden: [], ...me };
  const curation = { order: ["a", "b", "c"], ...site };
  const request = async (path, method = "GET", body, options) => {
    requests.push({ path, method, body, options });
    const custom = onRequest(path, method, body, options);
    if (custom !== undefined) return custom;
    if (path === "/api/auth/session") return { principal: session, providers: [] };
    if (path === "/api/auth/logout") { session = null; return null; }
    if (path === "/api/admin/state") return { ...curation, catalog, me: structuredClone(personal), principal: session };
    if (path === "/api/me/state") return structuredClone(personal);
    if (path === "/api/gallery-state") return { order: curation.order, carouselDefault: curation.carouselDefault };
    if (path === "/api/catalog") return { ...catalog, entries: catalog.entries.filter(({ id }) => curation.order.includes(id)) };
    if (path === "/api/me/preferences") {
      const key = { carousel_config: "carouselConfig", gallery_prefs: "galleryPrefs", per_wallpaper_tuning: "perWallpaperTuning" }[body.key];
      personal[key] = structuredClone(body.value);
      return body;
    }
    if (path === "/api/admin/carousel-default") { curation.carouselDefault = body; return { carouselDefault: body }; }
    throw new Error("Unexpected request " + method + " " + path);
  };
  return { request, requests, personal };
}

test("v0 and v1 local state migrate once to v2 with all existing data intact", () => {
  const legacy = JSON.stringify(["eyes/1", "black/2", "2"]);
  const stateV1 = {
    schemaVersion: 1, updatedAt: 123, favorites: ["3", "1"], localBlacklist: ["4"],
    localCollections: [{ id: "local-list", name: "旧合集", description: "旧简介", wallpaperIds: ["3"] }],
    localSmartCollections: [{ id: "local-smart", name: "旧规则", rules: { onlyFavorites: true } }],
    localMeta: { 3: { title: "旧标题", customTags: ["蓝色"] } }, localPerWallpaper: { 3: { focusX: 77 } },
    localPresets: [{ id: "local-preset", name: "旧预设", config: { dim: 40 } }],
    localShaders: [{ id: "local-shader", title: "旧着色器", fragmentSource: "void main(){ gl_FragColor=vec4(1.0); }" }],
    carouselOverride: { mode: "fixed", fixedWallpaperId: "3" }, galleryPrefs: { rowsPerPage: 8 }, history: ["1", "3", "1"],
  };
  const v1Key = "wallpaper-archive:state:v1";
  const v0Key = "wallpaper-archive:favorites";
  const storage = memoryStorage([[v1Key, JSON.stringify(stateV1)], [v0Key, legacy]]);
  const local = createLocalStore(storage);
  assert.equal(local.value.schemaVersion, 2);
  assert.equal(local.value.updatedAt, 123);
  assert.equal(local.value.mergedToCloudAt, null);
  assert.deepEqual(local.value.favorites, ["3", "1", "2"]);
  assert.deepEqual(local.value.localHidden, ["4"]);
  assert.deepEqual(local.value.localTuning, { 3: { focusX: 77 } });
  for (const key of ["localCollections", "localMeta", "localPresets", "localShaders", "carouselOverride", "history"]) {
    assert.deepEqual(local.value[key], stateV1[key]);
  }
  assert.equal(local.value.localSmartCollections[0].rules.onlyFavorites, true);
  assert.equal(local.value.galleryPrefs.rowsPerPage, 8);
  assert.equal(local.value.galleryPrefs.curationMode, true);
  assert.equal(local.value.galleryPrefs.reorderOnRate, false);
  assert.equal(storage.getItem(v0Key), legacy);
  assert.equal(storage.getItem(v1Key), JSON.stringify(stateV1));
  local.update((draft) => { draft.favorites = []; });
  assert.deepEqual(createLocalStore(storage).value.favorites, []);
});

test("storage events refresh other tabs and edits begin with the latest saved state", () => {
  const storage = memoryStorage();
  const events = new EventTarget();
  const first = createLocalStore(storage, events);
  const second = createLocalStore(storage, events);
  const received = [];
  const unsubscribe = first.subscribe((value) => received.push(value));
  first.update((draft) => { draft.favorites.push("a"); });
  second.update((draft) => { draft.localHidden.push("b"); });
  assert.deepEqual(second.value.favorites, ["a"]);
  const saved = storage.getItem(stateKey);
  const changed = (key, storageArea) => events.dispatchEvent(Object.assign(new Event("storage"), { key, storageArea }));
  changed(stateKey, memoryStorage());
  changed("wallpaper-archive:state:v1", storage);
  assert.equal(received.length, 0);
  changed(stateKey, storage);
  assert.equal(received.length, 1);
  assert.deepEqual(first.value.localHidden, ["b"]);
  assert.equal(storage.getItem(stateKey), saved);
  unsubscribe();
  changed(stateKey, storage);
  assert.equal(received.length, 1);
});

test("AuthClient exposes independent capability flags and clears principal on logout", async () => {
  const calls = [];
  const personalOnly = { ...owner, role: "user", userId: "other", capabilities: { cloudSyncPersonal: true } };
  const auth = new AuthClient(async (...args) => {
    calls.push(args);
    return args[0] === "/api/auth/session" ? { principal: personalOnly, providers: ["passkey"] } : null;
  });
  assert.equal(auth.principal.role, "guest");
  await auth.refresh();
  assert.deepEqual(auth.providers, ["passkey"]);
  assert.equal(auth.canSyncCloud, true);
  assert.equal(auth.canCurateSite, false);
  assert.equal(auth.canManagePolicy, false);
  await auth.logout();
  assert.equal(auth.canSyncCloud, false);
  assert.equal(auth.principal.role, "guest");
  assert.deepEqual(calls, [["/api/auth/session"], ["/api/auth/logout", "POST", {}]]);
});

test("a stale session refresh cannot restore cloud access after logout", async () => {
  const response = Promise.withResolvers();
  const auth = new AuthClient((path) => path === "/api/auth/session" ? response.promise : null);
  const refresh = auth.refresh();
  await auth.logout();
  response.resolve({ principal: owner, providers: [] });
  await refresh;
  assert.equal(auth.principal.role, "guest");
  assert.equal(auth.canSyncCloud, false);
});

test("cloud favorites are optimistic, serialize writes and roll back only the failed changes", async () => {
  const first = Promise.withResolvers();
  let attempts = 0;
  const service = backend({ me: { favorites: ["c"] }, onRequest(path, method, body) {
    if (path !== "/api/me/favorites") return;
    return ++attempts === 1 ? first.promise : { favorites: ["c", body.id] };
  } });
  const storage = memoryStorage();
  createLocalStore(storage).update((draft) => { draft.favorites = ["b"]; });
  const store = new GalleryStore(catalog, storage, service);
  const errors = [];
  store.subscribe((reason, detail) => { if (reason === "error") errors.push(detail); });
  await store.start();
  assert.deepEqual([...store.favoriteIds], ["c"]);
  assert.equal(store.toggleFavorite("a"), true);
  assert.equal(store.toggleFavorite("b"), true);
  assert.deepEqual([...store.favoriteIds], ["c", "a", "b"]);
  await setImmediate();
  assert.equal(attempts, 1);
  first.reject(Object.assign(new Error("写入失败"), { status: 503 }));
  await setImmediate();
  assert.equal(attempts, 2);
  assert.deepEqual([...store.favoriteIds], ["c", "b"]);
  assert.deepEqual(errors, ["写入失败"]);
  assert.deepEqual(store.local.favorites, ["b"]);
  assert.deepEqual(service.requests.filter(({ path }) => path === "/api/me/favorites").map(({ body }) => body), [
    { id: "a", favorite: true }, { id: "b", favorite: true },
  ]);
});

test("a 401 drops pending personal writes and reloads the catalog without admin credentials", async () => {
  const guestCatalog = Promise.withResolvers();
  const service = backend({ me: { favorites: ["c"] }, site: { order: ["a", "c"], ratings: { a: 5 }, blacklist: [{ id: "b" }] },
    onRequest(path) {
      if (path === "/api/me/favorites") throw Object.assign(new Error("expired"), { status: 401 });
      if (path === "/api/catalog") return guestCatalog.promise;
    } });
  const storage = memoryStorage();
  createLocalStore(storage).update((draft) => { draft.favorites = ["a"]; });
  const store = new GalleryStore(catalog, storage, service);
  const errors = [];
  store.subscribe((reason, detail) => { if (reason === "error") errors.push(detail); });
  await store.start();
  assert.ok(store.byId.has("b"));
  store.setCarousel({ intervalValue: 60 });
  store.toggleFavorite("a");
  store.toggleFavorite("b");
  const hidden = store.setBlocked(["c"], true, "local");
  const rejected = assert.rejects(hidden, { status: 401 });
  await setImmediate();
  assert.equal(store.isAdmin, false);
  assert.equal(store.auth.principal.role, "guest");
  assert.deepEqual([...store.favoriteIds], ["a"]);
  assert.ok(!store.byId.has("b"));
  assert.deepEqual(store.ratings, {});
  assert.equal(store.carouselConfig.intervalValue, 30);
  assert.match(errors[0], /wallpaper-admin\.cmd/);
  guestCatalog.resolve({ ...catalog, entries: catalog.entries.filter(({ id }) => id !== "b") });
  await rejected;
  assert.ok(store.byId.has("a"));
  assert.ok(!store.byId.has("b"));
  assert.equal(store.localBlocked.size, 0);
  const writes = service.requests.filter(({ method }) => method !== "GET");
  assert.deepEqual(writes.map(({ path }) => path), ["/api/me/favorites"]);
  assert.equal(service.requests.find(({ path }) => path === "/api/catalog").options.credentials, "omit");
});

test("owner carousel and gallery preferences debounce independently of site publishing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const service = backend({ me: { carouselConfig: { intervalValue: 31 } }, site: { carouselDefault: { intervalValue: 11 } } });
  const storage = memoryStorage();
  createLocalStore(storage).update((draft) => { draft.carouselOverride = { intervalValue: 98 }; draft.galleryPrefs.rowsPerPage = 10; });
  const store = new GalleryStore(catalog, storage, service);
  await store.start();
  assert.equal(store.carouselConfig.intervalValue, 31);
  assert.equal(store.siteCarouselDefault.intervalValue, 11);
  assert.equal(store.galleryPrefs.rowsPerPage, 6);
  store.setCarousel({ intervalValue: 35 });
  t.mock.timers.tick(500);
  store.setCarousel({ intervalValue: 36, visual: { speed: 2, dim: 7 } });
  store.setGalleryPrefs({ rowsPerPage: 8, curationMode: false });
  t.mock.timers.tick(599);
  await setImmediate();
  const preferences = () => service.requests.filter(({ path }) => path === "/api/me/preferences");
  assert.equal(preferences().length, 0);
  assert.equal(store.carouselConfig.intervalValue, 36);
  assert.equal(store.galleryPrefs.rowsPerPage, 8);
  t.mock.timers.tick(1);
  await setImmediate();
  const saved = preferences();
  assert.equal(saved.length, 2);
  assert.deepEqual(saved[0].body, { key: "carousel_config", value: { intervalValue: 36, visual: { dim: 7 } } });
  assert.equal(saved[1].body.value.curationMode, false);
  assert.ok(saved.every(({ options }) => options.keepalive));
  assert.equal(store.siteCarouselDefault.intervalValue, 11);
  assert.equal(store.unpublishedCarouselDiffCount(), 2);
  assert.equal(store.local.carouselOverride.intervalValue, 98);
  assert.equal(store.local.galleryPrefs.rowsPerPage, 10);
  const secondBrowser = new GalleryStore(catalog, memoryStorage(), service);
  await secondBrowser.start();
  assert.equal(secondBrowser.carouselConfig.intervalValue, 36);
  assert.equal(secondBrowser.galleryPrefs.rowsPerPage, 8);

  store.setCarousel({ clockFormat: "12h" });
  const marker = service.requests.length;
  await store.publishCarouselDefault();
  assert.deepEqual(service.requests.slice(marker).map(({ path }) => path), ["/api/me/preferences", "/api/admin/carousel-default"]);
  assert.equal(store.unpublishedCarouselDiffCount(), 0);
  assert.equal(store.siteCarouselDefault.clockFormat, "12h");
  store.resetCarousel();
  await store.flushPreferences();
  assert.equal(service.personal.carouselConfig, null);
  assert.equal(store.carouselConfig.intervalValue, 36);
});

test("owner personal hidden writes use /me while V1 site blacklist actions stay under /admin", async () => {
  const service = backend({ onRequest(path, method, body) {
    if (path === "/api/me/hidden") return { hidden: [body.id] };
    if (path === "/api/me/hidden/batch") return { hidden: [] };
    if (path === "/api/admin/blacklist") return { blacklist: [{ id: body.id }] };
  } });
  const store = new GalleryStore(catalog, memoryStorage(), service);
  await store.start();
  assert.equal(store.blockScope("b"), "site");
  const hidden = store.setBlocked(["a"], true, "local");
  assert.ok(store.localBlocked.has("a"));
  await hidden;
  await store.setBlocked(["a", "c"], false, "local");
  assert.equal(store.localBlocked.size, 0);
  await store.setBlocked(["b"], true, "site");
  assert.ok(store.globalBlocked.has("b"));
  assert.deepEqual(store.local.localHidden, []);
  assert.deepEqual(service.requests.filter(({ method }) => method !== "GET").map(({ path }) => path), [
    "/api/me/hidden", "/api/me/hidden/batch", "/api/admin/blacklist",
  ]);
});

test("local merge clears only the selected, successfully sent entries and preserves concurrent edits", async () => {
  const response = Promise.withResolvers();
  let attempts = 0;
  const service = backend({ onRequest(path) {
    if (path !== "/api/me/sync-local") return;
    if (++attempts === 1) throw Object.assign(new Error("冲突"), { status: 409 });
    return response.promise;
  } });
  const storage = memoryStorage();
  const local = createLocalStore(storage);
  local.update((draft) => {
    draft.favorites = ["a"];
    draft.localHidden = ["b"];
    draft.localCollections.push({ id: "list", name: "本机合集", wallpaperIds: ["a"] });
  });
  const store = new GalleryStore(catalog, storage, service);
  await store.start();
  assert.deepEqual(store.pendingLocalMergeSummary(), { favorites: 1, hidden: 1, collections: 1, smartCollections: 0, presets: 0, shaders: 0 });
  const options = { categories: ["favorites", "collections"] };
  await assert.rejects(store.mergeLocalToCloud(options), { status: 409 });
  assert.deepEqual(store.local.favorites, ["a"]);
  const merge = store.mergeLocalToCloud(options);
  await setImmediate();
  local.update((draft) => { draft.favorites.push("c"); draft.localCollections[0].name = "另一标签页的新名称"; });
  response.resolve({ merged: { favorites: 1, collections: 1 }, meState: { ...service.personal, favorites: ["a"] } });
  await merge;
  assert.deepEqual(store.local.favorites, ["c"]);
  assert.deepEqual(store.local.localHidden, ["b"]);
  assert.equal(store.local.localCollections[0].name, "另一标签页的新名称");
  assert.ok(store.local.mergedToCloudAt > 0);
  assert.deepEqual([...store.favoriteIds], ["a"]);
});

test("a large local category sends one bounded transaction and keeps the rest for another merge", async () => {
  const wallpaperIds = Array.from({ length: 500 }, (_, index) => "wallpaper-" + String(index).padStart(68, "0"));
  const collections = Array.from({ length: 5 }, (_, index) => ({ id: "local-" + index, name: "合集 " + index, wallpaperIds }));
  const storage = memoryStorage();
  createLocalStore(storage).update((draft) => { draft.localCollections = collections; });
  const service = backend({ onRequest(path, method, body) {
    if (path !== "/api/me/sync-local") return;
    assert.ok(new TextEncoder().encode(JSON.stringify(body)).length <= 128 * 1024);
    return { merged: { collections: body.collections.length }, meState: { userId: "owner" } };
  } });
  const store = new GalleryStore(catalog, storage, service);
  await store.start();
  const result = await store.mergeLocalToCloud({ categories: ["collections"] });
  assert.ok(result.merged.collections < collections.length);
  assert.equal(store.pendingLocalMergeSummary().collections, collections.length - result.merged.collections);
});
