import { assetUrl } from "../dist/js/shared/catalog.mjs";
import { validId } from "../dist/js/shared/schema.mjs";
import { resolvePrincipal } from "./auth.mjs";
import { handleAdminWrite } from "./handlers/admin-curation.mjs";
import { handleAuth } from "./handlers/auth-routes.mjs";
import { handleMe, readMeState } from "./handlers/me-sync.mjs";
import { curationPayload, publicOrder, readCuration, readScores, visibleCatalog } from "./handlers/public-state.mjs";
import { json, noCache, RequestError, requireInput, requireSameOrigin } from "./http.mjs";

const videoKinds = ["wallpaper", "preview-video"];
const imageKinds = ["image", "preview-image"];
const preferredDownloadKinds = new Map([
  ["video", videoKinds], ["original-video", videoKinds],
  ["image", imageKinds], ["original-image", imageKinds],
]);
const downloadTypes = new Map([
  ["mp4", "video/mp4"], ["webm", "video/webm"], ["png", "image/png"], ["webp", "image/webp"],
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"],
]);

async function downloadAttachment(request, db, searchParams) {
  const id = searchParams.get("id");
  requireInput(validId(id), "壁纸编号无效。");
  const principal = await resolvePrincipal(request, db);
  const curate = principal.capabilities.curateSite === true;
  const catalog = await visibleCatalog(db, curate, { requireUnblocked: true });
  const assets = catalog.entries.filter((entry) => entry.id === id).flatMap((entry) => entry.assets);
  const kind = searchParams.get("kind");
  const preferred = preferredDownloadKinds.get(kind) ?? [kind];
  const asset = [...preferred, ...videoKinds, ...imageKinds]
    .map((kind) => assets.find((asset) => asset.kind === kind)).find(Boolean) ?? assets[0];
  if (!asset) return json({ error: "壁纸文件不存在。" }, 404);

  const upstreamUrl = new URL(assetUrl(catalog.mediaOrigin, asset));
  const upstreamError = () => json({ error: "壁纸文件暂时不可用。" }, 502);
  if (upstreamUrl.origin !== new URL(catalog.mediaOrigin).origin) return upstreamError();
  let upstream;
  try {
    upstream = await fetch(upstreamUrl, { redirect: "manual" });
  } catch {
    return upstreamError();
  }
  if (!upstream.ok || !upstream.body) {
    void upstream.body?.cancel().catch(() => {});
    return upstream.status === 404 ? json({ error: "壁纸文件不存在。" }, 404) : upstreamError();
  }

  let filename = asset.path.split("/").at(-1);
  try { filename = decodeURIComponent(filename); } catch { /* Keep the basename if it has invalid escapes. */ }
  filename = filename.replace(/[\x00-\x1f\x7f-\x9f"\\/]/g, "_").trim() || id;
  const asciiName = filename.replace(/[^\x20-\x7e]/g, "_");
  const encodedName = encodeURIComponent(filename)
    .replace(/['()*]/g, (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase());
  const extension = filename.split(".").at(-1).toLowerCase();
  const headers = new Headers({
    ...noCache,
    "Cache-Control": curate ? noCache["Cache-Control"] : "public, max-age=86400",
    "Vary": "Cookie",
    "Content-Type": upstream.headers.get("Content-Type") || downloadTypes.get(extension) || "application/octet-stream",
    "Content-Disposition": 'attachment; filename="' + asciiName + '"; filename*=UTF-8\'\'' + encodedName,
  });
  const contentLength = upstream.headers.get("Content-Length");
  if (contentLength !== null) headers.set("Content-Length", contentLength);
  return new Response(upstream.body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const { pathname, searchParams } = new URL(request.url);
    const { method } = request;
    const db = env.WALLPAPER_DB;
    try {
      if (pathname === "/api/download" && method === "GET") {
        return await downloadAttachment(request, db, searchParams);
      }
      if (((pathname === "/catalog.js" || pathname === "/api/catalog") && method === "GET") || (pathname === "/catalog.js" && method === "HEAD")) {
        const principal = await resolvePrincipal(request, db);
        const curate = principal.capabilities.curateSite === true;
        const catalog = await visibleCatalog(db, curate);
        if (pathname === "/api/catalog") return json(catalog);
        const script = "window.WALLPAPER_CATALOG = " + JSON.stringify(catalog) + ";" +
          (curate ? "window.WALLPAPER_CATALOG_CURATED = true;" : "");
        return new Response(method === "HEAD" ? null : script,
          { headers: { ...noCache, "Content-Type": "text/javascript; charset=utf-8" } });
      }
      if (pathname === "/api/gallery-order" && method === "GET") return json({ order: await publicOrder(db) });
      if (pathname === "/api/gallery-state" && method === "GET") {
        return json(curationPayload(await readCuration(db, { includeOwnerFavorites: true }), false));
      }
      if (pathname.startsWith("/api/auth/") || (method === "POST" && ["/api/admin/login", "/api/admin/logout"].includes(pathname))) {
        return await handleAuth(request, db, pathname);
      }
      if (pathname.startsWith("/api/me/")) return await handleMe(request, db, pathname, await resolvePrincipal(request, db));
      if (pathname.startsWith("/api/admin/")) {
        if (method !== "GET") requireSameOrigin(request);
        const principal = await resolvePrincipal(request, db);
        if (principal.capabilities.curateSite !== true) {
          if (method === "GET" && pathname === "/api/admin/ratings") return json({ admin: false });
          return principal.authenticated ? json({ admin: false, error: "当前账号没有全站策展权限。" }, 403)
            : json({ admin: false, error: "管理员登录已失效。" }, 401);
        }
        if (method === "GET" && pathname === "/api/admin/ratings") return json({ admin: true, ratings: await readScores(db) });
        if (method === "GET" && pathname === "/api/admin/state") {
          const [state, catalog, me] = await Promise.all([
            readCuration(db), visibleCatalog(db, true),
            principal.capabilities.cloudSyncPersonal ? readMeState(db, principal.userId) : null,
          ]);
          return json({ ...curationPayload(state, true), principal, catalog, me });
        }
        if (method !== "GET") {
          if (pathname === "/api/admin/policy") requireInput(principal.capabilities.managePolicy === true, "当前账号没有公开策略管理权限。", 403);
          return await handleAdminWrite(request, db, pathname, { canManagePolicy: principal.capabilities.managePolicy === true });
        }
      }
      if (pathname.startsWith("/api/")) return json({ error: "接口不存在。" }, 404);
      return env.ASSETS.fetch(request);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      return json({ error: "壁纸服务暂时不可用。" }, 503);
    }
  },
};
