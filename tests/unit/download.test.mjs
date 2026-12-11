import assert from "node:assert/strict";
import test from "node:test";
import { GalleryStore } from "../../dist/js/state/store.mjs";
import { downloadWallpaper, resolveDownloadTarget } from "../../dist/js/ui/download.mjs";

const galleryOrigin = "https://gallery.example";
const store = { assetUrl: (asset) => asset.url };
const video = { kind: "wallpaper", url: "https://media.example/videos/HD%20original.mp4" };
const previewVideo = { kind: "preview-video", url: "https://media.example/videos/preview.mp4" };
const image = { kind: "image", url: galleryOrigin + "/images/%E5%A4%9C%E8%89%B2.webp?v=1#file" };
const entry = { id: "night", media: { video, image }, previewVideo };

function captureDownloads(t) {
  const downloads = [];
  const blobs = [];
  const connected = new Set();
  const document = {
    body: { append: (link) => connected.add(link) },
    createElement(tag) {
      assert.equal(tag, "a");
      return {
        click() {
          assert.ok(connected.has(this));
          downloads.push({ url: this.href, filename: this.download });
        },
        remove() { connected.delete(this); },
      };
    },
  };
  for (const [key, value] of Object.entries({ document, location: new URL(galleryOrigin) })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  t.mock.method(URL, "createObjectURL", (blob) => {
    blobs.push(blob);
    return "blob:" + galleryOrigin + "/" + blobs.length;
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  return { downloads, blobs };
}

function buttonTrigger() {
  return {
    disabled: false,
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
  };
}

test("video modes prefer the HD original even when a preview is playing", () => {
  for (const kind of ["video", "preview-video", "original-video"]) {
    const target = resolveDownloadTarget(store, entry, kind);
    assert.equal(target.url.href, video.url);
    assert.equal(target.filename, "HD original.mp4");
  }
});

test("image modes prefer the original image and decode its basename", () => {
  for (const kind of ["image", "original-image", "preview-image"]) {
    const target = resolveDownloadTarget(store, entry, kind);
    assert.equal(target.url.href, image.url);
    assert.equal(target.filename, "夜色.webp");
  }
});

test("media modes fall back to the available asset", () => {
  const videoOnly = { ...entry, media: { video: previewVideo } };
  const imageOnly = { ...entry, media: { image } };
  assert.equal(resolveDownloadTarget(store, videoOnly, "image").url.href, previewVideo.url);
  assert.equal(resolveDownloadTarget(store, imageOnly, "video").url.href, image.url);
});

test("an absent or cover-only wallpaper has no download target", async () => {
  const coverOnly = { id: "cover-only", cover: "/cover.webp", media: {} };
  assert.equal(resolveDownloadTarget(store, undefined, "video"), null);
  assert.equal(resolveDownloadTarget(store, coverOnly, "image"), null);
  assert.equal(await downloadWallpaper(store, coverOnly), false);
});

test("a shader downloads its GLSL source as a text Blob", async (t) => {
  const { downloads, blobs } = captureDownloads(t);
  const source = "void main() { gl_FragColor = vec4(1.0); }\n";
  const shader = { id: "shader-aurora", media: { shader: { fragmentSource: source } } };
  const target = { source, filename: "shader-aurora.glsl" };
  assert.deepEqual(resolveDownloadTarget(store, shader, "shader"), target);
  assert.deepEqual(resolveDownloadTarget(store, shader), target);
  assert.equal(await downloadWallpaper(store, shader, { kind: "shader" }), true);
  assert.deepEqual(downloads, [{ url: "blob:" + galleryOrigin + "/1", filename: target.filename }]);
  assert.equal(blobs[0].type, "text/plain;charset=utf-8");
  assert.equal(await blobs[0].text(), source);
});

test("a same-origin asset downloads directly without fetching", async (t) => {
  const { downloads, blobs } = captureDownloads(t);
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected fetch"));
  const pending = downloadWallpaper(store, entry, { mode: "image" });
  assert.deepEqual(downloads, [{ url: image.url, filename: "夜色.webp" }]);
  assert.equal(await pending, true);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(blobs, []);
});

test("GalleryStore routes a cross-origin original to the native attachment without fetching or buffering", async (t) => {
  const { downloads, blobs } = captureDownloads(t);
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected fetch"));
  const asset = { kind: "wallpaper", path: "videos/HD original.mp4" };
  const gallery = new GalleryStore({
    mediaOrigin: "https://media.example/",
    collections: { anime_blue: "动漫蓝调" },
    entries: [{ id: entry.id, collection: "anime_blue", assets: [asset] }],
  });
  const wallpaper = gallery.byId.get(entry.id);
  const proxyUrl = "/api/download?id=night&kind=wallpaper";
  assert.equal(gallery.downloadUrl({ id: "night & day" }, { kind: "image+preview" }),
    "/api/download?id=night%20%26%20day&kind=image%2Bpreview");
  assert.deepEqual(resolveDownloadTarget(gallery, wallpaper, "preview-video"), {
    url: new URL(video.url), filename: "HD original.mp4", proxyUrl,
  });
  assert.equal(await downloadWallpaper(gallery, wallpaper, { kind: "preview-video" }), true);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(blobs, []);
  assert.deepEqual(downloads, [{ url: proxyUrl, filename: "HD original.mp4" }]);
});

test("a cross-origin fetch omits credentials and guards the trigger until the Blob is ready", async (t) => {
  const { downloads, blobs } = captureDownloads(t);
  const trigger = buttonTrigger();
  const headers = Promise.withResolvers();
  const body = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, "fetch", () => headers.promise);
  const pending = downloadWallpaper(store, entry, { kind: "preview-video", trigger });

  assert.equal(trigger.disabled, true);
  assert.equal(trigger["aria-busy"], "true");
  assert.equal(await downloadWallpaper(store, entry, { mode: "video", trigger }), false);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url.href, video.url);
  assert.deepEqual(options, { credentials: "omit" });

  headers.resolve({ ok: true, blob: () => body.promise });
  await Promise.resolve();
  assert.equal(trigger.disabled, true);
  assert.equal(trigger["aria-busy"], "true");
  assert.deepEqual(downloads, []);
  const videoBlob = new Blob(["video content"], { type: "video/mp4" });
  body.resolve(videoBlob);
  assert.equal(await pending, true);
  assert.deepEqual(blobs, [videoBlob]);
  assert.deepEqual(downloads, [{ url: "blob:" + galleryOrigin + "/1", filename: "HD original.mp4" }]);
  assert.equal(trigger.disabled, false);
  assert.equal(trigger["aria-busy"], undefined);
});

test("a failed cross-origin download shows a toast and resets the trigger", async (t) => {
  const { downloads, blobs } = captureDownloads(t);
  const trigger = buttonTrigger();
  const messages = [];
  const notice = { show: (message) => messages.push(message) };
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new TypeError("Failed to fetch"); });

  assert.equal(await downloadWallpaper(store, entry, { trigger, notice }), false);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /下载暂时不可用/u);
  assert.equal(trigger.disabled, false);
  assert.equal(trigger["aria-busy"], undefined);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 403 }));
  assert.equal(await downloadWallpaper(store, entry, { trigger }), false);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(trigger.disabled, false);
  assert.equal(trigger["aria-busy"], undefined);
  assert.deepEqual(blobs, []);
  assert.deepEqual(downloads, []);
});
