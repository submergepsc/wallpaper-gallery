import { compareFeatured, compareIdDescending } from "../../gallery-order.mjs";
import { normalize } from "../shared/catalog.mjs";
import { matchesHue } from "../shared/collections.mjs";
import { defaultGalleryPrefs, LIMIT } from "../shared/schema.mjs";

export function starControls(isAdmin, policy) {
  const exact = Boolean(isAdmin || policy === "exact");
  return { visible: exact || policy === "tier-only", unrated: exact, badge: exact };
}

export function libraryStarFilter(stars, { visible, badge }) {
  if (!visible) return "";
  if (badge) return stars;
  if (stars === "3" || stars === "4") return "gte" + stars;
  return ["gte3", "gte4", "5"].includes(stars) ? stars : "";
}

export function ratingTierBadges(tiers) {
  const badges = new Map();
  for (const [key, label] of [["gte3", "3 星及以上"], ["gte4", "4 星及以上"], ["eq5", "5 星精选"]]) {
    for (const id of tiers?.[key] ?? []) badges.set(id, label);
  }
  return badges;
}

export function libraryOptions(query, preferences = defaultGalleryPrefs) {
  const defaults = Object.keys(query).length ? defaultGalleryPrefs : preferences;
  return {
    theme: query.theme ?? "", media: query.media ?? defaults.defaultMedia, sort: query.sort ?? defaults.defaultSort,
    list: query.list ?? "", hue: query.hue ?? "any", stars: query.stars ?? "", q: query.q ?? "",
    pagination: query.pagination ?? defaults.paginationMode, rows: Number(query.rows ?? defaults.rowsPerPage),
    hover: query.hover === undefined ? defaults.hoverPreview : query.hover === "1", page: Number(query.page ?? 1),
  };
}

export function libraryQuery(options) {
  const { theme, media, sort, list, hue, stars, q, pagination, rows, hover, page } = options;
  return { theme, media, sort, list, hue: hue === "any" ? "" : hue, stars, q,
    pagination: pagination === defaultGalleryPrefs.paginationMode ? "" : pagination,
    rows: rows === defaultGalleryPrefs.rowsPerPage ? "" : rows,
    hover: hover === defaultGalleryPrefs.hoverPreview ? "" : hover ? "1" : "0", page: page > 1 ? page : "" };
}

export function selectInterval(ids, selected, anchor, target, checked, extend, limit = LIMIT.batch) {
  const next = new Set(selected);
  const from = ids.indexOf(anchor);
  const to = ids.indexOf(target);
  const range = extend && from >= 0 && to >= 0 ? ids.slice(Math.min(from, to), Math.max(from, to) + 1) : [target];
  for (const id of range) {
    if (!checked) next.delete(id);
    else if (next.size < limit) next.add(id);
  }
  return next;
}

export function orderRatingResults(rankedIds, frozenIds, visibleIds, reorderOnRate = false) {
  return frozenIds && !reorderOnRate ? frozenIds.filter((id) => visibleIds.has(id)) : rankedIds;
}

export function libraryMatcher(options, { members, isAdmin, policy, ratings, ratingTiers }) {
  const { theme, media, hue, q } = options;
  const words = normalize(q.trim()).split(/\s+/u).filter(Boolean);
  const visibility = starControls(isAdmin, policy);
  const stars = libraryStarFilter(options.stars, visibility);
  const tier = stars && !visibility.badge ? new Set(ratingTiers?.[stars === "5" ? "eq5" : stars] ?? []) : null;
  return (entry) => {
    if (theme && !entry.themes.includes(theme) || media !== "all" && !entry.media[media]) return false;
    if (members && !members.has(entry.id) || !matchesHue(entry.visual, hue)) return false;
    if (tier && !tier.has(entry.id)) return false;
    if (visibility.badge && stars) {
      const score = ratings[entry.id] ?? 0;
      if (stars.startsWith("gte") ? score < Number(stars.slice(3)) : score !== Number(stars)) return false;
    }
    return words.every((word) => entry.terms.includes(word));
  };
}

export function sortLibraryEntries(entries, sort, { isAdmin, ratings, ranking }) {
  const featured = (a, b) => compareFeatured(a.id, b.id);
  switch (sort) {
    case "rating": return entries.sort((a, b) => {
      const order = isAdmin ? (ratings[b.id] ?? 0) - (ratings[a.id] ?? 0)
        : (ranking.get(a.id) ?? Infinity) - (ranking.get(b.id) ?? Infinity);
      return order || featured(a, b);
    });
    case "featured": return entries.sort(featured);
    case "hue": return entries.sort((a, b) => (a.visual?.hue ?? 361) - (b.visual?.hue ?? 361) || featured(a, b));
    case "asc": return entries.sort((a, b) => compareIdDescending(b.id, a.id));
    default: return entries.sort((a, b) => compareIdDescending(a.id, b.id));
  }
}
