import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../../worker/index.mjs";
import { resolvePrincipal } from "../../worker/auth.mjs";
import { handleMe } from "../../worker/handlers/me-sync.mjs";

const origin = "https://wallpaper.test";
const blue = "19934597247816768";
const snow = "20003188733269568";
const firstMigration = fs.readFileSync(new URL("../../migrations/0001_wallpaper_ratings.sql", import.meta.url), "utf8");
const nextMigration = fs.readFileSync(new URL("../../migrations/0002_enhanced_curation.sql", import.meta.url), "utf8");
const syncMigration = fs.readFileSync(new URL("../../migrations/0003_site_v2_sync.sql", import.meta.url), "utf8");
const otherIds = [...new Set(JSON.parse(fs.readFileSync(new URL("../../worker/catalog.json", import.meta.url), "utf8"))
  .entries.map(({ id }) => id))].filter((id) => id !== blue && id !== snow);
const shaderSource = "void main(){ gl_FragColor=vec4(1.0); }";

function adapt(sqlite) {
  function prepare(sql, args = []) {
    const statement = sqlite.prepare(sql);
    return {
      bind: (...values) => prepare(sql, values),
      first: () => statement.get(...args) ?? null,
      all: () => ({ results: statement.all(...args) }),
      run: () => ({ meta: { changes: Number(statement.run(...args).changes) } }),
      execute: () => /^\s*SELECT\b/i.test(sql) ? { results: statement.all(...args) }
        : { meta: { changes: Number(statement.run(...args).changes) } },
    };
  }
  return {
    prepare,
    batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function setup(t) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(firstMigration);
  sqlite.prepare("INSERT INTO wallpaper_ratings (wallpaper_id, score) VALUES (?, ?)").run(blue, 2);
  sqlite.exec(nextMigration);
  sqlite.exec(nextMigration);
  sqlite.exec(syncMigration);
  sqlite.exec(syncMigration);
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("hex");
  sqlite.prepare("INSERT INTO wallpaper_admin_auth VALUES (?, 'session', unixepoch() + 60)").run(digest);
  const env = { WALLPAPER_DB: adapt(sqlite), ASSETS: { fetch: () => new Response(null, { status: 404 }) } };
  const send = (path, { body, method = body === undefined ? "GET" : "PUT", admin = false, from = origin,
    type = "application/json", cookie } = {}) => {
    const headers = new Headers();
    if (from !== null) headers.set("Origin", from);
    if (admin || cookie) headers.set("Cookie", cookie ?? "__Host-wallpaper-admin=" + token);
    if (body !== undefined && type) headers.set("Content-Type", type);
    return worker.fetch(new Request(origin + path, { method, headers, body: typeof body === "string" ? body : JSON.stringify(body) }), env);
  };
  return Object.assign(send, { sqlite, db: env.WALLPAPER_DB });
}

const details = async (response) => {
  const data = await response.json();
  assert.equal(response.status, 200, data.error);
  return data;
};

test("existing ratings survive migration and public reads never include actual scores", async (t) => {
  const send = await setup(t);
  assert.deepEqual(await details(await send("/api/admin/ratings")), { admin: false });
  const guest = await details(await send("/api/gallery-state"));
  assert.equal(guest.revision, 1);
  assert.equal(guest.order[0], blue);
  assert.equal("ratings" in guest || "ratingTiers" in guest, false);
  assert.equal(guest.publicPolicy.ratingVisibility, "order-only");
  assert.equal((await send("/api/admin/state")).status, 401);
  assert.equal((await send("/api/admin/blacklist", { body: { id: blue, blacklisted: true } })).status, 401);
  const admin = await details(await send("/api/admin/state", { admin: true }));
  assert.equal(admin.ratings[blue], 2);
  assert.ok(admin.catalog.entries.length);
  assert.equal((await send("/api/admin/ratings", { body: { id: blue, score: 5 } })).status, 401);
  assert.equal((await send("/api/admin/ratings", { body: { id: blue, score: 5 }, from: "https://other.test", admin: true })).status, 403);
});

test("global blacklist removes all sources from both catalog entry points and preserves prior ratings", async (t) => {
  const send = await setup(t);
  const written = await details(await send("/api/admin/blacklist", { admin: true, body: { id: blue, blacklisted: true } }));
  assert.equal(written.revision, 2);
  assert.equal(written.blacklist[0].id, blue);
  const guestCatalog = await details(await send("/api/catalog"));
  assert.ok(guestCatalog.entries.every((item) => item.id !== blue));
  assert.equal((await (await send("/catalog.js")).text()).includes(blue), false);
  assert.equal((await details(await send("/api/gallery-order"))).order.includes(blue), false);
  assert.equal((await send("/catalog.js", { method: "HEAD" })).headers.get("Cache-Control"), "private, no-store");
  const adminCatalog = await details(await send("/api/catalog", { admin: true }));
  assert.ok(adminCatalog.entries.some((item) => item.id === blue));
  const restored = await details(await send("/api/admin/blacklist/batch", {
    admin: true, method: "POST", body: { ids: [blue, blue], blacklisted: false },
  }));
  assert.equal(restored.updated, 1);
  assert.equal(restored.ratings[blue], 2);
  assert.equal(restored.order[0], blue);
});

test("download streams the original as an attachment with its upstream metadata", { timeout: 2000 }, async (t) => {
  const send = await setup(t);
  const id = "18349234366631296";
  const first = Uint8Array.of(1, 2);
  const last = Uint8Array.of(3, 4);
  let writer;
  const upstream = new Response(new ReadableStream({
    start(controller) {
      writer = controller;
      writer.enqueue(first);
    },
  }), { headers: { "Content-Type": "video/mp4", "Content-Length": "4" } });
  const fetch = t.mock.method(globalThis, "fetch", async () => upstream);
  const response = await send("/api/download?id=" + id + "&kind=wallpaper");
  assert.equal(response.status, 200);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0].href, "https://r2.submergepsc.asia/anime_blue/wallpapers/" + id + ".mp4");
  assert.deepEqual(fetch.mock.calls[0].arguments[1], { redirect: "manual" });
  assert.equal(response.headers.get("Content-Type"), "video/mp4");
  assert.equal(response.headers.get("Content-Length"), "4");
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=86400");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(response.headers.get("Content-Disposition"),
    "attachment; filename=\"" + id + ".mp4\"; filename*=UTF-8''" + id + ".mp4");
  const reader = response.body.getReader();
  assert.deepEqual(await reader.read(), { value: first, done: false });
  writer.enqueue(last);
  writer.close();
  assert.deepEqual(await reader.read(), { value: last, done: false });
  assert.equal((await reader.read()).done, true);
});

test("download selects exact kinds, resolves aliases and falls back to available media", async (t) => {
  const send = await setup(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(Uint8Array.of(1)));
  const samples = [
    [blue, "preview-video", "anime_blue/previews/" + blue + ".mp4", "video/mp4"],
    [blue, "original-image", "anime_blue/images/" + blue + ".png", "image/png"],
    [blue, null, "anime_blue/wallpapers/" + blue + ".mp4", "video/mp4"],
    ["17854190607519104", "original-video", "anime_serial/previews/17854190607519104.mp4", "video/mp4"],
    ["15019324734803264", "image", "eyes/previews/15019324734803264.jpg", "image/jpeg"],
    ["15019324734803264", "video", "eyes/previews/15019324734803264.jpg", "image/jpeg"],
  ];
  for (const [id, kind, path, contentType] of samples) {
    const response = await send("/api/download?id=" + id + (kind ? "&kind=" + kind : ""));
    assert.equal(response.status, 200);
    assert.equal(fetch.mock.calls.at(-1).arguments[0].pathname, "/" + path);
    assert.equal(response.headers.get("Content-Type"), contentType);
    assert.equal(response.headers.get("Content-Length"), null);
    await response.body.cancel();
  }
  assert.equal(fetch.mock.callCount(), samples.length);
});

test("downloads reject invalid IDs and hide unknown and blacklisted entries from guests", async (t) => {
  const send = await setup(t);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(Uint8Array.of(1)));
  assert.equal((await send("/api/download?id=%2Foutside")).status, 400);
  assert.equal((await send("/api/download?id=unknown")).status, 404);
  await details(await send("/api/admin/blacklist", { admin: true, body: { id: blue, blacklisted: true } }));
  const path = "/api/download?id=" + blue;
  assert.equal((await send(path)).status, 404);
  await details(await send("/api/admin/policy", {
    admin: true, body: { ratingVisibility: "order-only", catalogBlacklistFilter: false },
  }));
  const blocked = await send(path);
  assert.equal(blocked.status, 404);
  assert.match((await blocked.json()).error, /文件不存在/u);
  assert.equal(fetch.mock.callCount(), 0);
  const owner = await send(path, { admin: true });
  assert.equal(owner.status, 200);
  assert.equal(owner.headers.get("Cache-Control"), "private, no-store");
  await owner.body.cancel();
  assert.equal(fetch.mock.callCount(), 1);
});

test("downloads return JSON errors for missing and unavailable upstream media", async (t) => {
  const send = await setup(t);
  const fetch = t.mock.method(globalThis, "fetch");
  const path = "/api/download?id=" + blue;
  const cases = [
    [async () => new Response(null, { status: 404 }), 404],
    [async () => new Response(null, { status: 503 }), 502],
    [async () => Response.redirect("https://media.example/elsewhere.mp4"), 502],
    [async () => { throw new TypeError("Connection failed"); }, 502],
  ];
  for (const [upstream, status] of cases) {
    fetch.mock.mockImplementation(upstream);
    const response = await send(path);
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).error, "string");
  }
});

test("batch ratings, merged tags and curated collections persist atomically", async (t) => {
  const send = await setup(t);
  const batch = async (path, body) => details(await send(path, { admin: true, method: "POST", body }));
  const put = async (path, body) => details(await send(path, { admin: true, body }));
  const score = await batch("/api/admin/ratings/batch", { ids: [blue, snow], score: 5 });
  assert.equal(score.updated, 2);
  assert.equal(score.ratings[snow], 5);
  await put("/api/admin/meta", { id: blue, title: "新的标题", customTags: ["蓝色", "旧标签"] });
  const meta = await batch("/api/admin/meta/batch", { ids: [blue, snow], addTags: ["夜晚"], removeTags: ["旧标签"] });
  assert.deepEqual(meta.meta[blue].customTags, ["夜晚", "蓝色"]);
  assert.equal(meta.meta[blue].title, "新的标题");
  const { collection } = await put("/api/admin/collections", { name: "测试合集", wallpaperIds: [blue] });
  const path = "/api/admin/collections/" + collection.id + "/items";
  const added = await batch(path, { action: "add", ids: [blue, snow] });
  assert.deepEqual(added.collection.wallpaperIds, [blue, snow]);
  const removed = await batch(path, { action: "remove", ids: [blue] });
  assert.deepEqual(removed.collection.wallpaperIds, [snow]);
  await put("/api/admin/smart-collections", { name: "私密满星", rules: { minRating: 5 }, isPublic: true });
  const publicState = await details(await send("/api/gallery-state"));
  assert.equal(publicState.smartCollections.some((item) => item.name === "私密满星"), false);
  assert.equal(publicState.collections.find((item) => item.id === collection.id).wallpaperIds[0], snow);
});


test("site import is atomic and does not transfer or replace scores", async (t) => {
  const send = await setup(t);
  const put = async (path, body) => details(await send(path, { admin: true, body }));
  await put("/api/admin/meta", { id: blue, title: "原有标题", customTags: ["主题"] });
  const batch = (body) => send("/api/admin/import", { admin: true, method: "POST", body });
  const rejected = await batch({ mode: "replace", payload: {
    meta: { [blue]: { title: "不能应用" } },
    collections: [{ id: "invalid", name: "无效", wallpaperIds: ["not-in-the-library"] }],
  } });
  assert.equal(rejected.status, 400);
  const snapshot = await details(await send("/api/admin/state", { admin: true }));
  assert.equal(snapshot.meta[blue].title, "原有标题");
  const imported = await details(await batch({ mode: "replace", payload: {
    meta: { [blue]: { title: "导入标题", customTags: ["复古"], tuning: { focusX: 64 } } },
    ratings: { [blue]: 5 }, carouselDefault: { intervalValue: 12 },
  } }));
  assert.equal(imported.ratings[blue], 2);
  assert.equal(imported.meta[blue].title, "导入标题");
  assert.equal(imported.meta[blue].tuning.focusX, 64);
  assert.equal(imported.carouselDefault.intervalValue, 12);
  assert.equal(imported.revision, snapshot.revision + 1);
});

test("Studio shader settings persist in D1 and disabled shaders leave public rotation", async (t) => {
  const send = await setup(t);
  const put = async (path, body) => details(await send(path, { admin: true, body }));
  const builtin = "builtin-shader-aurora";
  const { shader } = await put("/api/admin/shaders", {
    title: "Studio shader", fragmentSource: shaderSource, isPublic: true,
    uniforms: { speed: 1.5, energy: .62, accent: "#b69eff", pointer: false },
  });
  const state = () => send("/api/gallery-state").then(details);
  assert.equal((await state()).order.includes(shader.id), true);
  assert.deepEqual((await state()).shaderSettings[shader.id].uniforms,
    { speed: 1.5, energy: .62, accent: "#b69eff", pointer: false });
  const toggle = (id, enabled) => put("/api/admin/shaders/" + id + "/settings", { enabled });
  const disabled = await toggle(shader.id, false);
  await toggle(builtin, false);
  assert.equal((await state()).order.includes(builtin), false);
  assert.equal((await state()).shaders.some(({ id }) => id === shader.id), false);
  assert.equal(disabled.shaders.some(({ id }) => id === shader.id), true);
  assert.equal(disabled.shaderSettings[shader.id].enabled, false);
  await toggle(shader.id, true);
  assert.equal((await state()).shaderSettings[shader.id].uniforms.speed, 1.5);
  assert.equal((await send("/api/admin/shaders/" + builtin + "/settings", { body: { enabled: true } })).status, 401);
  const removed = await details(await send("/api/admin/shaders/" + shader.id, { admin: true, method: "DELETE", body: {} }));
  assert.equal(Object.hasOwn(removed.shaderSettings, shader.id), false);
});

test("version 2 Studio site import restores scores, policy and shader settings in one revision", async (t) => {
  const send = await setup(t);
  const snapshot = await details(await send("/api/admin/state", { admin: true }));
  const policy = { ratingVisibility: "tier-only", catalogBlacklistFilter: false, showOwnerFavorites: true };
  const body = {
    schemaVersion: 2, mode: "replace", payload: {
      ratings: { [snow]: 4 }, publicPolicy: policy, shaderSettings: { "builtin-shader-nebula": { enabled: false } },
      presets: [{ id: "studio-test", name: "Studio", config: { dim: 22, shaderUniforms: { intensity: .6 } } }],
    },
  };
  const result = await details(await send("/api/admin/import", { admin: true, method: "POST", body }));
  assert.equal(result.revision, snapshot.revision + 1);
  assert.deepEqual(result.ratings, { [snow]: 4 });
  assert.deepEqual(result.publicPolicy, policy);
  assert.equal(result.shaderSettings["builtin-shader-nebula"].enabled, false);
  assert.equal(result.presets[0].config.shaderUniforms.intensity, .6);
});

test("V2-T22/T24 policy-only site replacement preserves D1 ratings and rejects invalid policy or origin", async (t) => {
  const send = await setup(t);
  const db = send.sqlite;
  db.prepare("INSERT INTO wallpaper_ratings (wallpaper_id, score) VALUES (?, ?)").run(snow, 4);
  for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
    db.exec("CREATE TRIGGER preserve_ratings_" + operation + " BEFORE " + operation + " ON wallpaper_ratings " +
      "BEGIN SELECT RAISE(ABORT, 'Unexpected write to ratings'); END");
  }
  const ratings = () => db.prepare("SELECT * FROM wallpaper_ratings ORDER BY wallpaper_id").all();
  const setting = (key) => JSON.parse(db.prepare("SELECT value_json FROM site_settings WHERE key = ?").get(key).value_json);
  const before = ratings();
  const beforePolicy = setting("public_policy");
  const revision = setting("state_revision");
  const policy = { ratingVisibility: "exact", catalogBlacklistFilter: false, showOwnerFavorites: true };
  const post = (publicPolicy, from) => send("/api/admin/import", {
    admin: true, method: "POST", from, body: { schemaVersion: 2, mode: "replace", payload: { publicPolicy } },
  });

  for (const invalid of [null, [], { ratingVisibility: "exact" }, { ...policy, ratingVisibility: "all" },
    { ...policy, catalogBlacklistFilter: "false" }, { ...policy, showOwnerFavorites: 1 }, { ...policy, extra: true }]) {
    assert.equal((await post(invalid)).status, 400);
  }
  assert.equal((await post(policy, "https://other.test")).status, 403);
  assert.equal(setting("state_revision"), revision);
  assert.deepEqual(setting("public_policy"), beforePolicy);

  const result = await details(await post(policy));
  assert.deepEqual(ratings(), before);
  assert.deepEqual(setting("public_policy"), policy);
  assert.deepEqual(result.publicPolicy, policy);
  assert.deepEqual(result.summary, { publicPolicy: true });
  assert.equal(result.revision, revision + 1);
});

test("0003 preserves all existing data and adds strict account-scoped keys", (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(firstMigration);
  sqlite.exec(nextMigration);
  sqlite.exec(`
    INSERT INTO wallpaper_ratings VALUES ('old', 2);
    INSERT INTO wallpaper_admin_auth VALUES ('fixture', 'ticket', 111);
    INSERT INTO wallpaper_blacklist (wallpaper_id, reason) VALUES ('old', 'keep');
    INSERT INTO wallpaper_meta (wallpaper_id, title, focus_x) VALUES ('old', 'old title', 42);
    INSERT INTO wallpaper_collections (id, name, wallpaper_ids_json) VALUES ('list', 'old list', '["old"]');
    INSERT INTO wallpaper_smart_collections (id, name, rules_json) VALUES ('smart', 'old smart list', '{}');
    INSERT INTO wallpaper_presets (id, name, config_json) VALUES ('preset', 'old preset', '{"dim":22}');
    INSERT INTO wallpaper_custom_shaders (id, title, fragment_source) VALUES ('shader', 'old shader', 'source');
    INSERT INTO site_settings (key, value_json) VALUES ('carousel_default', '{"intervalValue":17}');
    UPDATE site_settings SET value_json = '{"ratingVisibility":"exact","catalogBlacklistFilter":false}' WHERE key = 'public_policy';
  `);
  const oldTables = sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
  const snapshot = () => oldTables.map(({ name }) => sqlite.prepare("SELECT * FROM " + name).all());
  const before = snapshot();
  sqlite.exec(syncMigration);
  sqlite.exec(syncMigration);
  assert.deepEqual(snapshot(), before);
  for (const [name, key] of [["user_favorites", "wallpaper_id"], ["user_hidden", "wallpaper_id"], ["user_preferences", "key"]]) {
    assert.equal(sqlite.prepare("SELECT strict FROM pragma_table_list WHERE name = ?").get(name).strict, 1);
    assert.deepEqual(sqlite.prepare("SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk").all(name).map((row) => row.name), ["user_id", key]);
  }
  assert.deepEqual(sqlite.prepare("SELECT name, desc AS descending FROM pragma_index_xinfo('idx_user_favorites_user_time') WHERE key = 1").all()
    .map((row) => [row.name, row.descending]), [["user_id", 0], ["created_at", 1]]);
  sqlite.exec("DELETE FROM site_settings WHERE key = 'public_policy'");
  sqlite.exec(syncMigration);
  assert.deepEqual(JSON.parse(sqlite.prepare("SELECT value_json FROM site_settings WHERE key = 'public_policy'").get().value_json), {
    ratingVisibility: "order-only", catalogBlacklistFilter: true, showOwnerFavorites: false,
  });
});

test("session exposes only the principal and provider list and expires cleanly", async (t) => {
  const send = await setup(t);
  const guest = await resolvePrincipal(new Request(origin), send.db);
  assert.deepEqual(guest, { authenticated: false, role: "guest", userId: null, provider: "none", displayName: null,
    sessionExpiresAt: null, capabilities: { cloudSyncPersonal: false, curateSite: false, managePolicy: false } });
  const guestResponse = await send("/api/auth/session", { cookie: "__Host-wallpaper-session=inactive" });
  assert.equal(guestResponse.headers.get("Cache-Control"), "private, no-store");
  assert.equal(guestResponse.headers.get("X-Content-Type-Options"), "nosniff");
  assert.deepEqual(await details(guestResponse), { principal: guest, providers: [] });
  const { providers, principal } = await details(await send("/api/auth/session", { admin: true }));
  assert.deepEqual(providers, []);
  assert.deepEqual(principal, { authenticated: true, role: "owner", userId: "owner", provider: "wrangler-ticket", displayName: "站长",
    sessionExpiresAt: send.sqlite.prepare("SELECT expires_at FROM wallpaper_admin_auth WHERE purpose = 'session'").get().expires_at,
    capabilities: { cloudSyncPersonal: true, curateSite: true, managePolicy: true } });
  const admin = await details(await send("/api/admin/state", { admin: true }));
  assert.deepEqual(admin.principal, principal);
  assert.deepEqual(admin.me, await details(await send("/api/me/state", { admin: true })));
  send.sqlite.exec("UPDATE wallpaper_admin_auth SET expires_at = unixepoch()");
  assert.deepEqual(await details(await send("/api/auth/session", { admin: true })), { principal: guest, providers: [] });
  assert.equal((await send("/api/me/state", { admin: true })).status, 401);
});

test("legacy ticket and logout are compatible and auth logout validates and revokes its session", async (t) => {
  const send = await setup(t);
  const ticket = crypto.randomUUID().replaceAll("-", "").repeat(2);
  const hash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticket))).toString("hex");
  send.sqlite.prepare("INSERT INTO wallpaper_admin_auth VALUES (?, 'ticket', unixepoch() + 60)").run(hash);
  const login = (from) => send("/api/admin/login", { method: "POST", from, type: "application/x-www-form-urlencoded", body: "ticket=" + ticket });
  assert.equal((await login(origin)).status, 403);
  const response = await login("http://127.0.0.1:5555");
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("Location"), "/#/library");
  const session = response.headers.get("Set-Cookie");
  assert.ok(session?.includes("Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800"));
  assert.equal((await login("http://127.0.0.1:5555")).status, 401);
  const cookie = session.split(";")[0];
  assert.equal((await details(await send("/api/auth/session", { cookie }))).principal.authenticated, true);
  const oldLogout = await send("/api/admin/logout", { cookie, method: "POST" });
  assert.equal(oldLogout.status, 204);
  assert.ok(oldLogout.headers.get("Set-Cookie")?.includes("Max-Age=0"));
  assert.equal((await details(await send("/api/auth/session", { cookie }))).principal.authenticated, false);
  const logout = (options) => send("/api/auth/logout", { method: "POST", admin: true, body: {}, ...options });
  assert.equal((await logout({ from: null })).status, 403);
  assert.equal((await logout({ type: "text/plain" })).status, 415);
  assert.equal((await logout({ body: { excess: "汉".repeat(1500) } })).status, 413);
  assert.equal((await logout()).status, 204);
  assert.equal((await logout()).status, 401);
});

test("personal membership and preferences write only the principal's rows", async (t) => {
  const send = await setup(t);
  const write = (path, body, method = "PUT") => send("/api/me/" + path, { body, method, admin: true });
  send.sqlite.exec(`
    INSERT INTO user_favorites (user_id, wallpaper_id) VALUES ('other', '${blue}');
    INSERT INTO user_hidden (user_id, wallpaper_id) VALUES ('other', '${snow}');
    INSERT INTO user_preferences (user_id, key, value_json) VALUES ('other', 'gallery_prefs', '{"rowsPerPage":10}');
  `);
  assert.equal((await send("/api/me/state")).status, 401);
  assert.deepEqual(await details(await write("favorites", { id: blue, favorite: true, userId: "other" })), { favorites: [blue] });
  const favorites = await details(await write("favorites/batch", { ids: [blue, snow, snow], favorite: true }, "POST"));
  assert.equal(favorites.updated, 2);
  assert.deepEqual([...favorites.favorites].sort(), [blue, snow]);
  assert.deepEqual(await details(await write("favorites/batch", { ids: [blue], favorite: false }, "POST")), { updated: 1, favorites: [snow] });
  assert.deepEqual(await details(await write("hidden", { id: snow, hidden: true })), { hidden: [snow] });
  assert.deepEqual(await details(await write("hidden/batch", { ids: [blue, snow], hidden: true }, "POST")), { updated: 2, hidden: [blue, snow] });
  assert.deepEqual(await details(await write("hidden", { id: snow, hidden: false })), { hidden: [blue] });
  assert.deepEqual(await details(await write("hidden/batch", { ids: [blue], hidden: false }, "POST")), { updated: 1, hidden: [] });
  const carousel = { clockFormat: "12h", intervalValue: 31, autoHideControls: false, preventSleep: false };
  assert.deepEqual(await details(await write("preferences", { key: "carousel_config", value: { ...carousel, extra: 5 } })), {
    key: "carousel_config", value: carousel,
  });
  await details(await write("preferences", { key: "gallery_prefs", value: { rowsPerPage: 8, curationMode: false, reorderOnRate: true } }));
  await details(await write("preferences", { key: "per_wallpaper_tuning", value: { [blue]: { focusX: 41, extra: 7 } } }));
  const state = await details(await send("/api/me/state", { admin: true }));
  assert.equal(state.userId, "owner");
  assert.deepEqual(state.favorites, [snow]);
  assert.deepEqual(state.hidden, []);
  assert.deepEqual(state.carouselConfig, carousel);
  assert.deepEqual(state.perWallpaperTuning, { [blue]: { focusX: 41 } });
  assert.equal(state.galleryPrefs.rowsPerPage, 8);
  assert.equal(state.galleryPrefs.curationMode, false);
  assert.equal(state.galleryPrefs.reorderOnRate, true);
  for (const key of ["carousel_config", "gallery_prefs", "per_wallpaper_tuning"]) {
    assert.deepEqual(await details(await write("preferences", { key, value: null, userId: "other" })), { key, value: null });
  }
  const other = { authenticated: true, userId: "other", capabilities: { cloudSyncPersonal: true } };
  const otherState = await details(await handleMe(new Request(origin + "/api/me/state"), send.db, "/api/me/state", other));
  assert.deepEqual(otherState.favorites, [blue]);
  assert.deepEqual(otherState.hidden, [snow]);
  assert.equal(otherState.galleryPrefs.rowsPerPage, 10);
  assert.equal((await details(await send("/api/me/state", { admin: true }))).galleryPrefs, null);
});

test("personal writes enforce origin, JSON, shape and route-specific byte and batch limits", async (t) => {
  const send = await setup(t);
  const put = (path, options) => send("/api/me/" + path, { admin: true, ...options });
  const valid = { id: blue, favorite: true };
  assert.equal((await put("favorites", { from: "https://other.test", body: valid })).status, 403);
  assert.equal((await put("favorites", { from: null, body: valid })).status, 403);
  assert.equal((await put("favorites", { type: "application/json-extra", body: valid })).status, 415);
  assert.equal((await put("favorites", { body: "{broken" })).status, 400);
  assert.equal((await put("favorites", { body: { ...valid, id: "bad/id" } })).status, 400);
  assert.equal((await put("favorites", { body: { ...valid, favorite: "true" } })).status, 400);
  assert.equal((await put("favorites", { body: { ...valid, pad: "测".repeat(1400) } })).status, 413);
  assert.equal((await put("hidden/batch", { method: "POST", body: { ids: Array(501).fill(blue), hidden: true } })).status, 400);
  assert.equal((await put("favorites/batch", { method: "POST", body: { ids: [blue], favorite: true, pad: "A".repeat(65536) } })).status, 413);
  assert.equal((await put("preferences", { body: { key: "unknown", value: {} } })).status, 400);
  assert.equal((await put("preferences", { body: { key: "gallery_prefs", value: [] } })).status, 400);
  assert.equal((await put("preferences", { body: { key: "gallery_prefs", value: { pad: "B".repeat(32768) } } })).status, 413);
  assert.equal((await put("sync-local", { method: "POST", body: { pad: "C".repeat(131072) } })).status, 413);
  assert.equal((await put("sync-local", { method: "POST", body: { hidden: null } })).status, 400);
  assert.deepEqual((await details(await send("/api/me/state", { admin: true }))).favorites, []);
});

test("sync-local imports private resources, separates personal and global hiding and can be retried", async (t) => {
  const send = await setup(t);
  const sync = (body) => send("/api/me/sync-local", { admin: true, method: "POST", body });
  const payload = {
    favorites: [blue, blue, "local-shader"], hidden: [snow],
    collections: [{ id: "local-list", name: "本机合集", wallpaperIds: [blue, "local-shader"], isPublic: true }],
    smartCollections: [{ id: "local-smart", name: "本机智能合集", rules: { minRating: 4 } }],
    presets: [{ id: "local-preset", name: "本机预设", config: { dim: 12 } }],
    shaders: [{ id: "local-shader", title: "本机着色器", fragmentSource: shaderSource }],
  };
  const result = await details(await sync(payload));
  assert.deepEqual(result.merged, { favorites: 2, hidden: 1, globalBlacklist: 0, collections: 1, smartCollections: 1, presets: 1, shaders: 1 });
  assert.deepEqual(result.meState.hidden, [snow]);
  assert.deepEqual(result.meState.favorites, [blue, "local-shader"]);
  assert.deepEqual(result.adminState.collections[0].wallpaperIds, [blue, "local-shader"]);
  assert.equal(result.adminState.collections[0].isPublic, false);
  assert.equal(result.adminState.smartCollections.find(({ id }) => id === "local-smart").isPublic, false);
  assert.equal(result.adminState.presets[0].isPublic, false);
  assert.equal(result.adminState.shaders[0].isPublic, false);
  const publicState = await details(await send("/api/gallery-state"));
  assert.equal(JSON.stringify(publicState).includes("local-"), false);
  assert.equal(publicState.order.includes(snow), true);
  assert.ok(Object.values((await details(await sync(payload))).merged).every((count) => count === 0));
  const promotion = await details(await sync({ hidden: [blue], promoteHiddenToGlobal: true }));
  assert.equal(promotion.merged.globalBlacklist, 1);
  assert.deepEqual(promotion.meState.hidden, [snow]);
  assert.equal(promotion.adminState.blacklist[0].id, blue);
  assert.equal((await details(await sync({ hidden: [blue], promoteHiddenToGlobal: true }))).merged.globalBlacklist, 0);
});

test("sync-local rejects site writes by personal-only principals and rolls back on resource conflict", async (t) => {
  const send = await setup(t);
  const path = "/api/me/sync-local";
  const user = { authenticated: true, userId: "other", capabilities: { cloudSyncPersonal: true, curateSite: false } };
  const request = (body) => new Request(origin + path, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  await assert.rejects(handleMe(request({ favorites: [blue], hidden: [snow], promoteHiddenToGlobal: true }), send.db, path, user), { status: 403 });
  await assert.rejects(handleMe(request({ collections: [{ id: "local", name: "私有合集", wallpaperIds: [] }] }), send.db, path, user), { status: 403 });
  await assert.rejects(handleMe(request({ favorites: [blue] }), send.db, path, { ...user, capabilities: {} }), { status: 403 });
  assert.deepEqual(send.sqlite.prepare("SELECT * FROM user_favorites").all(), []);
  const personal = await details(await handleMe(request({ favorites: [blue], hidden: [snow] }), send.db, path, user));
  assert.equal(personal.meState.userId, "other");
  assert.deepEqual(personal.meState.favorites, [blue]);
  assert.deepEqual(personal.meState.hidden, [snow]);
  assert.equal("adminState" in personal, false);

  send.sqlite.exec("INSERT INTO wallpaper_presets (id, name, config_json) VALUES ('local-preset', '既有云端记录', '{}')");
  const attempt = await send(path, { admin: true, method: "POST", body: { favorites: [snow], hidden: [blue],
    promoteHiddenToGlobal: true, collections: [{ id: "local-list", name: "本机合集", wallpaperIds: [snow] }],
    presets: [{ id: "local-preset", name: "本机预设", config: {} }] } });
  assert.equal(attempt.status, 409);
  const after = await details(await send("/api/admin/state", { admin: true }));
  assert.deepEqual(after.me.favorites, []);
  assert.deepEqual(after.blacklist, []);
  assert.deepEqual(after.collections, []);
  assert.equal(after.presets[0].name, "既有云端记录");
  assert.equal(after.revision, 1);
});

test("public policy toggles rating tiers, exact scores, catalog filtering and owner favorites", async (t) => {
  const send = await setup(t);
  const [three, four, five] = otherIds;
  const score = send.sqlite.prepare("INSERT INTO wallpaper_ratings VALUES (?, ?)");
  score.run(snow, 1);
  score.run(three, 3);
  score.run(four, 4);
  score.run(five, 5);
  await details(await send("/api/me/favorites/batch", { admin: true, method: "POST", body: { ids: [blue, four], favorite: true } }));
  send.sqlite.prepare("INSERT INTO user_favorites (user_id, wallpaper_id) VALUES ('other', ?)").run(snow);
  const state = () => send("/api/gallery-state").then(details);
  const policy = (body) => send("/api/admin/policy", { admin: true, body });
  const defaults = await state();
  assert.deepEqual(defaults.publicPolicy, { ratingVisibility: "order-only", catalogBlacklistFilter: true, showOwnerFavorites: false });
  for (const field of ["ratings", "ratingTiers", "ownerFavorites"]) assert.equal(field in defaults, false);
  const tierPolicy = { ratingVisibility: "tier-only", catalogBlacklistFilter: true, showOwnerFavorites: true };
  await details(await policy(tierPolicy));
  const tier = await state();
  assert.equal("ratings" in tier, false);
  assert.deepEqual(tier.ratingTiers, { gte3: [five, four, three], gte4: [five, four], eq5: [five] });
  assert.deepEqual(tier.ownerFavorites, [blue, four].sort());
  await details(await send("/api/admin/blacklist", { admin: true, body: { id: blue, blacklisted: true } }));
  assert.equal((await (await send("/catalog.js")).text()).includes(blue), false);
  assert.equal((await (await send("/catalog.js", { admin: true })).text()).includes(blue), true);
  const exactPolicy = { ratingVisibility: "exact", catalogBlacklistFilter: false, showOwnerFavorites: true };
  await details(await policy(exactPolicy));
  const exact = await state();
  assert.deepEqual(exact.ratings, { [snow]: 1, [three]: 3, [four]: 4, [five]: 5 });
  assert.deepEqual(exact.ownerFavorites, [four]);
  assert.equal("ratingTiers" in exact, false);
  assert.equal(exact.order.includes(blue), false);
  assert.equal((await (await send("/catalog.js")).text()).includes(blue), true);
  assert.equal((await details(await send("/api/catalog"))).entries.some(({ id }) => id === blue), true);
  assert.deepEqual((await details(await send("/api/admin/state", { admin: true }))).publicPolicy, exactPolicy);
  for (const invalid of [{ ...exactPolicy, showOwnerFavorites: "true" }, { ...exactPolicy, ratingVisibility: "all" },
    { ...exactPolicy, catalogBlacklistFilter: 1 }, { ...exactPolicy, unknown: true }]) assert.equal((await policy(invalid)).status, 400);
  assert.deepEqual((await state()).publicPolicy, exactPolicy);
  await details(await policy({ ratingVisibility: "order-only", catalogBlacklistFilter: true }));
  assert.deepEqual((await state()).ownerFavorites, [four]);
  await details(await policy({ ...exactPolicy, showOwnerFavorites: false }));
  assert.equal("ownerFavorites" in await state(), false);
});
