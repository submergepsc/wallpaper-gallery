import { builtinPresets } from "../shared/visual-profile.mjs";
import { carouselDiffLabel } from "./config-comparison.mjs";
import { button, configGroups, field, mountTuning, populateOptions, section } from "./settings-fields.mjs";
import { mountSettingsLibrary } from "./settings-library.mjs";
import { textTags } from "../gallery/curation-controls.mjs";

const byId = (id) => document.getElementById(id);
const tabs = [
  ["now", "当前播放"], ["schedule", "片单与规则"], ["visual", "画面与转场"], ["smart", "智能与性能"], ["library", "GLSL 与诊断"],
];
const themeChoices = [["anime_blue", "动漫蓝调"], ["anime_serial", "动漫合集"], ["black", "暗色系"], ["eyes", "眼眸"]];

function storePatch(store, key, value) {
  const [head, child] = key.split(".");
  store.setCarousel(child ? { [head]: { [child]: value } } : { [head]: value });
}

function editRow(text) {
  const row = document.createElement("div");
  row.className = "settings-actions";
  row.setAttribute("aria-label", text);
  return row;
}

export function mountSettings(store, gallery, player) {
  const dialog = byId("carousel-dialog");
  const tabsNode = byId("settings-tabs");
  const panels = byId("settings-panels");
  const status = byId("settings-status");
  const defaultDiff = byId("settings-default-diff");
  const controls = new Map();
  const pane = new Map();
  const tabButtons = new Map();
  let active = "now";
  let opener;
  let lastEntryId;
  const showStatus = (text) => { status.textContent = text; };

  function activate(id, focus = false) {
    active = id;
    for (const [name, tab] of tabButtons) {
      tab.setAttribute("aria-selected", String(name === id));
      tab.tabIndex = name === id ? 0 : -1;
      pane.get(name).hidden = name !== id;
    }
    if (focus) tabButtons.get(id).focus();
  }

  for (const [id, name] of tabs) {
    const tab = button(name, () => activate(id, true));
    tab.id = "settings-tab-" + id;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "settings-pane-" + id);
    tabButtons.set(id, tab);
    tabsNode.append(tab);
    const panel = document.createElement("div");
    panel.id = "settings-pane-" + id;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", tab.id);
    pane.set(id, panel);
    panels.append(panel);
  }
  tabsNode.addEventListener("keydown", (event) => {
    const index = tabs.findIndex(([id]) => id === active);
    const keys = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 };
    if (!(event.key in keys)) return;
    event.preventDefault();
    activate(tabs[keys[event.key]][0], true);
  });
  activate("now");

  const now = section("当前壁纸");
  const currentImage = new Image();
  currentImage.className = "setting-current-cover";
  currentImage.alt = "";
  now.append(currentImage);
  const actions = editRow("轮播快捷操作");
  const blockCurrent = button("在此浏览器隐藏", player.blocked);
  actions.append(button("上一张", player.previous), button("暂停／继续", player.togglePause),
    button("下一张", () => player.advance()), button("锁定／解锁", player.toggleLock),
    button("收藏／取消", () => { if (player.current) store.toggleFavorite(player.current.id); }),
    blockCurrent, button("打开详情", () => { dialog.close(); player.openDetails(); }),
    button("固定为首页", () => { if (player.current) gallery.setFixed(player.current); }),
    button("加入队列", () => { if (player.current) gallery.queueEntries([player.current.id]); }));
  now.append(actions);
  pane.get("now").append(now);
  const tune = section("单张精调");
  const refreshTuning = mountTuning(store, tune, () => player.current, showStatus);
  pane.get("now").append(tune);
  const meta = section("标题、标签与合集");
  const metaGrid = document.createElement("div");
  metaGrid.className = "editor-grid";
  const title = field("标题", { text: 100 }, "", () => {});
  const tags = field("标签", { text: 360 }, "", () => {});
  metaGrid.append(title.label, tags.label);
  const collections = field("加入手动合集", [], "", () => {});
  metaGrid.append(collections.label);
  meta.append(metaGrid);
  const metaActions = editRow("保存壁纸信息");
  metaActions.append(button("保存标题与标签", async () => {
    const current = player.current;
    if (!current) return;
    const id = current.id;
    const customTags = textTags(tags.input.value);
    try {
      if (store.isAdmin && !store.isLocalWallpaper(id) && !id.startsWith("builtin-")) {
        await store.write("meta", "PUT", { id, title: title.input.value, customTags });
      } else store.localEdit((draft) => { draft.localMeta[id] = { title: title.input.value, customTags }; });
      showStatus("已保存标题与标签");
    } catch (error) { showStatus(error.message); }
  }), button("加入合集", async () => {
    const list = store.collections.find(({ id }) => id === collections.input.value);
    if (!list || !player.current) return;
    try { await store.editCollectionItems(list, [player.current.id], "add"); showStatus("已加入「" + list.name + "」"); }
    catch (error) { showStatus(error.message); }
  }));
  const ratings = editRow("管理员评分");
  for (const score of [1, 2, 3, 4, 5, 0]) {
    const node = button(score ? score + " 星" : "清除评分", async () => {
      if (!player.current || !store.isAdmin) return;
      try {
        await store.write("ratings", "PUT", { id: player.current.id, score: score || null });
        showStatus(score ? "已保存 " + score + " 星" : "已清除评分");
      } catch (error) { showStatus(error.message); }
    });
    if (score) node.setAttribute("aria-pressed", "false");
    node.dataset.score = String(score);
    ratings.append(node);
  }
  meta.append(metaActions, ratings);
  pane.get("now").append(meta);

  function sourceOptions(type) {
    if (type === "featured-top") return [["10", "前 10"], ["20", "前 20"], ["30", "前 30"], ["50", "前 50"],
      ...(store.isAdmin ? [["gte4", "4 星及以上"], ["eq5", "仅 5 星"]] : [])];
    if (type === "theme") return themeChoices;
    if (type === "collection" || type === "smart-collection") {
      const lists = type === "collection" ? store.collections : store.smartCollections;
      return lists.length ? lists.map(({ id, name }) => [id, name]) : [["", "没有可用合集"]];
    }
    return [];
  }

  const groupTitles = { schedule: "播放规则", visual: "画面与转场", smart: "智能与性能" };
  for (const [group, descriptors] of Object.entries(configGroups)) {
    const block = section(groupTitles[group]);
    const grid = document.createElement("div");
    grid.className = "editor-grid";
    for (const [key, label, spec] of descriptors) {
      const control = field(label, spec, "", (value) => {
        if (key === "sourceType") {
          const first = value === "featured-top" ? "30" : sourceOptions(value)[0]?.[0] ?? "";
          store.setCarousel({ sourceType: value, sourceId: first, ...(value === "custom-queue" && { strategy: "sequential" }) });
        } else storePatch(store, key, value);
      });
      controls.set(key, control);
      grid.append(control.label);
    }
    block.append(grid);
    pane.get(group).append(block);
  }
  const queue = section("自定义轮播队列");
  const queueRows = document.createElement("ol");
  queueRows.className = "queue-editor";
  const queueActions = editRow("编辑队列");
  queueActions.append(button("用当前筛选结果替换", () => {
    store.setCarousel({ mode: "rotate", sourceType: "custom-queue", customQueueIds: gallery.results.map(({ id }) => id),
      ...(store.carouselConfig.sourceType !== "custom-queue" && { strategy: "sequential" }) });
    showStatus("已更新轮播队列");
  }), button("清空队列", () => store.setCarousel({ customQueueIds: [] })));
  queue.append(queueActions, queueRows);
  pane.get("schedule").append(queue);

  const library = mountSettingsLibrary(store, player, pane.get("visual"), pane.get("library"), showStatus);
  const publish = byId("publish-carousel");

  function refreshQueue(config) {
    queue.hidden = config.sourceType !== "custom-queue";
    if (queue.hidden) return;
    const ids = config.customQueueIds;
    const signature = ids.map((id) => store.byId.get(id)?.title ?? id).join("|") + "|" + ids.join("|");
    if (queueRows.dataset.signature === signature) return;
    queueRows.dataset.signature = signature;
    queueRows.replaceChildren(...ids.map((id, index) => {
      const row = document.createElement("li");
      const title = document.createElement("span");
      const item = store.byId.get(id);
      title.textContent = item?.title ?? id;
      const thumb = new Image();
      thumb.alt = "";
      thumb.loading = "lazy";
      if (item) thumb.src = item.cover;
      const move = (direction) => {
        const next = [...ids];
        [next[index], next[index + direction]] = [next[index + direction], next[index]];
        store.setCarousel({ customQueueIds: next });
      };
      const up = button("上移", () => move(-1));
      const down = button("下移", () => move(1));
      up.disabled = index === 0;
      down.disabled = index === ids.length - 1;
      row.append(thumb, title, up, down, button("移除", () => store.setCarousel({ customQueueIds: ids.filter((item) => item !== id) })));
      return row;
    }));
  }

  function updatePlayback() {
    if (!dialog.open) return;
    const current = player.current;
    blockCurrent.disabled = !current;
    const localOnly = store.blockScope(current?.id) === "local";
    blockCurrent.textContent = localOnly ? (store.auth.canSyncCloud ? "个人隐藏并跳过" : "在此浏览器隐藏") : "全站拉黑并跳过";
    blockCurrent.title = localOnly ? (store.auth.canSyncCloud ? "个人云端隐藏" : "仅影响此浏览器") : "对所有访客生效";
    const next = [current?.title, player.reason, player.kind, player.historyIndex >= 0 ? "历史第 " + (player.historyIndex + 1) + " 条" : ""].filter(Boolean);
    byId("settings-now").textContent = next.join(" · ");
    if (current?.cover && currentImage.getAttribute("src") !== current.cover) currentImage.src = current.cover;
    currentImage.hidden = !current;
    if (current?.id !== lastEntryId) {
      title.set(current?.title === current?.id ? "" : current?.title);
      tags.set(current?.customTags?.join("，"));
      lastEntryId = current?.id;
      refreshTuning();
    }
    ratings.hidden = !store.isAdmin || !current || current.id.startsWith("builtin-") || store.isLocalWallpaper(current.id);
    for (const star of ratings.children) {
      if (star.dataset.score !== "0") star.setAttribute("aria-pressed", String(Number(star.dataset.score) === store.ratings[current?.id]));
    }
    library.updateDiagnostics();
  }

  function refresh() {
    if (!dialog.open) return;
    const config = store.carouselConfig;
    byId("settings-storage").textContent = store.auth.canSyncCloud ? "个人偏好同步至云端" : "个人偏好存于此浏览器";
    const presets = [...builtinPresets, ...store.server.presets, ...store.local.localPresets].map(({ id, name }) => [id, name]);
    const sources = [["featured-top", "高分精选"], ["all", "全库"], ["favorites", "我的收藏"],
      ...[...store.collections, ...store.smartCollections].map(({ id, name }) => [id, name])];
    const dropDowns = {
      sourceId: sourceOptions(config.sourceType), "scenes.dayPreset": [["", "沿用当前"], ...presets],
      "scenes.nightPreset": [["", "沿用当前"], ...presets], "scenes.daySource": sources, "scenes.nightSource": sources,
    };
    for (const [key, control] of controls) {
      const [head, child] = key.split(".");
      const value = child ? config[head][child] : config[head];
      if (dropDowns[key]) populateOptions(control.input, dropDowns[key], value);
      else if (document.activeElement !== control.input) control.set(value);
    }
    controls.get("sourceId").label.hidden = !dropDowns.sourceId.length;
    for (const key of ["colorMatchMode", "targetHue"]) controls.get(key).label.hidden = config.strategy !== "color-match";
    controls.get("deterministicSeed").label.hidden = config.strategy !== "deterministic";
    for (const key of ["intervalValue", "intervalUnit"]) controls.get(key).label.hidden = config.trigger !== "interval";
    for (const key of ["videoPlayCount", "imageDurationValue", "imageDurationUnit"]) controls.get(key).label.hidden = config.trigger !== "media";
    for (const key of ["scenes.dayStart", "scenes.nightStart", "scenes.dayPreset", "scenes.nightPreset", "scenes.daySource", "scenes.nightSource"]) {
      controls.get(key).label.hidden = !config.scenes.enabled;
    }
    populateOptions(collections.input, [["", "选择合集"], ...store.collections.filter((item) => item.scope === "local" || store.isAdmin)
      .map(({ id, name }) => [id, name])], collections.input.value);
    publish.hidden = !store.isAdmin;
    const changes = store.isAdmin ? store.unpublishedCarouselDiffCount() : 0;
    defaultDiff.hidden = !store.isAdmin;
    defaultDiff.textContent = store.isAdmin ? carouselDiffLabel(changes) : "";
    refreshTuning();
    refreshQueue(config);
    library.refresh();
    updatePlayback();
  }

  byId("close-settings").addEventListener("click", () => dialog.close());
  byId("restore-carousel").addEventListener("click", () => {
    store.resetCarousel();
    showStatus("已恢复站点默认轮播");
  });
  publish.addEventListener("click", async () => {
    if (!store.isAdmin) return;
    publish.disabled = true;
    try { await store.publishCarouselDefault(); showStatus("已保存为全站默认轮播"); }
    catch (error) { showStatus(error.message); }
    finally { publish.disabled = false; }
  });
  dialog.addEventListener("close", () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });

  return {
    open(trigger) {
      if (dialog.open) return;
      opener = trigger;
      showStatus("");
      dialog.showModal();
      refresh();
      player.refreshPlayback();
    },
    refresh,
    updatePlayback,
  };
}
