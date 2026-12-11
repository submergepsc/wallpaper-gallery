import { button, populateOptions } from "../carousel/settings-fields.mjs";
import { previewSmartCollection } from "../shared/collections.mjs";
import { cleanIds, cleanRules, cleanTags, LIMIT } from "../shared/schema.mjs";

const byId = (id) => document.getElementById(id);
export const textTags = (value) => cleanTags(value.split(/[,，\s]+/u));

export function makeCurationNotice() {
  const toast = byId("curation-toast");
  const host = toast.parentElement;
  const message = byId("curation-message");
  const undoButton = byId("curation-undo");
  let timer;
  let undo;

  function place() {
    const modal = [...document.querySelectorAll("dialog[open]")].at(-1);
    const parent = modal ?? host;
    if (toast.parentElement !== parent) parent.append(toast);
  }

  async function attempt(action, success) {
    try {
      await action();
      if (success) show(success);
      return true;
    } catch (error) {
      show(error.message || "操作失败，请重试。");
      return false;
    }
  }

  function show(value, reverse) {
    clearTimeout(timer);
    place();
    message.textContent = value;
    toast.hidden = !value;
    undo = reverse;
    undoButton.hidden = !undo;
    if (value) timer = setTimeout(() => show(""), undo ? 5000 : 3200);
  }

  document.addEventListener("close", place, true);
  undoButton.addEventListener("click", () => {
    const action = undo;
    show("");
    if (action) void attempt(action, "已撤销");
  });
  return { show, attempt };
}

export function originalAsset(entry, mode) {
  if (mode === "image" || mode?.endsWith("-image")) return entry.media.image ?? entry.media.video;
  if (mode === "shader") return null;
  return entry.media.video ?? entry.media.image;
}

export function paintFavorite(button, entry, favorited, text = false) {
  const action = favorited ? "取消收藏" : "收藏";
  button.setAttribute("aria-pressed", String(favorited));
  button.setAttribute("aria-label", action + " " + entry.title);
  button.title = action;
  if (text) button.textContent = action;
}

export function makeRatingActions(onRate) {
  const actions = byId("rating-actions").content.firstElementChild.cloneNode(true);
  actions.addEventListener("click", (event) => {
    const trigger = event.target.closest(".rating-star, .rating-clear");
    if (trigger && trigger.getAttribute("aria-disabled") !== "true") {
      onRate(trigger.dataset.score ? Number(trigger.dataset.score) : null);
    }
  });
  return actions;
}

export function paintRating(actions, score, busy) {
  for (const star of actions.querySelectorAll(".rating-star")) {
    const value = Number(star.dataset.score);
    star.setAttribute("aria-pressed", String(score === value));
    star.setAttribute("aria-disabled", String(busy));
    star.classList.toggle("is-lit", score >= value);
  }
  const clear = actions.querySelector(".rating-clear");
  clear.setAttribute("aria-disabled", String(busy));
  clear.disabled = !score && !busy;
}

export function canRate(store, id) {
  return store.isAdmin && !store.isLocalWallpaper(id);
}

export function writableManualCollections(store, ids = []) {
  const localOnly = ids.some((id) => store.isLocalWallpaper(id));
  return store.collections.filter((list) => list.scope === "local" || store.isAdmin && list.scope === "site" && !localOnly);
}

function listOptions(lists, placeholder) {
  return [["", placeholder], ...lists.map((list) => [list.id,
    (list.scope === "local" ? "本机 · " : list.isPublic === false ? "私有 · " : "官方 · ") + list.name])];
}

export function mountCollectionEditor(store, notice) {
  const dialog = byId("list-dialog");
  const form = byId("list-form");
  const fields = form.elements;
  const remove = byId("list-delete");
  const status = byId("list-status");
  const memberPanel = byId("list-manual-members");
  const picker = byId("collection-picker");
  const pickerForm = byId("collection-picker-form");
  const pickerList = byId("collection-picker-list");
  const pickerStatus = byId("collection-picker-status");
  let editing;
  let members;
  let scope;
  let opener;
  let pickedIds;
  let pickerOpener;
  let dragged;

  const showStatus = (output, message = "") => {
    output.textContent = message;
    output.hidden = !message;
  };

  function rulesFromForm() {
    return cleanRules({
      themes: Array.from(fields.themes.selectedOptions, (item) => item.value),
      mediaTypes: Array.from(fields.mediaTypes.selectedOptions, (item) => item.value),
      query: fields.query.value, tags: textTags(fields.tags.value), onlyFavorites: fields.onlyFavorites.checked,
      minRating: store.isAdmin ? Number(fields.minRating.value) : 0, huePreset: fields.huePreset.value,
    });
  }

  function paintPreview() {
    if (!dialog.open || fields.type.value !== "smart") return;
    const { count, covers } = previewSmartCollection(store.liveEntries, rulesFromForm(),
      { favorites: store.favoriteIds, ratings: store.ratings });
    byId("list-preview-count").textContent = "命中 " + count + " 张壁纸";
    byId("list-preview-covers").replaceChildren(...covers.map((url) => {
      const cover = new Image();
      cover.alt = "";
      cover.decoding = "async";
      cover.src = url;
      return cover;
    }));
  }

  function moveMember(from, to, action) {
    if (from === to || from < 0 || to < 0 || to >= members.length) return;
    const [id] = members.splice(from, 1);
    members.splice(to, 0, id);
    paintMembers();
    if (action) {
      const row = memberPanel.querySelector('[data-member="' + CSS.escape(id) + '"]');
      (row.querySelector('[data-action="' + action + '"]:not(:disabled)') ?? row.querySelector("button")).focus();
    }
  }

  function paintMembers() {
    const count = document.createElement("p");
    count.textContent = members.length ? "合集成员 · 共 " + members.length + " 张" : "暂无成员。可从壁纸库或详情加入壁纸。";
    const rows = document.createElement("ol");
    for (const [index, id] of members.entries()) {
      const wallpaper = store.byId.get(id);
      const row = document.createElement("li");
      row.dataset.member = id;
      row.draggable = members.length > 1;
      const thumb = new Image();
      thumb.alt = "";
      thumb.loading = "lazy";
      thumb.draggable = false;
      if (wallpaper?.cover) thumb.src = wallpaper.cover;
      else thumb.hidden = true;
      const caption = document.createElement("span");
      caption.textContent = wallpaper?.title ?? id;
      const up = button("上移", () => moveMember(index, index - 1, "up"));
      const down = button("下移", () => moveMember(index, index + 1, "down"));
      const drop = button("移除", () => {
        members.splice(index, 1);
        paintMembers();
        const next = memberPanel.querySelectorAll("li")[Math.min(index, members.length - 1)];
        (next?.querySelector('[data-action="remove"]') ?? fields.name).focus();
      });
      up.dataset.action = "up";
      down.dataset.action = "down";
      drop.dataset.action = "remove";
      up.disabled = index === 0;
      down.disabled = index === members.length - 1;
      row.addEventListener("dragstart", (event) => {
        dragged = id;
        event.dataTransfer.setData("text/plain", id);
        event.dataTransfer.effectAllowed = "move";
      });
      row.addEventListener("dragend", () => { dragged = null; });
      row.addEventListener("dragover", (event) => { if (dragged) event.preventDefault(); });
      row.addEventListener("drop", (event) => {
        if (!dragged) return;
        event.preventDefault();
        moveMember(members.indexOf(dragged), index);
        dragged = null;
      });
      row.append(thumb, caption, up, down, drop);
      rows.append(row);
    }
    memberPanel.replaceChildren(count, ...(members.length ? [rows] : []));
  }

  function paintFields() {
    for (const panel of form.querySelectorAll("[data-fields]")) panel.hidden = panel.dataset.fields !== fields.type.value;
    byId("list-rating-label").hidden = !store.isAdmin || fields.type.value !== "smart";
    byId("list-public-label").hidden = scope !== "site";
    const privateRules = fields.type.value === "smart" && (fields.onlyFavorites.checked || store.isAdmin && Number(fields.minRating.value));
    fields.public.disabled = Boolean(privateRules);
    paintPreview();
  }

  function create({ trigger, list, ids = [], destination, name = "", copy = false, privateList = false, smart = false } = {}) {
    if (dialog.open) return;
    opener = trigger;
    editing = copy ? null : list;
    members = cleanIds(copy ? ids : list?.wallpaperIds ?? ids);
    scope = destination ?? editing?.scope ?? (store.isAdmin && !members.some((id) => store.isLocalWallpaper(id)) ? "site" : "local");
    form.reset();
    showStatus(status);
    byId("list-title").textContent = editing ? "编辑合集" : copy ? "复制为本机合集" : "新建合集";
    remove.hidden = !editing;
    fields.type.value = (editing ? editing.smart : smart) ? "smart" : "manual";
    fields.type.disabled = Boolean(editing || members.length || copy);
    fields.name.value = (editing?.name ?? (copy ? list.name + "（副本）" : name)).slice(0, 80);
    fields.description.value = list?.description ?? "";
    fields.public.checked = !privateList && list?.isPublic !== false;
    const rules = cleanRules(editing?.rules);
    fields.query.value = rules.query;
    fields.tags.value = rules.tags.join("，");
    fields.onlyFavorites.checked = rules.onlyFavorites;
    fields.minRating.value = String(rules.minRating);
    fields.huePreset.value = rules.huePreset;
    for (const key of ["themes", "mediaTypes"]) {
      for (const item of fields[key].options) item.selected = rules[key].includes(item.value);
    }
    paintMembers();
    dialog.showModal();
    paintFields();
    fields.name.focus();
  }

  function openPicker(trigger, ids) {
    if (picker.open) return;
    pickerOpener = trigger;
    pickedIds = [...ids];
    populateOptions(pickerList, listOptions(writableManualCollections(store, ids), "选择合集"), "");
    pickerList.required = true;
    pickerForm.querySelector('[type="submit"]').disabled = pickerList.options.length === 1;
    showStatus(pickerStatus, pickerList.options.length === 1 ? "可先新建手动合集。" : "");
    picker.showModal();
    pickerList.focus();
  }

  form.addEventListener("input", paintFields);
  form.addEventListener("change", paintFields);
  byId("list-close").addEventListener("click", () => dialog.close());
  byId("close-collection-picker").addEventListener("click", () => picker.close());
  dialog.addEventListener("close", () => { if (!dialog.open && opener?.isConnected) opener.focus({ preventScroll: true }); });
  picker.addEventListener("close", () => {
    if (!dialog.open && !picker.open && pickerOpener?.isConnected) pickerOpener.focus({ preventScroll: true });
  });
  store.subscribe((event) => { if (["gallery", "auth", "sync", "preferences"].includes(event)) paintPreview(); });

  byId("collection-picker-new").addEventListener("click", () => {
    picker.close();
    create({ trigger: pickerOpener, ids: pickedIds });
  });
  pickerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const list = writableManualCollections(store, pickedIds).find(({ id }) => id === pickerList.value);
    if (!list) return;
    event.submitter.disabled = true;
    try {
      await store.editCollectionItems(list, pickedIds, "add");
      picker.close();
      notice.show("已加入「" + list.name + "」");
    } catch (error) {
      showStatus(pickerStatus, error.message || "加入合集失败。");
    } finally {
      event.submitter.disabled = false;
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = event.submitter;
    submit.disabled = true;
    const smart = fields.type.value === "smart";
    const list = {
      ...(editing && { id: editing.id }), name: fields.name.value, isPublic: fields.public.checked && !fields.public.disabled,
      ...(smart ? { rules: rulesFromForm() } : { description: fields.description.value, wallpaperIds: members }),
    };
    try {
      const saved = await store.saveCollection(list, { smart, scope });
      dialog.close();
      notice.show("已保存「" + saved.name + "」");
    } catch (error) {
      showStatus(status, error.message || "合集保存失败。");
    } finally {
      submit.disabled = false;
    }
  });

  remove.addEventListener("click", async () => {
    if (!editing) return;
    remove.disabled = true;
    try {
      await store.deleteCollection(editing);
      dialog.close();
      notice.show("已删除合集");
    } catch (error) {
      showStatus(status, error.message || "合集删除失败。");
    } finally {
      remove.disabled = false;
    }
  });

  return { create, openPicker };
}

export function mountBatchControls(store, view, editor, notice) {
  const addTo = byId("batch-list");
  const removeFrom = byId("batch-remove");
  const count = byId("selected-count");
  const bar = byId("batch-bar");
  const tags = byId("batch-tags");
  const score = byId("batch-score");
  const block = byId("batch-blacklist");
  const selectAll = byId("select-filtered");
  const selected = () => [...view.selected];
  const writeLists = () => writableManualCollections(store, selected());

  byId("select-page").addEventListener("click", () => view.selectEntries(view.pageEntries));
  selectAll.addEventListener("click", () => view.selectEntries(view.results));
  byId("clear-selection").addEventListener("click", view.clearSelection);
  byId("batch-new").addEventListener("click", (event) => editor.create({ trigger: event.currentTarget, ids: selected() }));
  for (const [select, change] of [[addTo, "add"], [removeFrom, "remove"]]) {
    select.addEventListener("change", () => {
      const ids = selected();
      const lists = change === "add" ? writeLists() : writableManualCollections(store);
      const list = lists.find(({ id }) => id === select.value);
      select.value = "";
      if (list) void notice.attempt(() => store.editCollectionItems(list,
        change === "add" ? ids : ids.filter((id) => list.wallpaperIds.includes(id)), change),
      (change === "add" ? "已加入「" : "已移出「") + list.name + "」");
    });
  }
  for (const action of ["add", "remove"]) {
    byId("batch-tag-" + action).addEventListener("click", () => {
      const terms = textTags(tags.value);
      if (!terms.length) { tags.focus(); return; }
      void notice.attempt(async () => { await store.setTags(selected(), terms, action); tags.value = ""; },
        action === "add" ? "已批量添加标签" : "已批量移除标签");
    });
  }
  score.addEventListener("change", () => {
    if (!score.value) return;
    const value = Number(score.value) || null;
    score.value = "";
    void notice.attempt(() => view.rate(selected().filter((id) => canRate(store, id)), value));
  });
  byId("batch-queue").addEventListener("click", () => view.queueEntries(selected()));
  block.addEventListener("click", () => view.blockEntries(selected().filter((id) => store.blockScope(id) === "site"), "site"));

  return function renderBatch() {
    const ids = selected();
    bar.hidden = !view.curating || !ids.length;
    if (bar.hidden) return;
    count.value = "已选 " + ids.length + " 张";
    const included = new Set(ids);
    const marks = writableManualCollections(store).filter((list) => list.wallpaperIds.some((id) => included.has(id)));
    populateOptions(addTo, listOptions(writeLists(), "加入合集"), "");
    populateOptions(removeFrom, listOptions(marks, "移出合集"), "");
    addTo.disabled = addTo.options.length === 1;
    removeFrom.disabled = removeFrom.options.length === 1;
    score.disabled = !ids.some((id) => canRate(store, id) && !view.ratingPending(id));
    block.disabled = !ids.some((id) => store.blockScope(id) === "site");
    selectAll.disabled = view.results.length > LIMIT.batch;
    selectAll.title = selectAll.disabled ? "全选结果最多支持 500 张" : "";
  };
}
