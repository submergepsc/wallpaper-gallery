import { field } from "../carousel/settings-fields.mjs";
import { mountShaderPreview } from "../carousel/shader-renderer.mjs";
import { isVideoCandidate, mediaPlan } from "../shared/media-plan.mjs";
import { releaseVideo } from "../shared/media.mjs";
import { cleanTags } from "../shared/schema.mjs";
import { detailRows, element, studioButton } from "./studio-ui.mjs";

export function filterTriageQueue(entries, source = "unrated", { ratings = {}, meta = {}, blocked = new Set() } = {}) {
  return entries.filter((entry) => {
    if (blocked.has(entry.id)) return false;
    const score = ratings[entry.id] ?? 0;
    if (source === "unrated") return score === 0;
    if (source === "low") return score >= 1 && score <= 2;
    if (source === "untitled") return !meta[entry.id]?.title?.trim();
    if (source.startsWith("theme:")) return entry.themes.includes(source.slice(6));
    return source === "all";
  });
}

export function createTriageUndoStack() {
  const entries = [];
  return {
    push: (operation) => entries.push(operation),
    get size() { return entries.length; },
    async undo({ setRating, setBlocked, restoreCursor }) {
      const operation = entries.at(-1);
      if (!operation) return false;
      if (operation.type === "rating") await setRating(operation.id, operation.previousScore);
      else await setBlocked([operation.id], false, "site");
      entries.pop();
      restoreCursor(operation);
      return true;
    },
  };
}

const mediaNames = {
  "original-video": "原片 MP4", "preview-video": "预览 MP4", "original-image": "静态原图", cover: "封面", shader: "GLSL",
};
const keys = [
  ["1–5", "评分并前进"], ["0", "清星"], ["B", "拉黑并前进"], ["F", "收藏"], ["← / →", "上一张 / 下一张"],
  ["Space", "播放 / 暂停"], ["T", "编辑标题与标签"], ["Z", "撤销评分或拉黑"],
];

function mountPreview(host, store, quality, updateSize) {
  let current;
  let video;
  let cleanup;
  let fallback;
  const shader = mountShaderPreview(host, (error) => { if (error) fallback?.(); });

  function release() {
    cleanup?.abort();
    cleanup = undefined;
    fallback = undefined;
    shader.stop();
    if (video) releaseVideo(video);
    video = undefined;
    host.replaceChildren();
  }

  function show(entry) {
    const identity = entry ? JSON.stringify([entry.id, entry.media.shader]) : "";
    if (identity === current) return;
    current = identity;
    release();
    if (!entry) { quality.textContent = ""; return; }
    updateSize(entry.visual ? entry.visual.w + " × " + entry.visual.h + "（封面）" : "—");
    const candidates = mediaPlan(entry, { quality: "hd", assetUrl: (asset) => store.assetUrl(asset), connection: navigator.connection });
    function next(index) {
      release();
      const candidate = candidates[index];
      if (!candidate) {
        host.append(element("p", "studio-media-empty", "此壁纸暂时无法预览"));
        quality.textContent = "媒体不可用";
        return;
      }
      quality.textContent = mediaNames[candidate.kind];
      if (candidate.kind === "shader") {
        let starting = true;
        fallback = () => { if (!starting) next(index + 1); };
        const ready = shader.start(candidate.shader);
        starting = false;
        if (!ready) next(index + 1);
        return;
      }
      cleanup = new AbortController();
      const signal = cleanup.signal;
      const motion = isVideoCandidate(candidate.kind);
      const media = motion ? element("video") : element("img");
      media.addEventListener("error", () => next(index + 1), { once: true, signal });
      if (motion) {
        video = media;
        video.controls = video.muted = video.loop = video.autoplay = video.playsInline = true;
        video.poster = entry.cover;
        video.preload = "auto";
        video.addEventListener("loadedmetadata", () => updateSize(video.videoWidth + " × " + video.videoHeight), { once: true, signal });
      } else {
        media.alt = entry.title;
        media.addEventListener("load", () => updateSize(media.naturalWidth + " × " + media.naturalHeight), { once: true, signal });
      }
      host.append(media);
      media.src = candidate.url;
    }
    next(0);
  }

  return {
    show, release,
    togglePlayback() {
      if (!video) return;
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
    },
  };
}

export function mountTriageDeck(host, store, { canUse, themes }) {
  const undoStack = createTriageUndoStack();
  const root = element("section", "studio-triage");
  const toolbar = element("div", "studio-toolbar");
  const progress = element("progress", "studio-progress");
  progress.setAttribute("aria-label", "审片进度");
  const counters = element("p", "studio-count");
  counters.setAttribute("role", "status");
  const position = element("span", "studio-index");
  const progressGroup = element("div", "studio-triage-progress");
  progressGroup.append(counters, position, progress);
  const stage = element("div", "studio-triage-stage");
  stage.tabIndex = 0;
  stage.setAttribute("aria-label", "审片预览舞台");
  const media = element("div", "studio-triage-media");
  const nowPlaying = element("span", "studio-media-label");
  stage.append(media, nowPlaying);
  const columns = element("div", "studio-triage-columns");
  const info = element("aside", "studio-panel studio-triage-info");
  const title = element("h2");
  const details = element("dl", "studio-details");
  const palette = element("div", "studio-swatches");
  const resolution = element("span");
  const actions = element("div", "studio-actions");
  const keysList = element("dl", "studio-keys");
  detailRows(keysList, keys.map(([key, caption]) => [caption, element("kbd", "", key)]));
  const status = element("p", "studio-message");
  status.setAttribute("role", "status");

  let busy = false;
  let editing = false;
  let session;
  const preview = mountPreview(media, store, nowPlaying, (value) => { resolution.textContent = value; });
  const current = () => store.byId.get(session.ids[session.cursor]);
  const available = (id) => store.byId.has(id) && !store.globalBlocked.has(id);
  const entryAction = () => canUse() && !busy && !editing && current();
  const source = field("审片队列", [["unrated", "全部未评分"], ["all", "全部壁纸"],
    ...Object.entries(themes).map(([key, name]) => ["theme:" + key, name]),
    ["low", "1–2 星复核"], ["untitled", "缺少自定义标题"]], "unrated", (value) => {
    if (!canUse() || busy) return;
    selectSource(value);
    stage.focus({ preventScroll: true });
  });

  function selectSource(key) {
    const queue = filterTriageQueue(store.entries.filter(({ id }) => !store.isLocalWallpaper(id)), key, {
      ratings: store.ratings, meta: store.server.meta, blocked: store.globalBlocked,
    });
    session = { key, ids: queue.map(({ id }) => id), reviewed: new Set(), cursor: 0 };
    closeEditor();
    status.textContent = "";
    paint();
  }

  function step(direction) {
    if (!canUse() || busy || editing) return;
    move(direction);
    status.textContent = "";
    paint();
  }

  function move(direction) {
    const { ids, cursor } = session;
    let next = cursor + direction;
    while (next >= 0 && next < ids.length && !available(ids[next])) next += direction;
    if (next >= 0 && next <= ids.length) session.cursor = next;
  }

  const back = studioButton("上一张", canUse, () => step(-1));
  const forward = studioButton("下一张", canUse, () => step(1));
  const undo = studioButton("撤销", canUse, () => { void reverse(); });
  toolbar.append(source.label, progressGroup, back, forward, undo);

  async function run(action) {
    if (!canUse() || busy) return;
    busy = true;
    status.textContent = "正在写入云端…";
    paint();
    try { await action(); }
    catch (error) { if (canUse()) status.textContent = error.message || "云端写入失败，请重试。"; }
    finally { busy = false; if (canUse()) paint(); }
  }

  async function review(type, score) {
    const entry = entryAction();
    if (!entry) return;
    const { id } = entry;
    const operation = { type, id, previousScore: store.ratings[id] ?? 0, session, wasReviewed: session.reviewed.has(id) };
    await run(async () => {
      if (type === "rating") await store.setRating(id, score);
      else await store.setBlocked([id], true, "site");
      if (!canUse()) return;
      undoStack.push(operation);
      session.reviewed.add(id);
      status.textContent = type === "blacklist" ? "已加入全站黑名单" : score ? "已保存 " + score + " 星" : "已清除评分";
      if (type === "blacklist" || score > 0) move(1);
    });
  }

  async function reverse() {
    if (!undoStack.size || editing) return;
    await run(async () => {
      await undoStack.undo({
        setRating: (id, score) => store.setRating(id, score),
        setBlocked: (ids, blocked, scope) => store.setBlocked(ids, blocked, scope),
        restoreCursor(operation) {
          if (!canUse()) return;
          session = operation.session;
          session.cursor = session.ids.indexOf(operation.id);
          if (!operation.wasReviewed) session.reviewed.delete(operation.id);
          source.set(session.key);
          status.textContent = "已撤销";
          stage.focus({ preventScroll: true });
        },
      });
    });
  }

  function toggleFavorite() {
    const item = entryAction();
    if (item && store.auth.canSyncCloud) store.toggleFavorite(item.id);
  }

  const stars = [1, 2, 3, 4, 5].map((score) => studioButton(score + "★", canUse, () => { void review("rating", score); }));
  const clear = studioButton("清星", canUse, () => { void review("rating", 0); });
  const favorite = studioButton("收藏", canUse, toggleFavorite);
  const block = studioButton("全站拉黑", canUse, () => { void review("blacklist"); });
  block.classList.add("is-danger");
  const edit = studioButton("编辑标题与标签", canUse, openEditor);
  actions.append(...stars, clear, favorite, block, edit);

  const editor = element("form", "studio-edit-form");
  const editFields = element("fieldset", "studio-controls");
  const customTitle = field("自定义标题", { text: 100 }, "", () => {});
  const tags = field("标签（逗号分隔）", { text: 792 }, "", () => {});
  const editActions = element("div", "studio-actions");
  const save = element("button", "button compact is-primary", "保存");
  save.type = "submit";
  editActions.append(save, studioButton("取消", canUse, () => closeEditor(true)));
  editFields.append(customTitle.label, tags.label, editActions);
  editor.append(editFields);

  function openEditor() {
    const entry = entryAction();
    if (!entry) return;
    customTitle.set(store.server.meta[entry.id]?.title ?? "");
    tags.set(entry.customTags.join("，"));
    editing = true;
    paint();
    customTitle.input.focus();
  }

  function closeEditor(focus = false) {
    editing = false;
    editor.hidden = true;
    if (focus) {
      document.activeElement?.blur();
      stage.focus({ preventScroll: true });
      paint();
    }
  }

  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!canUse() || busy || !editing || !current()) return;
    const id = current().id;
    void run(async () => {
      await store.saveWallMeta(id, { title: customTitle.input.value, customTags: cleanTags(tags.input.value.split(/[,，]/)) });
      if (canUse()) {
        closeEditor(true);
        status.textContent = "已保存标题与标签";
      }
    });
  });
  editor.addEventListener("keydown", (event) => {
    if (canUse() && !busy && !event.isComposing && event.key === "Escape") {
      event.preventDefault();
      closeEditor(true);
    }
  });

  function paint() {
    if (!canUse()) return;
    const { ids, reviewed, cursor } = session;
    if (!busy && ids[cursor] && !available(ids[cursor])) move(1);
    const entry = current();
    const total = ids.length;
    const pending = ids.filter((id) => available(id) && !reviewed.has(id)).length;
    counters.textContent = "已审 " + reviewed.size + " · 待审 " + pending;
    position.textContent = (entry ? session.cursor + 1 : "—") + " / " + total;
    progress.max = reviewed.size + pending || 1;
    progress.value = reviewed.size;
    source.input.disabled = busy;
    back.disabled = busy || editing || !ids.slice(0, session.cursor).some(available);
    forward.disabled = busy || editing || !entry;
    undo.disabled = busy || editing || !undoStack.size;
    actions.hidden = !entry;
    for (const control of actions.children) control.disabled = busy || editing;
    favorite.disabled ||= !store.auth.canSyncCloud;
    editor.hidden = !editing || !entry;
    editFields.disabled = busy;
    preview.show(entry);
    if (!entry) {
      title.textContent = pending ? "已到队列末尾" : "暂无待审壁纸";
      details.replaceChildren();
      media.replaceChildren(element("p", "studio-media-empty", pending ? "按 ← 返回队列" : "选择审片队列"));
      return;
    }
    title.textContent = entry.title;
    const score = store.ratings[entry.id] ?? 0;
    const owned = store.favoriteIds.has(entry.id);
    const variants = [...new Set([entry.media.video, entry.previewVideo, entry.media.image].filter(Boolean))].map(({ kind, bytes }) => {
      const name = { wallpaper: "原片 MP4", "preview-video": "预览 MP4", image: "原图", "preview-image": "预览图" }[kind] ?? kind;
      return bytes ? name + " · " + (bytes / 1048576).toFixed(1) + " MiB" : name;
    });
    palette.replaceChildren(...(entry.visual?.palette ?? []).filter((value) => /^#[\da-f]{6}$/i.test(value)).map((color) => {
      const swatch = element("span", "studio-swatch");
      swatch.style.backgroundColor = color;
      swatch.title = color;
      swatch.setAttribute("aria-label", color);
      return swatch;
    }));
    detailRows(details, [
      ["主题", entry.collectionName || "—"], ["编号", entry.id], ["分辨率", resolution],
      ["媒体", variants.join(" / ") || "GLSL"], ["主色", palette.childElementCount ? palette : "—"],
      ["当前评分", score ? score + " 星" : "未评分"], ["云端收藏", owned ? "已收藏" : "未收藏"],
      ["自定义标题", store.server.meta[entry.id]?.title || "—"], ["标签", entry.customTags.join("、") || "—"],
    ]);
    stars.forEach((star, offset) => star.setAttribute("aria-pressed", String(score === offset + 1)));
    favorite.textContent = owned ? "取消收藏" : "收藏";
    favorite.setAttribute("aria-pressed", String(owned));
  }

  const shortcuts = element("details", "studio-shortcut-list");
  shortcuts.open = true;
  shortcuts.append(element("summary", "", "键盘快捷键"), keysList);
  info.append(title, details, actions, editor, status, shortcuts);
  columns.append(stage, info);
  root.append(toolbar, columns);
  host.append(root);
  selectSource("unrated");

  return {
    refresh: paint,
    leave: preview.release,
    handleKey(event, key) {
      if (!canUse() || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        document.querySelector("dialog[open]") || document.activeElement?.closest("input, textarea, select, [contenteditable]")) return false;
      if (key === " ") {
        if (!event.repeat && !busy) preview.togglePlayback();
        return true;
      }
      if (busy) return false;
      if (/^[0-5]$/.test(key)) void review("rating", Number(key));
      else if (key === "b") void review("blacklist");
      else if (key === "f") toggleFavorite();
      else if (key === "arrowleft" || key === "arrowright") step(key === "arrowleft" ? -1 : 1);
      else if (key === "t") openEditor();
      else if (key === "z") void reverse();
      else return false;
      return true;
    },
  };
}
