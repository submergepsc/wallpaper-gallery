export function focusFromPoint(x, y, { left, top, width, height }) {
  const percent = (offset, size) => Number.isFinite(offset) && size > 0
    ? Math.round(Math.min(100, Math.max(0, offset / size * 100))) : 50;
  return { focusX: percent(x - left, width), focusY: percent(y - top, height) };
}

// Use the same object-position percentages as the stage's cover layout.
export function focusCrop(ratio, { focusX, focusY }) {
  const frame = 16 / 9;
  const width = 100 * Math.min(1, frame / ratio);
  const height = 100 * Math.min(1, ratio / frame);
  return { width, height, left: (100 - width) * focusX / 100, top: (100 - height) * focusY / 100 };
}
