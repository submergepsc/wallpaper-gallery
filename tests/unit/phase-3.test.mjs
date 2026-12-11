import assert from "node:assert/strict";
import test from "node:test";
import { libraryOptions, libraryQuery, orderRatingResults, selectInterval, starControls } from "../../dist/js/gallery/library-state.mjs";
import { buildRoute, parseRoute } from "../../dist/js/router.mjs";
import { pickCollageCovers, previewSmartCollection } from "../../dist/js/shared/collections.mjs";
import { focusCrop, focusFromPoint } from "../../dist/js/shared/focus.mjs";
import { defaultGalleryPrefs, LIMIT } from "../../dist/js/shared/schema.mjs";

test("an empty collection or a collection with no available covers yields no tiles", () => {
  assert.deepEqual(pickCollageCovers([], new Map()), []);
  assert.deepEqual(pickCollageCovers(["missing", "no-cover"], new Map([["no-cover", {}]])), []);
});

test("a two-wallpaper collection yields two covers in member order", () => {
  const byId = new Map([["a", { cover: "a.webp" }], ["b", { cover: "b.webp" }]]);
  assert.deepEqual(pickCollageCovers(["b", "a"], byId), ["b.webp", "a.webp"]);
});

test("a long collection chooses the first four available, distinct members", () => {
  const byId = new Map(["a", "b", "c", "d", "e", "f"].map((id) => [id, { cover: id + ".webp" }]));
  const members = ["missing", "c", "a", "c", "f", "b", "d", "e"];
  assert.deepEqual(pickCollageCovers(members, byId), ["c.webp", "a.webp", "f.webp", "b.webp"]);
});

test("smart collection preview counts all matches and shows the first four available covers", () => {
  const entry = (id, extra = {}) => ({
    id, title: "蓝色星河", terms: "清晨 星环", cover: id + ".webp", themes: ["anime_blue"],
    media: { video: true }, visual: { hue: 230, luma: .42 }, customTags: ["Galaxy"], ...extra,
  });
  const entries = [entry("one"), entry("coverless", { cover: "" }), entry("wrong-theme", { themes: ["eyes"] }),
    entry("two"), entry("wrong-media", { media: { image: true } }), entry("three"), entry("wrong-tag", { customTags: [] }),
    entry("not-rated"), entry("four"), entry("wrong-color", { visual: { hue: 30, luma: .42 } }), entry("five"), entry("not-favorited")];
  const context = { favorites: new Set(entries.map(({ id }) => id).filter((id) => id !== "not-favorited")),
    ratings: Object.fromEntries(entries.map(({ id }) => [id, id === "not-rated" ? 3 : 4])) };
  const rules = { themes: ["anime_blue"], mediaTypes: ["video"], tags: ["galaxy"], query: "星河 星环",
    onlyFavorites: true, huePreset: "blue", minRating: 4 };

  assert.deepEqual(previewSmartCollection(entries, rules, context), {
    count: 6, covers: ["one.webp", "two.webp", "three.webp", "four.webp"],
  });
  assert.deepEqual(previewSmartCollection(entries, { ...rules, huePreset: "dark" }, context), { count: 0, covers: [] });
});

test("Shift+Click selects an inclusive range in either direction and preserves other selections", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const selected = new Set(["e"]);
  assert.deepEqual(selectInterval(ids, selected, "a", "c", true, true), new Set(["a", "b", "c", "e"]));
  assert.deepEqual(selectInterval(ids, selected, "d", "b", true, true), new Set(["b", "c", "d", "e"]));
  assert.deepEqual(selected, new Set(["e"]));
});

test("selection supports Shift+Click deselection and falls back to a single item without an anchor", () => {
  const ids = ["a", "b", "c", "d"];
  assert.deepEqual(selectInterval(ids, new Set(ids), "d", "b", false, true), new Set(["a"]));
  assert.deepEqual(selectInterval(ids, new Set(["a"]), "previous-page", "c", true, true), new Set(["a", "c"]));
  assert.deepEqual(selectInterval(ids, new Set(["a"]), "a", "d", true, false), new Set(["a", "d"]));
});

test("a range extends the existing selection only up to the 500-item batch cap", () => {
  assert.equal(LIMIT.batch, 500);
  const ids = Array.from({ length: 525 }, (_, index) => "wall-" + index);
  const result = selectInterval(ids, new Set(["previous-page"]), ids[0], ids.at(-1), true, true);
  assert.equal(result.size, 500);
  assert.deepEqual(result, new Set(["previous-page", ...ids.slice(0, 499)]));
  assert.equal(selectInterval(ids, result, ids[0], ids[1], false, true).size, 498);
});

test("rating updates keep the frozen order while filtering out entries that leave the gallery", () => {
  const ranked = ["new", "d", "b", "a"];
  const frozen = ["a", "b", "c", "d"];
  assert.deepEqual(orderRatingResults(ranked, frozen, new Set(ranked), false), ["a", "b", "d"]);
  assert.deepEqual(frozen, ["a", "b", "c", "d"]);
});

test("immediate rating reorder and a fresh query both use the current ranking", () => {
  const ranked = ["c", "b", "a"];
  assert.deepEqual(orderRatingResults(ranked, ["a", "b", "c"], new Set(ranked), true), ranked);
  assert.deepEqual(orderRatingResults(ranked, undefined, null, false), ranked);
});

test("star controls respect order-only, public tiers and public exact ratings", () => {
  const full = { visible: true, unrated: true, badge: true };
  assert.deepEqual(starControls(false, "order-only"), { visible: false, unrated: false, badge: false });
  assert.deepEqual(starControls(false, "tier-only"), { visible: true, unrated: false, badge: false });
  assert.deepEqual(starControls(false, "exact"), full);
  for (const policy of ["order-only", "tier-only", "exact"]) assert.deepEqual(starControls(true, policy), full);
});

test("non-contract rating policies keep guest rating controls private", () => {
  for (const policy of [undefined, "owner_only", "public_aggregate"]) {
    assert.deepEqual(starControls(false, policy), { visible: false, unrated: false, badge: false });
    assert.deepEqual(starControls(true, policy), { visible: true, unrated: true, badge: true });
  }
});

test("library options round-trip all URL filters, pagination and Unicode search", () => {
  const options = { theme: "anime_blue", media: "all", sort: "hue", list: "local-blue", hue: "blue", stars: "0",
    q: "星河 + 黄昏 & 夜空", pagination: "load-more", rows: 10, hover: false, page: 3 };
  const route = parseRoute(buildRoute("library", libraryQuery(options)));
  assert.equal(route.view, "library");
  assert.deepEqual(route.query, { ...options, rows: "10", hover: "0", page: "3" });
  assert.deepEqual(libraryOptions(route.query), options);
});

test("a bare library uses personal preferences and a shared URL uses the documented defaults", () => {
  const prefs = { ...defaultGalleryPrefs, defaultMedia: "image", defaultSort: "hue", rowsPerPage: 8, hoverPreview: false };
  const personal = libraryOptions({}, prefs);
  assert.equal(personal.media, "image");
  assert.equal(personal.sort, "hue");
  assert.equal(personal.rows, 8);
  assert.equal(personal.hover, false);

  const shared = parseRoute(buildRoute("library", libraryQuery(libraryOptions({})))).query;
  for (const key of ["hue", "pagination", "rows", "hover", "page"]) assert.equal(Object.hasOwn(shared, key), false);
  assert.deepEqual(libraryOptions(shared, prefs), libraryOptions({}));
});

test("focusFromPoint rounds in-bounds coordinates and clamps dragging to the image edges", () => {
  const frame = { left: 20, top: 10, width: 400, height: 200 };
  assert.deepEqual(focusFromPoint(153, 160, frame), { focusX: 33, focusY: 75 });
  assert.deepEqual(focusFromPoint(0, 250, frame), { focusX: 0, focusY: 100 });
  assert.deepEqual(focusFromPoint(440, -30, frame), { focusX: 100, focusY: 0 });
  assert.deepEqual(focusFromPoint(NaN, 10, { ...frame, height: 0 }), { focusX: 50, focusY: 50 });
});

test("focusCrop positions a 16:9 box over wide, tall and native 16:9 images", () => {
  assert.deepEqual(focusCrop(32 / 9, { focusX: 100, focusY: 0 }), { width: 50, height: 100, left: 50, top: 0 });
  assert.deepEqual(focusCrop(32 / 9, { focusX: 50, focusY: 100 }), { width: 50, height: 100, left: 25, top: 0 });
  assert.deepEqual(focusCrop(8 / 9, { focusX: 100, focusY: 25 }), { width: 100, height: 50, left: 0, top: 12.5 });
  assert.deepEqual(focusCrop(16 / 9, { focusX: 100, focusY: 0 }), { width: 100, height: 100, left: 0, top: 0 });
});
