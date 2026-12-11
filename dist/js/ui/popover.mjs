export function positionPopover(popover, trigger) {
  const anchor = trigger.getBoundingClientRect();
  const gap = 8;
  const below = window.innerHeight - anchor.bottom - 2 * gap;
  const above = anchor.top - 2 * gap;
  const placeAbove = popover.scrollHeight > below && above > below;
  popover.style.maxHeight = Math.max(64, placeAbove ? above : below) + "px";
  const left = Math.min(anchor.right - popover.offsetWidth, window.innerWidth - popover.offsetWidth - gap);
  const top = placeAbove ? anchor.top - popover.offsetHeight - gap : anchor.bottom + gap;
  popover.style.left = Math.max(gap, left) + "px";
  popover.style.top = Math.max(gap, top) + "px";
}
