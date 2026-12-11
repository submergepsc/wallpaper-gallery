import { resolvePrincipal } from "./auth.mjs";
import { handleAdminWrite } from "./handlers/admin-curation.mjs";
import { handleAuth } from "./handlers/auth-routes.mjs";
import { handleMe, readMeState } from "./handlers/me-sync.mjs";
import { curationPayload, publicOrder, readCuration, readScores, visibleCatalog } from "./handlers/public-state.mjs";
import { json, noCache, RequestError, requireInput, requireSameOrigin } from "./http.mjs";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const { method } = request;
    const db = env.WALLPAPER_DB;
    try {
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
