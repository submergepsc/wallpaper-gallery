import { carouselConfigRows, carouselDiffLabel, diffCarouselConfigs, displayCarouselValue } from "../carousel/config-comparison.mjs";
import { buildRoute, studioTabs } from "../router.mjs";
import { cleanPublicPolicy, defaultCarousel } from "../shared/schema.mjs";
import { sessionRemaining } from "./nav-shell.mjs";
import { mountStudioBatch } from "./studio-batch.mjs";
import { mountStudioPolicy, policyLabels } from "./studio-policy.mjs";
import { mountStudioShaders } from "./studio-shaders.mjs";
import { detailRows, element, studioButton, studioPanel } from "./studio-ui.mjs";
import { mountTriageDeck } from "./triage-deck.mjs";

export { diffCarouselConfigs };

const labels = { overview: "概览", triage: "快速审片", batch: "批量策展", carousel: "全站放映", shaders: "着色器", policy: "公开策略" };
const percent = (amount, total) => total ? (amount * 100 / total).toFixed(1) + "%" : "0%";

function mountOverview(host, store, { canUse, navigate, openLocalSync, notice }) {
  const metrics = element("dl", "studio-metrics");
  const totals = studioPanel("目录与策展");
  totals.append(metrics);
  const distribution = studioPanel("星级分布");
  const bars = element("div", "studio-rating-chart");
  distribution.append(bars);
  const cloud = studioPanel("云端状态");
  const summary = element("dl", "studio-details");
  const actions = element("div", "studio-actions");
  const refreshCloud = studioButton("刷新云端状态", canUse, async () => {
    refreshCloud.disabled = true;
    await notice.attempt(() => store.refreshOwnerState(), "已刷新云端状态");
    if (canUse()) refreshCloud.disabled = false;
  });
  const sync = studioButton("合并本机数据到云端", canUse, openLocalSync);
  sync.disabled = !store.auth.canSyncCloud;
  actions.append(refreshCloud, sync);
  cloud.append(summary, actions);
  const columns = element("div", "studio-overview-columns");
  columns.append(distribution, cloud);
  host.append(totals, columns);

  function refresh() {
    if (!canUse()) return;
    const scores = store.ratings;
    const catalog = store.entries.filter(({ id }) => !store.isLocalWallpaper(id));
    const visible = store.liveEntries;
    const bins = [0, 0, 0, 0, 0, 0];
    for (const { id } of visible) bins[scores[id] ?? 0]++;
    const rated = catalog.filter(({ id }) => scores[id] > 0).length;
    const unrated = studioButton(catalog.length - rated, canUse, () => navigate("studio", { tab: "triage" }));
    unrated.setAttribute("aria-label", "未评分壁纸，进入快速审片台");
    const mediaCount = (type) => catalog.filter(({ media }) => media[type]).length;
    detailRows(metrics, [
      ["壁纸总数", catalog.length], ["视频", mediaCount("video")], ["静态图", mediaCount("image")],
      ["GLSL", mediaCount("shader")], ["已评分", rated + " · " + percent(rated, catalog.length)],
      ["未评分", unrated], ["站长收藏", store.favoriteIds.size], ["全站黑名单", store.globalBlocked.size],
      ["官方合集", store.server.collections.length + store.server.smartCollections.filter(({ builtin }) => !builtin).length],
      ["云端预设", store.server.presets.length],
    ]);
    bars.replaceChildren(...[5, 4, 3, 2, 1, 0].map((score) => {
      const label = score ? score + " 星" : "未评分";
      const bar = element("a", "studio-rating-bar");
      bar.href = buildRoute("library", { stars: score, media: "all" });
      bar.addEventListener("click", (event) => { if (!canUse()) event.preventDefault(); });
      const track = element("span", "studio-rating-track");
      const fill = element("span");
      fill.style.width = percent(bins[score], visible.length);
      track.append(fill);
      bar.append(element("span", "", label), track,
        element("span", "studio-bar-count", bins[score] + " · " + percent(bins[score], visible.length)));
      return bar;
    }));
    const { role, sessionExpiresAt } = store.auth.principal;
    const expiry = Number.isFinite(sessionExpiresAt) ? new Date(sessionExpiresAt * 1000) : null;
    const remaining = element("span", "", sessionRemaining(sessionExpiresAt));
    if (expiry) remaining.title = expiry.toLocaleString("zh-CN");
    const policy = cleanPublicPolicy(store.server.publicPolicy);
    detailRows(summary, [
      ["D1 revision", store.server.revision ?? "—"], ["登录角色", role], ["会话有效期", remaining],
      ["评分策略", policyLabels[policy.ratingVisibility]], ["黑名单目录裁剪", policy.catalogBlacklistFilter ? "开启" : "关闭"],
      ["公开站长收藏", policy.showOwnerFavorites ? "开启" : "关闭"],
    ]);
  }

  actions.append(studioButton("进入快速审片台", canUse, () => navigate("studio", { tab: "triage" }), true));
  refresh();
  return { refresh };
}

function mountCarouselPanel(host, store, { canUse, openSettings, notice }) {
  const panel = studioPanel("放映配置对照");
  const label = element("p", "studio-diff studio-count");
  label.setAttribute("role", "status");
  const actions = element("div", "studio-actions");
  const scroller = element("div", "studio-table-wrap");
  const table = element("table", "studio-table studio-carousel-table");
  const header = table.createTHead().insertRow();
  for (const name of ["设置项", "我的个人预览配置", "全站访客默认配置"]) header.append(element("th", "", name));
  const body = table.createTBody();
  let saving = false;

  async function apply(action, message) {
    if (saving || !canUse()) return;
    saving = true;
    refresh();
    await notice.attempt(action, message);
    saving = false;
    if (canUse()) refresh();
  }

  const publish = studioButton("发布当前个人配置为全站默认", canUse, () => {
    void apply(() => store.publishCarouselDefault(), "已发布全站默认放映配置");
  }, true);
  const restore = studioButton("恢复我的个人配置为全站默认", canUse, () => {
    if (!store.auth.canSyncCloud) return;
    void apply(() => { store.resetCarousel(); return store.flushPreferences(); }, "已恢复个人配置");
  });
  const reset = studioButton("重置全站默认为出厂推荐", canUse, () => {
    if (!saving && window.confirm("将全站访客的默认放映配置重置为出厂推荐？")) {
      void apply(() => store.write("carousel-default", "PUT", defaultCarousel), "已重置全站默认配置");
    }
  });
  const settings = studioButton("打开放映设置", canUse, (event) => openSettings(event.currentTarget));
  actions.append(publish, restore, reset, settings);

  function refresh() {
    if (!canUse()) return;
    const personal = store.carouselConfig;
    const site = store.siteCarouselDefault;
    const differences = new Set(diffCarouselConfigs(personal, site).map(({ key }) => key));
    label.textContent = carouselDiffLabel(differences.size);
    label.classList.toggle("has-differences", differences.size > 0);
    publish.disabled = reset.disabled = settings.disabled = saving;
    restore.disabled = saving || !store.auth.canSyncCloud;
    body.replaceChildren(...carouselConfigRows(personal, site).map(({ key, label, personalValue, siteValue }) => {
      const row = element("tr");
      row.dataset.field = key;
      row.classList.toggle("studio-diff-row", differences.has(key));
      const term = element("th", "", label);
      term.scope = "row";
      row.append(term, element("td", "", displayCarouselValue(key, personalValue)), element("td", "", displayCarouselValue(key, siteValue)));
      return row;
    }));
  }

  scroller.append(table);
  panel.append(label, actions, scroller);
  host.append(panel);
  refresh();
  return { refresh };
}

const panels = {
  overview: mountOverview, triage: mountTriageDeck, batch: mountStudioBatch,
  carousel: mountCarouselPanel, shaders: mountStudioShaders, policy: mountStudioPolicy,
};

export function mountStudioView(store, handles) {
  const tabs = document.getElementById("studio-tabs");
  const content = document.getElementById("studio-content");
  let tab;
  let activePanel;
  let activation;

  function leave() {
    activation = undefined;
    activePanel?.leave?.();
    activePanel = tab = undefined;
    tabs.replaceChildren();
    content.replaceChildren();
  }

  store.subscribe((event) => {
    if (!activePanel) return;
    if (!store.isAdmin) { leave(); return; }
    if (["auth", "sync", "gallery", "carousel", "cloud-sync", "preferences"].includes(event)) activePanel.refresh();
  });

  return {
    leave,
    apply(query) {
      if (!store.isAdmin) { leave(); return; }
      const next = studioTabs.includes(query.tab) ? query.tab : "overview";
      if (tab === next) return;
      activation = undefined;
      activePanel?.leave?.();
      content.replaceChildren();
      if (!tabs.childElementCount) {
        for (const id of studioTabs) {
          const link = element("a", "button compact", labels[id]);
          link.href = buildRoute("studio", { tab: id });
          link.dataset.tab = id;
          tabs.append(link);
        }
      }
      for (const item of tabs.children) {
        if (item.dataset.tab === next) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
      }
      tab = next;
      const token = Symbol();
      activation = token;
      activePanel = panels[tab](content, store, { ...handles, canUse: () => store.isAdmin && activation === token });
    },
    handleKey(event, key) {
      return store.isAdmin && tab === "triage" && activePanel.handleKey(event, key);
    },
  };
}
