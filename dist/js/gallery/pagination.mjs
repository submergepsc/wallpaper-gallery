export function pageWindow(total, columns, rows, requested) {
  const size = Math.max(1, columns * rows);
  const pageCount = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(0, requested), pageCount - 1);
  return { page, pageCount, size, start: page * size, end: Math.min(total, (page + 1) * size) };
}
