import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { indexCatalog, assetUrl } from "../../dist/js/shared/catalog.mjs";
import { mergeCarousel, cleanTags } from "../../dist/js/shared/schema.mjs";

const catalog = JSON.parse(fs.readFileSync(new URL("../../worker/catalog.json", import.meta.url), "utf8"));

test("catalog groups repeated wallpapers and retains original media and visual data", () => {
  const indexed = indexCatalog(catalog);
  assert.ok(catalog.entries.length > indexed.length);
  const example = indexed.find((entry) => entry.id === "20003188733269568");
  assert.deepEqual(example.themes, ["anime_blue", "anime_serial"]);
  assert.ok(example.media.video && example.media.image);
  assert.ok(example.visual.w && example.visual.h && example.visual.palette.length);
  assert.equal(assetUrl(catalog.mediaOrigin, { path: "images/雨 夜.webp" }),
    "https://r2.submergepsc.asia/images/%E9%9B%A8%20%E5%A4%9C.webp");
  const legacy = fs.readFileSync(new URL("../../dist/catalog.js", import.meta.url), "utf8").trim();
  assert.deepEqual(JSON.parse(legacy.slice("window.WALLPAPER_CATALOG = ".length, -1)), catalog);
});

test("local carousel partials preserve unrelated site config and reject unknown keys", () => {
  const result = mergeCarousel({ visual: { dim: 25, blurPx: 3 }, mediaQuality: "lite" },
    { visual: { dim: 0, unknown: true }, smart: { nightSoftDim: true }, customQueueIds: ["1", "1", "../../"] });
  assert.equal(result.visual.dim, 0);
  assert.equal(result.visual.blurPx, 3);
  assert.equal(result.visual.unknown, undefined);
  assert.equal(result.mediaQuality, "lite");
  assert.equal(result.smart.fpsLimit, 30);
  assert.equal(result.smart.nightSoftDim, true);
  assert.deepEqual(result.customQueueIds, ["1"]);
  assert.deepEqual(cleanTags([" 夜色 ", "夜色", 2, "", "蓝调"]), ["夜色", "蓝调"]);
});
