import { LIMIT } from "../shared/schema.mjs";

export function mountStageQueue(hero, store, gallery, player, { select, change }) {
  const byId = (id) => document.getElementById(id);
  const drawer = byId("stage-queue");
  const film = byId("stage-filmstrip");
  const trigger = byId("stage-film");
  const back = byId("queue-back");
  const next = byId("queue-next");
  const importButton = byId("queue-import");
  const clear = byId("queue-clear");
  let open = false;
  let key;

  function navigation() {
    back.disabled = film.scrollLeft < 2;
    next.disabled = film.scrollLeft + film.clientWidth >= film.scrollWidth - 2;
  }

  function setOpen(value, restoreFocus = false) {
    if (open === value) return;
    open = value;
    drawer.inert = !value;
    drawer.setAttribute("aria-hidden", String(!value));
    hero.classList.toggle("has-queue", value);
    trigger.setAttribute("aria-expanded", String(value));
    if (value) {
      refresh();
      film.scrollLeft = 0;
      navigation();
    } else if (restoreFocus) trigger.focus({ preventScroll: true });
    change();
  }

  function edit(id, direction) {
    const ids = [...player.config.customQueueIds];
    const index = ids.indexOf(id);
    const to = index + direction;
    if (index < 0 || to < 0 || to >= ids.length) return;
    if (direction) [ids[index], ids[to]] = [ids[to], ids[index]];
    else ids.splice(index, 1);
    store.setCarousel({ customQueueIds: ids });
  }

  function makeItem({ entry, role }, index, ids) {
    const item = document.createElement("div");
    item.className = "film-item";
    item.dataset.wallpaperId = entry.id;
    if (role === "当前") item.classList.add("is-current");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "film-play";
    button.title = (role ? role + " · " : "") + entry.title;
    button.setAttribute("aria-label", button.title);
    if (role === "当前") button.setAttribute("aria-current", "true");
    const cover = new Image();
    cover.alt = "";
    cover.loading = "lazy";
    cover.src = entry.cover;
    const name = document.createElement("span");
    name.textContent = entry.title;
    const buffered = document.createElement("span");
    buffered.className = "film-buffer";
    buffered.title = "已缓冲封面";
    buffered.setAttribute("aria-label", "已缓冲封面");
    buffered.hidden = true;
    button.append(cover, name, buffered);
    button.addEventListener("click", () => select(entry));
    item.append(button);
    if (index >= 0) {
      const controls = document.createElement("div");
      controls.className = "film-edit";
      for (const [label, title, direction] of [["←", "左移", -1], ["→", "右移", 1], ["×", "移除", 0]]) {
        const action = document.createElement("button");
        action.type = "button";
        action.textContent = label;
        action.title = title + " " + entry.title;
        action.setAttribute("aria-label", action.title);
        action.disabled = direction < 0 && index === 0 || direction > 0 && index === ids.length - 1;
        action.addEventListener("click", () => edit(entry.id, direction));
        controls.append(action);
      }
      item.append(controls);
    }
    return item;
  }

  function refreshBuffered() {
    for (const item of film.children) {
      item.querySelector(".film-buffer").hidden = item.dataset.wallpaperId !== player.renderer.bufferedId;
    }
  }

  function refresh() {
    if (!open) return;
    const { scheduler, current } = player;
    const poolSize = scheduler.pool?.length ?? 0;
    const items = [];
    const prior = scheduler.historyIndex(-1);
    if (prior >= 0) items.push({ entry: scheduler.allowed.get(scheduler.history[prior]), role: "上一张" });
    if (current) items.push({ entry: current, role: "当前" });
    const upcoming = poolSize ? scheduler.upcoming(current, Math.min(30, poolSize - Number(Boolean(current)))) : [];
    items.push(...upcoming.map((entry) => ({ entry, role: "" })));
    const custom = player.config.sourceType === "custom-queue";
    const ids = custom ? player.config.customQueueIds : [];
    importButton.hidden = clear.hidden = !custom;
    clear.disabled = !ids.length;
    byId("stage-queue-count").textContent = upcoming.length ? "接下来 " + upcoming.length + " 张" : poolSize ? "片单 " + poolSize + " 张" : "暂无壁纸";
    const signature = JSON.stringify([ids, items.map(({ entry, role }) => [entry.id, entry.title, role])]);
    if (signature !== key) {
      key = signature;
      film.replaceChildren(...items.map((item) => makeItem(item, ids.indexOf(item.entry.id), ids)));
    }
    refreshBuffered();
    navigation();
  }

  for (const [button, direction] of [[back, -1], [next, 1]]) {
    button.addEventListener("click", () => film.scrollBy({
      left: direction * film.clientWidth * .8, behavior: player.reduced ? "instant" : "smooth",
    }));
  }
  film.addEventListener("scroll", navigation, { passive: true });
  film.addEventListener("wheel", (event) => {
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY) || film.scrollWidth <= film.clientWidth) return;
    event.preventDefault();
    const multiplier = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? film.clientWidth : 1;
    film.scrollLeft += event.deltaY * multiplier;
  }, { passive: false });
  if (typeof ResizeObserver === "function") new ResizeObserver(navigation).observe(film);
  importButton.addEventListener("click", () => {
    const entries = gallery.results.slice(0, LIMIT.batch);
    store.setCarousel({ customQueueIds: entries.map(({ id }) => id),
      ...(entries.some(({ media }) => media.shader) && { mediaMode: "mixed-shader" }) });
    gallery.notice.show("已导入壁纸库筛选结果");
  });
  clear.addEventListener("click", () => store.setCarousel({ customQueueIds: [] }));

  return { get open() { return open; }, setOpen, refresh, refreshBuffered };
}
