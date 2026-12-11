import assert from "node:assert/strict";
import test from "node:test";
import { CarouselScheduler, ratingWeight, resolvePool } from "../../dist/js/shared/scheduler.mjs";
import { RotationTimer } from "../../dist/js/shared/rotation-timer.mjs";
import { mergeCarousel } from "../../dist/js/shared/schema.mjs";
import { mediaPlan } from "../../dist/js/shared/media-plan.mjs";
import { pageWindow } from "../../dist/js/gallery/pagination.mjs";
import { createLocalStore, stateKey } from "../../dist/js/state/local-store.mjs";
import { GalleryStore } from "../../dist/js/state/store.mjs";
import { buildConfig, mergeLocal, readConfig } from "../../dist/js/state/config-transfer.mjs";
import { contrastRatio, safeAccent } from "../../dist/js/shared/visual-profile.mjs";

function fixture(ids = ["a", "b", "c", "d"]) {
  return {
    liveEntries: ids.map((id, n) => ({ id, themes: ["eyes"], media: { image: {} }, visual: { hue: 220 + n * 4 } })),
    ranking: new Map(ids.map((id, i) => [id, i])), favoriteIds: new Set(), collections: [], smartCollections: [], ratings: {},
  };
}

test("legacy favorites merge once and may subsequently be removed", () => {
  const oldKey = "wallpaper-archive:favorites";
  const map = new Map([[oldKey, JSON.stringify(["anime_blue/42", "eyes/42", "black/44"])]]);
  const storage = { getItem: (key) => map.get(key), setItem: (key, value) => map.set(key, value) };
  const local = createLocalStore(storage);
  assert.deepEqual(local.value.favorites, ["42", "44"]);
  local.update((draft) => { draft.favorites = ["44"]; });
  assert.equal(JSON.parse(map.get(stateKey)).schemaVersion, 2);
  assert.deepEqual(createLocalStore(storage).value.favorites, ["44"]);
  assert.equal(JSON.parse(map.get(oldKey)).length, 3);
});

test("shuffle bags are unique within a cycle and preload samples remain stable", () => {
  const scheduler = new CarouselScheduler({ random: () => .65 });
  scheduler.update(mergeCarousel({ sourceType: "all" }), fixture());
  let current;
  const first = [];
  for (let i = 0; i < 4; i += 1) {
    const peek = scheduler.peek(current);
    assert.ok(peek?.id);
    assert.equal(scheduler.peek(current), peek);
    current = scheduler.next(current);
    assert.equal(current, peek);
    first.push(current.id);
  }
  assert.equal(new Set(first).size, 4);
  assert.notEqual(scheduler.next(current).id, current.id);
  assert.ok(scheduler.previous());
});

test("deterministic date sequence, ranked weights, and empty pool fallback", () => {
  const config = mergeCarousel({ sourceType: "favorites", strategy: "deterministic" });
  const store = fixture();
  assert.equal(resolvePool(config, store).reason, "全库备选");
  assert.deepEqual(resolvePool(config, fixture([])).pool, []);
  const run = () => {
    const scheduler = new CarouselScheduler({ date: () => new Date(2026, 11, 11) });
    scheduler.update(config, store);
    let current;
    return Array.from({ length: 12 }, () => { current = scheduler.next(current); return current.id; });
  };
  assert.deepEqual(run(), run());
  assert.equal(ratingWeight("a", { a: 1 }, store.ranking, false), 6);
  assert.equal(ratingWeight("a", { a: 1 }, store.ranking, true), 1);
  assert.equal(ratingWeight("b", { b: 5 }, store.ranking, true), 8);
});

test("rotation ignores paused time and counts full video cycles", () => {
  const timer = new RotationTimer();
  timer.reset(mergeCarousel({ intervalValue: 10 }), "image", 0);
  timer.setRunning(true, 0);
  assert.equal(timer.tick(4000), false);
  timer.setRunning(false, 4000);
  assert.equal(timer.tick(60_000), false);
  assert.equal(timer.progress(), .4);
  timer.setRunning(true, 60_000);
  assert.equal(timer.tick(66_000), true);
  timer.reset(mergeCarousel({ trigger: "media", videoPlayCount: 2 }), "video", 66_000);
  assert.equal(timer.endVideo(), false);
  assert.equal(timer.endVideo(), true);
  timer.reset(mergeCarousel({ trigger: "media", imageDurationValue: 2 }), "image", 66_000);
  assert.equal(timer.tick(68_000), true);
});

test("smart quality prioritizes previews, fullscreen upgrades, and lite avoids video", () => {
  const original = { path: "full.mp4", kind: "wallpaper" };
  const preview = { path: "preview.mp4", kind: "preview-video" };
  const entry = { cover: "cover.webp", previewVideo: preview, media: { video: original, image: { path: "full.webp" } } };
  const options = { quality: "smart", mediaMode: "auto", assetUrl: ({ path }) => path };
  assert.deepEqual(mediaPlan(entry, options).map(({ kind }) => kind), ["preview-video", "original-image", "cover"]);
  assert.deepEqual(mediaPlan(entry, { ...options, fullscreen: true }).map(({ kind }) => kind),
    ["original-video", "preview-video", "original-image", "cover"]);
  assert.deepEqual(mediaPlan(entry, { ...options, lite: true }).map(({ kind }) => kind), ["original-image", "cover"]);
});

test("matrix size follows columns and clamps the final page", () => {
  assert.deepEqual(pageWindow(59, 4, 6, 4), { page: 2, pageCount: 3, size: 24, start: 48, end: 59 });
  assert.equal(pageWindow(59, 2, 4, 1).end, 16);
});

test("Folia v3 converts portable presets, safe shaders and smart rules only", () => {
  const imported = readConfig({
    format: "folia-wallpaper-enhanced-config", schemaVersion: 3, bindings: ["private"],
    presets: [{ id: "preset-a", name: "Warm", temperature: 23, lyricBandDim: 30 }],
    customShaders: [{ id: "shader:small", title: "Small", fragmentSource: "void main(){ gl_FragColor=vec4(1.0); }" }],
    smartCollections: [{ id: "smart-a", name: "Video", rules: { kinds: ["video", "we-scene"], tags: ["night"] } }],
  }).local;
  assert.equal(imported.localPresets[0].config.textBandDim, 30);
  assert.equal(imported.localShaders[0].id, "shader-small");
  assert.deepEqual(imported.localSmartCollections[0].rules.mediaTypes, ["video"]);
  assert.equal("bindings" in imported, false);
  const downloaded = buildConfig({ ...imported, token: "should not export", history: ["1"] });
  assert.equal("token" in downloaded.local || "history" in downloaded.local, false);
  assert.equal(mergeLocal(imported, imported).localShaders.length, 1);
});

test("theme accent meets contrast on dark backgrounds", () => {
  assert.ok(contrastRatio(safeAccent(["#143858"])) >= 4.5);
  assert.equal(safeAccent(["#444444"]), "#c9c4ff");
});


test("home carousel starts with the original MP4 and displays the complete frame by default", () => {
  const config = mergeCarousel();
  const original = { path: "wallpapers/42.mp4", kind: "wallpaper" };
  const preview = { path: "previews/42.mp4", kind: "preview-video" };
  const entry = { cover: "cover.webp", previewVideo: preview, media: { video: original } };
  const candidates = mediaPlan(entry, { quality: config.mediaQuality, mediaMode: config.mediaMode, assetUrl: ({ path }) => path });
  assert.deepEqual(candidates.map(({ kind }) => kind), ["original-video", "preview-video", "cover"]);
  assert.equal(config.visual.fit, "blur-fill");
});

test("a visitor hides a wallpaper in one browser without changing a second browser", async () => {
  const catalog = { mediaOrigin: "https://example.test/", collections: { eyes: "眼眸" }, entries: [
    { id: "42", collection: "eyes", cover: "cover.webp", assets: [{ kind: "image", path: "wallpapers/42.webp" }] },
  ] };
  const storage = () => {
    const contents = new Map();
    return { getItem: (key) => contents.get(key), setItem: (key, value) => contents.set(key, value) };
  };
  const browser = storage();
  const owner = new GalleryStore(catalog, browser);
  const visitor = new GalleryStore(catalog, storage());
  assert.equal(owner.isAdmin, false);
  assert.equal(owner.blockScope("42"), "local");
  await owner.setBlocked(["42"], true, owner.blockScope("42"));
  assert.equal(new GalleryStore(catalog, browser).liveEntries.some(({ id }) => id === "42"), false);
  assert.equal(visitor.liveEntries.some(({ id }) => id === "42"), true);
  assert.equal(owner.globalBlocked.size, 0);
  await owner.setBlocked(["42"], false, "local");
  assert.equal(owner.liveEntries.some(({ id }) => id === "42"), true);
});
