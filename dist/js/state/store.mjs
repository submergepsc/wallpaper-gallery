import { assetUrl, indexCatalog, normalize } from "../shared/catalog.mjs";
import { builtinSmartCollections, evaluateSmartCollection, matchesHue } from "../shared/collections.mjs";
import { compareFeatured } from "../../gallery-order.mjs";
import { diffCarouselConfigs } from "../carousel/config-comparison.mjs";
import { cleanCarousel, cleanGalleryPrefs, cleanPerWallpaperTuning, cleanPublicPolicy, cleanTags, cleanText, cleanTuning,
  defaultTuning, isRecord, LIMIT, mergeCarousel, validId, validScore } from "../shared/schema.mjs";
import { builtinShaders } from "../shared/builtin-shaders.mjs";
import { apiRequest } from "./api.mjs";
import { AuthClient } from "./auth.mjs";
import { browserStorage, createLocalStore } from "./local-store.mjs";

const empty = { order: null, meta: {}, collections: [], smartCollections: [], presets: [], shaders: [], shaderSettings: {}, blacklist: [] };
const emptyMe = { favorites: [], hidden: [], carouselConfig: null, galleryPrefs: null, perWallpaperTuning: null };
const prefs = {
  carousel_config: { field: "carouselConfig", reason: "carousel" },
  gallery_prefs: { field: "galleryPrefs", reason: "preferences" },
  per_wallpaper_tuning: { field: "perWallpaperTuning", reason: "tuning" },
};
const localMergeKeys = { favorites: "favorites", hidden: "localHidden", collections: "localCollections",
  smartCollections: "localSmartCollections", presets: "localPresets", shaders: "localShaders" };
const anonymous = { credentials: "omit" };
const expired = "管理员会话已过期，请重新打开 wallpaper-admin.cmd 登录。";

function patchCarousel(current, patch) {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) next[key] = isRecord(value) ? { ...current?.[key], ...value } : value;
  return cleanCarousel(next);
}

export class GalleryStore {
  #listeners = new Set();
  #writes = Promise.resolve();
  #request;
  #me = emptyMe;
  #session = 0;
  #membershipWrites = new Set();
  #ratingWrites = new Set();
  #preferenceDrafts = new Map();
  #preferenceTimer;
  #rawEntries;
  #nextCatalog;
  #needsPublicCatalog;
  #localShaderIds;

  constructor(catalog, storage = browserStorage(), { request = apiRequest, needsPublicCatalog = false } = {}) {
    this.#request = request;
    this.#needsPublicCatalog = needsPublicCatalog;
    this.#useCatalog(catalog);
    this.auth = new AuthClient(request);
    this.localStore = createLocalStore(storage);
    this.server = empty;
    this.#derive();
    this.localStore.subscribe(() => this.#notify("preferences"));
  }

  get local() { return this.localStore.value; }
  get isAdmin() { return this.auth.canCurateSite; }
  get ratings() {
    const ratings = this.server.ratings ?? {};
    if (!this.#ratingWrites.size) return ratings;
    const optimistic = { ...ratings };
    for (const { ids, score } of this.#ratingWrites) {
      for (const id of ids) {
        if (score === null) delete optimistic[id];
        else optimistic[id] = score;
      }
    }
    return optimistic;
  }
  get galleryPrefs() {
    return this.auth.canSyncCloud ? cleanGalleryPrefs(this.#preference("gallery_prefs")) : this.local.galleryPrefs;
  }
  get syncingPersonal() { return this.#preferenceDrafts.size > 0 || this.#membershipWrites.size > 0; }
  get siteCarouselDefault() { return mergeCarousel(this.server.carouselDefault); }
  get carouselConfig() {
    const override = this.auth.canSyncCloud ? this.#preference("carousel_config") : this.local.carouselOverride;
    return mergeCarousel(this.server.carouselDefault, override);
  }
  get personalConfig() {
    return {
      favorites: [...this.favoriteIds], hidden: [...this.localBlocked],
      carouselConfig: this.carouselConfig, galleryPrefs: this.galleryPrefs,
      perWallpaperTuning: cleanPerWallpaperTuning(this.#preference("per_wallpaper_tuning")),
    };
  }

  get siteShaders() {
    return [...builtinShaders, ...this.server.shaders].map((shader) => ({
      ...shader, ...this.server.shaderSettings?.[shader.id],
    }));
  }

  get siteConfigSnapshot() {
    const known = (id) => this.byId.has(id) && !this.isLocalWallpaper(id);
    const carousel = this.siteCarouselDefault;
    return {
      ...this.server,
      ratings: Object.fromEntries(Object.entries(this.server.ratings ?? {}).filter(([id]) => known(id))),
      blacklist: this.server.blacklist.filter(({ id }) => known(id)),
      collections: this.server.collections.map((list) => ({ ...list, wallpaperIds: list.wallpaperIds.filter(known) })),
      carouselDefault: { ...carousel, fixedWallpaperId: known(carousel.fixedWallpaperId) ? carousel.fixedWallpaperId : "",
        customQueueIds: carousel.customQueueIds.filter(known) },
    };
  }

  #preference(key) {
    const draft = this.#preferenceDrafts.get(key);
    return draft ? draft.value : this.#me[prefs[key].field];
  }

  #useCatalog(catalog) {
    if (this.#nextCatalog === catalog) return;
    this.#nextCatalog = catalog;
    this.#rawEntries = indexCatalog(catalog);
  }

  assetUrl(asset) { return assetUrl(this.#nextCatalog.mediaOrigin, asset); }

  downloadUrl(entry, asset) {
    return "/api/download?id=" + encodeURIComponent(entry.id) + "&kind=" + encodeURIComponent(asset.kind);
  }

  tuning(id) {
    const overrides = this.auth.canSyncCloud ? this.#preference("per_wallpaper_tuning") : this.local.localTuning;
    return { ...defaultTuning, fit: this.carouselConfig.visual.fit,
      ...this.server.meta[id]?.tuning, ...overrides?.[id] };
  }

  isLocalWallpaper(id) { return this.#localShaderIds.has(id); }

  #personalIds(key, local) {
    const ids = new Set(this.auth.canSyncCloud ? this.#me[key] : local);
    for (const change of this.#membershipWrites) {
      if (change.key !== key) continue;
      for (const id of change.ids) {
        if (change.enabled) ids.add(id);
        else ids.delete(id);
      }
    }
    return ids;
  }

  #derive() {
    this.favoriteIds = this.#personalIds("favorites", this.local.favorites);
    this.localBlocked = this.#personalIds("hidden", this.local.localHidden);
    this.globalBlocked = new Set((this.isAdmin ? this.server.blacklist : []).map(({ id }) => id));
    this.hiddenIds = new Set([...this.localBlocked, ...this.local.localHidden, ...this.globalBlocked]);
    this.ranking = new Map((this.server.order ?? []).map((id, index) => [id, index]));
    const authorized = this.isAdmin || !Array.isArray(this.server.order) ? null : new Set(this.server.order);
    const meta = {};
    const siteShaders = this.siteShaders;
    const siteIds = new Set([...this.#rawEntries, ...siteShaders].map(({ id }) => id));
    const localShaders = this.local.localShaders.filter(({ id }) => !siteIds.has(id));
    this.#localShaderIds = new Set(localShaders.map(({ id }) => id));
    const shaders = [...siteShaders, ...localShaders].map((shader) => ({
      id: shader.id, title: shader.title, terms: normalize(shader.title), cover: "assets/featured.webp",
      themes: [], collectionName: "GLSL", media: { shader }, customTags: [],
    }));
    const available = [...this.#rawEntries, ...shaders].filter((entry) =>
      !authorized || authorized.has(entry.id) || this.isLocalWallpaper(entry.id));
    this.entries = available.map((entry) => {
      const localMeta = !this.isAdmin || this.isLocalWallpaper(entry.id) ? this.local.localMeta[entry.id] : null;
      const merged = { ...this.server.meta[entry.id], ...localMeta };
      meta[entry.id] = merged;
      const title = merged.title || entry.title;
      return { ...entry, title, customTags: merged.customTags ?? [],
        terms: normalize([title, entry.terms, ...(merged.customTags ?? [])].join(" ")) };
    });
    this.byId = new Map(this.entries.map((entry) => [entry.id, entry]));
    this.liveEntries = this.entries.filter(({ id, media }) => !this.hiddenIds.has(id) && media.shader?.enabled !== false);
    this.collections = [
      ...this.server.collections.map((list) => ({ ...list, scope: "site" })),
      ...this.local.localCollections.map((list) => ({ ...list, scope: "local" })),
    ];
    const builtins = this.server.smartCollections.some((list) => list.builtin) ? [] : builtinSmartCollections.map((item) => {
      const members = item.top ? [...this.liveEntries].sort((a, b) =>
        (this.ranking.get(a.id) ?? Infinity) - (this.ranking.get(b.id) ?? Infinity) || compareFeatured(a.id, b.id)).slice(0, item.top)
        : this.liveEntries.filter((entry) => matchesHue(entry.visual, item.huePreset));
      return { ...item, builtin: true, wallpaperIds: members.map(({ id }) => id) };
    });
    const ownerFavorites = this.server.publicPolicy?.showOwnerFavorites ? [{
      id: "owner-favorites", name: "站长收藏", builtin: true,
      wallpaperIds: this.isAdmin ? [...this.favoriteIds] : this.server.ownerFavorites ?? [],
    }] : [];
    const listContext = { meta, favorites: this.favoriteIds, ratings: this.ratings };
    this.smartCollections = [
      ...builtins,
      ...this.server.smartCollections.map((list) => list.rules ? {
        ...list, wallpaperIds: evaluateSmartCollection(this.liveEntries, list.rules, listContext).map(({ id }) => id),
      } : list),
      ...this.local.localSmartCollections.map((list) => ({
        ...list, scope: "local", wallpaperIds: evaluateSmartCollection(this.liveEntries, list.rules, listContext).map(({ id }) => id),
      })),
      ...ownerFavorites,
    ].map((list) => ({ ...list, scope: list.builtin ? "builtin" : list.scope ?? "site", smart: true }));
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(reason, derive = true, detail) {
    if (derive) this.#derive();
    for (const listener of this.#listeners) listener(reason, detail);
  }

  start() {
    return this.#enqueue(async () => {
      const wasAuthenticated = this.auth.principal.authenticated;
      const [session, pub] = await Promise.allSettled([
        this.auth.refresh(), this.#request("/api/gallery-state", "GET", undefined, anonymous),
      ]);
      if (wasAuthenticated && (session.status === "rejected" || !this.auth.principal.authenticated)) {
        await this.#guest();
        return;
      }
      try {
        if (this.isAdmin) {
          await this.#readAdminState();
          this.#notify("auth");
          return;
        }
        if (this.auth.canSyncCloud) this.#me = { ...emptyMe, ...await this.#request("/api/me/state") };
        if (this.#needsPublicCatalog) await this.#loadPublicCatalog();
      } catch (error) {
        await this.#guest();
        this.#notify("error", false, error.status === 401 ? expired : "云端数据暂时不可用。");
        return;
      }
      if (pub.status === "fulfilled" && pub.value) this.server = { ...empty, ...pub.value };
      this.#notify("auth");
      if (session.status === "rejected" || pub.status === "rejected") {
        this.#notify("error", false, "云端数据暂时不可用。");
      }
    });
  }

  async #readAdminState() {
    const { catalog, me, principal, ...site } = await this.#request("/api/admin/state");
    this.#useCatalog(catalog);
    this.#me = { ...emptyMe, ...me };
    this.server = { ...empty, ...site };
  }

  async refreshOwnerState() {
    await this.flushPreferences();
    return this.#sessionWrite("curateSite", async () => {
      await this.#readAdminState();
      this.#notify("sync");
    });
  }

  async #loadPublicCatalog() {
    const catalog = await this.#request("/api/catalog", "GET", undefined, anonymous);
    if (catalog) {
      this.#useCatalog(catalog);
      this.#needsPublicCatalog = false;
    }
  }

  async #guest() {
    this.#session++;
    clearTimeout(this.#preferenceTimer);
    this.#preferenceDrafts.clear();
    this.#membershipWrites.clear();
    this.#ratingWrites.clear();
    this.#me = emptyMe;
    this.auth.reset();
    this.server = empty;
    this.#useCatalog({ entries: [], mediaOrigin: this.#nextCatalog.mediaOrigin });
    this.#notify("auth");
    this.#needsPublicCatalog = true;
    const [pub] = await Promise.allSettled([
      this.#request("/api/gallery-state", "GET", undefined, anonymous), this.#loadPublicCatalog(),
    ]);
    if (pub.status === "fulfilled" && pub.value) this.server = { ...empty, ...pub.value };
    this.#notify("sync");
  }

  #enqueue(action) {
    const result = this.#writes.then(action);
    this.#writes = result.catch(() => {});
    return result;
  }

  #sessionWrite(capability, action) {
    const session = this.#session;
    return this.#enqueue(async () => {
      if (session !== this.#session || !this.auth.principal.authenticated) throw Object.assign(new Error(expired), { status: 401 });
      if (this.auth.principal.capabilities[capability] !== true) throw new Error("当前账号没有此操作权限。");
      try {
        return await action();
      } catch (error) {
        if (error.status === 401) {
          const reload = this.#guest();
          this.#notify("error", false, expired);
          await reload;
          error.message = expired;
        }
        throw error;
      }
    });
  }

  write(path, method, body) {
    const ids = path === "ratings" ? [body?.id] : path === "ratings/batch" ? body?.ids : null;
    const rating = this.isAdmin && validScore(body?.score) && Array.isArray(ids) && ids.every(validId) ? { ids, score: body.score } : null;
    if (rating) {
      this.#ratingWrites.add(rating);
      this.#notify("sync");
    }
    return this.#sessionWrite(path === "policy" ? "managePolicy" : "curateSite", async () => {
      const response = await this.#request("/api/admin/" + path, method, body);
      this.server = { ...this.server, ...response };
      if (rating) this.#ratingWrites.delete(rating);
      this.#notify(path === "carousel-default" ? "carousel" : "sync");
      return response;
    }).finally(() => {
      if (rating && this.#ratingWrites.delete(rating)) this.#notify("sync");
    });
  }

  setRating(id, score) { return this.write("ratings", "PUT", { id, score: score === 0 ? null : score }); }

  rateWallpapers(ids, score) {
    return ids.length === 1 ? this.setRating(ids[0], score)
      : this.write("ratings/batch", "POST", { ids, score: score === 0 ? null : score });
  }

  saveWallMeta(id, fields) { return this.write("meta", "PUT", { ...fields, id }); }

  savePublicPolicy(policy) { return this.write("policy", "PUT", cleanPublicPolicy(policy)); }

  async logout() {
    await this.flushPreferences().catch(() => {});
    return this.#enqueue(async () => {
      if (!this.auth.principal.authenticated) return;
      try { await this.auth.logout(); }
      catch (error) { if (error.status !== 401) throw error; }
      await this.#guest();
    });
  }

  localEdit(action, reason = "gallery") {
    const result = this.localStore.update(action);
    this.#notify(reason, !["carousel", "history", "tuning"].includes(reason));
    return result;
  }

  toggleFavorite(id) {
    const favorite = !this.favoriteIds.has(id);
    if (this.auth.canSyncCloud) {
      void this.#updateMembership("favorites", [id], favorite).catch((error) => {
        if (error.status !== 401) this.#notify("error", false, error.message);
      });
    } else {
      this.localEdit((draft) => { draft.favorites = favorite ? [...draft.favorites, id] : draft.favorites.filter((value) => value !== id); });
    }
    return favorite;
  }

  #updateMembership(key, ids, enabled) {
    const change = { key, ids, enabled };
    this.#membershipWrites.add(change);
    this.#notify("gallery");
    const flag = key === "favorites" ? "favorite" : "hidden";
    const path = "/api/me/" + key;
    return this.#sessionWrite("cloudSyncPersonal", async () => {
      const response = ids.length === 1 ? await this.#request(path, "PUT", { id: ids[0], [flag]: enabled })
        : await this.#request(path + "/batch", "POST", { ids, [flag]: enabled });
      this.#me = { ...this.#me, [key]: response[key] };
      this.#notify("cloud-sync", false);
      return response;
    }).finally(() => {
      if (this.#membershipWrites.delete(change)) this.#notify("gallery");
    });
  }

  blockScope(id) {
    return this.isAdmin && !this.isLocalWallpaper(id) ? "site" : "local";
  }

  setBlocked(ids, blocked, scope) {
    if (scope === "site") {
      return ids.length === 1 ? this.write("blacklist", "PUT", { id: ids[0], blacklisted: blocked })
        : this.write("blacklist/batch", "POST", { ids, blacklisted: blocked });
    }
    if (scope !== "browser" && this.auth.canSyncCloud) return this.#updateMembership("hidden", ids, blocked);
    const selection = new Set(ids);
    this.localEdit((draft) => {
      draft.localHidden = blocked ? [...draft.localHidden, ...selection] : draft.localHidden.filter((id) => !selection.has(id));
    });
    return Promise.resolve();
  }

  async setTags(ids, tags, action = "add") {
    const siteIds = this.isAdmin ? ids.filter((id) => !this.isLocalWallpaper(id)) : [];
    if (siteIds.length) await this.write("meta/batch", "POST", { ids: siteIds, [action === "add" ? "addTags" : "removeTags"]: tags });
    const site = new Set(siteIds);
    const localIds = ids.filter((id) => !site.has(id) && (!this.isAdmin || this.isLocalWallpaper(id)));
    if (!localIds.length) return;
    this.localEdit((draft) => {
      for (const id of localIds) {
        const current = draft.localMeta[id] ?? {};
        const existing = current.customTags ?? this.byId.get(id)?.customTags ?? [];
        const customTags = action === "add" ? cleanTags([...existing, ...tags]) : existing.filter((tag) => !tags.includes(tag));
        draft.localMeta[id] = { ...current, customTags };
      }
    });
  }

  async saveCollection(list, { smart = false, scope = this.isAdmin ? "site" : "local" } = {}) {
    const name = cleanText(list.name, 80);
    if (!name) throw new Error("请输入合集名称。");
    const path = smart ? "smart-collections" : "collections";
    if (scope === "site") {
      const data = await this.write(path, "PUT", { ...list, name });
      return smart ? data.smartCollection : data.collection;
    }
    const key = smart ? "localSmartCollections" : "localCollections";
    if (!list.id && this.local[key].length >= LIMIT[smart ? "smartCollections" : "collections"]) {
      throw new Error("已达到本地合集数量上限。");
    }
    const item = { ...list, name, id: list.id ?? "local-" + crypto.randomUUID() };
    this.localEdit((draft) => {
      const position = draft[key].findIndex(({ id }) => id === item.id);
      if (position >= 0) draft[key][position] = item;
      else draft[key].push(item);
    });
    return item;
  }

  editCollectionItems(list, ids, action) {
    if (list.scope === "site") return this.write("collections/" + list.id + "/items", "POST", { ids, action });
    const removed = new Set(ids);
    this.localEdit((draft) => {
      const saved = draft.localCollections.find(({ id }) => id === list.id);
      if (saved) saved.wallpaperIds = action === "add" ? [...new Set([...saved.wallpaperIds, ...ids])]
        : saved.wallpaperIds.filter((id) => !removed.has(id));
    });
    return Promise.resolve();
  }

  deleteCollection(list) {
    if (list.scope === "site") return this.write((list.smart ? "smart-collections/" : "collections/") + list.id, "DELETE");
    const key = list.smart ? "localSmartCollections" : "localCollections";
    this.localEdit((draft) => { draft[key] = draft[key].filter(({ id }) => id !== list.id); });
    return Promise.resolve();
  }

  setCarousel(patch) {
    if (this.auth.canSyncCloud) this.#stagePreference("carousel_config", patchCarousel(this.#preference("carousel_config"), patch));
    else this.localEdit((draft) => { draft.carouselOverride = patchCarousel(draft.carouselOverride, patch); }, "carousel");
  }

  resetCarousel() {
    if (this.auth.canSyncCloud) this.#stagePreference("carousel_config", null);
    else this.localEdit((draft) => { draft.carouselOverride = null; }, "carousel");
  }

  setGalleryPrefs(patch) {
    if (this.auth.canSyncCloud) this.#stagePreference("gallery_prefs", cleanGalleryPrefs({ ...this.galleryPrefs, ...patch }));
    else this.localEdit((draft) => { Object.assign(draft.galleryPrefs, patch); }, "preferences");
  }

  setTuning(id, patch) {
    const edit = (current) => {
      const next = { ...current };
      if (patch === null) delete next[id];
      else next[id] = cleanTuning({ ...next[id], ...patch });
      return cleanPerWallpaperTuning(next);
    };
    if (this.auth.canSyncCloud) this.#stagePreference("per_wallpaper_tuning", edit(this.#preference("per_wallpaper_tuning")));
    else this.localEdit((draft) => { draft.localTuning = edit(draft.localTuning); }, "tuning");
  }

  #stagePreference(key, value) {
    this.#preferenceDrafts.set(key, { value });
    clearTimeout(this.#preferenceTimer);
    this.#preferenceTimer = setTimeout(() => { void this.flushPreferences().catch(() => {}); }, 600);
    this.#notify(prefs[key].reason, false);
  }

  flushPreferences() {
    clearTimeout(this.#preferenceTimer);
    return Promise.all([...this.#preferenceDrafts].map(([key, draft]) => {
      draft.promise ??= this.#sessionWrite("cloudSyncPersonal", async () => {
        const response = await this.#request("/api/me/preferences", "PUT", { key, value: draft.value }, { keepalive: true });
        this.#me = { ...this.#me, [prefs[key].field]: response.value };
        this.#notify("cloud-sync", false);
      }).catch((error) => {
        if (this.#preferenceDrafts.get(key) === draft && error.status !== 401) this.#notify("error", false, error.message);
        throw error;
      }).finally(() => {
        if (this.#preferenceDrafts.get(key) === draft) {
          this.#preferenceDrafts.delete(key);
          this.#notify(prefs[key].reason, false);
        }
      });
      return draft.promise;
    }));
  }

  unpublishedCarouselDiffCount() { return diffCarouselConfigs(this.carouselConfig, this.siteCarouselDefault).length; }

  async publishCarouselDefault() {
    const config = this.carouselConfig;
    await this.flushPreferences();
    return this.write("carousel-default", "PUT", config);
  }

  async importPersonalConfig(config, mode) {
    await this.flushPreferences();
    return this.#sessionWrite("cloudSyncPersonal", async () => {
      try {
        for (const [key, flag] of [["favorites", "favorite"], ["hidden", "hidden"]]) {
          if (!Object.hasOwn(config, key)) continue;
          const current = new Set(this.#me[key]);
          const incoming = new Set(config[key]);
          const added = [...incoming].filter((id) => !current.has(id));
          const removed = mode === "replace" ? [...current].filter((id) => !incoming.has(id)) : [];
          for (const [ids, enabled] of [[added, true], [removed, false]]) {
            for (let offset = 0; offset < ids.length; offset += LIMIT.batch) {
              const response = await this.#request("/api/me/" + key + "/batch", "POST",
                { ids: ids.slice(offset, offset + LIMIT.batch), [flag]: enabled });
              this.#me = { ...this.#me, [key]: response[key] };
            }
          }
        }
        for (const [key, { field }] of Object.entries(prefs)) {
          if (!Object.hasOwn(config, field)) continue;
          let value = config[field];
          if (mode === "merge") value = key === "carousel_config" ? patchCarousel(this.#me[field], value)
            : { ...this.#me[field], ...value };
          const response = await this.#request("/api/me/preferences", "PUT", { key, value });
          this.#me = { ...this.#me, [field]: response.value };
        }
      } finally {
        this.#notify("sync");
      }
    });
  }

  pendingLocalMergeSummary() {
    return Object.fromEntries(Object.entries(localMergeKeys).map(([key, local]) => [key, this.local[local].length]));
  }

  mergeLocalToCloud({ categories = Object.keys(localMergeKeys), promoteHiddenToGlobal = false } = {}) {
    return this.#sessionWrite("cloudSyncPersonal", async () => {
      const snapshot = this.local;
      const values = {};
      for (const key of categories) {
        if (!Object.hasOwn(localMergeKeys, key) || !snapshot[localMergeKeys[key]].length) continue;
        values[key] = snapshot[localMergeKeys[key]].slice(0, LIMIT.batch);
      }
      const payload = { ...values, promoteHiddenToGlobal: Boolean(values.hidden && promoteHiddenToGlobal) };
      const size = () => new TextEncoder().encode(JSON.stringify(payload)).byteLength;
      const groups = Object.values(values);
      if (groups.length === 1) {
        while (groups[0].length > 1 && size() > 128 * 1024) groups[0].pop();
      }
      if (!groups.length) throw new Error("请选择要合并的本机数据。");
      if (size() > 128 * 1024) throw new Error("本次合并的数据过大，请分项合并。");
      const result = await this.#request("/api/me/sync-local", "POST", payload);
      if (result?.meState?.userId !== this.auth.principal.userId) throw new Error("无法确认云端合并结果，本机数据已保留。");
      this.#me = { ...emptyMe, ...result.meState };
      if (result.adminState) this.server = { ...this.server, ...result.adminState };
      this.localEdit((draft) => {
        // Leave items that another tab edited while the request was in flight.
        for (const [key, sent] of Object.entries(values)) {
          const local = localMergeKeys[key];
          const merged = new Set(sent.map((item) => JSON.stringify(item)));
          draft[local] = draft[local].filter((item) => !merged.has(JSON.stringify(item)));
        }
        draft.mergedToCloudAt = Date.now();
      }, "sync");
      return result;
    });
  }
}
