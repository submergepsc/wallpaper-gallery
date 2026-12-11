export const adminCookieName = "__Host-wallpaper-admin";
export const adminTokenPattern = /^[a-f0-9]{64}$/;

const guestPrincipal = Object.freeze({
  authenticated: false, userId: null, role: "guest", provider: "none", displayName: null, sessionExpiresAt: null,
  capabilities: Object.freeze({ cloudSyncPersonal: false, curateSite: false, managePolicy: false }),
});

export async function digestToken(token) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function adminSessionDigest(request) {
  const prefix = adminCookieName + "=";
  const header = request.headers.get("Cookie") ?? "";
  const session = header.split(";").map((item) => item.trim())
    .find((item) => item.startsWith(prefix))?.slice(prefix.length);
  return adminTokenPattern.test(session) ? digestToken(session) : null;
}

const authProviderRegistry = [
  // A future __Host-wallpaper-session resolver takes precedence over the ticket session.
  {
    id: "wrangler-ticket",
    async resolve(request, db) {
      const hash = await adminSessionDigest(request);
      if (!hash) return null;
      const session = await db.prepare("SELECT expires_at FROM wallpaper_admin_auth " +
        "WHERE digest = ? AND purpose = 'session' AND expires_at > unixepoch()").bind(hash).first();
      return session && {
        authenticated: true, userId: "owner", role: "owner", provider: "wrangler-ticket", displayName: "站长",
        sessionExpiresAt: session.expires_at, capabilities: { cloudSyncPersonal: true, curateSite: true, managePolicy: true },
      };
    },
    async revoke(request, db) {
      const hash = await adminSessionDigest(request);
      if (hash) await db.prepare("DELETE FROM wallpaper_admin_auth WHERE digest = ? AND purpose = 'session'").bind(hash).run();
    },
  },
];

// Describes interactive sign-in methods. The existing Wrangler ticket is issued locally.
export const providers = Object.freeze([]);

export async function resolvePrincipal(request, db) {
  for (const provider of authProviderRegistry) {
    const principal = await provider.resolve(request, db);
    if (principal) return principal;
  }
  return guestPrincipal;
}

export async function revokeSession(request, db, principal) {
  const provider = authProviderRegistry.find(({ id }) => id === principal.provider);
  await provider?.revoke(request, db);
}
