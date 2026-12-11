import { originalAsset } from "../gallery/curation-controls.mjs";

export function downloadFile(url, filename) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  downloadFile(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function resolveDownloadTarget(store, entry, modeOrKind) {
  if (!entry?.media) return null;
  const asset = originalAsset(entry, modeOrKind);
  if (!asset) {
    const source = entry.media.shader?.fragmentSource;
    return typeof source === "string" && source.trim() ? { source, filename: entry.id + ".glsl" } : null;
  }

  let url;
  try {
    url = new URL(store.assetUrl(asset));
  } catch {
    return null;
  }
  let filename = url.pathname.split("/").at(-1);
  try { filename = decodeURIComponent(filename); } catch { /* Keep the basename if it has invalid escapes. */ }
  const target = { url, filename: filename.replace(/[\\/]/g, "_") || entry.id };
  if (typeof store.downloadUrl === "function" && typeof location !== "undefined" && url.origin !== location.origin) {
    target.proxyUrl = store.downloadUrl(entry, asset);
  }
  return target;
}

export async function downloadWallpaper(store, entry, { mode, kind, trigger, notice } = {}) {
  if (trigger?.disabled) return false;
  const target = resolveDownloadTarget(store, entry, mode ?? kind);
  if (!target) return false;

  const { url, filename, source, proxyUrl } = target;
  const needsFetch = url && url.origin !== location.origin && !proxyUrl;
  if (needsFetch && trigger) {
    trigger.disabled = true;
    trigger.setAttribute("aria-busy", "true");
  }
  try {
    if (needsFetch) {
      const response = await fetch(url, { credentials: "omit" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      downloadBlob(await response.blob(), filename);
    } else if (url) {
      downloadFile(proxyUrl ?? url.href, filename);
    } else {
      downloadBlob(new Blob([source], { type: "text/plain;charset=utf-8" }), filename);
    }
    return true;
  } catch {
    notice?.show(url
      ? "下载暂时不可用，请在壁纸详情中打开文件后使用浏览器保存。"
      : "下载暂时不可用，请稍后重试。");
    return false;
  } finally {
    if (needsFetch && trigger) {
      trigger.disabled = false;
      trigger.removeAttribute("aria-busy");
    }
  }
}
