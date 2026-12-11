import { captions } from "../../gallery-order.mjs";

export function normalize(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase();
}

export function indexCatalog(catalog) {
  const groups = new Map();
  for (const source of catalog.entries) {
    if (!groups.has(source.id)) groups.set(source.id, []);
    groups.get(source.id).push(source);
  }
  return Array.from(groups, ([id, sources]) => {
    const assets = sources.flatMap((source) => source.assets);
    const previewVideo = assets.find((asset) => asset.kind === "preview-video");
    const video = assets.find((asset) => asset.kind === "wallpaper") ?? previewVideo;
    const image = assets.find((asset) => asset.kind === "image")
      ?? assets.find((asset) => asset.kind === "preview-image");
    const coverSource = sources.find((source) => source.assets.includes(image)) ?? sources[0];
    const themes = [...new Set(sources.map((source) => source.collection))];
    const collectionName = themes.map((theme) => catalog.collections[theme]).join(" · ");
    const title = captions.get(id) ?? id;
    const terms = normalize([title, collectionName, id, ...assets.map((asset) => asset.path)].join(" "));
    return {
      id, title, themes, collectionName, terms,
      cover: coverSource.cover,
      visual: coverSource.visual,
      media: { video, image },
      previewVideo,
    };
  });
}

export function assetUrl(origin, asset) {
  return new URL(asset.path.split("/").map(encodeURIComponent).join("/"), origin).href;
}
