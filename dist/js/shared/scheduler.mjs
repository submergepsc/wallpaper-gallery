import { compareFeatured } from "../../gallery-order.mjs";

// FNV-1a and hue distance adapted from Folia Wallpaper Enhanced (MIT).
export function hashSeed(text) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

export function circularHueDistance(a, b) {
  const delta = Math.abs((((a - b) % 360) + 360) % 360);
  return Math.min(delta, 360 - delta);
}

export function matchesMedia(entry, mode) {
  if (mode === "video-only") return Boolean(entry.media.video);
  if (mode === "image-only") return Boolean(entry.media.image || (!entry.media.shader && entry.cover));
  if (mode === "mixed-shader") return true;
  return Boolean(entry.media.video || entry.media.image);
}

export const sourceLabels = {
  "featured-top": "高分精选", collection: "手动合集", "smart-collection": "智能合集",
  favorites: "我的收藏", theme: "壁纸主题", "custom-queue": "自定义队列", all: "全库",
};

export function resolvePool(config, store) {
  const available = store.liveEntries.filter((entry) => matchesMedia(entry, config.mediaMode));
  const rank = (entry) => store.ranking.get(entry.id) ?? Infinity;
  const sorted = [...available].sort((a, b) => rank(a) - rank(b) || compareFeatured(a.id, b.id));
  const allowed = new Map(available.map((entry) => [entry.id, entry]));
  const pickIds = (ids) => (ids ?? []).map((id) => allowed.get(id)).filter(Boolean);
  let pool;
  let reason = sourceLabels[config.sourceType];
  switch (config.sourceType) {
    case "featured-top": {
      const count = Math.min(200, Math.max(1, Number(config.sourceId) || 30));
      if (store.isAdmin && config.sourceId === "eq5") pool = sorted.filter((entry) => store.ratings[entry.id] === 5);
      else if (store.isAdmin && config.sourceId === "gte4") pool = sorted.filter((entry) => store.ratings[entry.id] >= 4);
      else pool = sorted.slice(0, count);
      break;
    }
    case "collection":
    case "smart-collection": {
      const lists = config.sourceType === "collection" ? store.collections : store.smartCollections;
      const list = lists.find((item) => item.id === config.sourceId);
      pool = pickIds(list?.wallpaperIds);
      if (list) reason = list.name;
      break;
    }
    case "favorites": pool = sorted.filter(({ id }) => store.favoriteIds.has(id)); break;
    case "theme": pool = sorted.filter((entry) => entry.themes.includes(config.sourceId)); break;
    case "custom-queue": pool = pickIds(config.customQueueIds); break;
    default: pool = sorted;
  }
  return { pool: pool.length ? pool : sorted, reason: pool.length ? reason : "全库备选", allowed };
}

export function ratingWeight(id, ratings, ranking, isAdmin) {
  if (isAdmin) return [2, 1, 1.5, 3, 5, 8][ratings[id] ?? 0];
  if (!ranking.size) return 1;
  const fraction = (ranking.get(id) ?? ranking.size) / ranking.size;
  return fraction < .15 ? 6 : fraction < .4 ? 3.5 : 1.5;
}

function weighted(entries, weight, random) {
  const weights = entries.map((entry) => weight(entry.id));
  let position = random() * weights.reduce((total, value) => total + value, 0);
  for (const [i, entry] of entries.entries()) {
    position -= weights[i];
    if (position < 0) return entry;
  }
  return entries.at(-1);
}

function localDate(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export class CarouselScheduler {
  constructor({ random = Math.random, date = () => new Date(), history = [] } = {}) {
    this.random = random;
    this.date = date;
    this.history = history.slice(-200);
    this.cursor = this.history.length - 1;
    this.bag = [];
    this.turn = 0;
    this.planned = [];
    this.historyAllowed = new Set();
  }

  update(config, context, { confineHistory = false } = {}) {
    const { pool, reason, allowed } = resolvePool(config, context);
    const ids = pool.map(({ id }) => id);
    const seed = config.deterministicSeed === "daily" ? localDate(this.date()) : config.deterministicSeed;
    const weights = config.strategy === "weighted-rating" ? ids.map((id) =>
      ratingWeight(id, context.ratings, context.ranking, context.isAdmin)).join(",") : "";
    const poolKey = [config.strategy, seed, config.colorMatchMode, config.targetHue, confineHistory, weights, ...ids].join("|");
    if (poolKey !== this.poolKey) {
      this.bag = [];
      this.planned = [];
      this.turn = 0;
      this.poolKey = poolKey;
    }
    this.config = config;
    this.context = context;
    this.pool = pool;
    this.seed = seed;
    this.reason = reason;
    this.allowed = allowed;
    this.historyAllowed = confineHistory ? new Set(ids) : allowed;
  }

  record(id, keepPlan = false) {
    if (!id || this.history[this.cursor] === id) return;
    if (!keepPlan) this.planned = [];
    this.history = [...this.history.slice(0, this.cursor + 1), id].slice(-200);
    this.cursor = this.history.length - 1;
  }

  historyIndex(delta) {
    for (let i = this.cursor + delta; i >= 0 && i < this.history.length; i += delta) {
      if (this.historyAllowed.has(this.history[i])) return i;
    }
    return -1;
  }

  previous() {
    const index = this.historyIndex(-1);
    if (index < 0) return undefined;
    this.cursor = index;
    return this.allowed.get(this.history[index]);
  }

  peek(current) {
    return this.upcoming(current, 1)[0];
  }

  upcoming(current, limit) {
    const entries = [];
    for (let index = this.cursor + 1; index < this.history.length && entries.length < limit; index += 1) {
      const id = this.history[index];
      if (this.historyAllowed.has(id)) entries.push(this.allowed.get(id));
    }
    if (entries.length === limit) return entries;
    const anchor = entries.at(-1) ?? current;
    if (this.planAnchor !== anchor?.id) {
      this.planned = [];
      this.planAnchor = anchor?.id;
    }
    let tail = this.allowed.get(this.planned.at(-1)?.id) ?? anchor;
    const bag = [...(this.planned.at(-1)?.bag ?? this.bag)];
    const needed = limit - entries.length;
    while (this.planned.length < needed) {
      const entry = this.pick(tail, bag, this.turn + this.planned.length);
      if (!entry) break;
      this.planned.push({ id: entry.id, bag: [...bag] });
      tail = entry;
    }
    return [...entries, ...this.planned.slice(0, needed).map(({ id }) => this.allowed.get(id))];
  }

  next(current) {
    const forward = this.historyIndex(1);
    if (forward >= 0) {
      this.cursor = forward;
      return this.allowed.get(this.history[forward]);
    }
    const entry = this.peek(current);
    if (entry) {
      this.bag = this.planned.shift().bag;
      this.planAnchor = entry.id;
      this.turn += 1;
      this.record(entry.id, true);
    }
    return entry;
  }

  pick(current, bag = this.bag, turn = this.turn) {
    if (this.pool.length < 2) return this.pool[0];
    const candidates = this.pool.filter(({ id }) => id !== current?.id);
    const config = this.config;
    switch (config.strategy) {
      case "sequential": {
        const index = this.pool.findIndex(({ id }) => id === current?.id);
        return this.pool[(index + 1) % this.pool.length];
      }
      case "weighted-rating":
        return weighted(candidates, (id) => ratingWeight(id, this.context.ratings, this.context.ranking, this.context.isAdmin), this.random);
      case "color-match": {
        const hue = config.colorMatchMode === "fixed-hue" ? config.targetHue : current?.visual?.hue ?? config.targetHue;
        const colors = candidates.filter((entry) => Number.isFinite(entry.visual?.hue))
          .sort((a, b) => circularHueDistance(a.visual.hue, hue) - circularHueDistance(b.visual.hue, hue)).slice(0, 4);
        return colors.length ? colors[Math.floor(this.random() * colors.length)] : candidates[0];
      }
      case "deterministic": {
        const ordered = [...candidates].sort((a, b) => a.id.localeCompare(b.id, "en"));
        return ordered[hashSeed(this.seed + "|" + this.poolKey + "|" + turn) % ordered.length];
      }
      default: {
        if (!bag.length) {
          bag.push(...this.pool);
          for (let i = bag.length - 1; i > 0; i -= 1) {
            const j = Math.floor(this.random() * (i + 1));
            [bag[i], bag[j]] = [bag[j], bag[i]];
          }
        }
        const next = bag.findIndex(({ id }) => id !== current?.id);
        if (next >= 0) return bag.splice(next, 1)[0];
        bag.length = 0;
        return this.pick(current, bag, turn);
      }
    }
  }
}
