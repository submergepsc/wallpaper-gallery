import { createRouter } from "./router.mjs";
import { GalleryStore } from "./state/store.mjs";
import { mountNavShell } from "./views/nav-shell.mjs";
import { mountStageView } from "./views/stage-view.mjs";
import { mountLibraryView } from "./views/library-view.mjs";
import { mountCollectionsView } from "./views/collections-view.mjs";
import { mountStudioView } from "./views/studio-view.mjs";
import { mountShortcuts } from "./ui/shortcuts.mjs";

const themeNames = { anime_blue: "动漫蓝调", anime_serial: "动漫合集", black: "暗色系", eyes: "眼眸" };

export function mountApp(browser = window) {
  const initial = browser.WALLPAPER_CATALOG;
  const needsPublicCatalog = browser.WALLPAPER_CATALOG_CURATED === true || !Array.isArray(initial?.entries);
  const catalog = needsPublicCatalog
    ? { ...initial, mediaOrigin: initial?.mediaOrigin ?? browser.location.origin, collections: initial?.collections ?? themeNames, entries: [] }
    : initial;
  if (needsPublicCatalog) delete browser.WALLPAPER_CATALOG;
  const store = new GalleryStore(catalog, undefined, { needsPublicCatalog });
  const panels = [...document.querySelectorAll("[data-view-panel]")];
  const footer = document.getElementById("library-footer");
  const library = mountLibraryView(store, catalog.collections,
    (query, options) => router.navigate("library", query, options), (id) => router.navigate("stage", { id }));
  const stage = mountStageView(store, library, {
    query: () => router.route?.query ?? {},
    play: (id) => {
      const current = router.route;
      if (current?.view === "stage") router.updateQuery({ id }, { replace: true });
      else router.navigate("stage", { id });
    },
    update: (patch) => router.updateQuery(patch, { replace: true }),
    openShaderStudio: () => router.navigate("studio", { tab: "shaders" }),
  });
  const collections = mountCollectionsView(store, library);
  const nav = mountNavShell(store, { notice: library.notice, openSettings: stage.openSettings, wake: stage.wake });
  const studio = mountStudioView(store, {
    themes: themeNames, notice: library.notice, editor: library.editor, queueEntries: library.queueEntries,
    openSettings: stage.openSettings, openLocalSync: nav.openLocalSync, diagnostics: stage.diagnostics,
    navigate: (view, query) => router.navigate(view, query),
  });
  const views = { stage, library: { apply: library.applyRoute, leave: library.leave }, collections, studio };
  let currentView;
  let principalReady = false;

  const router = createRouter({
    browser,
    getPrincipal: () => principalReady ? store.auth.principal : undefined,
    onDenied: () => library.notice.show("工作台仅向站长开放。"),
    onRoute(route) {
      const next = route?.view ?? "pending";
      if (currentView !== next) {
        views[currentView]?.leave();
        library.closeViewer();
        for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
        currentView = next;
        document.body.dataset.view = next;
        nav.setView(next);
        for (const panel of panels) panel.hidden = panel.dataset.viewPanel !== next;
        footer.hidden = next !== "library";
        browser.scrollTo({ top: 0, behavior: "instant" });
      }
      views[next]?.apply(route.query);
    },
  });
  mountShortcuts({
    getView: () => currentView, stage, library, nav, studio,
    searchLibrary() {
      if (currentView !== "library") router.navigate("library");
      library.focusSearch();
    },
  });
  router.start();
  store.subscribe((event) => { if (principalReady && event === "auth") router.sync(); });
  const flush = () => { void store.flushPreferences().catch(() => {}); };
  browser.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  void store.start().finally(() => {
    principalReady = true;
    router.sync();
    library.start();
    stage.start();
  });
}
