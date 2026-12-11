import assert from "node:assert/strict";
import test from "node:test";
import { createPlaybackLifecycle } from "../../dist/js/carousel/playback-lifecycle.mjs";
import { buildRoute, createRouter, guardRoute, parseRoute } from "../../dist/js/router.mjs";
import { mediaPlan } from "../../dist/js/shared/media-plan.mjs";
import { RotationTimer } from "../../dist/js/shared/rotation-timer.mjs";
import { CarouselScheduler } from "../../dist/js/shared/scheduler.mjs";
import { mergeCarousel } from "../../dist/js/shared/schema.mjs";
import { createWakeLock } from "../../dist/js/views/stage-cinema.mjs";

const guest = { capabilities: { curateSite: false, cloudSyncPersonal: true } };
const owner = { capabilities: { curateSite: true } };

function browserAt(hash = "") {
  const browser = new EventTarget();
  browser.location = { hash, search: "" };
  const writes = [];
  for (const operation of ["pushState", "replaceState"]) {
    browser.history ??= {};
    browser.history[operation] = (_state, _title, next) => {
      writes.push([operation, next]);
      browser.location.hash = next;
    };
  }
  return { browser, writes };
}

test("the four routes round-trip their supported query fields", () => {
  const library = { view: "library", query: {} };
  for (const path of ["/", "", "#wallpapers", "#/anything?q=ignored"]) {
    assert.deepEqual(parseRoute(path), library);
  }
  assert.deepEqual(parseRoute("https://example.test/?cinema=1"), { view: "stage", query: { cinema: "1" } });
  assert.deepEqual(parseRoute("#top?id=42"), { view: "stage", query: { id: "42" } });
  assert.deepEqual(parseRoute("#/stage"), { view: "stage", query: {} });
  assert.deepEqual(parseRoute("#/?q=night"), { view: "library", query: { q: "night" } });
  const examples = {
    stage: { id: "42", list: "blue-local", cinema: "1" },
    library: { theme: "anime_blue", media: "video", sort: "hue", list: "blue-local",
      hue: "blue", stars: "0", q: "夜空 & a+b", pagination: "load-more", rows: "8", page: "12" },
    collections: { tab: "hidden" },
    studio: { tab: "triage" },
  };
  for (const [view, query] of Object.entries(examples)) {
    const href = buildRoute(view, query);
    assert.deepEqual(parseRoute("https://example.test/" + href), { view, query });
    assert.equal(buildRoute(view, parseRoute(href).query), href);
  }
  assert.deepEqual(parseRoute("#/library?theme=unknown&cinema=1&stars=9&page=-2&id=42&q=%2B"), {
    view: "library", query: { q: "+" },
  });
  assert.equal(buildRoute("collections", { tab: "triage" }), "#/collections");
  assert.equal(buildRoute("anything", { q: "night", id: "42" }), "#/library?q=night");
});

test("the initial homepage replaces the empty hash with the library route", () => {
  const { browser, writes } = browserAt();
  const seen = [];
  const router = createRouter({ browser, getPrincipal: () => guest, onRoute: (route) => seen.push(route) });
  router.start();
  router.sync();
  assert.deepEqual(writes, [["replaceState", "#/library"]]);
  assert.deepEqual(seen, [{ view: "library", query: {} }]);
});

test("legacy anchors replace history and query changes are applied on back and forward", () => {
  const { browser, writes } = browserAt("#wallpapers?q=%E6%98%9F");
  const seen = [];
  const router = createRouter({ browser, getPrincipal: () => guest, onRoute: (route) => seen.push(route) });
  router.start();
  assert.deepEqual(writes, [["replaceState", "#/library?q=%E6%98%9F"]]);
  router.updateQuery({ page: 2 });
  router.updateQuery({ q: "新词", page: null }, { replace: true });
  assert.deepEqual(writes.slice(1).map(([operation]) => operation), ["pushState", "replaceState"]);
  browser.location.hash = "#top";
  browser.dispatchEvent(new Event("hashchange"));
  assert.deepEqual(writes.at(-1), ["replaceState", "#/stage"]);
  browser.location.hash = "#/library?q=%E6%98%9F";
  browser.dispatchEvent(new Event("popstate"));
  browser.dispatchEvent(new Event("hashchange"));
  assert.equal(seen.length, 5);
  assert.deepEqual(seen.at(-1), { view: "library", query: { q: "星" } });
});

test("the studio waits for the session and denies only principals without curation capability", () => {
  const direct = parseRoute("#/studio?tab=policy");
  assert.deepEqual(guardRoute(direct, owner), { route: direct, denied: false });
  assert.deepEqual(guardRoute(direct, guest), { route: parseRoute("#/library"), denied: true });
  const { browser, writes } = browserAt("#/studio?tab=policy");
  let principal;
  let denied = 0;
  const seen = [];
  const router = createRouter({ browser, getPrincipal: () => principal,
    onRoute: (route) => seen.push(route), onDenied: () => { denied += 1; } });
  router.start();
  assert.deepEqual(seen, [null]);
  assert.equal(writes.length, 0);
  principal = owner;
  router.sync();
  assert.deepEqual(seen.at(-1), direct);
  principal = guest;
  router.sync();
  router.sync();
  assert.equal(denied, 1);
  assert.deepEqual(seen.at(-1), parseRoute("#/library"));
  assert.deepEqual(writes, [["replaceState", "#/library"]]);
});

const media = {
  cover: "cover.webp",
  previewVideo: { kind: "preview-video", path: "preview.mp4" },
  media: { video: { kind: "wallpaper", path: "original.mp4" }, image: { kind: "image", path: "original.webp" } },
};
const kinds = (opts) => mediaPlan(media, opts).map(({ kind }) => kind);

test("HD is the default and selects the four ordered fallbacks", () => {
  assert.equal(mergeCarousel().mediaQuality, "hd");
  assert.deepEqual(kinds(), ["original-video", "preview-video", "original-image", "cover"]);
  assert.deepEqual(mediaPlan(media).map(({ url }) => url), ["original.mp4", "preview.mp4", "original.webp", "cover.webp"]);
  assert.deepEqual(kinds({ quality: "smart" }), ["preview-video", "original-image", "cover"]);
  assert.deepEqual(kinds({ quality: "smart", fullscreen: true }), kinds());
  assert.deepEqual(kinds({ mediaMode: "image-only" }), ["original-image", "cover"]);
  const previewOnly = { ...media, media: { ...media.media, video: media.previewVideo } };
  assert.deepEqual(mediaPlan(previewOnly).map(({ kind }) => kind), ["preview-video", "original-image", "cover"]);
});

test("Save-Data, 2g and explicit lite keep fullscreen on still images", () => {
  for (const connection of [{ saveData: true, effectiveType: "4g" }, { effectiveType: "2g" }, { effectiveType: "slow-2g" }]) {
    assert.deepEqual(kinds({ connection, fullscreen: true }), ["original-image", "cover"]);
  }
  assert.deepEqual(kinds({ quality: "lite", fullscreen: true }), ["original-image", "cover"]);
  assert.deepEqual(mediaPlan({ ...media, media: { video: media.media.video } },
    { connection: { saveData: true } }).map(({ kind }) => kind), ["cover"]);
});

test("leaving the stage pauses video, frames and countdown and releases pending media", () => {
  let now = 0;
  let activeTick;
  const timer = new RotationTimer();
  timer.reset(mergeCarousel({ intervalValue: 10 }), "video", now);
  const calls = [];
  const renderer = {
    setPaused(paused) { calls.push(paused ? "stop video and frames" : "resume video and frames"); },
    releasePreload() { calls.push("release preload"); },
    cancelPending() { calls.push("cancel pending"); },
  };
  const playback = createPlaybackLifecycle({
    timer, renderer, tick: () => timer.tick(now), now: () => now,
    setTicker: (tick) => { activeTick = tick; return 0; },
    clearTicker: () => { activeTick = null; },
  });
  const { browser } = browserAt("#/stage");
  const router = createRouter({ browser, getPrincipal: () => guest, onRoute(route) {
    playback.setActive(route.view === "stage");
    if (route.view === "stage") playback.sync(false, true);
  } });
  router.start();
  now = 3200;
  router.navigate("library");
  assert.deepEqual(calls, ["resume video and frames", "stop video and frames", "release preload", "cancel pending"]);
  assert.equal(activeTick, null);
  assert.equal(timer.progress(), .32);
  now = 42_000;
  router.navigate("stage");
  assert.equal(calls.at(-1), "resume video and frames");
  assert.equal(timer.progress(), .32);
  now += 6799;
  assert.equal(activeTick(), false);
  now += 1;
  assert.equal(activeTick(), true);
  playback.sync(true, true);
  assert.equal(activeTick, null);
});

test("the filmstrip forecasts the items the scheduler will actually play", () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ id: "wall-" + i, media: { image: {} } }));
  const store = { liveEntries: entries, ranking: new Map(), ratings: {}, favoriteIds: new Set() };
  const scheduler = new CarouselScheduler({ random: () => .37 });
  scheduler.update(mergeCarousel({ sourceType: "all" }), store);
  let current = scheduler.next();
  const planned = scheduler.upcoming(current, 9);
  assert.equal(new Set([current, ...planned]).size, 10);
  for (const entry of planned) {
    assert.equal(scheduler.peek(current), entry);
    current = scheduler.next(current);
    assert.equal(current, entry);
  }
});

test("a wake lock completing after exit is released and a new cinema can reacquire it", async () => {
  const resolvers = [];
  const api = { request: (type) => {
    assert.equal(type, "screen");
    return new Promise((resolve) => resolvers.push(resolve));
  } };
  const released = [];
  function lock(id) {
    return Object.assign(new EventTarget(), { async release() { released.push(id); } });
  }
  const wake = createWakeLock(api);
  wake.setActive(true);
  wake.setActive(false);
  wake.setActive(true);
  resolvers[0](lock("stale"));
  await Promise.resolve();
  assert.deepEqual(released, ["stale"]);
  assert.equal(resolvers.length, 2);
  resolvers[1](lock("current"));
  await Promise.resolve();
  wake.setActive(false);
  assert.deepEqual(released, ["stale", "current"]);
});
