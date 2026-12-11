import { mountCarousel } from "../carousel/controller.mjs";
import { mountSettings } from "../carousel/settings.mjs";
import { downloadWallpaper, resolveDownloadTarget } from "../ui/download.mjs";
import { mountCinema } from "./stage-cinema.mjs";
import { mountStageQueue } from "./stage-queue.mjs";

export function mountStageView(store, gallery, navigation) {
  const byId = (id) => document.getElementById(id);
  const hero = byId("home-stage");
  const screen = hero.querySelector(".stage-screen");
  const dock = hero.querySelector(".stage-dock");
  const more = byId("stage-more");
  const moreTrigger = more.querySelector("summary");
  const dialog = byId("carousel-dialog");
  const progress = byId("stage-progress");
  const details = byId("play-feature");
  const download = byId("stage-download");
  let active = false;
  let hovering = false;
  let idleTimer;
  let pointer;
  let tap;
  let heartAnimation;
  let filmPreference;

  const overlayOpen = () => Boolean(document.querySelector("dialog[open]"));
  const cinema = mountCinema(hero, byId("overlays"), () => navigation.update({ cinema: null }));
  const player = mountCarousel(store, {
    hero, notice: gallery.notice, overlayOpen, change: paint, selectRoute: navigation.play,
    update: () => { if (active) paint(); else settings?.updatePlayback(); },
  });
  const queue = mountStageQueue(hero, store, gallery, player, { select, change: wake });
  const settings = mountSettings(store, gallery, Object.assign(Object.create(player), {
    blocked: block, openDetails, jump: select,
    openShaderStudio() {
      if (!store.isAdmin) return;
      document.getElementById("carousel-dialog").close();
      navigation.openShaderStudio();
    },
  }));

  function select(entry) {
    if (dialog.open) dialog.close();
    wake();
    if (active && navigation.query().id === entry.id) player.select(entry);
    else navigation.play(entry.id);
  }

  function displayedEntry() {
    return player.loading && player.renderer.front?.entry.id === player.loading.id ? player.loading : player.current;
  }

  function displayedMode() {
    const kind = player.renderer.front?.candidate.kind;
    return kind === "shader" ? "shader" : kind?.endsWith("-video") ? "video" : "image";
  }

  function paintDownload(entry) {
    download.disabled = download.getAttribute("aria-busy") === "true" || !resolveDownloadTarget(store, entry, displayedMode());
  }

  function openDetails() {
    const entry = displayedEntry();
    if (!entry) return;
    gallery.openViewer(entry.id, details, displayedMode());
  }

  function block() {
    const entry = displayedEntry();
    if (entry) return gallery.blockEntry(entry.id);
  }

  function favorite(quick = false) {
    const entry = displayedEntry();
    if (!entry) return;
    const { id } = entry;
    if (!quick || !store.favoriteIds.has(id)) store.toggleFavorite(id);
    if (!quick) return;
    heartAnimation?.cancel();
    heartAnimation = byId("stage-heart").animate(player.reduced
      ? [{ opacity: .9 }, { opacity: 0 }]
      : [{ opacity: 0, scale: ".72" }, { opacity: 1, scale: "1.1", offset: .34 }, { opacity: 0, scale: "1" }],
    { duration: 550, easing: "ease-out" });
  }

  function paint(event) {
    if (!active) return;
    if (event === "preload") { queue.refreshBuffered(); return; }
    progress.value = player.progress().value;
    if (event === "progress") return;
    const entry = displayedEntry();
    const config = player.config;
    hero.dataset.wallpaperId = player.current?.id ?? "";
    byId("stage-title").textContent = entry?.title ?? "精选封面";
    byId("stage-reason").textContent = [entry?.collectionName, player.reason].filter(Boolean).join(" · ");
    byId("stage-quality").textContent = player.kind;
    byId("stage-quality").hidden = !player.kind || Boolean(player.loading);
    progress.hidden = !config.showProgressBar || !player.rotating || !player.current;
    details.disabled = !entry;
    byId("stage-back").disabled = player.locked || player.scheduler.historyIndex(-1) < 0;
    byId("stage-next").disabled = player.locked || !player.scheduler.pool?.length || config.mode === "off";
    const lock = byId("stage-lock");
    lock.disabled = !entry;
    lock.textContent = player.locked ? "解锁当前壁纸" : "锁定当前壁纸";
    lock.setAttribute("aria-pressed", String(player.locked));
    const pause = byId("stage-pause");
    const pauseLabel = player.userPaused ? "恢复轮播" : "暂停轮播";
    pause.dataset.paused = String(player.userPaused);
    pause.setAttribute("aria-label", pauseLabel);
    pause.title = pauseLabel;
    byId("stage-mode").textContent = player.userPaused ? "已暂停" : player.locked ? "已锁定"
      : config.mode === "off" ? "静态封面" : config.mode === "fixed" ? "固定播放"
        : config.trigger === "manual" ? "手动切换" : "自动轮播";
    const hide = byId("stage-block");
    const local = store.blockScope(entry?.id) === "local";
    hide.disabled = !entry;
    hide.textContent = local ? store.auth.canSyncCloud ? "个人隐藏" : "在此浏览器隐藏" : "全站拉黑";
    const heart = byId("stage-favorite");
    const picked = store.favoriteIds.has(entry?.id);
    heart.disabled = !entry;
    const favoriteLabel = picked ? "取消收藏当前壁纸" : "收藏当前壁纸";
    heart.title = favoriteLabel;
    heart.setAttribute("aria-label", favoriteLabel);
    heart.setAttribute("aria-pressed", String(picked));
    paintDownload(entry);
    if (filmPreference !== config.showFilmstrip) {
      filmPreference = config.showFilmstrip;
      queue.setOpen(filmPreference);
    }
    queue.refresh();
    cinema.refresh(config, entry);
    settings.updatePlayback();
  }

  function quiet(value) {
    hero.classList.toggle("stage-quiet", value);
    document.body.classList.toggle("stage-idle", value);
  }

  const holdControls = () => hovering || queue.open || more.open || overlayOpen()
    || Boolean(document.querySelector("#auth-menu[open]"));

  function wake() {
    if (!active) return;
    quiet(false);
    clearTimeout(idleTimer);
    if (holdControls() || (!cinema.active && !player.config.autoHideControls)) return;
    idleTimer = setTimeout(() => { if (active && !holdControls()) quiet(true); }, cinema.active ? 3000 : 4000);
  }

  function closeMore(focus = false) {
    more.open = false;
    if (focus) moreTrigger.focus({ preventScroll: true });
  }

  function toggleCinema() {
    navigation.update({ cinema: cinema.active ? null : "1" });
  }

  function openSettings(trigger) {
    closeMore();
    settings.open(trigger);
    wake();
  }

  const controls = {
    "stage-back": player.previous, "stage-pause": player.togglePause, "stage-next": player.advance,
    "stage-favorite": () => favorite(),
    "stage-download": async () => {
      await downloadWallpaper(store, displayedEntry(), { mode: displayedMode(), trigger: download, notice: gallery.notice });
      paintDownload(displayedEntry());
    },
    "stage-film": () => queue.setOpen(!queue.open),
    "stage-settings": (event) => openSettings(event.currentTarget), "stage-cinema": toggleCinema,
    "stage-lock": () => { closeMore(true); player.toggleLock(displayedEntry()); },
    "stage-block": () => { closeMore(true); void block(); }, "play-feature": openDetails,
  };
  for (const [id, action] of Object.entries(controls)) byId(id).addEventListener("click", action);
  more.addEventListener("toggle", wake);
  document.addEventListener("click", (event) => { if (more.open && !more.contains(event.target)) closeMore(); });
  dock.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    hovering = true;
    player.hover(true);
    wake();
  });
  dock.addEventListener("pointerleave", () => {
    if (!hovering) return;
    hovering = false;
    player.hover(false);
    wake();
  });
  document.addEventListener("pointermove", (event) => { if (event.pointerType !== "touch") wake(); }, { passive: true });
  document.addEventListener("focusin", wake);
  document.addEventListener("keydown", wake, { capture: true });
  byId("overlays").addEventListener("wallpaper-viewer-open", () => { player.refreshPlayback(); wake(); });
  for (const modal of byId("overlays").querySelectorAll("dialog")) {
    modal.addEventListener("close", () => { if (active) player.refreshPlayback(); wake(); });
  }
  const modalObserver = new MutationObserver(() => { if (active) player.refreshPlayback(); wake(); });
  for (const modal of byId("overlays").querySelectorAll("dialog")) modalObserver.observe(modal, { attributeFilter: ["open"] });
  document.addEventListener("visibilitychange", () => { if (active) player.refreshPlayback(); });
  store.subscribe((event) => {
    if (!["history", "error", "cloud-sync"].includes(event)) settings.refresh();
  });

  screen.addEventListener("click", (event) => {
    if (event.pointerType !== "touch" && queue.open) queue.setOpen(false);
  });
  screen.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.pointerType !== "touch") return;
    pointer = { x: event.clientX, y: event.clientY, quiet: hero.classList.contains("stage-quiet") };
    wake();
  });
  screen.addEventListener("pointercancel", () => { pointer = null; });
  screen.addEventListener("pointerup", (event) => {
    if (!pointer || event.pointerType !== "touch") return;
    const x = event.clientX - pointer.x;
    const y = event.clientY - pointer.y;
    const wasQuiet = pointer.quiet;
    pointer = null;
    if (Math.abs(x) > 48 && Math.abs(x) > 1.5 * Math.abs(y)) {
      clearTimeout(tap?.timer);
      tap = null;
      (x > 0 ? player.previous : player.advance)();
      return;
    }
    if (Math.hypot(x, y) > 15) return;
    if (queue.open) { queue.setOpen(false); return; }
    if (more.open) { closeMore(); return; }
    if (tap) {
      const near = Math.hypot(tap.x - event.clientX, tap.y - event.clientY) < 36;
      clearTimeout(tap.timer);
      tap = null;
      if (near) { favorite(true); return; }
    }
    tap = { x: event.clientX, y: event.clientY, timer: setTimeout(() => {
      tap = null;
      if (!active || holdControls()) return;
      if (wasQuiet) wake();
      else { clearTimeout(idleTimer); quiet(true); }
    }, 250) };
  });

  function handleKey(event, key) {
    if (key === "escape") {
      if (more.open) closeMore(true);
      else if (queue.open) queue.setOpen(false, true);
      else if (cinema.active) toggleCinema();
      else return false;
      return true;
    }
    if (event.shiftKey && key === "f") { toggleCinema(); return true; }
    const actions = {
      " ": player.togglePause, arrowleft: player.previous, arrowright: player.advance,
      q: () => queue.setOpen(!queue.open, queue.open),
      f: () => favorite(), l: () => player.toggleLock(displayedEntry()), b: block,
      a: () => {
        const options = ["none", "snow", "rain", "dust"];
        const position = options.indexOf(player.config.visual.atmosphere);
        store.setCarousel({ visual: { atmosphere: options[(position + 1) % options.length] } });
      },
    };
    if (Object.hasOwn(actions, key)) { actions[key](); return true; }
    const entry = player.current;
    if (cinema.active && store.isAdmin && entry && !store.isLocalWallpaper(entry.id) && !entry.id.startsWith("builtin-")
      && /^[0-5]$/.test(key)) {
      void gallery.notice.attempt(() => store.write("ratings", "PUT", { id: entry.id, score: Number(key) || null }), "已保存评分");
      return true;
    }
    return false;
  }

  return {
    start: player.start, openSettings, handleKey, wake,
    diagnostics: () => player.renderer.events,
    apply(query) {
      const changedCinema = cinema.active !== (query.cinema === "1");
      const entering = !active;
      active = true;
      cinema.setActive(query.cinema === "1");
      player.setRoute(true, query, cinema.active);
      paint();
      if (entering || changedCinema) wake();
    },
    leave() {
      active = false;
      player.setRoute(false);
      cinema.setActive(false);
      cinema.refresh(player.config);
      closeMore();
      queue.setOpen(false);
      filmPreference = undefined;
      hovering = false;
      pointer = null;
      clearTimeout(tap?.timer);
      tap = null;
      clearTimeout(idleTimer);
      heartAnimation?.cancel();
      quiet(false);
    },
  };
}
