import { json, requireInput } from "../http.mjs";
import { baseIds, curationPayload, readCuration } from "./public-state.mjs";
import { builtinShaders } from "../../dist/js/shared/builtin-shaders.mjs";
import { cleanCarousel, cleanMeta, cleanPresetConfig, cleanPublicPolicy, cleanRules, cleanShaderSettings,
  cleanText, isRecord, LIMIT, validId, validScore } from "../../dist/js/shared/schema.mjs";
import { validateShader } from "../../dist/js/shared/shader-source.mjs";

const definitions = {
  ratings: { table: "wallpaper_ratings", primary: "wallpaper_id", columns: ["wallpaper_id", "score"] },
  blacklist: { table: "wallpaper_blacklist", primary: "wallpaper_id", columns: ["wallpaper_id", "reason", "created_at"] },
  meta: { table: "wallpaper_meta", primary: "wallpaper_id",
    columns: ["wallpaper_id", "title", "custom_tags_json", "fit", "focus_x", "focus_y", "dim_offset", "speed"] },
  collections: { table: "wallpaper_collections", primary: "id", columns: ["id", "name", "description", "wallpaper_ids_json", "is_public"] },
  smartCollections: { table: "wallpaper_smart_collections", primary: "id", columns: ["id", "name", "rules_json", "is_public"] },
  presets: { table: "wallpaper_presets", primary: "id", columns: ["id", "name", "config_json", "is_public"] },
  shaders: { table: "wallpaper_custom_shaders", primary: "id", columns: ["id", "title", "fragment_source", "is_public"] },
};

function rows(value, limit) {
  requireInput(Array.isArray(value) && value.length <= limit && value.every(isRecord), "导入记录格式或数量有误。");
  return value;
}

function idFor(value) {
  requireInput(validId(value), "导入记录编号有误。");
  return value;
}

function titleFor(value) {
  const title = cleanText(value, 80);
  requireInput(title, "导入记录缺少名称。");
  return title;
}

function convert(payload, available, privateImport) {
  const data = {};
  const ids = new Set(available);
  const publicFlag = (item) => !privateImport && item.isPublic !== false ? 1 : 0;
  const allowed = (id) => {
    requireInput(ids.has(idFor(id)), "导入配置引用了不存在的壁纸。");
    return id;
  };
  if (Object.hasOwn(payload, "shaders")) {
    data.shaders = rows(payload.shaders, LIMIT.shaders).map((item) => {
      const id = idFor(item.id);
      requireInput(!baseIds.has(id) && !id.startsWith("builtin-"), "导入着色器包含保留编号。");
      const error = validateShader(item.fragmentSource);
      requireInput(!error, error);
      ids.add(id);
      return { id, title: titleFor(item.title), fragment_source: item.fragmentSource, is_public: publicFlag(item) };
    });
  }
  if (Object.hasOwn(payload, "blacklist")) {
    data.blacklist = rows(payload.blacklist, LIMIT.batch).map((item) => ({
      wallpaper_id: allowed(item.id), reason: cleanText(item.reason, 200),
      created_at: Number.isInteger(item.createdAt) && item.createdAt >= 0 ? item.createdAt : Math.floor(Date.now() / 1000),
    }));
  }
  if (Object.hasOwn(payload, "ratings")) {
    requireInput(isRecord(payload.ratings) && Object.keys(payload.ratings).length <= LIMIT.batch, "导入评分格式或数量有误。");
    data.ratings = Object.entries(payload.ratings).map(([id, score]) => {
      requireInput(score !== null && validScore(score), "导入评分必须为 1 至 5 星。");
      return { wallpaper_id: allowed(id), score };
    });
  }
  if (Object.hasOwn(payload, "meta")) {
    requireInput(isRecord(payload.meta) && Object.keys(payload.meta).length <= LIMIT.batch, "壁纸元数据格式或数量有误。");
    data.meta = Object.entries(payload.meta).map(([id, fields]) => {
      requireInput(isRecord(fields), "壁纸元数据格式有误。");
      const { title, customTags, tuning } = cleanMeta(fields);
      return { wallpaper_id: allowed(id), title: title || null, custom_tags_json: JSON.stringify(customTags ?? []),
        fit: tuning?.fit ?? null, focus_x: tuning?.focusX ?? null, focus_y: tuning?.focusY ?? null,
        dim_offset: tuning?.dimOffset ?? null, speed: tuning?.speed ?? null };
    });
  }
  if (Object.hasOwn(payload, "collections")) {
    data.collections = rows(payload.collections, LIMIT.collections).map((item) => {
      const ids = rowsWithIds(item.wallpaperIds, allowed);
      return { id: idFor(item.id), name: titleFor(item.name), description: cleanText(item.description, 240),
        wallpaper_ids_json: JSON.stringify(ids), is_public: publicFlag(item) };
    });
  }
  if (Object.hasOwn(payload, "smartCollections")) {
    data.smartCollections = rows(payload.smartCollections, LIMIT.smartCollections).map((item) => {
      requireInput(isRecord(item.rules) && !item.id?.startsWith?.("builtin-"), "智能合集规则格式有误。");
      const rules = cleanRules(item.rules);
      return { id: idFor(item.id), name: titleFor(item.name), rules_json: JSON.stringify(rules),
        is_public: rules.minRating || rules.onlyFavorites ? 0 : publicFlag(item) };
    });
  }
  if (Object.hasOwn(payload, "presets")) {
    data.presets = rows(payload.presets, LIMIT.presets).map((item) => {
      requireInput(isRecord(item.config), "画面预设格式有误。");
      return { id: idFor(item.id), name: titleFor(item.name), config_json: JSON.stringify(cleanPresetConfig(item.config)),
        is_public: publicFlag(item) };
    });
  }
  if (Object.hasOwn(payload, "carouselDefault")) {
    requireInput(isRecord(payload.carouselDefault), "站点轮播设置格式有误。");
    data.carouselDefault = cleanCarousel(payload.carouselDefault);
    if (data.carouselDefault.fixedWallpaperId) allowed(data.carouselDefault.fixedWallpaperId);
    if (data.carouselDefault.customQueueIds) data.carouselDefault.customQueueIds.forEach(allowed);
  }
  if (Object.hasOwn(payload, "publicPolicy")) {
    data.publicPolicy = cleanPublicPolicy(payload.publicPolicy, { strict: true });
    requireInput(data.publicPolicy, "公开策略格式有误。");
  }
  if (Object.hasOwn(payload, "shaderSettings")) {
    const shaderIds = new Set([...builtinShaders.map(({ id }) => id), ...[...ids].filter((id) => !baseIds.has(id))]);
    requireInput(isRecord(payload.shaderSettings) && Object.keys(payload.shaderSettings).length <= LIMIT.shaders + builtinShaders.length,
      "着色器设置格式或数量有误。");
    data.shaderSettings = Object.entries(payload.shaderSettings).map(([id, value]) => {
      requireInput(shaderIds.has(id) && isRecord(value), "导入设置引用了不存在的着色器。");
      return { key: "shader:" + id, value: JSON.stringify(cleanShaderSettings(value)) };
    });
  }
  return data;
}

function rowsWithIds(items, allowed) {
  requireInput(Array.isArray(items) && items.length <= LIMIT.batch, "合集成员格式或数量有误。");
  return [...new Set(items.map(allowed))];
}

export async function prepareCurationImport(db, mode, payload) {
  const list = await db.prepare("SELECT id FROM wallpaper_custom_shaders").all();
  const available = mode === "replace" && Object.hasOwn(payload, "shaders")
    ? baseIds : new Set([...baseIds, ...list.results.map(({ id }) => id)]);
  const data = convert(payload, available, mode === "local");
  const writes = [];
  const summary = {};
  const checks = [];
  for (const [key, spec] of Object.entries(definitions)) {
    if (!Object.hasOwn(data, key)) continue;
    const { table, primary, columns } = spec;
    if (mode === "replace") writes.push({ key, statement: db.prepare("DELETE FROM " + table) });
    if (data[key].length) {
      const projections = columns.map((column) => "json_extract(value, '$." + column + "')");
      let conflict = "DO UPDATE SET " + columns.slice(1).map((column) => column + " = excluded." + column).join(", ");
      if (mode === "local") {
        const same = columns.slice(1).map((column) => table + "." + column + " IS excluded." + column).join(" AND ");
        // The NOT NULL constraint aborts the entire batch when a private record would overwrite different data.
        conflict = key === "blacklist" ? "DO NOTHING" : "DO UPDATE SET " + primary + " = NULL WHERE NOT (" + same + ")";
      }
      writes.push({ key, statement: db.prepare("INSERT INTO " + table + " (" + columns.join(", ") + ") " +
        "SELECT " + projections.join(", ") + " FROM json_each(?) WHERE 1 " +
        "ON CONFLICT(" + primary + ") " + conflict).bind(JSON.stringify(data[key])) });
    }
    if (LIMIT[key]) checks.push("(SELECT count(*) FROM " + table + ") <= " + LIMIT[key]);
    summary[key] = data[key].length;
  }
  for (const [key, setting] of [["carouselDefault", "carousel_default"], ["publicPolicy", "public_policy"]]) {
    if (!data[key]) continue;
    writes.push({ key, statement: db.prepare("INSERT INTO site_settings (key, value_json) VALUES (?, ?) " +
      "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = unixepoch()").bind(setting, JSON.stringify(data[key])) });
    summary[key] = true;
  }
  if (mode === "replace" && data.shaderSettings) {
    writes.push({ key: "shaderSettings", statement: db.prepare("DELETE FROM site_settings WHERE key GLOB 'shader:*'") });
  } else if (mode === "replace" && data.shaders) {
    writes.push({ key: "shaderSettings", statement: db.prepare("DELETE FROM site_settings WHERE key GLOB 'shader:*' " +
      "AND substr(key, 8) NOT IN (SELECT id FROM wallpaper_custom_shaders UNION ALL SELECT value FROM json_each(?))")
      .bind(JSON.stringify(builtinShaders.map(({ id }) => id))) });
  }
  if (data.shaderSettings?.length) {
    writes.push({ key: "shaderSettings", statement: db.prepare("INSERT INTO site_settings (key, value_json) " +
      "SELECT json_extract(value, '$.key'), json_extract(value, '$.value') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(key) DO UPDATE SET value_json = json_patch(site_settings.value_json, excluded.value_json), updated_at = unixepoch()")
      .bind(JSON.stringify(data.shaderSettings)) });
  }
  if (data.shaderSettings) summary.shaderSettings = data.shaderSettings.length;
  const next = "CAST(CAST(value_json AS INTEGER) + 1 AS TEXT)";
  const value = checks.length ? "CASE WHEN " + checks.join(" AND ") + " THEN " + next + " ELSE NULL END" : next;
  const revision = db.prepare("UPDATE site_settings SET value_json = " + value + ", updated_at = unixepoch() WHERE key = 'state_revision'");
  return { writes, summary, revision };
}

export async function batchCurationImport(db, statements) {
  try {
    return await db.batch(statements);
  } catch (error) {
    const message = String(error.message);
    if (message.includes("site_settings.value_json")) requireInput(false, "合并后将超过策展记录数量上限。", 409);
    if (/NOT NULL constraint failed: wallpaper_(collections|smart_collections|presets|custom_shaders)\.id/.test(message)) {
      requireInput(false, "云端已有同编号的不同记录，本机数据已保留。", 409);
    }
    throw error;
  }
}

export async function importCuration(db, { mode, payload, schemaVersion }) {
  requireInput(["merge", "replace"].includes(mode) && isRecord(payload), "导入请求格式有误。");
  const { ratings, ...config } = payload;
  if (schemaVersion === 2 && Object.hasOwn(payload, "ratings")) config.ratings = ratings;
  const { writes, summary, revision } = await prepareCurationImport(db, mode, config);
  requireInput(writes.length, "配置内没有可导入的数据。");
  await batchCurationImport(db, [...writes.map(({ statement }) => statement), revision]);
  return json({ ...curationPayload(await readCuration(db), true), summary });
}
