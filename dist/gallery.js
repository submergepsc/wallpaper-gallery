(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const catalog = window.WALLPAPER_CATALOG;
  if (!catalog?.entries?.length) {
    byId("result-count").textContent = "壁纸清单暂时无法读取";
    return;
  }

  const featuredKey = "anime_blue/18867243407887744";
  const captions = new Map([
    ["anime_blue/19934597247816768", "蓝夜高台"],
    ["anime_serial/20003278190237248", "雪樱"],
    ["black/19060374562820992", "雨夜街角"],
    ["eyes/17900783298792832", "红光回望"],
    [featuredKey, "蓝色星环"],
    ["anime_serial/19994560834917952", "海与云"],
    ["black/17893383104286080", "墨色剑影"],
    ["eyes/19802334435169152", "红蓝眼眸"],
  ]);
  const captionOrder = new Map(Array.from(captions.keys(), (key, index) => [key, index]));
  const kinds = {
    "preview-video": { label: "动态预览", video: true, weight: 0 },
    wallpaper: { label: "动态原片", video: true, weight: 1 },
    image: { label: "静态原图", video: false, weight: 2 },
    "preview-image": { label: "预览图", video: false, weight: 3 },
  };
  const favoritesKey = "wallpaper-archive:favorites";
  const pageSize = 24;
  const motions = matchMedia("(prefers-reduced-motion: reduce)");
  const canHover = matchMedia("(any-hover: hover) and (any-pointer: fine)");
  const collator = new Intl.Collator("zh-CN", { numeric: true });
  const number = new Intl.NumberFormat("zh-CN");
  const sizeNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
  const collectionNames = catalog.collections;
  const resultCount = byId("result-count");
  const search = byId("search");
  const mediaFilter = byId("media-filter");
  const sortFilter = byId("sort-filter");
  const collections = byId("collections");
  const grid = byId("wall-grid");
  const template = byId("wall-card");
  const emptyState = byId("empty-state");
  const galleryBottom = byId("gallery-bottom");
  const loadMore = byId("load-more");
  const favoritesLink = byId("favorites-link");
  const browseLink = byId("browse-link");
  const viewer = byId("viewer");
  const mediaStage = byId("media-stage");
  const mediaError = byId("media-error");
  const variants = byId("variants");
  const originalLink = byId("original-link");
  const previousButton = byId("previous-wall");
  const nextButton = byId("next-wall");

  function normalize(value) {
    return value.normalize("NFKC").toLowerCase();
  }

  const entries = catalog.entries.map((entry) => {
    const title = captions.get(entry.key) ?? entry.id;
    const collectionName = collectionNames[entry.collection];
    const assets = [...entry.assets].sort((a, b) => kinds[a.kind].weight - kinds[b.kind].weight);
    const terms = [title, collectionName, entry.id, ...assets.map((asset) => asset.path)];
    return {
      ...entry,
      title,
      collectionName,
      assets,
      terms: normalize(terms.join(" ")),
      hasVideo: assets.some((asset) => kinds[asset.kind].video),
      hasImage: assets.some((asset) => !kinds[asset.kind].video),
    };
  });
  const entryByKey = new Map(entries.map((entry) => [entry.key, entry]));
  const favoriteKeys = readFavorites();
  const state = { collection: "all", favoritesOnly: false };
  let filtered = [];
  let shown = 0;
  let activeHover = null;
  let media = null;
  let currentEntry = null;
  let viewerEntries = [];
  let viewerPosition = 0;
  let returnFocus = null;

  function readFavorites() {
    try {
      const saved = JSON.parse(localStorage.getItem(favoritesKey) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((key) => entryByKey.has(key)) : []);
    } catch {
      return new Set();
    }
  }

  function mediaUrl(asset) {
    const path = asset.path.split("/").map(encodeURIComponent).join("/");
    return new URL(path, catalog.mediaOrigin).href;
  }

  function updateFavoriteButton(button, entry) {
    const favorite = favoriteKeys.has(entry.key);
    button.setAttribute("aria-pressed", String(favorite));
    const label = (favorite ? "取消收藏 " : "收藏 ") + entry.title;
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  function setFavorite(button, entry) {
    if (favoriteKeys.has(entry.key)) favoriteKeys.delete(entry.key);
    else favoriteKeys.add(entry.key);
    try {
      localStorage.setItem(favoritesKey, JSON.stringify([...favoriteKeys]));
    } catch {
      // Favorites are still available within this visit.
    }
    if (state.favoritesOnly) {
      renderResults();
      favoritesLink.focus({ preventScroll: true });
    } else {
      updateFavoriteButton(button, entry);
    }
  }

  function releaseVideo(video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }

  // Adapted from Folia Wallpaper Enhanced's MIT-licensed gallery hover preview.
  function enableHoverPreview(cover, url) {
    let hoverTimer = null;
    let player = null;

    function stopPreview() {
      clearTimeout(hoverTimer);
      hoverTimer = null;
      if (player) {
        const previous = player;
        player = null;
        releaseVideo(previous);
        previous.remove();
      }
      if (activeHover === stopPreview) activeHover = null;
    }

    cover.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch" || !canHover.matches || motions.matches || hoverTimer || player) return;
      hoverTimer = setTimeout(() => {
        hoverTimer = null;
        if (!cover.isConnected || viewer.open || document.hidden) return;
        activeHover?.();
        activeHover = stopPreview;
        const video = document.createElement("video");
        video.className = "hover-video";
        video.muted = true;
        video.defaultMuted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute("aria-hidden", "true");
        video.addEventListener("playing", () => video.classList.add("is-playing"), { once: true });
        video.addEventListener("error", () => {
          if (player === video) stopPreview();
        }, { once: true });
        video.src = url;
        cover.append(video);
        player = video;
        video.play().catch(() => {
          if (player === video) stopPreview();
        });
      }, 250);
    });
    cover.addEventListener("pointerleave", stopPreview);
    cover.addEventListener("pointerdown", stopPreview);
  }

  function makeCard(entry) {
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.key = entry.key;
    const cover = card.querySelector(".wall-cover");
    cover.setAttribute("aria-label", "预览 " + entry.title);
    cover.querySelector("img").src = entry.cover;
    cover.querySelector(".media-chip").textContent = entry.hasVideo ? "动态" : "静态";
    cover.querySelector(".cover-play").hidden = !entry.hasVideo;
    cover.addEventListener("click", () => openViewer(entry, cover));
    const quickPreview = entry.assets.find((asset) => asset.kind === "preview-video");
    if (quickPreview) enableHoverPreview(cover, mediaUrl(quickPreview));
    card.querySelector("h3").textContent = entry.title;
    card.querySelector("p").textContent = entry.collectionName + " · " + entry.assets.length + " 个版本";
    const favorite = card.querySelector(".favorite-card");
    updateFavoriteButton(favorite, entry);
    favorite.addEventListener("click", () => setFavorite(favorite, entry));
    return card;
  }

  function snapshotResults() {
    const words = normalize(search.value.trim()).split(/\s+/u).filter(Boolean);
    const matches = entries.filter((entry) => {
      if (state.favoritesOnly && !favoriteKeys.has(entry.key)) return false;
      if (state.collection !== "all" && entry.collection !== state.collection) return false;
      if (mediaFilter.value === "video" && !entry.hasVideo) return false;
      if (mediaFilter.value === "image" && !entry.hasImage) return false;
      return words.every((word) => entry.terms.includes(word));
    });
    const compareDescending = (a, b) => collator.compare(b.id, a.id) || collator.compare(a.collection, b.collection);
    if (sortFilter.value === "featured") {
      return matches.sort((a, b) => {
        const aPriority = captionOrder.get(a.key) ?? captions.size;
        const bPriority = captionOrder.get(b.key) ?? captions.size;
        return aPriority - bPriority || compareDescending(a, b);
      });
    }
    return matches.sort(sortFilter.value === "asc" ? (a, b) => compareDescending(b, a) : compareDescending);
  }

  function showMore() {
    const batch = filtered.slice(shown, shown + pageSize);
    const fragment = document.createDocumentFragment();
    for (const entry of batch) fragment.append(makeCard(entry));
    grid.append(fragment);
    shown += batch.length;
    galleryBottom.hidden = !filtered.length;
    loadMore.hidden = shown >= filtered.length;
    byId("shown-count").textContent = "已显示 " + number.format(shown) + " / " + number.format(filtered.length) + " 组";
  }

  function renderResults() {
    activeHover?.();
    filtered = snapshotResults();
    shown = 0;
    grid.replaceChildren();
    showMore();
    const assets = filtered.reduce((count, entry) => count + entry.assets.length, 0);
    byId("gallery-title").textContent = state.favoritesOnly ? "我的收藏" : "全部壁纸";
    resultCount.textContent = number.format(filtered.length) + " 组壁纸 · " + number.format(assets) + " 个素材";
    favoritesLink.setAttribute("aria-pressed", String(state.favoritesOnly));
    browseLink.classList.toggle("is-current", !state.favoritesOnly);
    for (const button of collections.children) {
      button.setAttribute("aria-pressed", String(button.dataset.collection === state.collection));
    }
    emptyState.hidden = filtered.length > 0;
    byId("empty-message").textContent = state.favoritesOnly && favoriteKeys.size === 0
      ? "还没有收藏。点亮壁纸卡片上的心形即可收藏。"
      : "没有找到匹配的壁纸。";
  }

  function focusGallery() {
    byId("wallpapers").scrollIntoView({ behavior: motions.matches ? "auto" : "smooth" });
  }

  function clearFilters() {
    state.collection = "all";
    state.favoritesOnly = false;
    search.value = "";
    mediaFilter.value = "all";
    sortFilter.value = "featured";
    renderResults();
  }

  function clearMedia() {
    if (media instanceof HTMLVideoElement) releaseVideo(media);
    mediaStage.replaceChildren();
    media = null;
    mediaError.hidden = true;
  }

  function displaySize(bytes) {
    if (bytes >= 1024 ** 2) return sizeNumber.format(bytes / (1024 ** 2)) + " MB";
    if (bytes >= 1024) return number.format(Math.round(bytes / 1024)) + " KB";
    return number.format(bytes) + " B";
  }

  function extension(asset) {
    return asset.path.split(".").at(-1).toUpperCase();
  }

  function selectVariant(entry, index, play) {
    clearMedia();
    const asset = entry.assets[index];
    const variant = kinds[asset.kind];
    for (const [position, button] of Array.from(variants.children).entries()) {
      button.setAttribute("aria-pressed", String(position === index));
    }
    const url = mediaUrl(asset);
    originalLink.href = url;
    byId("asset-info").textContent = "编号 " + entry.id + " · " + extension(asset) + " · " + displaySize(asset.bytes);
    const element = document.createElement(variant.video ? "video" : "img");
    media = element;
    if (variant.video) {
      element.controls = true;
      element.playsInline = true;
      element.muted = asset.kind === "preview-video";
      element.loop = asset.kind === "preview-video";
      element.preload = "metadata";
      element.poster = entry.cover;
      element.setAttribute("aria-label", variant.label);
    } else {
      element.alt = entry.title + " · " + variant.label;
    }
    element.addEventListener("error", () => {
      if (element !== media) return;
      const fallback = new Image();
      fallback.alt = entry.title + " · 封面";
      fallback.src = entry.cover;
      mediaStage.replaceChildren(fallback);
      media = fallback;
      mediaError.textContent = "这个版本暂时无法在浏览器里显示。可以切换素材版本，或打开原文件。";
      mediaError.hidden = false;
    }, { once: true });
    element.src = url;
    mediaStage.append(element);
    if (variant.video && play) element.play().catch(() => {});
  }

  function displayViewerEntry(entry) {
    currentEntry = entry;
    byId("viewer-collection").textContent = entry.collectionName;
    byId("viewer-title").textContent = entry.title;
    variants.replaceChildren(...entry.assets.map((asset, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button variant";
      button.textContent = kinds[asset.kind].label;
      const otherVersions = entry.assets.some((candidate, position) => position !== index && candidate.kind === asset.kind);
      if (otherVersions) button.textContent += " · " + extension(asset);
      button.addEventListener("click", () => selectVariant(entry, index, true));
      return button;
    }));
    previousButton.disabled = viewerPosition === 0;
    nextButton.disabled = viewerPosition === viewerEntries.length - 1;
    selectVariant(entry, 0, entry.assets[0].kind === "preview-video");
  }

  function openViewer(entry, source) {
    activeHover?.();
    returnFocus = source;
    viewerEntries = filtered.some((candidate) => candidate.key === entry.key) ? filtered : [entry];
    viewerPosition = viewerEntries.findIndex((candidate) => candidate.key === entry.key);
    document.body.classList.add("is-viewing");
    viewer.showModal();
    displayViewerEntry(entry);
  }

  function moveViewer(amount) {
    if (!currentEntry) return;
    const next = viewerPosition + amount;
    if (next < 0 || next >= viewerEntries.length) return;
    viewerPosition = next;
    displayViewerEntry(viewerEntries[viewerPosition]);
  }

  // Gallery controls.
  for (const [slug, label] of [["all", "全部"], ...Object.entries(collectionNames)]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "filter-chip";
    button.dataset.collection = slug;
    button.textContent = label;
    button.addEventListener("click", () => {
      state.collection = slug;
      renderResults();
    });
    collections.append(button);
  }
  browseLink.addEventListener("click", () => {
    if (state.favoritesOnly) {
      state.favoritesOnly = false;
      renderResults();
    }
  });
  favoritesLink.addEventListener("click", () => {
    state.favoritesOnly = !state.favoritesOnly;
    renderResults();
    focusGallery();
  });
  byId("clear-filters").addEventListener("click", clearFilters);
  loadMore.addEventListener("click", showMore);
  search.addEventListener("input", renderResults);
  mediaFilter.addEventListener("change", renderResults);
  sortFilter.addEventListener("change", renderResults);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || viewer.open) return;
    if (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]")) return;
    event.preventDefault();
    search.focus();
  });

  // Viewer controls.
  byId("close-viewer").addEventListener("click", () => viewer.close());
  previousButton.addEventListener("click", () => moveViewer(-1));
  nextButton.addEventListener("click", () => moveViewer(1));
  viewer.addEventListener("close", () => {
    clearMedia();
    currentEntry = null;
    document.body.classList.remove("is-viewing");
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  });
  viewer.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLVideoElement) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    moveViewer(event.key === "ArrowLeft" ? -1 : 1);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) activeHover?.();
  });

  const featured = entryByKey.get(featuredKey);
  const featureButton = byId("play-feature");
  featureButton.disabled = !featured;
  if (featured) featureButton.addEventListener("click", () => openViewer(featured, featureButton));
  renderResults();
})();

