import { button } from "../carousel/settings-fields.mjs";

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function studioPanel(title) {
  const panel = element("section", "studio-panel");
  panel.append(element("h2", "", title));
  return panel;
}

export function studioButton(label, canUse, action, primary = false) {
  return button(label, (event) => { if (canUse()) action(event); }, primary);
}

export function detailRows(list, rows) {
  list.replaceChildren(...rows.map(([label, value]) => {
    const term = element("dt", "", label);
    const text = element("dd");
    text.append(typeof value === "number" ? String(value) : value);
    const row = element("div");
    row.append(term, text);
    return row;
  }));
  return list;
}
