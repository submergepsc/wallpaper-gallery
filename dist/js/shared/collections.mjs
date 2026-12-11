import { normalize } from "./catalog.mjs";
import { cleanRules } from "./schema.mjs";

export function matchesHue(visual, preset) {
  if (preset === "any") return true;
  if (!visual) return false;
  if (preset === "dark") return visual.luma <= 0.35;
  const hue = visual.hue;
  if (!Number.isFinite(hue)) return false;
  switch (preset) {
    case "blue": return hue >= 190 && hue <= 275;
    case "purple": return hue > 255 && hue <= 315;
    case "cool": return hue >= 150 && hue <= 305;
    case "warm": return hue < 80 || hue >= 315;
    default: return false;
  }
}

// NFKC normalization dominates large smart-collection scans; memoize repeated titles, terms and tags.
const memo = new Map();
function norm(value) {
  const text = String(value ?? "");
  let result = memo.get(text);
  if (result === undefined) {
    if (memo.size > 50000) memo.clear();
    result = normalize(text);
    memo.set(text, result);
  }
  return result;
}

function ruleMatcher(rules, { meta, favorites = new Set(), ratings = {} } = {}) {
  const words = normalize(rules.query).split(/\s+/u).filter(Boolean);
  const tags = rules.tags.map(normalize);
  return (entry) => {
    if ((rules.themes.length && !rules.themes.some((theme) => entry.themes.includes(theme)))
      || (rules.mediaTypes.length && !rules.mediaTypes.some((kind) => entry.media[kind]))
      || (rules.onlyFavorites && !favorites.has(entry.id))
      || (rules.minRating && !((ratings[entry.id] ?? 0) >= rules.minRating))
      || !matchesHue(entry.visual, rules.huePreset)) return false;
    if (!tags.length && !words.length) return true;
    const extra = meta?.[entry.id] ?? entry;
    const custom = Array.isArray(extra.customTags) ? extra.customTags : undefined;
    for (const tag of tags) {
      if (!custom?.some((value) => norm(value) === tag)) return false;
    }
    if (!words.length) return true;

    // Indexed terms usually contain the query. Check the other fields only for unmatched words.
    const terms = norm(entry.terms);
    let title;
    for (const word of words) {
      if (terms.includes(word)) continue;
      title ??= norm(extra.title || entry.title);
      if (!title.includes(word) && !custom?.some((tag) => norm(tag).includes(word))) return false;
    }
    return true;
  };
}

export function matchesRules(entry, rules, context) {
  return ruleMatcher(rules, context)(entry);
}

export function evaluateSmartCollection(entries, input, context) {
  return entries.filter(ruleMatcher(cleanRules(input), context));
}

export function pickCollageCovers(memberIds, byId) {
  const covers = [];
  const seen = new Set();
  for (const id of memberIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const cover = byId.get(id)?.cover;
    if (cover) covers.push(cover);
    if (covers.length === 4) break;
  }
  return covers;
}

export function previewSmartCollection(entries, rules, context) {
  const matches = evaluateSmartCollection(entries, rules, context);
  const byId = new Map();
  for (const entry of matches) byId.set(entry.id, entry);
  return { count: matches.length, covers: pickCollageCovers(byId.keys(), byId) };
}

export const builtinSmartCollections = [
  { id: "builtin-featured", name: "高分精选 Top 30", top: 30 },
  { id: "builtin-night", name: "深夜护眼", huePreset: "dark" },
  { id: "builtin-blue", name: "蓝色星河", huePreset: "blue" },
];
