import { apiRequest } from "./api.mjs";

const guest = Object.freeze({
  authenticated: false, userId: null, role: "guest", provider: "none", displayName: null, sessionExpiresAt: null,
  capabilities: Object.freeze({ cloudSyncPersonal: false, curateSite: false, managePolicy: false }),
});

export class AuthClient {
  #request;
  #principal = guest;
  #providers = [];
  #revision = 0;

  constructor(request = apiRequest) { this.#request = request; }

  get principal() { return this.#principal; }
  get providers() { return this.#providers; }
  get canSyncCloud() { return this.#principal.capabilities.cloudSyncPersonal === true; }
  get canCurateSite() { return this.#principal.capabilities.curateSite === true; }
  get canManagePolicy() { return this.#principal.capabilities.managePolicy === true; }

  async refresh() {
    const revision = ++this.#revision;
    const session = await this.#request("/api/auth/session");
    if (revision === this.#revision) {
      this.#principal = session?.principal?.capabilities ? session.principal : guest;
      this.#providers = Array.isArray(session?.providers) ? session.providers : [];
    }
    return this.#principal;
  }

  reset() {
    this.#revision++;
    this.#principal = guest;
  }

  async logout() {
    await this.#request("/api/auth/logout", "POST", {});
    this.reset();
  }
}
