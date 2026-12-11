import { adminCookieName, adminTokenPattern, digestToken, providers, resolvePrincipal, revokeSession } from "../auth.mjs";
import { json, noCache, readBody, readJson, requireInput, requireSameOrigin } from "../http.mjs";

const sessionSeconds = 7 * 24 * 60 * 60;
const cookie = (value, seconds) => adminCookieName + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + seconds;

async function login(request, db) {
  const origin = request.headers.get("Origin") ?? "";
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) {
    return json({ error: "请从本机管理员入口登录。" }, 403);
  }
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded") || Number(request.headers.get("Content-Length")) > 512) {
    return json({ error: "登录请求格式有误。" }, 400);
  }
  const ticket = new URLSearchParams(await readBody(request, 512)).get("ticket") ?? "";
  if (!adminTokenPattern.test(ticket)) return json({ error: "登录请求格式有误。" }, 400);
  const session = Array.from(crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const [ticketHash, sessionHash] = await Promise.all([digestToken(ticket), digestToken(session)]);
  const [insert] = await db.batch([
    db.prepare(
      "INSERT INTO wallpaper_admin_auth (digest, purpose, expires_at) " +
      "SELECT ?, 'session', unixepoch() + ? FROM wallpaper_admin_auth " +
      "WHERE digest = ? AND purpose = 'ticket' AND expires_at > unixepoch()"
    ).bind(sessionHash, sessionSeconds, ticketHash),
    db.prepare(
      "DELETE FROM wallpaper_admin_auth WHERE (digest = ? AND purpose = 'ticket') OR expires_at <= unixepoch()"
    ).bind(ticketHash),
  ]);
  if (insert.meta.changes !== 1) return json({ error: "登录已过期，请重新打开管理员入口。" }, 401);
  return new Response(null, {
    status: 303,
    headers: { ...noCache, "Location": "/#/library", "Set-Cookie": cookie(session, sessionSeconds) },
  });
}

export async function handleAuth(request, db, path) {
  if (request.method === "GET" && path === "/api/auth/session") {
    return json({ principal: await resolvePrincipal(request, db), providers });
  }
  requireInput(request.method === "POST", "接口不存在。", 404);
  if (path === "/api/admin/login") return login(request, db);
  const legacy = path === "/api/admin/logout";
  requireInput(legacy || path === "/api/auth/logout", "接口不存在。", 404);
  requireSameOrigin(request);
  const principal = await resolvePrincipal(request, db);
  if (!principal.authenticated || (legacy && principal.capabilities.curateSite !== true)) {
    return legacy ? json({ admin: false, error: "管理员登录已失效。" }, 401) : json({ error: "登录已失效。" }, 401);
  }
  if (!legacy) await readJson(request, 4 * 1024);
  await revokeSession(request, db, principal);
  return new Response(null, { status: 204, headers: { ...noCache, "Set-Cookie": cookie("", 0) } });
}
