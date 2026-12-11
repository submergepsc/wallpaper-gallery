import assert from "node:assert/strict";
import test from "node:test";
import { createPlaybackLifecycle } from "../../dist/js/carousel/playback-lifecycle.mjs";
import { StageRenderer } from "../../dist/js/carousel/stage-renderer.mjs";
import { renderCardCaption } from "../../dist/js/gallery/gallery-view.mjs";
import { libraryMatcher } from "../../dist/js/gallery/library-state.mjs";
import { normalize } from "../../dist/js/shared/catalog.mjs";
import { evaluateSmartCollection, previewSmartCollection } from "../../dist/js/shared/collections.mjs";
import { RotationTimer } from "../../dist/js/shared/rotation-timer.mjs";
import { cleanMeta, defaultTuning, mergeCarousel } from "../../dist/js/shared/schema.mjs";
import { validateShader } from "../../dist/js/shared/shader-source.mjs";
import { buildConfig, readConfig } from "../../dist/js/state/config-transfer.mjs";
import { mountCollectionsView } from "../../dist/js/views/collections-view.mjs";
import { element, studioButton } from "../../dist/js/views/studio-ui.mjs";

const format = "wallpaper-gallery-config";
const shaderSource = "void main() { gl_FragColor = vec4(1.0); }";
const policy = { ratingVisibility: "tier-only", catalogBlacklistFilter: false, showOwnerFavorites: true };
const extraFields = Object.fromEntries(["token", "cookie", "secret", "session", "sessionId", "ticket", "password",
  "adminPassword", "unknown"].map((key) => [key, "omit-me"]));

test("V2-T22 v2 backups round-trip local, personal and site data through field allowlists", () => {
  const local = { ...extraFields, favorites: ["wall"], localMeta: { wall: { ...extraFields, title: " 夜色 ", customTags: [" 夜 "] } } };
  const personal = { ...extraFields, hidden: ["wall"], galleryPrefs: { ...extraFields, rowsPerPage: 8 },
    carouselConfig: { visual: { ...extraFields, dim: 12 } }, perWallpaperTuning: { wall: { ...extraFields, focusX: 72 } } };
  const site = { ...extraFields, ratings: { wall: 4 }, publicPolicy: { ...extraFields, ...policy },
    shaderSettings: { "builtin-shader-aurora": { ...extraFields, enabled: false, uniforms: { ...extraFields, speed: 1.5 } } },
    collections: [{ ...extraFields, id: "list-1", name: "夜景", wallpaperIds: ["wall"], isPublic: false }] };
  const backup = buildConfig(local, site, personal);
  assert.equal(backup.format, format);
  assert.equal(backup.schemaVersion, 2);
  assert.equal(new Date(backup.exportedAt).toISOString(), backup.exportedAt);
  assert.equal(JSON.stringify(backup).includes("omit-me"), false);
  const imported = readConfig(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(imported.local.favorites, ["wall"]);
  assert.deepEqual(imported.local.localMeta.wall, { title: "夜色", customTags: ["夜"] });
  assert.deepEqual(imported.personal, backup.personal);
  assert.equal(imported.personal.galleryPrefs.rowsPerPage, 8);
  assert.deepEqual(imported.personal.perWallpaperTuning, { wall: { focusX: 72 } });
  assert.deepEqual(imported.site, backup.site);
  assert.deepEqual(imported.site.publicPolicy, policy);
  assert.deepEqual(imported.site.shaderSettings, { "builtin-shader-aurora": { enabled: false, uniforms: { speed: 1.5 } } });

  const raw = { ...extraFields, format, schemaVersion: 2, local, site, personal };
  assert.deepEqual(readConfig(raw), imported);
  assert.equal(JSON.stringify(readConfig(raw)).includes("omit-me"), false);
});

test("V2-T22 v2 preserves omitted site fields and checks invalid replacement data", () => {
  const localOnly = { format, schemaVersion: 2, local: {} };
  assert.equal(readConfig(localOnly).site, null);
  assert.equal(Object.hasOwn(readConfig(localOnly), "personal"), false);
  assert.deepEqual(readConfig(buildConfig({}, { publicPolicy: policy })).site, { publicPolicy: policy });
  assert.deepEqual(readConfig({ ...localOnly, site: { ratings: {} } }).site, { ratings: {} });
  assert.throws(() => readConfig({ ...localOnly, site: { ratings: [] } }), /格式有误/);
  assert.throws(() => readConfig({ ...localOnly, site: { publicPolicy: { catalogBlacklistFilter: true } } }), /公开策略格式有误/);
});

test("V2-T22 v1 backups migrate local hiding and tuning", () => {
  const legacy = readConfig({ format, schemaVersion: 1, site: { carouselDefault: { intervalValue: 21 } }, personal: { favorites: ["ignored"] },
    local: { favorites: ["wall", "wall"], localBlacklist: ["hidden"], localMeta: { wall: { title: "夜色", tuning: { focusY: 74 } } } } });
  assert.equal(legacy.schemaVersion, 1);
  assert.equal(legacy.local.schemaVersion, 2);
  assert.deepEqual(legacy.local.favorites, ["wall"]);
  assert.deepEqual(legacy.local.localHidden, ["hidden"]);
  assert.deepEqual(legacy.local.localTuning, { wall: { focusY: 74 } });
  assert.deepEqual(legacy.site, { carouselDefault: { intervalValue: 21 } });
  assert.equal(Object.hasOwn(legacy, "personal"), false);
});

for (const schemaVersion of [2, 3]) {
  test(`V2-T22 Folia v${schemaVersion} migrates portable presets, shaders and rules`, () => {
    const imported = readConfig({ ...extraFields, format: "folia-wallpaper-enhanced-config", schemaVersion,
      presets: [{ id: "preset:warm", name: " 照明 ", temperature: 22, lyricBandDim: 35, lyricBandPos: "bottom", ...extraFields }],
      customShaders: [{ id: "shader:sky", title: "天空", fragmentSource: shaderSource, ...extraFields }],
      smartCollections: [{ id: "smart:night", name: "夜景", rules: { kinds: ["video", "we-scene"], tags: ["night"], query: " blue " } },
        { id: "smart:scene", name: "场景", rules: { kinds: ["we-scene"] } }],
    });
    assert.equal(imported.site, null);
    assert.deepEqual(imported.local.localPresets, [{ id: "preset-warm", name: "照明", config: { temperature: 22, textBandDim: 35, textBandPos: "bottom" } }]);
    assert.deepEqual(imported.local.localShaders, [{ id: "shader-sky", title: "天空", fragmentSource: shaderSource }]);
    const [smart] = imported.local.localSmartCollections;
    assert.equal(imported.local.localSmartCollections.length, 1);
    assert.equal(smart.id, "smart-night");
    assert.deepEqual(smart.rules.mediaTypes, ["video"]);
    assert.deepEqual(smart.rules.tags, ["night"]);
    assert.equal(smart.rules.query, "blue");
  });
}

class Element extends EventTarget {
  children = [];
  attributes = new Map();
  dataset = {};
  textContent = "";
  className = "";
  classList = {
    add: (name) => { this.className = [this.className, name].filter(Boolean).join(" "); },
    toggle() {},
  };
  style = { setProperty: (name, value) => { this.style[name] = value; } };

  constructor(tag) { super(); this.tagName = tag.toUpperCase(); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  set innerHTML(_value) { assert.fail("Use a text node for imported content"); }
  set outerHTML(_value) { assert.fail("Use a text node for imported content"); }
  insertAdjacentHTML() { assert.fail("Use a text node for imported content"); }
  append(...items) {
    for (const item of items) {
      item.remove();
      item.parent = this;
      this.children.push(item);
    }
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }
  replaceChildren(...items) {
    for (const child of [...this.children]) child.remove();
    this.append(...items);
  }
  querySelector(selector) {
    return descendants(this).slice(1).find((item) => selector.startsWith(".")
      ? item.className.split(" ").includes(selector.slice(1)) : item.tagName === selector.toUpperCase());
  }
}

function descendants(node) {
  return [node, ...node.children.flatMap(descendants)];
}

function mockGlobals(bindings) {
  const originals = Object.keys(bindings).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  Object.assign(globalThis, bindings);
  return () => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  };
}

function stageFixture(t) {
  const videos = new Set();
  const contexts = new Set();
  const frames = new Map();
  const animations = new Set();
  const counts = { videos: 0, unloaded: 0, peakVideo: 0, contexts: 0, lost: 0, peakContext: 0, draws: 0 };
  const hero = new Element("div");
  const make = (tag, name) => Object.assign(new Element(tag), { className: name });
  const stack = make("div", "stage-stack");
  hero.append(stack, make("div", "stage-screen"), make("canvas", "stage-particles"));

  class Media extends Element {
    paused = true;
    duration = 12;
    currentTime = 0;
    set src(value) {
      this.setAttribute("src", value);
      if (this.tagName === "VIDEO") {
        videos.add(this);
        counts.videos += 1;
        counts.peakVideo = Math.max(counts.peakVideo, videos.size);
        assert.ok(videos.size <= 1, "pending and mounted media share one video source");
      }
      queueMicrotask(() => {
        if (this.getAttribute("src") === value) this.dispatchEvent(new Event(this.tagName === "VIDEO" ? "loadeddata" : "load"));
      });
    }
    removeAttribute(name) {
      super.removeAttribute(name);
      if (name === "src") videos.delete(this);
    }
    pause() { this.paused = true; }
    async play() { assert.ok(this.getAttribute("src")); this.paused = false; }
    load() { assert.ok(this.paused); assert.equal(this.getAttribute("src"), null); counts.unloaded += 1; }
  }

  function webgl() {
    const handles = new Set();
    const create = () => { const handle = {}; handles.add(handle); return handle; };
    const remove = (handle) => assert.equal(handles.delete(handle), true);
    const gl = {
      createShader: create, createProgram: create, createBuffer: create,
      shaderSource() {}, compileShader() {}, getShaderParameter: () => true,
      attachShader() {}, linkProgram() {}, getProgramParameter: () => true, useProgram() {},
      bindBuffer() {}, bufferData() {}, getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {},
      getUniformLocation: () => null, viewport() {}, uniform1f() {}, uniform2f() {}, uniform3f() {}, uniform4f() {},
      drawArrays() { assert.ok(contexts.has(gl)); counts.draws += 1; },
      deleteShader: remove, deleteProgram: remove, deleteBuffer: remove,
      getExtension(name) {
        assert.equal(name, "WEBGL_lose_context");
        return { loseContext() {
          assert.equal(handles.size, 0);
          assert.equal(contexts.delete(gl), true);
          counts.lost += 1;
        } };
      },
    };
    contexts.add(gl);
    counts.contexts += 1;
    counts.peakContext = Math.max(counts.peakContext, contexts.size);
    return gl;
  }

  let frameId = 0;
  const restore = mockGlobals({
    document: {
      body: new Element("body"), documentElement: new Element("html"),
      createElement(tag) {
        if (tag === "img" || tag === "video") return new Media(tag);
        const node = new Element(tag);
        if (tag === "canvas") node.getContext = webgl;
        node.animate = () => {
          const { promise, reject } = Promise.withResolvers();
          const animation = { finished: promise, cancel() { animations.delete(animation); reject(new DOMException("Cancelled", "AbortError")); } };
          animations.add(animation);
          return animation;
        };
        return node;
      },
    },
    Image: class extends Media { constructor() { super("img"); } },
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: (id) => frames.delete(id),
  });
  const renderer = new StageRenderer(hero, {});
  const config = mergeCarousel({ visual: { kenBurns: true } });
  const options = { config, tuning: defaultTuning, quality: "hd", rotate: true };
  const timer = new RotationTimer();
  timer.reset(config, "video", 0);
  let ticker = null;
  let now = 0;
  const playback = createPlaybackLifecycle({ timer, renderer, tick: () => timer.tick(now), now: () => now,
    setTicker: (callback) => { ticker = callback; return 0; }, clearTicker: () => { ticker = null; } });
  t.after(() => { try { renderer.clear(); } finally { restore(); } });
  return { renderer, playback, timer, options, videos, contexts, counts, frames, animations, stack,
    get ticker() { return ticker; },
    step(time) {
      now = time;
      for (const [id, callback] of [...frames]) { frames.delete(id); callback(now); }
    },
  };
}

const videoEntry = { id: "video", cover: "/cover.webp", media: { video: { kind: "wallpaper", path: "/hd.mp4" } } };
const imageEntry = { id: "image", cover: "/image.webp", media: { image: { kind: "image", path: "/image.webp" } } };
const shaderEntry = { id: "shader", cover: "/shader.webp", media: { shader: { fragmentSource: shaderSource } } };

test("V2-T23 100 rapid HD video, still and GLSL cycles release stage resources", async (t) => {
  const stage = stageFixture(t);
  const { renderer, playback, options, videos, contexts, counts } = stage;
  playback.setActive(true);
  playback.sync(false, true);
  for (let cycle = 0; cycle < 100; cycle += 1) {
    for (const [entry, kind, expectedVideos, expectedContexts] of [
      [videoEntry, "original-video", 1, 0], [imageEntry, "original-image", 0, 0], [shaderEntry, "shader", 0, 1],
    ]) {
      const step = renderer.show(entry, options);
      assert.equal(videos.size, expectedVideos, `${kind} source during load`);
      assert.equal(await step, true);
      assert.equal(renderer.front.candidate.kind, kind);
      assert.equal(videos.size, expectedVideos, `${kind} source after load`);
      assert.equal(contexts.size, expectedContexts, `${kind} contexts after load`);
    }
    stage.step((cycle + 1) * 40);
  }
  renderer.preload(imageEntry);
  assert.ok(renderer.preloadImage);
  playback.setActive(false);
  assert.equal(renderer.preloadImage, null);
  assert.equal(stage.stack.children.length, 0);
  assert.equal(stage.ticker, null);
  assert.equal(stage.frames.size, 0);
  assert.equal(stage.animations.size, 0);
  assert.equal(videos.size, 0);
  assert.equal(contexts.size, 0);
  assert.deepEqual(counts, { videos: 100, unloaded: 100, peakVideo: 1, contexts: 100, lost: 100, peakContext: 1, draws: 100 });
  t.diagnostic("300 switches · video 100/100 unloaded, WebGL 100/100 lost · 0 active video / 0 active WebGL on leave");
});

test("V2-T23 superseded stages release pending sources and resume video at the saved position", async (t) => {
  const { renderer, playback, timer, options, videos, contexts, counts, step } = stageFixture(t);
  playback.setActive(true);
  playback.sync(false, true);
  assert.equal(await renderer.show(videoEntry, options), true);
  const pendingVideo = renderer.show(videoEntry, options);
  const pendingShader = renderer.show(shaderEntry, options);
  assert.equal(videos.size, 0);
  assert.equal(contexts.size, 1);
  const winner = renderer.show(videoEntry, options);
  assert.equal(contexts.size, 0);
  assert.deepEqual(await Promise.all([pendingVideo, pendingShader, winner]), [false, false, true]);
  assert.equal(renderer.front.element.getAttribute("src"), "/hd.mp4");
  renderer.front.element.currentTime = 3.25;
  step(2000);
  playback.setActive(false);
  assert.equal(videos.size, 0);
  assert.equal(timer.elapsed, 2000);
  step(9000);
  playback.setActive(true);
  playback.sync(false, true);
  assert.equal(await renderer.show(videoEntry, options), true);
  assert.equal(renderer.front.element.currentTime, 3.25);
  assert.equal(timer.elapsed, 2000);
  playback.setActive(false);
  assert.equal(videos.size, 0);
  assert.equal(counts.videos, counts.unloaded);
  assert.equal(counts.contexts, counts.lost);
});

test("V2-T24 changing reduced motion ends the active fade and cancels Ken Burns frames", async (t) => {
  const stage = stageFixture(t);
  const { renderer, playback, options, frames, animations } = stage;
  playback.setActive(true);
  playback.sync(false, true);
  await renderer.show(imageEntry, options);
  stage.step(40);
  stage.step(80);
  assert.match(renderer.front.wrap.style["--layer-transform"], /^translate/);
  assert.equal(frames.size, 1);
  assert.equal(animations.size, 1);
  const reduced = { ...options, reduced: true };
  renderer.configure(reduced);
  assert.equal(renderer.front.wrap.style["--layer-transform"], "scale(1)");
  assert.equal(frames.size, 0);
  assert.equal(animations.size, 0);
  assert.equal(await renderer.show(videoEntry, reduced), true);
  assert.equal(animations.size, 0);
  assert.equal(frames.size, 0);
  playback.setActive(false);
});

test("V2-T23 10,000-entry smart collection, preview and library filtering stay below 50 ms p95", (t) => {
  const entries = Array.from({ length: 10_000 }, (_, i) => ({
    id: `wall-${i}`, cover: `/wall-${i}.webp`, title: `Blue Hour ${i}`, terms: normalize(`Blue Hour anime 夜景 ${i}`),
    themes: [i % 2 ? "anime_blue" : "eyes"], media: i % 3 === 0 ? { image: {} } : { video: {} },
    customTags: ["Night", "夜景"], visual: { hue: 220, luma: .3 },
  }));
  const ids = new Set(entries.filter((_, i) => i % 5 !== 0).map(({ id }) => id));
  const ratings = Object.fromEntries(entries.map(({ id }, i) => [id, i % 7 === 0 ? 5 : 4]));
  const rules = { query: "ＢＬＵＥ 夜景", tags: ["night"], huePreset: "blue" };
  const context = { ratings, favorites: ids };
  const filters = { theme: "anime_blue", media: "video", q: rules.query, stars: "5", hue: "blue" };
  const expected = entries.filter((_, i) => i % 2 && i % 3 && i % 5 && i % 7 === 0);
  const expectedPreview = { count: entries.length, covers: entries.slice(0, 4).map(({ cover }) => cover) };
  const tasks = [
    ["evaluateSmartCollection", () => evaluateSmartCollection(entries, rules, context), entries],
    ["previewSmartCollection", () => previewSmartCollection(entries, rules, context), expectedPreview],
    ["libraryMatcher", () => entries.filter(libraryMatcher(filters, { members: ids, isAdmin: true, ratings })), expected],
  ];
  for (const [name, filter, result] of tasks) {
    assert.deepEqual(filter(), result);
    for (let i = 0; i < 5; i += 1) filter();
    const samples = [];
    for (let i = 0; i < 30; i += 1) {
      const start = performance.now();
      filter();
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.ceil(samples.length * .95) - 1];
    t.diagnostic(`${name}: ${p95.toFixed(2)} ms p95 (${samples.length} samples, ${result.count ?? result.length} results)`);
    assert.ok(p95 < 50, `${name} p95 was ${p95.toFixed(2)} ms`);
  }
});

test("V2-T24 titles, tags, collection content and GLSL comments stay inert through config and rendering", (t) => {
  const markup = ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", '" onclick="alert(1)'];
  const manual = markup.map((text, i) => ({ id: `list-${i}`, name: text, description: text, wallpaperIds: [] }));
  const smart = markup.map((text, i) => ({ id: `smart-${i}`, name: text, description: text, rules: { tags: [text] } }));
  const shaders = markup.map((text, i) => ({ id: `shader-${i}`, title: text, fragmentSource: `/* ${text} */\n${shaderSource}` }));
  const invalidShaders = markup.map((text, i) => ({ id: `bad-${i}`, title: text, fragmentSource: text }));
  const localMeta = Object.fromEntries(markup.map((text, i) => [`wall-${i}`, { title: ` ${text} `, customTags: [...markup, 42] }]));
  const backup = buildConfig({ localMeta, localCollections: manual, localSmartCollections: smart, localShaders: [...shaders, ...invalidShaders] },
    { meta: localMeta, collections: manual, smartCollections: smart, shaders: [...shaders, ...invalidShaders] });
  const { local, site } = readConfig(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(local.localShaders, shaders);
  assert.deepEqual(site.shaders, shaders.map((shader) => ({ ...shader, isPublic: true })));
  for (const shader of invalidShaders) assert.match(validateShader(shader.fragmentSource), /void main/);
  assert.throws(() => readConfig({ ...backup, site: { shaders: invalidShaders } }), /void main/);

  const tabs = new Element("nav");
  const content = new Element("div");
  const restore = mockGlobals({ document: { createElement: (tag) => new Element(tag),
    getElementById: (id) => ({ "collection-tabs": tabs, "collection-content": content })[id] } });
  t.after(restore);
  mountCollectionsView({
    liveEntries: [], localBlocked: new Set(), server: {}, subscribe() {},
    collections: site.collections.map((list) => ({ ...list, scope: "site" })),
    smartCollections: local.localSmartCollections.map((list, i) => ({
      ...list, description: smart[i].description, scope: "local", smart: true, wallpaperIds: [],
    })),
  }, {}).apply({ tab: "lists" });
  const renderedLists = descendants(content).filter((node) => node.className === "collection-card-body");
  assert.equal(renderedLists.length, 6);
  const rendered = [content];
  for (const [i, text] of markup.entries()) {
    const id = `wall-${i}`;
    const expectedMeta = { title: text, customTags: markup };
    assert.deepEqual(cleanMeta(localMeta[id]), expectedMeta);
    assert.deepEqual(site.meta[id], expectedMeta);
    assert.deepEqual(local.localMeta[id], expectedMeta);
    assert.equal(local.localCollections[i].description, text);
    assert.equal(site.smartCollections[i].name, text);
    assert.equal(Object.hasOwn(site.smartCollections[i], "description"), false);
    assert.equal(Object.hasOwn(local.localSmartCollections[i], "description"), false);
    assert.equal(renderedLists[i].querySelector("h3").textContent, text);
    assert.equal(renderedLists[i].querySelector(".collection-description").textContent, text);
    assert.equal(renderedLists[i + markup.length].querySelector("h3").textContent, text);
    assert.equal(renderedLists[i + markup.length].querySelector(".collection-description").textContent, text);

    const card = new Element("article");
    card.append(new Element("h3"), new Element("p"));
    renderCardCaption(card, local.localMeta[id]);
    assert.equal(card.querySelector("h3").textContent, text);
    assert.equal(card.querySelector("p").textContent, markup.join(" · "));
    const shaderTitle = studioButton(site.shaders[i].title, () => true, () => {});
    const shaderCode = element("pre", "", local.localShaders[i].fragmentSource);
    assert.equal(shaderTitle.textContent, text);
    assert.equal(shaderCode.textContent, shaders[i].fragmentSource);
    rendered.push(card, shaderTitle, shaderCode);
  }
  for (const node of rendered.flatMap(descendants)) {
    assert.notEqual(node.tagName, "SCRIPT");
    assert.equal([...node.attributes.keys()].some((name) => /^on/i.test(name)), false);
  }
});
