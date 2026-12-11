import { field, populateOptions } from "../carousel/settings-fields.mjs";
import { selectInterval } from "../gallery/library-state.mjs";
import { normalize } from "../shared/catalog.mjs";
import { cleanTags, LIMIT } from "../shared/schema.mjs";
import { element, studioButton } from "./studio-ui.mjs";

const mediaTypes = [["video", "动态"], ["image", "静态"], ["shader", "GLSL"]];
const scoreOptions = [5, 4, 3, 2, 1].map((score) => [String(score), score + " 星"]);

export function mountStudioBatch(host, store, { canUse, themes, notice, editor, queueEntries }) {
  const root = element("section", "studio-batch");
  const filters = element("div", "studio-panel studio-controls studio-batch-filters");
  const selection = element("div", "studio-toolbar");
  const status = element("p", "studio-count");
  status.setAttribute("role", "status");
  const bar = element("div", "studio-panel studio-batch-actions");
  const results = element("div", "studio-batch-results");
  const inputs = new Map();
  let mode = "table";
  let filtered = [];
  let visibleIds = [];
  let selected = new Set();
  let anchor;
  let busy = false;
  let searchTimer;

  const theme = field("主题", [["", "全部主题"], ...Object.entries(themes)], "", refresh);
  const media = field("媒体", [["", "全部媒体"], ...mediaTypes], "", refresh);
  const rating = field("评分", [["", "全部评分"], ["rated", "已评分"], ["unrated", "未评分"], ...scoreOptions], "", refresh);
  const blacklist = field("黑名单", [["", "全部状态"], ["visible", "未拉黑"], ["blocked", "已拉黑"]], "", refresh);
  const search = field("关键词", { text: 200, placeholder: "标题、编号、标签" }, "", () => {});
  search.input.type = "search";
  search.input.addEventListener("input", (event) => {
    if (!canUse() || event.isComposing) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refresh, 120);
  });
  search.input.addEventListener("compositionend", refresh);
  filters.append(theme.label, media.label, rating.label, blacklist.label, search.label);

  const tableToggle = studioButton("表格", canUse, () => setMode("table"));
  const gridToggle = studioButton("网格", canUse, () => setMode("grid"));
  const selectAll = studioButton("全选当前结果（≤500）", canUse, () => {
    if (busy || filtered.length > LIMIT.batch) return;
    selected = new Set(visibleIds);
    anchor = undefined;
    paintSelection();
  });
  const clear = studioButton("清空选择", canUse, () => {
    selected.clear();
    anchor = undefined;
    paintSelection();
  });
  selection.append(status, tableToggle, gridToggle, selectAll, clear);
  const score = field("批量评分", [...scoreOptions, ["0", "清除评分"]], "5", () => {});
  const tags = field("批量标签", { text: 792, placeholder: "逗号分隔" }, "", paintSelection);
  tags.input.addEventListener("input", paintSelection);
  const lists = field("官方手动合集", [], "", paintSelection);
  const write = (label, handler) => studioButton(label, canUse, () => { void apply(handler); });
  const rate = write("保存评分", async (ids) => {
    await store.rateWallpapers(ids, Number(score.input.value));
    return "已更新 " + ids.length + " 张壁纸的评分";
  });

  const changeTags = (action) => async (ids) => {
    const terms = cleanTags(tags.input.value.split(/[,，]/));
    if (!terms.length) throw new Error("请输入标签。");
    await store.setTags(ids, terms, action);
    return action === "add" ? "已添加标签" : "已移除标签";
  };
  const addTags = write("添加标签", changeTags("add"));
  const removeTags = write("移除标签", changeTags("remove"));

  const editMembers = (action) => async (ids) => {
    const list = store.collections.find((item) => item.scope === "site" && item.id === lists.input.value);
    if (!list) throw new Error("请选择官方手动合集。");
    await store.editCollectionItems(list, ids, action);
    return (action === "add" ? "已加入" : "已移出") + "「" + list.name + "」";
  };
  const addList = write("加入合集", editMembers("add"));
  const removeList = write("移出合集", editMembers("remove"));
  const newList = studioButton("新建合集", canUse, (event) => {
    if (!busy) editor.create({ ids: [...selected], destination: "site", trigger: event.currentTarget });
  });

  const personalQueue = write("加入个人轮播队列", async (ids) => {
    queueEntries(ids);
    await store.flushPreferences();
  });
  const siteQueue = write("加入全站轮播队列", async (ids) => {
    const config = store.siteCarouselDefault;
    const eligible = ids.filter((id) => {
      const shader = store.byId.get(id)?.media.shader;
      return !store.globalBlocked.has(id) && shader?.enabled !== false && shader?.isPublic !== false;
    });
    const queue = [...new Set([...config.customQueueIds, ...eligible])].slice(0, LIMIT.batch);
    const contains = new Set(queue);
    const count = eligible.filter((id) => contains.has(id)).length;
    if (!count) throw new Error("没有可加入全站轮播的壁纸。");
    await store.write("carousel-default", "PUT", {
      ...config, mode: "rotate", sourceType: "custom-queue", customQueueIds: queue,
      ...(config.sourceType !== "custom-queue" && { strategy: "sequential" }),
      ...(queue.some((id) => store.byId.get(id)?.media.shader) && { mediaMode: "mixed-shader" }),
    });
    return "全站轮播队列已纳入所选的 " + count + " / " + ids.length + " 张壁纸";
  });
  const changeBlock = (blocked) => async (ids) => {
    const affected = ids.filter((id) => store.globalBlocked.has(id) !== blocked);
    if (!affected.length) return;
    await store.setBlocked(affected, blocked, "site");
    return (blocked ? "已加入全站黑名单 " : "已从全站黑名单恢复 ") + affected.length + " 张壁纸";
  };
  const block = write("批量全站拉黑", changeBlock(true));
  block.classList.add("is-danger");
  const restore = write("批量恢复", changeBlock(false));
  const group = (...children) => {
    const row = element("div", "studio-actions");
    row.append(...children);
    return row;
  };
  bar.append(group(score.label, rate), group(tags.label, addTags, removeTags),
    group(lists.label, addList, removeList, newList), group(personalQueue, siteQueue, block, restore));

  function setMode(value) {
    mode = value;
    renderResults();
  }

  async function apply(action) {
    if (!canUse() || busy || !selected.size) return;
    const ids = [...selected];
    busy = true;
    paintSelection();
    try {
      const message = await action(ids);
      if (message && canUse()) notice.show(message);
    } catch (error) {
      if (canUse()) notice.show(error.message || "批量操作失败，请重试。");
    } finally {
      busy = false;
      if (canUse()) paintSelection();
    }
  }

  function paintSelection() {
    if (!canUse()) return;
    const ids = [...selected];
    for (const [id, check] of inputs) {
      check.checked = selected.has(id);
      check.disabled = busy;
    }
    status.textContent = filtered.length + " 张结果 · 已选 " + selected.size + (busy ? " · 正在保存…" : "");
    selectAll.disabled = busy || !filtered.length || filtered.length > LIMIT.batch;
    clear.disabled = busy || !selected.size;
    for (const control of [rate, personalQueue, siteQueue, addTags, removeTags, addList, removeList, block, restore]) {
      control.disabled = busy || !selected.size;
    }
    newList.disabled = busy;
    addTags.disabled ||= !tags.input.value.trim();
    removeTags.disabled = addTags.disabled;
    addList.disabled ||= !lists.input.value;
    removeList.disabled = addList.disabled;
    block.disabled ||= ids.every((id) => store.globalBlocked.has(id));
    restore.disabled ||= ids.every((id) => !store.globalBlocked.has(id));
    personalQueue.disabled ||= !store.auth.canSyncCloud;
  }

  function makeItem(entry) {
    const check = element("input");
    check.type = "checkbox";
    check.setAttribute("aria-label", "选择 " + entry.title);
    check.addEventListener("click", (event) => {
      if (!canUse() || busy) { event.preventDefault(); return; }
      selected = selectInterval(visibleIds, selected, anchor, entry.id, check.checked, event.shiftKey);
      anchor = entry.id;
      paintSelection();
    });
    inputs.set(entry.id, check);
    const preview = element("img", "studio-batch-cover");
    preview.loading = "lazy";
    preview.decoding = "async";
    preview.src = entry.cover;
    preview.alt = "";
    const label = element("div", "studio-batch-title");
    const name = element("div");
    name.append(element("strong", "", entry.title), element("small", "", entry.id));
    label.append(preview, name);
    const format = mediaTypes.filter(([type]) => entry.media[type]).map(([, label]) => label).join(" / ");
    const score = store.ratings[entry.id] ?? 0;
    const scoreLabel = score ? score + "★" : "未评分";
    const state = store.globalBlocked.has(entry.id) ? "已拉黑" : entry.media.shader?.enabled === false ? "已停用" : "";
    const themeLabel = entry.collectionName || "—";
    if (mode === "table") {
      const row = element("tr");
      for (const value of [check, label, themeLabel, format, scoreLabel, state || "—"]) {
        const cell = element("td");
        cell.append(value);
        row.append(cell);
      }
      return row;
    }
    const tile = element("li", "studio-batch-tile");
    tile.append(check, label, element("p", "", [themeLabel, format, scoreLabel, state].filter(Boolean).join(" · ")));
    return tile;
  }

  function renderResults() {
    tableToggle.setAttribute("aria-pressed", String(mode === "table"));
    gridToggle.setAttribute("aria-pressed", String(mode === "grid"));
    inputs.clear();
    if (!filtered.length) results.replaceChildren(element("p", "view-empty", "没有符合条件的壁纸"));
    else if (mode === "table") {
      const table = element("table", "studio-table studio-batch-table");
      const head = table.createTHead().insertRow();
      for (const text of ["选择", "壁纸", "主题", "媒体", "评分", "状态"]) head.append(element("th", "", text));
      table.createTBody().append(...filtered.map(makeItem));
      results.replaceChildren(table);
    } else {
      const grid = element("ul", "studio-batch-grid");
      grid.append(...filtered.map(makeItem));
      results.replaceChildren(grid);
    }
    paintSelection();
  }

  function refresh() {
    if (!canUse()) return;
    const words = normalize(search.input.value).trim().split(/\s+/u).filter(Boolean);
    const score = rating.input.value;
    const blocked = blacklist.input.value;
    const scores = store.ratings;
    filtered = store.entries.filter((entry) => {
      if (store.isLocalWallpaper(entry.id)) return false;
      if (theme.input.value && !entry.themes.includes(theme.input.value)) return false;
      if (media.input.value && !entry.media[media.input.value]) return false;
      const value = scores[entry.id] ?? 0;
      if (score && (score === "unrated" ? value !== 0 : score === "rated" ? value === 0 : value !== Number(score))) return false;
      if (blocked && store.globalBlocked.has(entry.id) !== (blocked === "blocked")) return false;
      return words.every((word) => entry.terms.includes(word));
    });
    visibleIds = filtered.map(({ id }) => id);
    const visible = new Set(visibleIds);
    selected = new Set([...selected].filter((id) => visible.has(id)));
    if (!visible.has(anchor)) anchor = undefined;
    populateOptions(lists.input, [["", "选择合集"], ...store.collections.filter(({ scope }) => scope === "site")
      .map(({ id, name }) => [id, name])], lists.input.value);
    renderResults();
  }

  root.append(filters, selection, bar, results);
  host.append(root);
  refresh();
  return { refresh, leave() { clearTimeout(searchTimer); } };
}
