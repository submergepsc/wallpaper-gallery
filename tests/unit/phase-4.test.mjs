import assert from "node:assert/strict";
import test from "node:test";
import { tryShaderLayer } from "../../dist/js/carousel/shader-renderer.mjs";
import { libraryMatcher, libraryOptions, ratingTierBadges } from "../../dist/js/gallery/library-state.mjs";
import { buildRoute, parseRoute } from "../../dist/js/router.mjs";
import { LIMIT } from "../../dist/js/shared/schema.mjs";
import { validateShader } from "../../dist/js/shared/shader-source.mjs";
import { buildConfig, readConfig } from "../../dist/js/state/config-transfer.mjs";
import { diffCarouselConfigs } from "../../dist/js/views/studio-view.mjs";
import { createTriageUndoStack, filterTriageQueue } from "../../dist/js/views/triage-deck.mjs";

const entries = [
  { id: "a", themes: ["anime_blue", "eyes"], media: { video: {} } },
  { id: "b", themes: ["anime_serial"], media: { image: {} } },
  { id: "c", themes: ["black"], media: { video: {}, image: {} } },
  { id: "d", themes: ["eyes"], media: { video: {} } },
  { id: "e", themes: [], media: { shader: {} } },
  { id: "f", themes: ["black"], media: { image: {} } },
];
const ratings = { a: 0, c: 1, d: 2, e: 3, f: 5 };

test("triage queues match unrated, all, the four themes, low scores and blank custom titles", () => {
  const state = { ratings, meta: { a: { title: " 蓝 " }, c: { title: " " }, d: { title: "眼眸" } } };
  const ids = (source) => filterTriageQueue(entries, source, state).map(({ id }) => id);
  assert.deepEqual(ids(undefined), ["a", "b"]);
  assert.deepEqual(ids("unrated"), ["a", "b"]);
  assert.deepEqual(ids("all"), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(ids("theme:anime_blue"), ["a"]);
  assert.deepEqual(ids("theme:anime_serial"), ["b"]);
  assert.deepEqual(ids("theme:black"), ["c", "f"]);
  assert.deepEqual(ids("theme:eyes"), ["a", "d"]);
  assert.deepEqual(ids("low"), ["c", "d"]);
  assert.deepEqual(ids("untitled"), ["b", "c", "e", "f"]);
  assert.deepEqual(filterTriageQueue(entries, "all", { blocked: new Set(["b"]) }).map(({ id }) => id),
    ["a", "c", "d", "e", "f"]);
});

test("V2-T20 reverses a rating, a clear and a site blacklist in order, returning to each wallpaper", async () => {
  const stack = createTriageUndoStack();
  const scores = new Map([["a", 5], ["b", 0]]);
  const blocked = new Set(["c"]);
  let cursor = "d";
  const operations = {
    setRating: async (id, score) => { scores.set(id, score); },
    setBlocked: async (ids, blockedValue, scope) => {
      assert.equal(scope, "site");
      assert.equal(blockedValue, false);
      ids.forEach((id) => blocked.delete(id));
    },
    restoreCursor: ({ id }) => { cursor = id; },
  };
  stack.push({ type: "rating", id: "a", previousScore: 0 });
  stack.push({ type: "rating", id: "b", previousScore: 4 });
  stack.push({ type: "blacklist", id: "c" });
  assert.equal(await stack.undo(operations), true);
  assert.equal(cursor, "c");
  assert.equal(blocked.size, 0);
  await stack.undo(operations);
  assert.equal(scores.get("b"), 4);
  assert.equal(cursor, "b");
  await stack.undo(operations);
  assert.equal(scores.get("a"), 0);
  assert.equal(cursor, "a");
  assert.equal(await stack.undo(operations), false);
});

test("a failed triage reversal retains the operation and its cursor can be restored on retry", async () => {
  const stack = createTriageUndoStack();
  stack.push({ type: "rating", id: "a", previousScore: 3 });
  let cursor = "b";
  const restoreCursor = ({ id }) => { cursor = id; };
  await assert.rejects(stack.undo({ setRating: async () => { throw new Error("offline"); }, restoreCursor }), /offline/);
  assert.equal(stack.size, 1);
  assert.equal(cursor, "b");
  await stack.undo({ setRating: async (id, score) => assert.deepEqual([id, score], ["a", 3]), restoreCursor });
  assert.equal(cursor, "a");
  assert.equal(stack.size, 0);
});

test("V2-T03 carousel comparison reports individual fields, nested changes and queue order", () => {
  const site = { customQueueIds: ["a", "b"], mediaQuality: "lite", visual: { dim: 20 }, smart: { fpsLimit: 15 } };
  const personal = { customQueueIds: ["b", "a"], mediaQuality: "hd", visual: { dim: 25 }, smart: { fpsLimit: 15 } };
  assert.deepEqual(diffCarouselConfigs(personal, site), [
    { key: "customQueueIds", label: "自定义队列", personalValue: ["b", "a"], siteValue: ["a", "b"] },
    { key: "mediaQuality", label: "画质", personalValue: "hd", siteValue: "lite" },
    { key: "visual.dim", label: "全局压暗", personalValue: 25, siteValue: 20 },
  ]);
  assert.equal(diffCarouselConfigs(site, structuredClone(site)).length, 0);
  assert.equal(diffCarouselConfigs({}, { visual: { dim: 0 }, mediaQuality: "hd" }).length, 0);
});

test("overview rating links retain exact scores, and the library still accepts tier thresholds", () => {
  const href = buildRoute("library", { stars: 1, media: "all" });
  assert.equal(href, "#/library?stars=1&media=all");
  const rated = (stars, options) => entries.filter(libraryMatcher(libraryOptions({ stars, media: "all" }), options))
    .map(({ id }) => id);
  const owner = { isAdmin: true, ratings };
  assert.deepEqual(rated(parseRoute(href).query.stars, owner), ["c"]);
  assert.deepEqual(rated("0", owner), ["a", "b"]);
  assert.deepEqual(rated("3", { isAdmin: false, policy: "exact", ratings }), ["e"]);
  assert.deepEqual(rated("gte3", owner), ["e", "f"]);
  assert.deepEqual(rated("3", { isAdmin: false, policy: "tier-only", ratingTiers: { gte3: ["e", "f"] } }), ["e", "f"]);
});

test("guest tier badges use the highest published tier", () => {
  const badges = ratingTierBadges({ gte3: ["a", "b", "c"], gte4: ["b", "c"], eq5: ["c"] });
  assert.deepEqual([...badges], [["a", "3 星及以上"], ["b", "4 星及以上"], ["c", "5 星精选"]]);
  assert.equal(badges.has("d"), false);
});

const fragment = "uniform float u_time;\nuniform vec2 u_resolution;\nuniform float u_energy;\n" +
  "uniform vec3 u_accent;\nvoid main() { gl_FragColor = vec4(u_accent, 1.); }";

test("V2-T21 shader validation measures UTF-8 bytes and requires a genuine main and allowed uniforms", () => {
  const source = fragment + "/*" + " ".repeat(LIMIT.shader - fragment.length - 4) + "*/";
  assert.equal(validateShader(source), "");
  assert.match(validateShader(source.replace("  ", "星 ")), /16 KB/);
  assert.match(validateShader("// void main() {}\nvoid main();"), /void main/);
  assert.match(validateShader("uniform float custom;\n" + fragment), /uniform/);
  assert.match(validateShader("uniform float u_resolution;\n" + fragment), /uniform/);
  assert.match(validateShader("uniform float u_energy\n" + fragment), /uniform/);
  assert.equal(validateShader("/* uniform float not_a_uniform; */\n" + fragment), "");
});

for (const failure of ["compile", "link"]) {
  test("V2-T21 reports WebGL " + failure + " errors and releases the failed context", (t) => {
    const previous = globalThis.document;
    t.after(() => { if (previous === undefined) delete globalThis.document; else globalThis.document = previous; });
    const resources = { lost: 0, shaders: [], programs: 0 };
    const canvas = {
      getContext: () => ({
        VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
        createShader: (kind) => kind, shaderSource() {}, compileShader() {},
        getShaderParameter: (kind) => kind === 1 || failure !== "compile",
        getShaderInfoLog: () => "ERROR: 0:3: syntax error",
        createProgram: () => ({}), attachShader() {}, linkProgram() {},
        getProgramParameter: () => false, getProgramInfoLog: () => "ERROR: link failed",
        getExtension: () => ({ loseContext: () => { resources.lost++; } }),
        deleteShader: (kind) => resources.shaders.push(kind),
        deleteProgram: () => { resources.programs++; },
      }),
      removeEventListener() {}, remove() {},
    };
    globalThis.document = { createElement: () => canvas };
    const { layer, error } = tryShaderLayer({ fragmentSource: fragment });
    assert.equal(layer, null);
    assert.match(error, failure === "compile" ? /0:3: syntax error/ : /link failed/);
    assert.equal(resources.lost, 1);
    assert.deepEqual(resources.shaders.sort(), [1, 2]);
    assert.equal(resources.programs, failure === "link" ? 1 : 0);
  });
}

test("v2 backups explicitly include preferences and site policy while omitting account and session fields", () => {
  const secret = "sample-secret-value";
  const backup = buildConfig({ token: secret }, {
    ratings: { a: 5 }, publicPolicy: { showOwnerFavorites: true, cookie: secret },
    collections: [{ id: "list", name: "合集", cookie: secret }],
    shaderSettings: { "builtin-shader-aurora": { enabled: false, token: secret } },
    principal: { token: secret },
  }, { favorites: ["a"], galleryPrefs: { rowsPerPage: 8 }, token: secret });
  assert.equal(JSON.stringify(backup).includes(secret), false);
  assert.equal(backup.schemaVersion, 2);
  assert.equal(readConfig(backup).personal.galleryPrefs.rowsPerPage, 8);
  assert.deepEqual(readConfig(backup).site.ratings, { a: 5 });
  assert.equal(readConfig(backup).site.publicPolicy.showOwnerFavorites, true);
  assert.deepEqual(readConfig(backup).site.shaderSettings, { "builtin-shader-aurora": { enabled: false } });
});
