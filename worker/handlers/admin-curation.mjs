import { importCuration } from "./import-curation.mjs";
import { json, readJson, requireInput, requireJsonType } from "../http.mjs";
import { baseIds, curationPayload, readCuration } from "./public-state.mjs";
import { builtinShaders } from "../../dist/js/shared/builtin-shaders.mjs";
import { cleanCarousel, cleanMeta, cleanPresetConfig, cleanPublicPolicy, cleanRules, cleanShaderSettings,
  cleanTags, cleanText, isRecord, LIMIT, validId, validScore } from "../../dist/js/shared/schema.mjs";
import { validateShader } from "../../dist/js/shared/shader-source.mjs";

const stringify = JSON.stringify;
const revisionSql = "UPDATE site_settings SET value_json = CAST(CAST(value_json AS INTEGER) + 1 AS TEXT), updated_at = unixepoch() WHERE key = 'state_revision'";

async function checkedIds(db, input, mustExist = true) {
  requireInput(Array.isArray(input) && input.length > 0 && input.length <= LIMIT.batch && input.every(validId), "请选择有效壁纸，每次最多 500 张。");
  const ids = [...new Set(input)];
  if (mustExist && !ids.every((id) => baseIds.has(id))) {
    const { results } = await db.prepare("SELECT id FROM wallpaper_custom_shaders").all();
    const shaders = new Set(results.map(({ id }) => id));
    requireInput(ids.every((id) => baseIds.has(id) || shaders.has(id)), "所选壁纸已不存在。");
  }
  return ids;
}

function ratingStatement(db, ids, score) {
  requireInput(validScore(score), "请选择 1 至 5 星评分或清除评分。");
  const values = stringify(ids);
  if (score === null) {
    return db.prepare("DELETE FROM wallpaper_ratings WHERE wallpaper_id IN (SELECT value FROM json_each(?))").bind(values);
  }
  return db.prepare(
    "INSERT INTO wallpaper_ratings (wallpaper_id, score) SELECT value, ? FROM json_each(?) WHERE 1 " +
    "ON CONFLICT(wallpaper_id) DO UPDATE SET score = excluded.score"
  ).bind(score, values);
}

function blacklistStatement(db, ids, blocked, reason) {
  requireInput(typeof blocked === "boolean", "请选择拉黑或恢复。");
  const values = stringify(ids);
  if (!blocked) {
    return db.prepare("DELETE FROM wallpaper_blacklist WHERE wallpaper_id IN (SELECT value FROM json_each(?))").bind(values);
  }
  return db.prepare(
    "INSERT INTO wallpaper_blacklist (wallpaper_id, reason) SELECT value, ? FROM json_each(?) WHERE 1 " +
    "ON CONFLICT(wallpaper_id) DO UPDATE SET reason = excluded.reason"
  ).bind(cleanText(reason, 200), values);
}

function metaStatement(db, id, body) {
  const meta = cleanMeta(body);
  const columns = [];
  const params = [];
  function add(column, value) {
    columns.push(column);
    params.push(value);
  }
  if (Object.hasOwn(meta, "title")) add("title", meta.title || null);
  if (Object.hasOwn(meta, "customTags")) add("custom_tags_json", stringify(meta.customTags));
  if (Object.hasOwn(meta, "tuning")) {
    const fields = { fit: "fit", focusX: "focus_x", focusY: "focus_y", dimOffset: "dim_offset", speed: "speed" };
    for (const [name, column] of Object.entries(fields)) {
      if (meta.tuning === null || Object.hasOwn(meta.tuning, name)) add(column, meta.tuning?.[name] ?? null);
    }
  }
  requireInput(columns.length > 0, "请选择要更新的壁纸属性。");
  const values = columns.map(() => "?").join(", ");
  const assignments = columns.map((column) => column + " = excluded." + column).join(", ");
  return db.prepare("INSERT INTO wallpaper_meta (wallpaper_id, " + columns.join(", ") + ") VALUES (?, " + values + ") " +
    "ON CONFLICT(wallpaper_id) DO UPDATE SET " + assignments + ", updated_at = unixepoch()").bind(id, ...params);
}

function tagsStatement(db, ids, body) {
  const added = cleanTags(body.addTags);
  const removed = cleanTags(body.removeTags);
  requireInput(added.length || removed.length, "请输入要增加或移除的标签。");
  return db.prepare(
    "INSERT INTO wallpaper_meta (wallpaper_id, custom_tags_json) SELECT item.value, " +
    "(SELECT json_group_array(tag) FROM (SELECT tag FROM (" +
    "SELECT value AS tag FROM json_each((SELECT custom_tags_json FROM wallpaper_meta WHERE wallpaper_id = item.value)) " +
    "UNION SELECT value AS tag FROM json_each(?)) WHERE tag NOT IN (SELECT value FROM json_each(?)) LIMIT 24)) " +
    "FROM json_each(?) AS item WHERE 1 ON CONFLICT(wallpaper_id) DO UPDATE SET " +
    "custom_tags_json = excluded.custom_tags_json, updated_at = unixepoch()"
  ).bind(stringify(added), stringify(removed), stringify(ids));
}

const resources = {
  collections: { table: "wallpaper_collections", key: "collections", single: "collection",
    columns: ["name", "description", "wallpaper_ids_json", "is_public"] },
  "smart-collections": { table: "wallpaper_smart_collections", key: "smartCollections", single: "smartCollection",
    columns: ["name", "rules_json", "is_public"] },
  presets: { table: "wallpaper_presets", key: "presets", single: "preset", columns: ["name", "config_json", "is_public"] },
  shaders: { table: "wallpaper_custom_shaders", key: "shaders", single: "shader",
    columns: ["title", "fragment_source", "is_public"] },
};

async function resourceValues(db, key, body) {
  const name = cleanText(key === "shaders" ? body.title : body.name, 80);
  requireInput(name, "请输入名称。");
  const publicValue = body.isPublic === false ? 0 : 1;
  if (key === "collections") {
    requireInput(Array.isArray(body.wallpaperIds), "合集成员格式有误。");
    const ids = body.wallpaperIds.length ? await checkedIds(db, body.wallpaperIds) : [];
    return [name, cleanText(body.description, 240), stringify(ids), publicValue];
  }
  if (key === "smart-collections") {
    requireInput(isRecord(body.rules), "合集规则格式有误。");
    const rules = cleanRules(body.rules);
    return [name, stringify(rules), rules.minRating || rules.onlyFavorites ? 0 : publicValue];
  }
  if (key === "shaders") {
    const issue = validateShader(body.fragmentSource);
    requireInput(!issue, issue);
    return [name, body.fragmentSource, publicValue];
  }
  requireInput(isRecord(body.config), "预设配置格式有误。");
  return [name, stringify(cleanPresetConfig(body.config)), publicValue];
}

async function resourceWrite(db, key, spec, action, id, body) {
  if (action === "DELETE") {
    requireInput(validId(id), "请选择有效的记录。");
    return { statement: db.prepare("DELETE FROM " + spec.table + " WHERE id = ?").bind(id), changed: id };
  }
  requireInput(action === "PUT", "接口不存在。", 404);
  const providedId = body.id;
  requireInput(providedId === undefined || validId(providedId), "记录编号有误。");
  const recordId = providedId ?? (key === "shaders" ? "shader-" : "") + crypto.randomUUID();
  requireInput(!baseIds.has(recordId) && !recordId.startsWith("builtin-"), "此编号为系统保留。");
  const { table, columns } = spec;
  const values = await resourceValues(db, key, body);
  const assignments = columns.map((column) => column + " = excluded." + column).join(", ");
  const placeholders = columns.map(() => "?").join(", ");
  const statement = db.prepare("INSERT INTO " + table + " (id, " + columns.join(", ") + ") " +
    "SELECT ?, " + placeholders + " WHERE EXISTS (SELECT 1 FROM " + table + " WHERE id = ?) " +
    "OR (SELECT count(*) FROM " + table + ") < ? " +
    "ON CONFLICT(id) DO UPDATE SET " + assignments).bind(recordId, ...values, recordId, LIMIT[spec.key]);
  return { statement, changed: recordId, checkChange: true };
}

async function collectionItems(db, id, body) {
  requireInput(validId(id) && ["add", "remove"].includes(body.action), "合集操作格式有误。");
  const ids = await checkedIds(db, body.ids, body.action === "add");
  const values = stringify(ids);
  if (body.action === "remove") {
    return db.prepare("UPDATE wallpaper_collections SET wallpaper_ids_json = " +
      "(SELECT json_group_array(value) FROM json_each(wallpaper_ids_json) WHERE value NOT IN (SELECT value FROM json_each(?))), " +
      "updated_at = unixepoch() WHERE id = ?").bind(values, id);
  }
  const items = "(SELECT value FROM json_each(wallpaper_ids_json) UNION ALL SELECT value FROM json_each(?) " +
    "WHERE value NOT IN (SELECT value FROM json_each(wallpaper_ids_json)))";
  return db.prepare("UPDATE wallpaper_collections SET wallpaper_ids_json = (SELECT json_group_array(value) FROM " +
    items + "), updated_at = unixepoch() WHERE id = ? AND (SELECT count(*) FROM " + items + ") <= ?"
  ).bind(values, id, values, LIMIT.batch);
}

const settingSql = "INSERT INTO site_settings (key, value_json) VALUES (?, ?) " +
  "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = unixepoch()";

function shaderSettingsWrite(db, id, settings) {
  const builtin = builtinShaders.some((shader) => shader.id === id);
  const exists = builtin ? "1" : "EXISTS (SELECT 1 FROM wallpaper_custom_shaders WHERE id = ?)";
  return db.prepare("INSERT INTO site_settings (key, value_json) SELECT ?, ? WHERE " + exists +
    " ON CONFLICT(key) DO UPDATE SET value_json = json_patch(site_settings.value_json, excluded.value_json), updated_at = unixepoch()")
    .bind("shader:" + id, stringify(settings), ...(builtin ? [] : [id]));
}

export async function handleAdminWrite(request, db, path, { canManagePolicy = false } = {}) {
  const method = request.method;
  const [, , , key, recordId, subpath, extra] = path.split("/");
  const route = resources[key];
  const hasBody = ["PUT", "POST"].includes(method);
  const isBatch = subpath === undefined && recordId === "batch";
  if (method === "DELETE") {
    requireJsonType(request);
    if (request.body) await readJson(request, 4 * 1024);
  }
  const limit = key === "import" ? LIMIT.storage : isBatch || key === "shaders" ? 128 * 1024 : 16 * 1024;
  const body = hasBody ? await readJson(request, limit) : null;
  if (method === "POST" && key === "import" && !recordId) {
    if (isRecord(body.payload) && Object.hasOwn(body.payload, "publicPolicy")) {
      requireInput(canManagePolicy, "当前账号没有公开策略管理权限。", 403);
    }
    return importCuration(db, body);
  }
  let statement;
  let shaderSettings;
  let count;
  let changed;
  let checkChange = false;
  if (["ratings", "blacklist", "meta"].includes(key) && !subpath && !extra
    && ((method === "PUT" && !recordId) || (method === "POST" && isBatch))) {
    const requireKnown = key === "ratings" ? body.score !== null : key !== "blacklist" || body.blacklisted !== false;
    const ids = await checkedIds(db, isBatch ? body.ids : [body.id], requireKnown);
    count = ids.length;
    if (key === "ratings") statement = ratingStatement(db, ids, body.score);
    if (key === "blacklist") statement = blacklistStatement(db, ids, body.blacklisted, body.reason);
    if (key === "meta") statement = isBatch ? tagsStatement(db, ids, body) : metaStatement(db, ids[0], body);
  } else if (method === "POST" && key === "collections" && recordId && subpath === "items" && !extra) {
    statement = await collectionItems(db, recordId, body);
    changed = recordId;
    checkChange = true;
  } else if (method === "PUT" && key === "shaders" && recordId && subpath === "settings" && !extra) {
    requireInput(validId(recordId), "请选择着色器。");
    const settings = cleanShaderSettings(body);
    requireInput(Object.keys(settings).length, "请选择要更新的着色器设置。");
    statement = shaderSettingsWrite(db, recordId, settings);
    checkChange = true;
  } else if (route && !subpath && !extra && ((method === "PUT" && !recordId) || (method === "DELETE" && recordId))) {
    ({ statement, changed, checkChange = false } = await resourceWrite(db, key, route, method, recordId, body));
    if (key === "shaders" && method === "DELETE") {
      shaderSettings = db.prepare("DELETE FROM site_settings WHERE key = ?").bind("shader:" + changed);
    } else if (key === "shaders" && isRecord(body.uniforms)) {
      shaderSettings = shaderSettingsWrite(db, changed, cleanShaderSettings({ uniforms: body.uniforms }));
    }
  } else if (method === "PUT" && !recordId && key === "carousel-default") {
    statement = db.prepare(settingSql).bind("carousel_default", stringify(cleanCarousel(body)));
  } else if (method === "PUT" && !recordId && key === "policy") {
    const policy = cleanPublicPolicy(body, { strict: true });
    requireInput(policy, "公开策略格式有误。");
    // Old clients omit showOwnerFavorites, so patch existing values atomically.
    statement = db.prepare("INSERT INTO site_settings (key, value_json) VALUES ('public_policy', ?) " +
      "ON CONFLICT(key) DO UPDATE SET value_json = CASE WHEN json_valid(value_json) " +
      "THEN json_patch(value_json, ?) ELSE excluded.value_json END, updated_at = unixepoch()")
      .bind(stringify(cleanPublicPolicy(policy)), stringify(policy));
  }
  requireInput(statement, "接口不存在。", 404);
  const revision = checkChange ? revisionSql + " AND changes() > 0" : revisionSql;
  const [write] = await db.batch([statement, db.prepare(revision), ...(shaderSettings ? [shaderSettings] : [])]);
  requireInput(!checkChange || write.meta.changes > 0, "记录已不存在，或已达到数量上限。", 409);
  const result = curationPayload(await readCuration(db), true);
  return json({
    ...result, ...(isBatch && count !== undefined && { updated: count }),
    ...(route && changed && method !== "DELETE" && { [route.single]: result[route.key].find((item) => item.id === changed) }),
  });
}
