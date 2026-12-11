import { cleanId, huePresets, mediaTypes, themes } from "./shared/schema.mjs";

export const collectionTabs = ["favorites", "lists", "hidden"];
export const studioTabs = ["overview", "triage", "batch", "carousel", "shaders", "policy"];
const oneOf = (...values) => (value) => values.includes(value) ? value : "";
const pageNumber = (value) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? value : "";
const fields = {
  stage: { id: cleanId, list: cleanId, cinema: oneOf("1") },
  library: {
    stars: oneOf("0", "1", "2", "3", "4", "5", "gte3", "gte4"),
    theme: oneOf(...themes), media: oneOf(...mediaTypes, "all"), sort: oneOf("rating", "featured", "desc", "asc", "hue"),
    list: cleanId, hue: oneOf(...huePresets),
    q: (value) => value.slice(0, 200), pagination: oneOf("matrix", "load-more"), rows: oneOf("4", "6", "8", "10"),
    hover: oneOf("0", "1"), page: pageNumber,
  },
  collections: { tab: oneOf(...collectionTabs) },
  studio: { tab: oneOf(...studioTabs) },
};

function cleanQuery(view, query) {
  const clean = {};
  for (const [key, validate] of Object.entries(fields[view])) {
    const value = query[key];
    if (value === undefined || value === null) continue;
    const valid = validate(String(value));
    if (valid) clean[key] = valid;
  }
  return clean;
}

export function parseRoute(input = "") {
  const value = String(input ?? "");
  const hasHash = value.includes("#");
  const fragment = hasHash ? value.slice(value.indexOf("#") + 1) : value.replace(/^https?:\/\/[^/?]+/i, "");
  const separator = fragment.indexOf("?");
  const path = separator === -1 ? fragment : fragment.slice(0, separator);
  const slug = path.replace(/^\//, "").replace(/\/$/, "");
  const view = Object.hasOwn(fields, slug) ? slug : slug === "top" ? "stage" : "library";
  const known = !slug || slug === "top" || slug === "wallpapers" || slug === view;
  const search = known && separator !== -1 ? fragment.slice(separator + 1) : "";
  const query = Object.fromEntries(new URLSearchParams(search));
  if (!hasHash && !slug && query.cinema === "1") return { view: "stage", query: cleanQuery("stage", query) };
  return { view, query: cleanQuery(view, query) };
}

export function buildRoute(view, query = {}) {
  if (!Object.hasOwn(fields, view)) view = "library";
  const search = new URLSearchParams(cleanQuery(view, query)).toString();
  return "#/" + view + (search ? "?" + search : "");
}

export function guardRoute(route, principal) {
  if (route.view === "studio" && principal?.capabilities?.curateSite !== true) {
    return { route: { view: "library", query: {} }, denied: true };
  }
  return { route, denied: false };
}

export function createRouter({ browser = window, getPrincipal, onRoute, onDenied }) {
  let currentHash;
  let currentRoute;

  function sync() {
    const hash = browser.location.hash;
    const requested = parseRoute(hash || "/" + (browser.location.search ?? ""));
    const principal = getPrincipal();
    if (requested.view === "studio" && principal === undefined) {
      if (currentHash !== null) {
        currentHash = null;
        currentRoute = null;
        onRoute(null);
      }
      return;
    }
    const { route, denied } = guardRoute(requested, principal);
    const canonical = buildRoute(route.view, route.query);
    if (hash !== canonical) browser.history.replaceState(null, "", canonical);
    if (canonical !== currentHash) {
      currentHash = canonical;
      currentRoute = route;
      onRoute(route);
    }
    if (denied) onDenied?.();
  }

  function navigate(view, query, { replace = false } = {}) {
    const hash = buildRoute(view, query);
    if (hash !== browser.location.hash) {
      if (replace) browser.history.replaceState(null, "", hash);
      else browser.history.pushState(null, "", hash);
    }
    sync();
  }

  return {
    get route() { return currentRoute; },
    start() {
      browser.addEventListener("hashchange", sync);
      browser.addEventListener("popstate", sync);
      sync();
    },
    sync,
    navigate,
    updateQuery(patch, options) {
      if (currentRoute) navigate(currentRoute.view, { ...currentRoute.query, ...patch }, options);
    },
  };
}
