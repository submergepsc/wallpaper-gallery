import { button, mountTuning } from "../carousel/settings-fields.mjs";
import { shaderLayer } from "../carousel/shader-renderer.mjs";
import { canRate, makeRatingActions, originalAsset, paintFavorite, paintRating, textTags } from "../gallery/curation-controls.mjs";
import { focusCrop, focusFromPoint } from "../shared/focus.mjs";
import { releaseVideo } from "../shared/media.mjs";
import { downloadWallpaper, resolveDownloadTarget } from "./download.mjs";

const byId = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const focusSteps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function mountFocusPicker(container, store, getEntry) {
  const figure = document.createElement("figure");
  figure.className = "focus-picker";
  const surface = document.createElement("div");
  surface.className = "focus-surface";
  surface.tabIndex = 0;
  surface.setAttribute("role", "group");
  surface.setAttribute("aria-label", "构图焦点。拖动准星，或使用方向键微调。");
  const image = new Image();
  image.alt = "";
  image.draggable = false;
  const frame = document.createElement("span");
  frame.className = "focus-frame";
  const reticle = document.createElement("span");
  reticle.className = "focus-reticle";
  const preview = document.createElement("div");
  preview.className = "focus-preview";
  preview.setAttribute("aria-hidden", "true");
  const cropped = new Image();
  cropped.alt = "";
  cropped.draggable = false;
  preview.append(cropped);
  const caption = document.createElement("figcaption");
  const hint = document.createElement("span");
  hint.textContent = "16:9 裁剪预览";
  const position = document.createElement("output");
  position.setAttribute("aria-live", "off");
  caption.append(hint, position);
  surface.append(image, frame, reticle);
  figure.append(caption, surface, preview);
  container.append(figure);
  let shown;
  let pointer;
  let ratio = 16 / 9;

  function paint(tuning) {
    const { focusX, focusY } = tuning;
    surface.style.setProperty("--focus-ratio", ratio);
    figure.style.setProperty("--focus-x", focusX + "%");
    figure.style.setProperty("--focus-y", focusY + "%");
    const crop = focusCrop(ratio, tuning);
    for (const [key, value] of Object.entries(crop)) frame.style[key] = value + "%";
    position.value = "X " + Math.round(focusX) + "% · Y " + Math.round(focusY) + "%";
  }

  function update() {
    const entry = getEntry();
    figure.hidden = !entry?.cover;
    if (!entry?.cover) return;
    if (shown !== entry.cover) {
      shown = entry.cover;
      ratio = entry.visual?.w && entry.visual?.h ? entry.visual.w / entry.visual.h : 16 / 9;
      image.src = shown;
      cropped.src = shown;
    }
    paint(store.tuning(entry.id));
  }

  image.addEventListener("load", () => {
    if (!image.naturalWidth || !image.naturalHeight) return;
    ratio = image.naturalWidth / image.naturalHeight;
    update();
  });

  function commit(focus) {
    const entry = getEntry();
    if (!entry) return;
    const previous = store.tuning(entry.id);
    if (previous.focusX !== focus.focusX || previous.focusY !== focus.focusY) store.setTuning(entry.id, focus);
  }

  function drag(event) {
    commit(focusFromPoint(event.clientX, event.clientY, surface.getBoundingClientRect()));
  }

  surface.addEventListener("pointerdown", (event) => {
    if (pointer !== undefined || event.button !== 0) return;
    pointer = event.pointerId;
    surface.setPointerCapture(pointer);
    drag(event);
  });
  surface.addEventListener("pointermove", (event) => { if (event.pointerId === pointer) drag(event); });
  surface.addEventListener("pointerup", (event) => { if (event.pointerId === pointer) drag(event); });
  surface.addEventListener("lostpointercapture", () => { pointer = undefined; });
  surface.addEventListener("keydown", (event) => {
    const step = focusSteps[event.key];
    const entry = getEntry();
    if (!step || !entry || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    const { focusX, focusY } = store.tuning(entry.id);
    const pace = event.shiftKey ? 10 : 1;
    commit(focusFromPoint(focusX + step[0] * pace, focusY + step[1] * pace, { left: 0, top: 0, width: 100, height: 100 }));
  });

  return update;
}

function mediaVariants(entry) {
  const { video, image, shader } = entry.media;
  const preview = entry.previewVideo ?? (video?.kind === "preview-video" ? video : null);
  const choices = [];
  if (video && video.kind !== "preview-video") choices.push({ kind: "original-video", label: "动态原片", asset: video });
  if (preview) choices.push({ kind: "preview-video", label: "动态预览", asset: preview });
  if (image) choices.push(image.kind === "preview-image"
    ? { kind: "preview-image", label: "静态预览", asset: image }
    : { kind: "original-image", label: "静态原图", asset: image });
  if (shader) choices.push({ kind: "shader", label: "GLSL 着色器", shader });
  return choices;
}

function fileSize(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes >= 1024 ** 2) return number.format(bytes / 1024 ** 2) + " MB";
  if (bytes >= 1024) return number.format(bytes / 1024) + " KB";
  return number.format(bytes) + " B";
}

export function mountViewerDialog(store, { editor, notice, play, blockEntries, rate, ratingPending, fallbackFocus }) {
  const dialog = byId("viewer");
  const stage = byId("media-stage");
  const variants = byId("variants");
  const mediaError = byId("media-error");
  const originalLink = byId("original-link");
  const download = byId("viewer-download");
  const sidebar = byId("viewer-sidebar");
  const edit = byId("viewer-edit");
  const title = byId("viewer-title");
  const ratingEditor = byId("rating-editor");
  const status = byId("rating-status");
  const favorite = byId("viewer-favorite");
  const previous = byId("previous-wall");
  const next = byId("next-wall");
  const block = byId("viewer-block");
  const playButton = byId("viewer-play");
  const form = byId("wall-meta-form");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let id;
  let ids = [];
  let returnFocus;
  let returnId;
  let preferredKind;
  let choices = [];
  let downloadKind;
  let media;
  let stopShader;
  let blocking;

  const item = () => store.byId.get(id);
  const showStatus = (message = "") => {
    status.textContent = message;
    status.hidden = !message;
  };
  const scope = () => store.blockScope(id);
  const rating = makeRatingActions(saveRating);
  ratingEditor.append(rating);
  const tuning = byId("viewer-tuning");
  const paintFocus = mountFocusPicker(tuning, store, item);
  const paintTuning = mountTuning(store, tuning, item, showStatus, { focusSliders: false, publishSite: false });

  function updateTuning() {
    const prefs = store.tuning(id);
    stage.style.setProperty("--viewer-dim", prefs.dimOffset / 100);
    if (media instanceof HTMLVideoElement) media.playbackRate = prefs.speed;
    paintFocus();
    paintTuning();
  }

  function stopMedia() {
    const previousMedia = media;
    media = null;
    stopShader?.();
    stopShader = null;
    if (previousMedia instanceof HTMLVideoElement) releaseVideo(previousMedia);
    stage.replaceChildren();
  }

  function showShader(shader, onFailure) {
    let animation;
    try {
      const layer = shaderLayer(shader, { onError: onFailure });
      stage.append(layer.canvas);
      const started = performance.now();
      let last = 0;
      const draw = (now) => {
        animation = undefined;
        if (document.hidden || !dialog.open || reduced.matches) return;
        if (now - last >= 1000 / store.carouselConfig.smart.fpsLimit - .5) {
          layer.draw((now - started) / 1000);
          last = now;
        }
        if (stage.contains(layer.canvas)) animation = requestAnimationFrame(draw);
      };
      const wake = () => {
        if (!animation && !reduced.matches && !document.hidden && dialog.open) animation = requestAnimationFrame(draw);
      };
      stopShader = () => {
        cancelAnimationFrame(animation);
        layer.dispose();
        document.removeEventListener("visibilitychange", wake);
      };
      layer.draw();
      document.addEventListener("visibilitychange", wake);
      wake();
    } catch {
      onFailure();
    }
  }

  function paintMediaFacts(entry, choice, dimensions = entry.visual) {
    const asset = choice.asset;
    const format = asset?.path.split(".").at(-1).toUpperCase() ?? (choice.shader ? "GLSL" : "封面");
    const resolution = dimensions?.w && dimensions?.h ? dimensions.w + "×" + dimensions.h : "";
    byId("asset-info").textContent = [resolution, format, fileSize(asset?.bytes)].filter(Boolean).join(" · ");
  }

  function showMedia(entry, index, failed = []) {
    stopMedia();
    const choice = choices[index] ?? { kind: "cover", label: "静态封面" };
    for (const control of variants.children) control.setAttribute("aria-pressed", String(control.dataset.kind === choice.kind));
    downloadKind = failed[0]?.kind ?? choice.kind;
    const asset = originalAsset(entry, downloadKind);
    originalLink.hidden = !asset;
    download.hidden = !resolveDownloadTarget(store, entry, downloadKind);
    if (asset) {
      originalLink.href = store.assetUrl(asset);
      originalLink.textContent = asset.kind.startsWith("preview-") ? "打开预览文件" : "打开原文件";
    }
    paintMediaFacts(entry, choice);
    mediaError.hidden = !failed.length;
    mediaError.textContent = failed.length ? failed.map(({ label }) => label).join("、") + "加载失败，已切换到" + choice.label + "。" : "";
    const fail = () => showMedia(entry, index + 1, [...failed, choice]);
    if (choice.shader) {
      showShader(choice.shader, fail);
      return;
    }
    const video = choice.kind.endsWith("-video");
    const element = document.createElement(video ? "video" : "img");
    media = element;
    if (video) {
      element.controls = true;
      element.playsInline = true;
      element.muted = true;
      element.loop = true;
      element.preload = "metadata";
      if (entry.cover) element.poster = entry.cover;
      element.setAttribute("aria-label", choice.label);
    } else element.alt = entry.title;
    element.addEventListener(video ? "loadedmetadata" : "load", () => {
      if (media !== element) return;
      paintMediaFacts(entry, choice, { w: video ? element.videoWidth : element.naturalWidth,
        h: video ? element.videoHeight : element.naturalHeight });
    }, { once: true });
    element.addEventListener("error", () => {
      if (media !== element) return;
      if (choice.kind !== "cover") fail();
      else {
        stopMedia();
        mediaError.textContent = "媒体与封面暂时无法显示，可尝试打开原文件。";
        mediaError.hidden = false;
      }
    }, { once: true });
    const url = choice.asset ? store.assetUrl(choice.asset) : entry.cover;
    if (!url) {
      mediaError.textContent = "暂无可预览的媒体。";
      mediaError.hidden = false;
      media = null;
      return;
    }
    element.src = url;
    stage.append(element);
    updateTuning();
    if (video) void element.play().catch(() => {});
  }

  function paintActions() {
    const entry = item();
    if (!entry) return;
    paintFavorite(favorite, entry, store.favoriteIds.has(id), true);
    ratingEditor.hidden = !canRate(store, id);
    if (!ratingEditor.hidden) paintRating(rating, store.ratings[id] ?? 0, ratingPending(id));
    const site = scope() === "site";
    block.textContent = site ? "全站拉黑并下一组" : store.auth.canSyncCloud ? "个人隐藏并下一组" : "在此浏览器隐藏并下一组";
    block.disabled = blocking === id || (site ? store.globalBlocked : store.localBlocked).has(id);
    playButton.disabled = store.hiddenIds.has(id);
    const at = ids.indexOf(id);
    previous.disabled = at <= 0;
    next.disabled = at >= ids.length - 1;
  }

  function setSidebar(open) {
    sidebar.hidden = !open;
    edit.setAttribute("aria-expanded", String(open));
    if (open && matchMedia("(max-width: 900px)").matches) sidebar.scrollIntoView({ block: "start" });
  }

  function showEntry(nextId, mode) {
    id = nextId;
    const entry = item();
    showStatus();
    title.textContent = entry.title;
    byId("viewer-collection").textContent = entry.collectionName;
    const { palette, luma } = entry.visual ?? {};
    const colors = (palette ?? []).filter((hex) => /^#[0-9a-f]{6}$/i.test(hex)).slice(0, 4);
    const paletteNode = byId("viewer-palette");
    paletteNode.hidden = !colors.length;
    paletteNode.replaceChildren(...colors.map((hex) => {
      const dot = document.createElement("span");
      dot.style.backgroundColor = hex;
      dot.title = hex;
      return dot;
    }));
    byId("viewer-luma").textContent = Number.isFinite(luma) ? "感知亮度 " + luma.toFixed(3) : "";
    const storage = byId("viewer-storage");
    storage.textContent = store.auth.canSyncCloud ? "修改自动保存至云端 D1" : "微调仅保存于当前浏览器";
    storage.dataset.scope = store.auth.canSyncCloud ? "site" : "local";
    form.elements.namedItem("title").value = entry.title === id ? "" : entry.title;
    form.elements.tags.value = entry.customTags.join("，");
    paintActions();
    updateTuning();

    choices = mediaVariants(entry);
    const family = mode?.split("-").at(-1);
    const index = choices.findIndex(({ kind }) => kind === mode);
    const related = index === -1 ? choices.findIndex(({ kind }) => kind.endsWith(family ?? "")) : index;
    variants.replaceChildren(...choices.map((choice, at) => {
      const control = button(choice.label, () => { preferredKind = choice.kind; showMedia(entry, at); });
      control.classList.add("variant");
      control.dataset.kind = choice.kind;
      return control;
    }));
    showMedia(entry, Math.max(0, related));
  }

  function open(wallpaperId, source, mode, group = store.liveEntries.map((entry) => entry.id)) {
    if (!store.byId.has(wallpaperId)) return;
    returnFocus = source;
    returnId = wallpaperId;
    ids = [...new Set(group)].filter((key) => store.byId.has(key));
    if (!ids.includes(wallpaperId)) ids.unshift(wallpaperId);
    preferredKind = mode;
    if (!dialog.open) {
      setSidebar(false);
      document.body.classList.add("is-viewing");
      dialog.showModal();
      dialog.dispatchEvent(new Event("wallpaper-viewer-open", { bubbles: true }));
    }
    showEntry(wallpaperId, preferredKind);
  }

  function move(amount) {
    const target = ids[ids.indexOf(id) + amount];
    if (target && store.byId.has(target)) showEntry(target, preferredKind);
  }

  function close() {
    if (!dialog.open) return;
    stopMedia();
    dialog.close();
  }

  async function saveRating(score) {
    if (!id || !canRate(store, id) || ratingPending(id)) return;
    const rated = id;
    try {
      await rate([rated], score);
      if (id === rated) {
        if (sidebar.hidden) notice.show(score ? "已保存 " + score + " 星" : "已清除评分");
        else showStatus(score ? "已保存 " + score + " 星" : "已清除评分");
      }
    } catch (error) {
      if (id !== rated || sidebar.hidden) notice.show(error.message || "评分保存失败。");
      else showStatus(error.message || "评分保存失败。");
    }
  }

  async function hideCurrent() {
    if (!id || block.disabled) return;
    const hidden = id;
    const at = ids.indexOf(hidden);
    blocking = hidden;
    paintActions();
    try {
      if (!await blockEntries([hidden], scope()) || id !== hidden || !dialog.open) return;
      ids = ids.filter((key) => store.byId.has(key) && !store.hiddenIds.has(key));
      const target = ids[Math.min(at, ids.length - 1)];
      if (target) showEntry(target, preferredKind);
      else close();
    } finally {
      blocking = undefined;
      if (dialog.open) paintActions();
    }
  }

  byId("close-viewer").addEventListener("click", close);
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  edit.addEventListener("click", () => setSidebar(sidebar.hidden));
  block.addEventListener("click", hideCurrent);
  byId("viewer-add-list").addEventListener("click", (event) => { if (id) editor.openPicker(event.currentTarget, [id]); });
  playButton.addEventListener("click", () => {
    const target = id;
    if (target && !store.hiddenIds.has(target)) { close(); play(target); }
  });
  favorite.addEventListener("click", () => { if (id) store.toggleFavorite(id); });
  download.addEventListener("click", () => {
    void downloadWallpaper(store, item(), { kind: downloadKind, trigger: download, notice });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!id) return;
    const edited = id;
    const title = form.elements.namedItem("title").value;
    const customTags = textTags(form.elements.tags.value);
    event.submitter.disabled = true;
    try {
      if (store.isAdmin && !store.isLocalWallpaper(edited)) await store.write("meta", "PUT", { id: edited, title, customTags });
      else store.localEdit((draft) => { draft.localMeta[edited] = { title, customTags }; });
      if (id === edited) showStatus("已保存标题与标签");
    } catch (error) {
      if (id === edited) showStatus(error.message || "标题与标签保存失败。");
    } finally {
      event.submitter.disabled = false;
    }
  });

  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    stopMedia();
    id = undefined;
    ids = [];
    document.body.classList.remove("is-viewing");
    const target = returnFocus?.isConnected ? returnFocus : fallbackFocus(returnId);
    if (target && !target.closest("[hidden]")) target.focus({ preventScroll: true });
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !id) return;
    const key = event.key.toLowerCase();
    if (event.target.closest?.("input, select, textarea, [contenteditable]")) {
      if (key === "escape") { event.preventDefault(); edit.focus(); }
      return;
    }
    if (event.repeat && key !== "arrowleft" && key !== "arrowright" || event.target.closest?.("video")) return;
    if (key === "arrowleft" || key === "arrowright") move(key === "arrowleft" ? -1 : 1);
    else if (key === "f") store.toggleFavorite(id);
    else if (key === "b") void hideCurrent();
    else if (key === "t") setSidebar(sidebar.hidden);
    else if (/^[0-5]$/.test(key) && canRate(store, id)) void saveRating(Number(key) || null);
    else if (key === " " && media instanceof HTMLVideoElement && !event.target.closest?.("button, a")) {
      if (media.paused) void media.play().catch(() => {});
      else media.pause();
    } else return;
    event.preventDefault();
  });

  store.subscribe((event) => {
    if (!dialog.open || !id || ["history", "error", "cloud-sync"].includes(event)) return;
    if (!item() || event === "auth") { close(); return; }
    if (event === "tuning" || event === "carousel") { updateTuning(); return; }
    title.textContent = item().title;
    paintActions();
  });

  return { open, close, get isOpen() { return dialog.open; }, paintActions };
}
