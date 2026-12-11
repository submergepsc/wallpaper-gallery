import { button } from "../carousel/settings-fields.mjs";
import { buildRoute } from "../router.mjs";
import { savesData } from "../shared/media-plan.mjs";
import { releaseVideo } from "../shared/media.mjs";
import { defaultGalleryPrefs, LIMIT } from "../shared/schema.mjs";
import { downloadWallpaper, resolveDownloadTarget } from "../ui/download.mjs";
import { positionPopover } from "../ui/popover.mjs";
import { mountViewerDialog } from "../ui/viewer-dialog.mjs";
import { canRate, makeCurationNotice, makeRatingActions, mountBatchControls, mountCollectionEditor,
  originalAsset, paintFavorite, paintRating } from "./curation-controls.mjs";
import { libraryMatcher, libraryOptions, libraryQuery, libraryStarFilter,
  orderRatingResults, ratingTierBadges, selectInterval, sortLibraryEntries, starControls } from "./library-state.mjs";
import { pageWindow } from "./pagination.mjs";

const byId = (id) => document.getElementById(id);
const mediaLabels = { video: "动态", image: "静态", shader: "GLSL" };
const filterKeys = ["theme", "media", "sort", "list", "hue", "stars", "q"];
const number = new Intl.NumberFormat("zh-CN");

export function renderCardCaption(card, { title, collectionName, customTags }) {
  card.querySelector("h3").textContent = title;
  card.querySelector("p").textContent = [collectionName, ...customTags].filter(Boolean).join(" · ");
}

export function mountGallery(store, themeNames, onQuery, play) {
  const search = byId("search");
  const mediaFilter = byId("media-filter");
  const sortFilter = byId("sort-filter");
  const listFilter = byId("list-filter");
  const hueFilter = byId("hue-filter");
  const starsFilter = byId("stars-filter");
  const themeFilters = byId("collections");
  const pagination = byId("pagination");
  const rows = byId("page-rows");
  const hover = byId("hover-preview");
  const reorder = byId("reorder-on-rate");
  const grid = byId("wall-grid");
  const cardMenu = byId("card-menu");
  const template = byId("wall-card");
  const more = byId("load-more");
  const back = byId("page-back");
  const next = byId("page-next");
  const empty = byId("empty-state");
  const filterButton = byId("open-library-filters");
  const activeFilters = byId("active-filters");
  const ratingStatus = byId("gallery-rating-status");
  const resort = byId("reorder-ratings");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const canHover = matchMedia("(any-hover: hover) and (any-pointer: fine)");
  const notice = makeCurationNotice();
  const editor = mountCollectionEditor(store, notice);
  const pending = new Set();
  const rendered = new Map();
  const curating = () => store.isAdmin && store.galleryPrefs.curationMode;
  const ratingPending = (id) => pending.has(id);
  const policy = () => store.server.publicPolicy?.ratingVisibility;
  const personalHide = () => store.auth.canSyncCloud ? "个人隐藏" : "在此浏览器隐藏";
  let active = false;
  let ready = false;
  let query = {};
  let options = libraryOptions(query, store.galleryPrefs);
  let page = 1;
  let columns = 4;
  let selected = new Set();
  let anchor;
  let frozen;
  let filtered = [];
  let pageEntries = [];
  let playing;
  let menuTrigger;
  let preview;

  const lightbox = mountViewerDialog(store, {
    editor, notice, play, blockEntries, rate, ratingPending,
    fallbackFocus: (id) => rendered.get(id)?.card.querySelector(".wall-cover") ?? search,
  });
  const renderBatch = mountBatchControls(store, {
    selectEntries, clearSelection, queueEntries, blockEntries, rate, ratingPending,
    get curating() { return curating(); },
    get selected() { return selected; },
    get pageEntries() { return pageEntries; },
    get results() { return filtered; },
  }, editor, notice);

  function clearSelection() {
    selected.clear();
    anchor = undefined;
    paintSelection();
  }

  function selectEntries(entries) {
    if (!curating()) return;
    const combined = new Set([...selected, ...entries.map(({ id }) => id)]);
    selected = new Set([...combined].slice(0, LIMIT.batch));
    paintSelection();
    if (combined.size > LIMIT.batch) notice.show("最多可选择 500 张壁纸。");
  }

  function paintSelection() {
    for (const { card, checkbox } of rendered.values()) {
      if (!checkbox) continue;
      checkbox.checked = selected.has(checkbox.value);
      card.classList.toggle("is-selected", checkbox.checked);
    }
    renderBatch();
  }

  function queueEntries(ids) {
    if (!ids.length) return;
    const config = store.carouselConfig;
    const queue = [...new Set([...config.customQueueIds, ...ids])].slice(0, LIMIT.batch);
    const mixed = ids.some((id) => store.byId.get(id)?.media.shader);
    store.setCarousel({ mode: "rotate", sourceType: "custom-queue", customQueueIds: queue,
      ...(config.sourceType !== "custom-queue" && { strategy: "sequential" }),
      ...(mixed && { mediaMode: "mixed-shader" }) });
    const queued = new Set(queue);
    const count = ids.filter((id) => queued.has(id)).length;
    notice.show(count === ids.length ? "已加入轮播队列" : "轮播队列最多 500 张，本次已纳入 " + count + " 张。");
  }

  function setFixed(entry) {
    store.setCarousel({ mode: "fixed", fixedWallpaperId: entry.id,
      ...(entry.media.shader && { mediaMode: "mixed-shader" }) });
    notice.show("已设为首页背景");
  }

  async function blockEntries(ids, scope) {
    const blocked = scope === "site" ? store.globalBlocked : store.localBlocked;
    const affected = ids.filter((id) => !blocked.has(id));
    if (!affected.length) return false;
    try {
      await store.setBlocked(affected, true, scope);
      const description = affected.length === 1
        ? "「" + (store.byId.get(affected[0])?.title ?? affected[0]) + "」" : affected.length + " 张壁纸";
      const label = scope === "site" ? "已全站拉黑 " : store.auth.canSyncCloud ? "已个人隐藏 " : "已在此浏览器隐藏 ";
      notice.show(label + description, () => store.setBlocked(affected, false, scope));
      return true;
    } catch (error) {
      notice.show(error.message || "隐藏操作失败，请重试。");
      return false;
    }
  }

  async function rate(ids, score) {
    const eligible = ids.filter((id) => canRate(store, id) && !ratingPending(id));
    if (!eligible.length) return;
    if (active && options.sort === "rating" && !store.galleryPrefs.reorderOnRate) {
      frozen ??= { ids: filtered.map(({ id }) => id), pending: 0, updated: false };
    }
    const order = frozen;
    if (order) order.pending += 1;
    for (const id of eligible) pending.add(id);
    try {
      await store.rateWallpapers(eligible, score);
      if (order) order.updated = true;
      if (!order && !lightbox.isOpen) notice.show(score ? "已保存 " + score + " 星" : "已清除评分");
    } finally {
      for (const id of eligible) pending.delete(id);
      if (order && --order.pending === 0 && !order.updated && frozen === order) frozen = undefined;
      renderResults();
      lightbox.paintActions();
    }
  }

  function closeMenu(restore = false) {
    if (!cardMenu.matches(":popover-open")) return false;
    cardMenu.hidePopover();
    menuTrigger?.setAttribute("aria-expanded", "false");
    if (restore) menuTrigger?.focus({ preventScroll: true });
    return true;
  }

  function openMenu(entry, mode, trigger) {
    if (closeMenu() && menuTrigger === trigger) return;
    menuTrigger = trigger;
    const asset = originalAsset(entry, mode);
    cardMenu.replaceChildren();
    if (asset) {
      const link = document.createElement("a");
      link.className = "button compact";
      link.href = store.assetUrl(asset);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = asset.kind.startsWith("preview-") ? "打开预览文件" : "打开原文件";
      link.addEventListener("click", () => closeMenu(true));
      cardMenu.append(link);
    }
    if (resolveDownloadTarget(store, entry, mode)) {
      cardMenu.append(button("下载壁纸", async (event) => {
        const download = event.currentTarget;
        const started = await downloadWallpaper(store, store.byId.get(entry.id), { mode, trigger: download, notice });
        if (started && download.isConnected) closeMenu(true);
      }));
    }
    cardMenu.append(button("加入合集", () => { closeMenu(); editor.openPicker(trigger, [entry.id]); }),
      button(personalHide(), () => { closeMenu(); void blockEntries([entry.id], "local"); }));
    cardMenu.showPopover();
    trigger.setAttribute("aria-expanded", "true");
    positionPopover(cardMenu, trigger);
    cardMenu.firstElementChild.focus({ preventScroll: true });
  }

  function stopHover() { preview?.(); }

  function enableHoverPreview(area, cover, url) {
    let timer;
    let player;
    const motionAllowed = () => options.hover && canHover.matches && !motion.matches && !savesData(navigator.connection);
    function stop() {
      clearTimeout(timer);
      timer = undefined;
      if (player) {
        const video = player;
        player = null;
        releaseVideo(video);
      }
      if (preview === stop) preview = undefined;
    }
    area.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch" || !motionAllowed()) return;
      stopHover();
      preview = stop;
      timer = setTimeout(() => {
        if (!motionAllowed() || !active || !area.isConnected || lightbox.isOpen || document.hidden) { stop(); return; }
        const video = document.createElement("video");
        video.className = "hover-video";
        video.muted = video.defaultMuted = video.loop = video.playsInline = true;
        video.setAttribute("aria-hidden", "true");
        video.addEventListener("playing", () => video.classList.add("is-playing"), { once: true });
        video.addEventListener("error", () => { if (player === video) stop(); }, { once: true });
        player = video;
        video.src = url;
        cover.append(video);
        void video.play().catch(() => { if (player === video) stop(); });
      }, 250);
    });
    area.addEventListener("pointerleave", stop);
    area.addEventListener("pointerdown", stop);
    return stop;
  }

  function makeCard(entry, mode, curation) {
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.key = entry.id;
    const area = card.querySelector(".card-visual");
    const cover = card.querySelector(".wall-cover");
    const label = area.querySelector(".media-chip");
    const image = cover.querySelector("img");
    if (entry.cover) image.src = entry.cover;
    cover.setAttribute("aria-label", "查看 " + entry.title);
    label.textContent = mediaLabels[mode];
    label.hidden = false;
    cover.addEventListener("click", () => openViewer(entry.id, cover, mode));
    renderCardCaption(card, entry);
    const favorite = card.querySelector(".favorite-card");
    favorite.addEventListener("click", () => store.toggleFavorite(entry.id));
    const download = card.querySelector(".download-card");
    download.hidden = !resolveDownloadTarget(store, entry, mode);
    download.setAttribute("aria-label", "下载 " + entry.title);
    download.addEventListener("click", () => {
      void downloadWallpaper(store, store.byId.get(entry.id), { mode, trigger: download, notice });
    });

    const quick = document.createElement("div");
    quick.className = "card-quick";
    const playLink = document.createElement("a");
    playLink.textContent = "▶放映";
    playLink.href = buildRoute("stage", { id: entry.id });
    playLink.className = "button compact";
    const menu = button("⋯", (event) => {
      event.preventDefault();
      const current = store.byId.get(entry.id);
      if (current) openMenu(current, mode, menu);
    });
    menu.classList.add("card-more");
    menu.setAttribute("popovertarget", cardMenu.id);
    menu.setAttribute("aria-label", "更多操作 " + entry.title);
    menu.setAttribute("aria-controls", cardMenu.id);
    menu.setAttribute("aria-expanded", "false");
    quick.append(playLink, menu);
    area.append(quick);

    let checkbox;
    let actions;
    if (curation) {
      const selection = document.createElement("label");
      selection.className = "wall-selection";
      checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "select-wall select-card";
      checkbox.value = entry.id;
      checkbox.setAttribute("aria-label", "选择 " + entry.title);
      checkbox.addEventListener("click", (event) => {
        const visible = pageEntries.map(({ id }) => id);
        selected = selectInterval(visible, selected, anchor, entry.id, checkbox.checked, event.shiftKey);
        if (!event.shiftKey || !visible.includes(anchor)) anchor = entry.id;
        if (checkbox.checked && !selected.has(entry.id)) notice.show("最多可选择 500 张壁纸。");
        paintSelection();
      });
      selection.append(checkbox);
      area.append(selection);
      if (canRate(store, entry.id)) {
        actions = makeRatingActions((score) => notice.attempt(() => rate([entry.id], score)));
        actions.classList.add("card-rating-actions");
        actions.querySelector(".rating-stars").setAttribute("aria-label", entry.title + "的评分");
        const block = button("拉黑", () => blockEntries([entry.id], "site"));
        block.classList.add("is-danger", "card-block");
        block.title = "全站拉黑";
        block.setAttribute("aria-label", "全站拉黑 " + entry.title);
        actions.append(block);
        card.append(actions);
      }
    }
    const stop = mode === "video" && entry.previewVideo ? enableHoverPreview(area, cover, store.assetUrl(entry.previewVideo)) : null;
    return { card, favorite, checkbox, actions, stop, score: cover.querySelector(".card-score"), current: cover.querySelector(".card-current") };
  }

  function renderCards(entries) {
    const curation = curating();
    const ratingPolicy = policy();
    const exact = starControls(store.isAdmin, ratingPolicy).badge;
    const tiers = !exact && ratingPolicy === "tier-only" ? ratingTierBadges(store.server.ratingTiers) : null;
    const ratings = store.ratings;
    const visible = new Set(entries.map(({ id }) => id));
    for (const [id, previous] of rendered) {
      if (visible.has(id)) continue;
      previous.stop?.();
      previous.card.remove();
      rendered.delete(id);
    }
    for (const [index, entry] of entries.entries()) {
      const mode = entry.media[options.media] ? options.media : Object.keys(mediaLabels).find((kind) => entry.media[kind]);
      const key = JSON.stringify([mode, entry.title, entry.cover, entry.collectionName, entry.customTags, curation, canRate(store, entry.id)]);
      let view = rendered.get(entry.id);
      if (view?.key !== key) {
        view?.stop?.();
        view?.card.remove();
        view = { ...makeCard(entry, mode, curation), key };
        rendered.set(entry.id, view);
      }
      if (grid.children[index] !== view.card) grid.insertBefore(view.card, grid.children[index] ?? null);
      const score = ratings[entry.id] ?? 0;
      const badge = exact && score ? score + " ★" : tiers?.get(entry.id);
      view.score.hidden = !badge || Boolean(view.actions);
      view.score.textContent = badge ?? "";
      view.current.hidden = entry.id !== playing;
      view.card.classList.toggle("is-current", entry.id === playing);
      paintFavorite(view.favorite, entry, store.favoriteIds.has(entry.id));
      if (view.actions) paintRating(view.actions, score, ratingPending(entry.id));
    }
    if (menuTrigger && !menuTrigger.isConnected) closeMenu();
    paintSelection();
  }

  function matcherFor(filters) {
    const list = [...store.collections, ...store.smartCollections].find(({ id }) => filters.list === id);
    const members = filters.list === "favorites" ? store.favoriteIds
      : filters.list ? new Set(list?.wallpaperIds ?? []) : null;
    return libraryMatcher(filters, { members, isAdmin: store.isAdmin, policy: policy(),
      ratings: store.ratings, ratingTiers: store.server.ratingTiers });
  }

  function paintListOptions() {
    const lists = [...store.collections, ...store.smartCollections];
    const groups = [["推荐智能合集", "builtin"], ["官方合集", "site"], ["本机合集", "local"]].map(([name, scope]) =>
      [name, lists.filter((list) => list.scope === scope).map((list) => [list.id, list.name + (list.isPublic === false ? "（私有）" : "")])]);
    const unavailable = options.list && options.list !== "favorites" && !lists.some(({ id }) => id === options.list);
    const key = JSON.stringify([groups, unavailable ? options.list : ""]);
    if (key !== listFilter.dataset.options) {
      listFilter.dataset.options = key;
      listFilter.replaceChildren(new Option("全部合集", ""), new Option("我的收藏", "favorites"));
      for (const [label, items] of groups) {
        if (!items.length) continue;
        const group = document.createElement("optgroup");
        group.label = label;
        group.append(...items.map(([id, name]) => new Option(name, id)));
        listFilter.append(group);
      }
      if (unavailable) listFilter.append(new Option("合集不可用", options.list));
    }
    listFilter.value = options.list;
  }

  function paintFilters() {
    const visibility = starControls(store.isAdmin, policy());
    byId("stars-field").hidden = !visibility.visible;
    for (const option of starsFilter.querySelectorAll("[data-exact-rating]")) {
      option.hidden = option.disabled = !visibility.badge;
    }
    starsFilter.value = libraryStarFilter(options.stars, visibility);
    byId("reorder-field").hidden = !store.isAdmin;
    reorder.checked = store.galleryPrefs.reorderOnRate;
    for (const filter of themeFilters.children) filter.setAttribute("aria-pressed", String(filter.dataset.theme === options.theme));
    if (search.value !== options.q) search.value = options.q;
    mediaFilter.value = options.media;
    sortFilter.value = options.sort;
    hueFilter.value = options.hue;
    pagination.value = options.pagination;
    rows.value = String(options.rows);
    hover.checked = options.hover;
    paintListOptions();
    const chips = [
      options.list && ["合集 · " + listFilter.selectedOptions[0].text, { list: "" }],
      options.hue !== "any" && [hueFilter.selectedOptions[0].text, { hue: "any" }],
      starsFilter.value && [starsFilter.selectedOptions[0].text, { stars: "" }],
      options.pagination !== defaultGalleryPrefs.paginationMode && ["加载更多", { pagination: defaultGalleryPrefs.paginationMode }],
      options.rows !== defaultGalleryPrefs.rowsPerPage && [options.rows + " 行/页", { rows: defaultGalleryPrefs.rowsPerPage }],
      !options.hover && ["预播已关", { hover: true }],
    ].filter(Boolean);
    filterButton.textContent = chips.length ? "筛选(" + chips.length + ")" : "筛选";
    filterButton.classList.toggle("has-filters", chips.length > 0);
    const key = JSON.stringify(chips);
    if (activeFilters.dataset.chips !== key) {
      activeFilters.dataset.chips = key;
      activeFilters.replaceChildren(...chips.map(([label, patch]) => {
        const chip = button(label + " ×", () => {
          changeFilters(patch);
          filterButton.focus({ preventScroll: true });
        });
        chip.className = "filter-chip active-filter";
        chip.setAttribute("aria-label", "清除 " + label);
        return chip;
      }));
    }
    activeFilters.hidden = !chips.length;
  }

  function paintRatingStatus() {
    ratingStatus.hidden = !frozen;
    resort.hidden = !frozen?.updated;
    byId("gallery-rating-message").textContent = frozen?.updated ? "已更新评分 ·" : frozen ? "正在保存评分…" : "";
  }

  function renderResults() {
    if (!active) return;
    const preferences = store.galleryPrefs;
    const previousHover = options.hover;
    options = libraryOptions(query, preferences);
    if (previousHover && !options.hover) stopHover();
    if (!store.isAdmin || preferences.reorderOnRate) frozen = undefined;
    const match = matcherFor(options);
    const ranked = sortLibraryEntries(store.liveEntries.filter(match), options.sort, store);
    const visibleIds = frozen ? new Set(store.liveEntries.map(({ id }) => id)) : null;
    filtered = orderRatingResults(ranked.map(({ id }) => id), frozen?.ids, visibleIds, preferences.reorderOnRate)
      .map((id) => store.byId.get(id));
    const window = pageWindow(filtered.length, columns, options.rows, options.page - 1);
    page = window.page + 1;
    if (ready && filtered.length && options.page !== page) {
      onQuery(libraryQuery({ ...options, page }), { replace: true });
      return;
    }
    const resultIds = new Set(filtered.map(({ id }) => id));
    for (const id of selected) if (!curating() || !resultIds.has(id)) selected.delete(id);
    const matrix = options.pagination === "matrix";
    pageEntries = filtered.slice(matrix ? window.start : 0, window.end);
    renderCards(pageEntries);
    byId("result-count").textContent = number.format(filtered.length) + " 组壁纸";
    paintFilters();
    paintRatingStatus();
    empty.hidden = Boolean(filtered.length);
    if (empty.hidden === false) {
      const hiddenCount = store.entries.filter((entry) => store.hiddenIds.has(entry.id) && match(entry)).length;
      byId("empty-message").textContent = hiddenCount ? "另有 " + hiddenCount + " 张匹配壁纸已被屏蔽或隐藏。"
        : "没有找到匹配的壁纸。";
      byId("empty-hidden").hidden = !hiddenCount;
      byId("clear-filters").hidden = Boolean(hiddenCount);
    }
    byId("gallery-bottom").hidden = empty.hidden === false;
    byId("matrix-nav").hidden = !matrix || window.pageCount <= 1;
    byId("page-position").textContent = page + " / " + window.pageCount;
    byId("shown-count").textContent = matrix ? "每页 " + window.size + " 张" : "已显示 " + pageEntries.length + " / " + filtered.length + " 组";
    back.disabled = page <= 1;
    next.disabled = page >= window.pageCount;
    more.hidden = matrix || page >= window.pageCount;
  }

  function changeFilters(patch, behavior) {
    const next = { ...options, page: 1, ...patch };
    onQuery(libraryQuery(next), behavior);
    const preferenceFields = { media: "defaultMedia", sort: "defaultSort", pagination: "paginationMode", rows: "rowsPerPage", hover: "hoverPreview" };
    const prefs = Object.fromEntries(Object.entries(patch).filter(([key, value]) => preferenceFields[key]
      && value !== store.galleryPrefs[preferenceFields[key]]).map(([key, value]) => [preferenceFields[key], value]));
    if (Object.keys(prefs).length) store.setGalleryPrefs(prefs);
  }

  function reset() {
    const { defaultMedia, defaultSort, paginationMode, rowsPerPage, hoverPreview } = defaultGalleryPrefs;
    selected.clear();
    anchor = frozen = undefined;
    store.setGalleryPrefs({ defaultMedia, defaultSort, paginationMode, rowsPerPage, hoverPreview });
    onQuery({});
    renderResults();
  }

  function focusGallery() {
    byId("wallpapers").scrollIntoView({ behavior: motion.matches ? "instant" : "smooth" });
  }

  function openViewer(id, source, mode, group) {
    stopHover();
    closeMenu();
    lightbox.open(id, source, mode, group ?? (active ? filtered.map((entry) => entry.id) : undefined));
  }

  for (const [theme, name] of [["", "全部"], ...Object.entries(themeNames)]) {
    const filter = button(name, () => changeFilters({ theme }));
    filter.dataset.theme = theme;
    filter.className = "filter-chip";
    themeFilters.append(filter);
  }
  for (const [input, key] of [
    [mediaFilter, "media"], [sortFilter, "sort"], [listFilter, "list"], [hueFilter, "hue"], [starsFilter, "stars"],
    [pagination, "pagination"], [rows, "rows"], [hover, "hover"],
  ]) {
    input.addEventListener("change", () => {
      const value = input === hover ? input.checked : input === rows ? Number(input.value) : input.value;
      const nextPage = input === hover ? page : 1;
      changeFilters({ [key]: value, page: nextPage });
    });
  }
  reorder.addEventListener("change", () => store.setGalleryPrefs({ reorderOnRate: reorder.checked }));
  for (const input of ["clear-filters", "reset-library-filters"]) byId(input).addEventListener("click", reset);
  resort.addEventListener("click", () => { frozen = undefined; renderResults(); sortFilter.focus({ preventScroll: true }); });
  const searchChanged = (event) => {
    if (!event.isComposing) changeFilters({ q: search.value }, { replace: true });
  };
  search.addEventListener("input", searchChanged);
  search.addEventListener("compositionend", searchChanged);
  for (const [control, delta, scroll] of [[back, -1, true], [next, 1, true], [more, 1, false]]) {
    control.addEventListener("click", () => {
      changeFilters({ page: page + delta });
      if (scroll) focusGallery();
    });
  }

  const readColumns = () => {
    const tracks = getComputedStyle(grid).gridTemplateColumns;
    return tracks.endsWith("px") ? tracks.trim().split(/\s+/u).length : columns;
  };
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => {
      if (!active) return;
      const count = readColumns();
      if (count !== columns) { columns = count; renderResults(); }
    }).observe(grid);
  }
  cardMenu.addEventListener("toggle", () => {
    if (!cardMenu.matches(":popover-open")) menuTrigger?.setAttribute("aria-expanded", "false");
  });
  window.addEventListener("resize", () => { if (menuTrigger?.isConnected && cardMenu.matches(":popover-open")) positionPopover(cardMenu, menuTrigger); });
  window.addEventListener("scroll", () => { if (menuTrigger?.isConnected && cardMenu.matches(":popover-open")) positionPopover(cardMenu, menuTrigger); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopHover(); });
  motion.addEventListener("change", stopHover);

  store.subscribe((event, detail) => {
    if (event === "error") { notice.show(detail); return; }
    if (event === "auth") {
      frozen = undefined;
      if (byId("list-dialog").open) byId("list-dialog").close();
      if (byId("collection-picker").open) byId("collection-picker").close();
    }
    if (["auth", "sync", "gallery", "preferences"].includes(event)) renderResults();
  });

  return {
    notice, editor, queueEntries, setFixed, openViewer, closeMenu, clearSelection,
    closeViewer: lightbox.close,
    focusSearch: () => search.focus(),
    blockEntry: (id) => blockEntries([id], store.blockScope(id)),
    setPlaying(id) { playing = id; },
    get multiSelect() { return selected.size > 0; },
    get results() {
      return active ? filtered : sortLibraryEntries(store.liveEntries.filter(matcherFor(options)), options.sort, store);
    },
    start() { ready = true; renderResults(); },
    applyRoute(next) {
      const applied = libraryOptions(next, store.galleryPrefs);
      if (filterKeys.some((key) => applied[key] !== options[key])) {
        selected.clear();
        anchor = frozen = undefined;
        closeMenu();
      }
      active = true;
      query = next;
      columns = readColumns();
      renderResults();
    },
    leave() {
      active = false;
      stopHover();
      closeMenu();
      selected.clear();
      anchor = frozen = undefined;
    },
  };
}
