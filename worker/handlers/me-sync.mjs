import { cleanCarousel, cleanGalleryPrefs, cleanPerWallpaperTuning, isRecord, LIMIT, validId } from "../../dist/js/shared/schema.mjs";
import { json, readJson, requireInput, requireSameOrigin } from "../http.mjs";
import { batchCurationImport, prepareCurationImport } from "./import-curation.mjs";
import { curationPayload, parseJson, readCuration } from "./public-state.mjs";

const membership = {
  favorites: { table: "user_favorites", flag: "favorite" },
  hidden: { table: "user_hidden", flag: "hidden" },
};
const preferences = {
  carousel_config: { field: "carouselConfig", clean: cleanCarousel },
  gallery_prefs: { field: "galleryPrefs", clean: cleanGalleryPrefs },
  per_wallpaper_tuning: { field: "perWallpaperTuning", clean: cleanPerWallpaperTuning },
};
const siteResources = ["collections", "smartCollections", "presets", "shaders"];

function selectIds(db, kind, userId) {
  return db.prepare("SELECT wallpaper_id FROM " + membership[kind].table + " WHERE user_id = ? " +
    "ORDER BY created_at DESC, wallpaper_id").bind(userId);
}

const wallpaperIds = ({ results }) => results.map(({ wallpaper_id }) => wallpaper_id);

export async function readMeState(db, userId) {
  const [favorites, hidden, stored] = await db.batch([
    selectIds(db, "favorites", userId), selectIds(db, "hidden", userId),
    db.prepare("SELECT key, value_json FROM user_preferences WHERE user_id = ?").bind(userId),
  ]);
  const values = Object.fromEntries(stored.results.map(({ key, value_json }) => [key, parseJson(value_json, null)]));
  const clean = Object.fromEntries(Object.entries(preferences).map(([key, spec]) =>
    [spec.field, isRecord(values[key]) ? spec.clean(values[key]) : null]));
  return { userId, favorites: wallpaperIds(favorites), hidden: wallpaperIds(hidden), ...clean };
}

function checkedIds(value, allowEmpty = false) {
  requireInput(Array.isArray(value) && (allowEmpty || value.length > 0) && value.length <= LIMIT.batch
    && value.every(validId), "请选择有效壁纸，每次最多 500 张。");
  return [...new Set(value)];
}

function membershipWrite(db, kind, userId, ids, enabled) {
  const { table } = membership[kind];
  if (!enabled) {
    return db.prepare("DELETE FROM " + table + " WHERE user_id = ? AND wallpaper_id IN (SELECT value FROM json_each(?))")
      .bind(userId, JSON.stringify(ids));
  }
  return db.prepare("INSERT INTO " + table + " (user_id, wallpaper_id) SELECT ?, value FROM json_each(?) WHERE 1 " +
    "ON CONFLICT(user_id, wallpaper_id) DO NOTHING").bind(userId, JSON.stringify(ids));
}

async function updateMembership(db, userId, kind, body, batch) {
  const ids = checkedIds(batch ? body.ids : [body.id]);
  const enabled = body[membership[kind].flag];
  requireInput(typeof enabled === "boolean", "个人状态必须是布尔值。");
  const [, state] = await db.batch([membershipWrite(db, kind, userId, ids, enabled), selectIds(db, kind, userId)]);
  return json({ ...(batch && { updated: ids.length }), [kind]: wallpaperIds(state) });
}

async function updatePreference(db, userId, { key, value }) {
  requireInput(typeof key === "string" && Object.hasOwn(preferences, key), "个人偏好键无效。");
  requireInput(value === null || isRecord(value), "个人偏好格式有误。");
  const cleaned = value === null ? null : preferences[key].clean(value);
  if (cleaned === null) await db.prepare("DELETE FROM user_preferences WHERE user_id = ? AND key = ?").bind(userId, key).run();
  else await db.prepare("INSERT INTO user_preferences (user_id, key, value_json) VALUES (?, ?, ?) " +
    "ON CONFLICT(user_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = unixepoch()")
    .bind(userId, key, JSON.stringify(cleaned)).run();
  return json({ key, value: cleaned });
}

async function syncLocal(db, principal, body) {
  const { userId } = principal;
  const favorites = checkedIds(Object.hasOwn(body, "favorites") ? body.favorites : [], true);
  const hidden = checkedIds(Object.hasOwn(body, "hidden") ? body.hidden : [], true);
  const promote = body.promoteHiddenToGlobal;
  requireInput(promote === undefined || typeof promote === "boolean", "隐藏项合并选项格式有误。");
  const site = {};
  for (const key of siteResources) {
    if (!Object.hasOwn(body, key)) continue;
    requireInput(Array.isArray(body[key]) && body[key].length <= LIMIT[key], "本机策展记录格式或数量有误。");
    if (body[key].length) site[key] = body[key];
  }
  const siteWrite = promote || Object.keys(site).length > 0;
  requireInput(!siteWrite || principal.capabilities.curateSite === true, "当前账号没有全站策展权限。", 403);
  if (promote && hidden.length) site.blacklist = hidden.map((id) => ({ id }));

  const merged = { favorites: 0, hidden: 0, globalBlacklist: 0, collections: 0, smartCollections: 0, presets: 0, shaders: 0 };
  const writes = [];
  if (favorites.length) writes.push({ key: "favorites", statement: membershipWrite(db, "favorites", userId, favorites, true) });
  if (!promote && hidden.length) writes.push({ key: "hidden", statement: membershipWrite(db, "hidden", userId, hidden, true) });
  const plan = Object.keys(site).length ? await prepareCurationImport(db, "local", site) : null;
  if (plan) writes.push(...plan.writes);
  if (writes.length) {
    const statements = writes.map(({ statement }) => statement);
    if (plan) statements.push(plan.revision);
    const result = await batchCurationImport(db, statements);
    for (const [index, { key }] of writes.entries()) merged[key === "blacklist" ? "globalBlacklist" : key] = result[index].meta.changes;
  }
  const meState = await readMeState(db, userId);
  const adminState = plan ? curationPayload(await readCuration(db), true) : undefined;
  return json({ merged, meState, ...(adminState && { adminState }) });
}

export async function handleMe(request, db, path, principal) {
  const { method } = request;
  if (method !== "GET") requireSameOrigin(request);
  requireInput(principal.authenticated, "登录已失效。", 401);
  requireInput(principal.capabilities.cloudSyncPersonal === true && typeof principal.userId === "string"
    && principal.userId.length > 0, "当前账号没有个人云端同步权限。", 403);
  const userId = principal.userId;
  if (method === "GET" && path === "/api/me/state") return json(await readMeState(db, userId));
  if (method === "PUT" && path === "/api/me/preferences") return updatePreference(db, userId, await readJson(request, 32 * 1024));
  if (method === "POST" && path === "/api/me/sync-local") return syncLocal(db, principal, await readJson(request, 128 * 1024));
  for (const kind of Object.keys(membership)) {
    if (method === "PUT" && path === "/api/me/" + kind) return updateMembership(db, userId, kind, await readJson(request, 4 * 1024), false);
    if (method === "POST" && path === "/api/me/" + kind + "/batch") {
      return updateMembership(db, userId, kind, await readJson(request, 64 * 1024), true);
    }
  }
  return json({ error: "接口不存在。" }, 404);
}
