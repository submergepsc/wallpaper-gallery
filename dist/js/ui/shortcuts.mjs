export function mountShortcuts({ getView, stage, library, nav, studio, searchLibrary }) {
  const settings = document.getElementById("carousel-dialog");
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const view = getView();
    if (event.repeat && key !== "arrowleft" && key !== "arrowright" && !(view === "studio" && key === " ")) return;
    const input = event.target.closest?.("input, select, textarea, [contenteditable]");
    const modal = document.querySelector("dialog[open]");
    if (modal) {
      if (settings.open && (key === "escape" || !input && key === "s")) {
        event.preventDefault();
        settings.close();
      }
      return;
    }
    if (key === "escape" && view === "library" && (library.closeFilters(true) || library.closeMenu(true))) {
      event.preventDefault();
      return;
    }
    if (input) {
      if (key === "escape") { event.preventDefault(); event.target.blur(); }
      return;
    }
    if (key === "escape" && nav.closeMenu(true)) { event.preventDefault(); return; }
    if (view === "studio") {
      if (studio.handleKey(event, key)) event.preventDefault();
      return;
    }
    if (view !== "stage" && view !== "library") return;
    if (key === "s") {
      event.preventDefault();
      stage.openSettings(event.target instanceof HTMLElement ? event.target : undefined);
    } else if (key === "/") {
      event.preventDefault();
      searchLibrary();
    } else if (view === "stage") {
      if (key === " " && event.target.closest?.("button, a, summary")) return;
      if (stage.handleKey(event, key)) event.preventDefault();
    } else if (key === "escape" && library.multiSelect) {
      event.preventDefault();
      library.clearSelection();
    }
  });
}
