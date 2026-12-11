import { featuredId } from "../../gallery-order.mjs";
import { CarouselScheduler, matchesMedia } from "../shared/scheduler.mjs";
import { RotationTimer } from "../shared/rotation-timer.mjs";
import { isVideoCandidate, savesData } from "../shared/media-plan.mjs";
import { builtinPresets } from "../shared/visual-profile.mjs";
import { createPlaybackLifecycle } from "./playback-lifecycle.mjs";
import { StageRenderer } from "./stage-renderer.mjs";

const qualityLabels = { "original-video": "原片 MP4", "preview-video": "预览 MP4", "original-image": "静态原图",
  cover: "静态封面", shader: "GLSL 着色器" };

function sceneConfig(config, store) {
  if (!config.scenes.enabled) return config;
  const { dayStart, nightStart, dayPreset, nightPreset, daySource, nightSource } = config.scenes;
  const hour = new Date().getHours();
  const day = dayStart <= nightStart ? hour >= dayStart && hour < nightStart : hour >= dayStart || hour < nightStart;
  const presets = [...builtinPresets, ...store.server.presets, ...store.local.localPresets];
  const preset = presets.find(({ id }) => id === (day ? dayPreset : nightPreset));
  const source = day ? daySource : nightSource;
  const smart = store.smartCollections.some(({ id }) => id === source);
  const manual = store.collections.some(({ id }) => id === source);
  const rule = smart ? { sourceType: "smart-collection", sourceId: source }
    : manual ? { sourceType: "collection", sourceId: source }
      : source === "favorites" || source === "all" ? { sourceType: source }
        : { sourceType: "featured-top", sourceId: "30" };
  return { ...config, ...rule, visual: { ...config.visual, ...preset?.config } };
}

function routeConfig(store, query) {
  const config = sceneConfig(store.carouselConfig, store);
  const lists = [...store.collections, ...store.smartCollections];
  const list = lists.find(({ id }) => id === query.list);
  const entry = query.id && store.liveEntries.find(({ id }) => id === query.id);
  if (query.list === "favorites" || list) {
    return { ...config, mode: "rotate", sourceType: query.list === "favorites" ? "favorites" : list.smart ? "smart-collection" : "collection",
      sourceId: query.list, mediaMode: "mixed-shader" };
  }
  if (!entry) return config;
  return { ...config, mediaMode: matchesMedia(entry, config.mediaMode) ? config.mediaMode : "mixed-shader",
    ...(config.mode !== "rotate" && { mode: "fixed", fixedWallpaperId: entry.id }) };
}

export function mountCarousel(store, { hero, change, update, notice, overlayOpen, selectRoute }) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const scheduler = new CarouselScheduler({ history: store.local.history });
  const timer = new RotationTimer();
  let config = store.carouselConfig;
  let query = {};
  let queryChanged = false;
  let started = false;
  let current;
  let requested;
  let interrupted;
  let kind = "";
  let reason = "精选";
  let generation = 0;
  let failures = 0;
  let lockedId = "";
  let userPaused = false;
  let hovering = false;
  let cinema = false;
  let sceneTick;
  let selectionKey;
  let mediaKey;
  let timingKey;
  let bufferKey;

  const reduced = () => config.smart.motionEffects === "auto" && (motion.matches || savesData(navigator.connection));
  const rotating = () => config.mode === "rotate" && !lockedId && config.trigger !== "manual";
  const paused = () => userPaused || (document.hidden && config.pauseWhenHidden)
    || overlayOpen() || (hovering && config.pauseOnHover);
  const renderer = new StageRenderer(hero, {
    update, preloaded: () => change("preload"),
    ready(entry, loadedKind) {
      if (!playback.active) return;
      const sameWallpaper = current?.id === entry.id;
      const changedMediaType = isVideoCandidate(kind) !== isVideoCandidate(loadedKind);
      current = store.byId.get(entry.id) ?? entry;
      requested = null;
      kind = loadedKind;
      failures = 0;
      if (!sameWallpaper || (changedMediaType && config.trigger === "media")) resetTimer();
      scheduler.record(entry.id);
      const { history } = scheduler;
      if (store.local.history.at(-1) !== history.at(-1) || store.local.history.length !== history.length) {
        store.localEdit((draft) => { draft.history = history; }, "history");
      }
      refreshPlayback();
    },
    failed(entry, resumeAt) {
      if (playback.active) load(entry, reason, resumeAt);
      else interrupted = { entry, why: reason, resumeAt };
    },
    ended(element) {
      if (renderer.front?.element !== element || element.loop || renderer.paused || !playback.active) return;
      if (timer.endVideo()) advance();
      else {
        element.currentTime = 0;
        renderer.syncPlayback();
      }
    },
  });
  const playback = createPlaybackLifecycle({ timer, renderer, tick });

  function rendererOptions(entry) {
    return { config, tuning: store.tuning(entry.id), quality: config.mediaQuality, mediaMode: config.mediaMode,
      fullscreen: cinema, reduced: reduced(), connection: navigator.connection, rotate: rotating(),
      assetUrl: (asset) => store.assetUrl(asset) };
  }

  function resetTimer() {
    timer.reset(config, isVideoCandidate(kind) ? "video" : "image", performance.now());
  }

  function refreshPlayback() {
    playback.sync(paused(), rotating() && Boolean(current) && !requested);
    if (playback.active && !renderer.paused && !requested && renderer.front?.element?.ended) {
      renderer.front.element.currentTime = 0;
      renderer.syncPlayback();
    }
    change();
  }

  function load(entry, why = scheduler.reason, resumeAt = 0) {
    if (!playback.active) return;
    const version = ++generation;
    interrupted = null;
    if (!entry) {
      current = null;
      requested = null;
      kind = "";
      reason = config.mode === "off" ? "静态封面" : "暂无可用壁纸";
      renderer.clear();
      refreshPlayback();
      return;
    }
    requested = { entry, why, resumeAt };
    reason = why;
    refreshPlayback();
    void renderer.show(entry, rendererOptions(entry), resumeAt).then((loaded) => {
      if (loaded || version !== generation || !playback.active) return;
      requested = null;
      failures += 1;
      if (rotating() && failures <= 3 && scheduler.pool.some(({ id }) => id !== entry.id)) {
        const next = scheduler.next(entry);
        load(next);
      } else if (!current || current.id === entry.id) {
        load(null);
      } else {
        refreshPlayback();
      }
    });
  }

  function advance() {
    if (!playback.active || config.mode === "off" || lockedId) return;
    const entry = scheduler.next(requested?.entry ?? current);
    if (!entry) { load(null); return; }
    if (entry.id === current?.id && renderer.front && !requested) {
      resetTimer();
      if (renderer.front.element?.ended) {
        renderer.front.element.currentTime = 0;
        renderer.syncPlayback();
      }
      change();
      return;
    }
    selectManual(entry);
  }

  function previous() {
    if (!playback.active || lockedId) return;
    const entry = scheduler.previous();
    if (!entry) return;
    selectManual(entry, "播放历史");
  }

  function selectManual(entry, why) {
    if (config.mode !== "fixed") load(entry, why);
    else if (query.id) selectRoute(entry.id);
    else store.setCarousel({ fixedWallpaperId: entry.id });
  }

  function progress() {
    const video = renderer.front?.element;
    const fraction = video?.tagName === "VIDEO" && Number.isFinite(video.duration) && video.duration > 0
      ? video.currentTime / video.duration : 0;
    return { value: timer.progress(fraction), fraction };
  }

  function tick() {
    if (!playback.active || !timer.running) return;
    if (timer.tick(performance.now())) { advance(); return; }
    const { fraction } = progress();
    const prepareNext = Number.isFinite(timer.total) ? timer.total - timer.elapsed <= 4000
      : config.trigger === "media" && timer.completed + 1 === config.videoPlayCount && fraction >= .5;
    if (config.preloadNext && prepareNext) {
      const next = scheduler.peek(current);
      if (next?.id !== current?.id) renderer.preload(next);
    }
    change("progress");
  }

  function reconcile() {
    if (!playback.active || !started) return;
    config = routeConfig(store, query);
    scheduler.update(config, store, { confineHistory: Boolean(query.list) });
    if (lockedId && (!scheduler.allowed.has(lockedId) || config.mode === "off")) {
      lockedId = "";
      if (config.mode !== "off") notice.show("已解锁移出轮播池的壁纸");
    }
    const selection = JSON.stringify([config.mode, config.fixedWallpaperId, config.sourceType, config.sourceId]);
    const effectiveQuality = config.mediaQuality === "lite" || savesData(navigator.connection) ? "lite"
      : cinema ? "hd" : config.mediaQuality;
    const quality = JSON.stringify([effectiveQuality, config.mediaMode]);
    const timing = JSON.stringify([config.trigger, config.intervalValue, config.intervalUnit, config.imageDurationValue,
      config.imageDurationUnit, config.videoPlayCount, lockedId, config.mode]);
    const pool = JSON.stringify([scheduler.poolKey, selection, quality, timing, config.preloadNext]);
    const choose = selectionKey !== selection;
    const newQuality = mediaKey !== quality;
    if (timingKey !== timing) resetTimer();
    if (bufferKey !== pool) renderer.releasePreload();
    selectionKey = selection;
    mediaKey = quality;
    timingKey = timing;
    bufferKey = pool;

    if ((config.scenes.enabled || config.smart.nightSoftDim) && !sceneTick) sceneTick = setInterval(reconcile, 30_000);
    if (!config.scenes.enabled && !config.smart.nightSoftDim) stopSceneTick();
    if (current && !store.liveEntries.some(({ id }) => id === current.id)) {
      interrupted = requested ?? interrupted;
      requested = null;
      generation += 1;
      renderer.clear();
      current = null;
      kind = "";
    }
    if (config.mode === "off") {
      queryChanged = false;
      if (current || requested || interrupted || choose) load(null);
      return;
    }
    const fixed = scheduler.allowed.get(lockedId || (config.mode === "fixed" ? config.fixedWallpaperId : ""));
    const candidate = requested?.entry ?? interrupted?.entry ?? current;
    const inPool = scheduler.pool.some(({ id }) => id === candidate?.id);
    const keep = !choose && (inPool || candidate?.id === query.id) && scheduler.allowed.get(candidate?.id);
    const linked = queryChanged && scheduler.allowed.get(query.id);
    queryChanged = false;
    const featured = config.sourceType === "featured-top" && scheduler.pool.find(({ id }) => id === featuredId);
    const target = lockedId ? fixed : linked || fixed || keep || featured || scheduler.pool[0];
    const why = lockedId ? "已锁定" : linked ? "指定壁纸" : fixed ? "固定壁纸" : scheduler.reason;
    if (!target) {
      if (candidate || choose) load(null);
    } else if (target.id !== candidate?.id || newQuality || interrupted || (!renderer.front && !requested)) {
      failures = 0;
      const resumeAt = !newQuality && interrupted?.entry.id === target.id ? interrupted.resumeAt : 0;
      load(target, why, resumeAt);
    } else {
      if (current?.id === target.id) current = target;
      reason = why;
      renderer.configure(rendererOptions(target));
    }
    refreshPlayback();
  }

  function stopSceneTick() {
    clearInterval(sceneTick);
    sceneTick = undefined;
  }

  motion.addEventListener("change", reconcile);
  navigator.connection?.addEventListener("change", reconcile);
  store.subscribe((event) => {
    if (!["history", "error", "cloud-sync"].includes(event)) reconcile();
  });

  return {
    renderer, scheduler, progress, previous, advance, refreshPlayback,
    get config() { return config; },
    get current() { return current; },
    get loading() { return requested?.entry; },
    get reason() { return reason; },
    get kind() { return qualityLabels[kind] ?? ""; },
    get historyIndex() { return scheduler.cursor; },
    get locked() { return Boolean(lockedId); },
    get userPaused() { return userPaused; },
    get rotating() { return rotating(); },
    get reduced() { return reduced(); },
    start() { started = true; reconcile(); },
    setRoute(active, nextQuery, fullscreen = false) {
      playback.setActive(active);
      if (!active) {
        if (requested) interrupted = requested;
        requested = null;
        generation += 1;
        hovering = false;
        stopSceneTick();
        return;
      }
      if (query.id !== nextQuery.id || query.list !== nextQuery.list) {
        lockedId = "";
        queryChanged = true;
      }
      query = nextQuery;
      cinema = fullscreen;
      reconcile();
    },
    hover(value) { hovering = value; refreshPlayback(); },
    select(entry) {
      if (!playback.active) return;
      lockedId = "";
      load(entry, "手动选中");
    },
    togglePause() { userPaused = !userPaused; refreshPlayback(); },
    toggleLock(entry = current) {
      if (!entry) return;
      lockedId = lockedId ? "" : entry.id;
      reconcile();
    },
  };
}
