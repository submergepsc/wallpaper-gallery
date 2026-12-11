import { mountAuthSync } from "../gallery/auth-sync.mjs";
import { buildRoute } from "../router.mjs";

const links = [
  ["stage", "放映台", "i-play"], ["library", "壁纸库", "i-grid"],
  ["collections", "合集与收藏", "i-heart"], ["studio", "工作台", "i-workbench"],
];

function icon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.classList.add("icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(namespace, "use");
  use.setAttribute("href", "#" + name);
  svg.append(use);
  return svg;
}

function button(id, label, action, className = "nav-link") {
  const node = document.createElement("button");
  node.id = id;
  node.type = "button";
  node.textContent = label;
  node.className = className;
  node.addEventListener("click", action);
  return node;
}

export function sessionRemaining(expiresAt) {
  if (!Number.isFinite(expiresAt)) return "会话到期时间未知";
  const minutes = Math.floor((expiresAt * 1000 - Date.now()) / 60_000);
  if (minutes < 0) return "会话已到期";
  if (minutes >= 1440) return "会话剩余 " + Math.floor(minutes / 1440) + " 天";
  if (minutes >= 60) return "会话剩余 " + Math.floor(minutes / 60) + " 小时";
  return minutes ? "会话剩余 " + minutes + " 分钟" : "会话剩余不足 1 分钟";
}

export function mountNavShell(store, { notice, openSettings, wake }) {
  const byId = (id) => document.getElementById(id);
  const desktop = byId("desktop-nav");
  const mobile = byId("mobile-nav");
  const slot = byId("auth-slot");
  const badge = byId("auth-status");
  const login = byId("auth-login");
  const settings = byId("auth-settings");
  const sync = mountAuthSync(store, notice);
  const owner = document.createElement("div");
  owner.className = "owner-auth";
  const menu = document.createElement("details");
  menu.id = "auth-menu";
  const trigger = document.createElement("summary");
  trigger.className = "nav-link owner-badge";
  trigger.textContent = "站长 · 云端 ▾";
  const panel = document.createElement("div");
  panel.className = "owner-menu";
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  let view;
  let lastAdmin;

  function closeMenu(focus = false) {
    if (!menu.open) return false;
    menu.open = false;
    if (focus) trigger.focus({ preventScroll: true });
    wake();
    return true;
  }

  function toggleCuration() {
    if (store.isAdmin) store.setGalleryPrefs({ curationMode: !store.galleryPrefs.curationMode });
  }

  const curation = button("auth-curation", "", toggleCuration);
  const toggle = button("auth-curation-menu", "", toggleCuration, "stage-menu-item");
  const merge = button("auth-merge-reopen", "合并本机暂存数据", () => {
    closeMenu(true);
    sync.review();
  }, "stage-menu-item");
  const setup = button("auth-owner-settings", "放映设置（S）", () => {
    closeMenu(true);
    openSettings(trigger);
  }, "stage-menu-item");
  const exit = button("admin-exit", "退出管理", async () => {
    exit.disabled = true;
    try { await store.logout(); closeMenu(); }
    catch (error) { notice.show(error.message || "退出管理失败，请重试。"); }
    finally { exit.disabled = false; }
  }, "stage-menu-item");
  panel.append(status, toggle, merge, setup, exit);
  menu.append(trigger, panel);
  owner.append(curation, menu);
  menu.addEventListener("toggle", () => { refresh(); wake(); });
  document.addEventListener("click", (event) => { if (!menu.contains(event.target)) closeMenu(); });
  settings.addEventListener("click", () => openSettings(settings));
  login.addEventListener("click", () => slot.dispatchEvent(new CustomEvent("wallpaper-login-request", {
    bubbles: true, detail: { providers: store.auth.providers },
  })));

  function appendLinks(nav, compact) {
    const visible = store.isAdmin ? links : links.slice(0, 3);
    nav.replaceChildren(...visible.map(([name, label, symbol]) => {
      const link = document.createElement("a");
      link.className = "nav-link";
      link.dataset.navView = name;
      link.href = buildRoute(name);
      if (compact) link.append(icon(symbol));
      link.append(compact && name === "collections" ? "合集" : label);
      return link;
    }));
  }

  function markView() {
    for (const link of document.querySelectorAll("[data-nav-view]")) {
      if (link.dataset.navView === view) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }

  function refresh() {
    const admin = store.isAdmin;
    const { principal, providers } = store.auth;
    if (admin !== lastAdmin) {
      lastAdmin = admin;
      if (admin) slot.append(owner);
      else { closeMenu(); owner.remove(); }
      appendLinks(desktop, false);
      appendLinks(mobile, true);
      markView();
    }
    badge.hidden = admin;
    settings.hidden = admin;
    login.hidden = principal.authenticated || !providers.length;
    if (!admin) return;
    const enabled = store.galleryPrefs.curationMode;
    curation.textContent = enabled ? "策展: 开" : "策展: 关";
    curation.setAttribute("aria-pressed", String(enabled));
    toggle.textContent = enabled ? "关闭策展模式" : "开启策展模式";
    merge.hidden = !sync.hasPending;
    const revision = store.server.revision;
    const state = store.syncingPersonal ? "云端同步中…" : revision == null ? "等待云端数据" : "云端已同步";
    status.textContent = [state, revision != null && ("D1 · r" + revision), sessionRemaining(principal.sessionExpiresAt)]
      .filter(Boolean).join(" · ");
  }

  store.subscribe((event) => { if (event !== "history" && event !== "error") refresh(); });
  refresh();
  return {
    closeMenu,
    openLocalSync() {
      if (!store.isAdmin || !store.auth.canSyncCloud) return;
      if (sync.hasPending) sync.review();
      else notice.show("没有待合并的本机数据。");
    },
    setView(next) {
      if (view !== next) closeMenu();
      view = next;
      markView();
    },
  };
}
