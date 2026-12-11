import { defaultCarousel } from "./schema.mjs";

export const isVideoCandidate = (kind) => kind.endsWith("-video");

export function savesData(connection) {
  return Boolean(connection?.saveData || ["2g", "slow-2g"].includes(connection?.effectiveType));
}

export function mediaPlan(entry, options = {}) {
  if (!entry) return [];
  const { quality = defaultCarousel.mediaQuality, mediaMode = defaultCarousel.mediaMode, fullscreen,
    connection, assetUrl = (asset) => asset.path } = options;
  const cover = entry.cover ? [{ kind: "cover", url: entry.cover }] : [];
  if (entry.media.shader) {
    return [{ kind: "shader", shader: entry.media.shader }, ...cover];
  }
  const pick = [];
  const addAsset = (asset, kind) => {
    if (!asset || pick.some((item) => item.path === asset.path)) return;
    pick.push({ kind, path: asset.path, url: assetUrl(asset) });
  };
  const staticOnly = options.lite || quality === "lite" || savesData(connection);
  const wantsVideo = mediaMode !== "image-only" && !staticOnly;
  if (wantsVideo) {
    const original = entry.media.video?.kind === "wallpaper" ? entry.media.video : null;
    if (quality === "hd" || fullscreen) addAsset(original, "original-video");
    addAsset(entry.previewVideo ?? (original ? null : entry.media.video), "preview-video");
  }
  if (entry.media.image?.kind !== "preview-image") addAsset(entry.media.image, "original-image");
  return [...pick, ...cover];
}
