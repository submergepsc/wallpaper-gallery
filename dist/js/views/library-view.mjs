import { mountGallery } from "../gallery/gallery-view.mjs";
import { positionPopover } from "../ui/popover.mjs";

export function mountLibraryView(store, themes, onQuery, play) {
  const gallery = mountGallery(store, themes, onQuery, play);
  const button = document.getElementById("open-library-filters");
  const group = document.getElementById("library-filters");
  const popover = document.getElementById("library-filters-popover");
  const dialog = document.getElementById("library-filters-dialog");
  const compact = matchMedia("(max-width: 710px)");
  const popoverOpen = () => popover.matches(":popover-open");
  const syncExpanded = () => button.setAttribute("aria-expanded", String(dialog.open || popoverOpen()));
  const position = () => { if (popoverOpen()) positionPopover(popover, button); };

  function restoreGroup() {
    if (!dialog.open && group.parentElement !== popover) popover.append(group);
    syncExpanded();
  }

  function closeFilters(restoreFocus = false) {
    const open = dialog.open || popoverOpen();
    if (dialog.open) dialog.close();
    if (popoverOpen()) popover.hidePopover();
    restoreGroup();
    if (open && restoreFocus) button.focus({ preventScroll: true });
    return open;
  }

  function syncTrigger() {
    if (compact.matches) button.removeAttribute("popovertarget");
    else button.setAttribute("popovertarget", popover.id);
  }

  button.addEventListener("click", (event) => {
    if (!compact.matches) return;
    event.preventDefault();
    if (dialog.open) return;
    if (popoverOpen()) popover.hidePopover();
    dialog.append(group);
    dialog.showModal();
    syncExpanded();
  });
  popover.addEventListener("toggle", () => {
    syncExpanded();
    position();
  });
  document.getElementById("close-library-filters").addEventListener("click", () => closeFilters(true));
  dialog.addEventListener("close", restoreGroup);
  compact.addEventListener("change", () => {
    closeFilters(true);
    syncTrigger();
  });
  window.addEventListener("resize", position);
  window.addEventListener("scroll", position, { passive: true });
  syncTrigger();

  const leave = gallery.leave;
  return Object.assign(gallery, {
    closeFilters,
    leave() {
      closeFilters();
      leave();
    },
  });
}
