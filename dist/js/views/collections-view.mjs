import { button } from "../carousel/settings-fields.mjs";
import { buildRoute, collectionTabs } from "../router.mjs";
import { pickCollageCovers } from "../shared/collections.mjs";
import { buildConfig } from "../state/config-transfer.mjs";
import { downloadBlob, downloadWallpaper, resolveDownloadTarget } from "../ui/download.mjs";

const labels = { favorites: "我的收藏", lists: "合集与智能合集", hidden: "屏蔽与黑名单" };
const blockedDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

function node(tag, name, text) {
  const element = document.createElement(tag);
  if (name) element.className = name;
  if (text) element.textContent = text;
  return element;
}

function link(text, view, query) {
  const element = node("a", "button compact", text);
  element.href = buildRoute(view, query);
  return element;
}

function image(src) {
  const cover = new Image();
  cover.alt = "";
  cover.loading = "lazy";
  cover.decoding = "async";
  cover.src = src;
  return cover;
}

function badge(text, scope) {
  const element = node("span", "storage-badge", text);
  element.dataset.scope = scope;
  return element;
}

function actionRow(className, actions) {
  const row = node("div", className);
  row.append(...actions);
  return row;
}

export function mountCollectionsView(store, gallery) {
  const tabs = document.getElementById("collection-tabs");
  const content = document.getElementById("collection-content");
  let active = false;
  let tab = "favorites";

  for (const id of collectionTabs) {
    const item = link(labels[id], "collections", { tab: id });
    item.dataset.tab = id;
    tabs.append(item);
  }

  function section(title, count, { actions = [], storage, unit = "张" } = {}) {
    const block = node("section", "collection-section");
    const head = node("div", "content-section-head");
    const heading = node("div", "collection-heading");
    heading.append(node("h2", "", title), node("span", "collection-count", count + " " + unit));
    if (storage) heading.append(storage);
    head.append(heading);
    if (actions.length) head.append(actionRow("collection-header-actions", actions));
    block.append(head);
    content.append(block);
    return block;
  }

  function entryCard(entry, group, actions, detail) {
    const card = node("li", "collection-wall-card");
    const cover = entry.media
      ? button("", (event) => gallery.openViewer(entry.id, event.currentTarget, undefined, group))
      : node("div");
    cover.className = "collection-wall-cover";
    if (entry.media) cover.setAttribute("aria-label", "查看 " + entry.title);
    if (entry.cover) cover.append(image(entry.cover));
    const text = node("div", "collection-card-body");
    text.append(node("h3", "", entry.title));
    if (entry.collectionName) text.append(node("p", "", entry.collectionName));
    if (detail) text.append(node("p", "collection-description", detail));
    text.append(actionRow("collection-card-actions", actions));
    card.append(cover, text);
    return card;
  }

  function entriesGrid(block, entries, empty, actions, detail = () => "") {
    if (!entries.length) {
      block.append(node("p", "view-empty", empty));
      return;
    }
    const items = node("ul", "collection-wall-grid");
    const group = entries.map(({ id }) => id);
    for (const entry of entries) items.append(entryCard(entry, group, actions(entry), detail(entry)));
    block.append(items);
  }

  function renderFavorites() {
    const entries = store.liveEntries.filter(({ id }) => store.favoriteIds.has(id));
    const cloud = store.auth.canSyncCloud;
    const actions = [entries.length ? link("放映收藏", "stage", { list: "favorites" }) : link("浏览壁纸库", "library")];
    actions[0].classList.add("is-primary");
    if (cloud && entries.length) {
      actions.push(link("在壁纸库浏览", "library", { list: "favorites", media: "all" }),
        button("存为手动合集", (event) => gallery.editor.create({
          trigger: event.currentTarget, ids: entries.map(({ id }) => id), name: labels.favorites, privateList: true,
        })));
    }
    actions.push(button("导出收藏配置", () => {
      const config = buildConfig({ favorites: [...store.favoriteIds] });
      downloadBlob(new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }), "wallpaper-favorites.json");
    }));
    const block = section(labels.favorites, entries.length, {
      storage: cloud ? badge("☁ 已同步到站长账号", "site") : badge("仅保存在当前浏览器", "local"), actions,
    });
    if (store.isAdmin) block.append(node("p", "collection-note", store.server.publicPolicy?.showOwnerFavorites
      ? "已公开为站长推荐" : "收藏私密"));
    entriesGrid(block, entries, "收藏的壁纸会显示在这里。", (entry) => {
      const download = button("下载", (event) => {
        void downloadWallpaper(store, entry, { trigger: event.currentTarget, notice: gallery.notice });
      });
      download.setAttribute("aria-label", "下载 " + entry.title);
      download.disabled = !resolveDownloadTarget(store, entry);
      return [link("放映", "stage", { id: entry.id }), download, button("取消收藏", () => store.toggleFavorite(entry.id))];
    });
  }

  async function change(trigger, action, success) {
    trigger.disabled = true;
    try {
      await gallery.notice.attempt(action, success);
    } finally {
      trigger.disabled = false;
    }
  }

  function collectionCard(list, liveById) {
    const card = node("li", "collection-card");
    const members = [...new Set(list.wallpaperIds)].filter((id) => liveById.has(id));
    const urls = pickCollageCovers(members, liveById);
    const cover = node("div", "collage-cover");
    cover.setAttribute("aria-hidden", "true");
    const coverUrls = urls.length === 4 ? urls : [urls[0]];
    for (const url of coverUrls) {
      const tile = node("span", "collage-tile");
      if (url) tile.append(image(url));
      cover.append(tile);
    }

    const body = node("div", "collection-card-body");
    const meta = node("p", "collection-card-meta");
    if (list.scope === "local") meta.append(badge("本机", "local"));
    if (list.scope === "site") meta.append(badge("云端", "site"));
    if (list.scope === "site" && list.isPublic === false) meta.append(badge("私有", "private"));
    const type = list.id === "owner-favorites" ? "收藏" : list.smart ? "智能合集" : "手动合集";
    meta.append(node("span", "", type + " · " + members.length + " 张"));
    body.append(node("h3", "", list.name), meta);
    if (list.description) body.append(node("p", "collection-description", list.description));

    const actions = [link("浏览", "library", { list: list.id, media: "all" })];
    if (members.length) actions.push(link("整组放映", "stage", { list: list.id }));
    if (!list.builtin && (list.scope === "local" || list.scope === "site" && store.isAdmin)) {
      const remove = button("删除", (event) => change(event.currentTarget, () => store.deleteCollection(list), "已删除合集"));
      remove.classList.add("is-danger");
      actions.push(button("编辑", (event) => gallery.editor.create({ trigger: event.currentTarget, list })), remove);
    } else if (list.scope === "site" && !store.isAdmin) {
      actions.push(button("复制为本机合集", (event) => gallery.editor.create({
        trigger: event.currentTarget, list, ids: members, destination: "local", copy: true,
      })));
    }
    body.append(actionRow("collection-card-actions", actions));
    card.append(cover, body);
    return card;
  }

  function listsSection(title, lists, liveById) {
    const block = section(title, lists.length, { unit: "个" });
    if (!lists.length) {
      block.append(node("p", "view-empty", "这里还没有合集。"));
      return;
    }
    const items = node("ul", "collection-grid");
    items.append(...lists.map((list) => collectionCard(list, liveById)));
    block.append(items);
  }

  function renderLists() {
    content.append(actionRow("collection-header-actions", [
      button("新建手动合集", (event) => gallery.editor.create({ trigger: event.currentTarget }), true),
      button("新建智能合集", (event) => gallery.editor.create({ trigger: event.currentTarget, smart: true })),
    ]));
    const lists = [...store.collections, ...store.smartCollections];
    const liveById = new Map(store.liveEntries.map((entry) => [entry.id, entry]));
    listsSection("系统推荐智能合集", lists.filter((list) => list.builtin && list.id !== "owner-favorites"), liveById);
    if (!store.isAdmin && store.server.publicPolicy?.showOwnerFavorites) {
      const publicFavorites = store.smartCollections.find((list) => list.id === "owner-favorites" && list.wallpaperIds.length);
      if (publicFavorites) listsSection("站长推荐", [publicFavorites], liveById);
    }
    listsSection("官方策展合集（D1）", lists.filter((list) => list.scope === "site" && !list.builtin), liveById);
    listsSection("本机合集", lists.filter((list) => list.scope === "local"), liveById);
  }

  function hiddenGrid(block, ids, scope, detail) {
    const entries = Array.from(ids, (id) => store.byId.get(id) ?? { id, title: id });
    entriesGrid(block, entries, "这里没有已隐藏的壁纸。", (entry) => [button("恢复", (event) =>
      change(event.currentTarget, () => store.setBlocked([entry.id], false, scope), "已恢复「" + entry.title + "」"))], detail);
  }

  function renderHidden() {
    const personal = store.localBlocked;
    if (!store.isAdmin) {
      const actions = personal.size ? [button("全部恢复", (event) => change(event.currentTarget,
        () => store.setBlocked([...personal], false, "local"), "已恢复全部隐藏壁纸"))] : [];
      const block = section("在此浏览器隐藏", personal.size, { actions });
      block.append(node("p", "collection-note", "此处的隐藏记录仅保存在当前浏览器，清除浏览器站点数据后会重置。"));
      hiddenGrid(block, personal, "local");
      return;
    }

    const site = section("全站黑名单（D1，对所有访客隐藏）", store.globalBlocked.size);
    const records = new Map(store.server.blacklist.map((record) => [record.id, record]));
    hiddenGrid(site, store.globalBlocked, "site", ({ id }) => {
      const { reason, createdAt } = records.get(id) ?? {};
      const date = new Date(createdAt);
      return [reason, Number.isFinite(date.getTime()) && blockedDate.format(date)].filter(Boolean).join(" · ");
    });

    const cloud = store.auth.canSyncCloud;
    const browserIds = cloud ? store.local.localHidden : [];
    const local = section("个人隐藏（仅自己不看）", new Set([...personal, ...browserIds]).size,
      { storage: cloud ? badge("云端", "site") : badge("本机", "local") });
    hiddenGrid(local, personal, "local");
    if (browserIds.length) {
      const browser = node("div", "collection-subsection");
      browser.append(node("h3", "", "本机残留隐藏 · " + browserIds.length + " 张"));
      hiddenGrid(browser, browserIds, "browser");
      local.append(browser);
    }
  }

  function render() {
    if (!active) return;
    for (const item of tabs.children) {
      if (item.dataset.tab === tab) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
      if (item.dataset.tab === "hidden") item.textContent = store.isAdmin ? labels.hidden : "本机已隐藏 (" + store.localBlocked.size + ")";
    }
    content.replaceChildren();
    if (tab === "favorites") renderFavorites();
    else if (tab === "hidden") renderHidden();
    else renderLists();
  }

  store.subscribe((event) => { if (["auth", "sync", "gallery", "preferences"].includes(event)) render(); });
  return {
    apply(query) { active = true; tab = query.tab ?? "favorites"; render(); },
    leave() { active = false; },
  };
}
