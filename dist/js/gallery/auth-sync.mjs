const labels = { favorites: "收藏", hidden: "本机隐藏", collections: "合集", smartCollections: "智能合集", presets: "预设", shaders: "着色器" };
const dismissedKey = "wallpaper-archive:local-merge-dismissed";

export function mountAuthSync(store, notice) {
  const byId = (id) => document.getElementById(id);
  const banner = byId("local-sync-banner");
  const dialog = byId("local-sync-dialog");
  const form = byId("local-sync-form");
  const options = byId("local-sync-options");
  const hiddenOptions = byId("local-sync-hidden-options");
  const hiddenDestination = byId("local-sync-hidden");
  const status = byId("local-sync-status");
  const submit = form.querySelector("[type=submit]");
  const cancel = byId("local-sync-cancel");
  let dismissed = false;
  let saving = false;
  try { dismissed = sessionStorage.getItem(dismissedKey) === "1"; } catch {}

  function pending() {
    if (!store.auth.canSyncCloud) return [];
    return Object.entries(store.pendingLocalMergeSummary()).filter(([key, count]) =>
      count && (store.auth.canCurateSite || key === "favorites" || key === "hidden"));
  }

  function refresh() {
    const summary = pending();
    banner.hidden = !summary.length || dismissed;
    byId("local-sync-summary").textContent = summary.length ? "检测到未同步的本机数据（" + summary.map(([key, count]) =>
      labels[key] + " " + count + " 项").join("、") + "）。" : "";
    if (!store.auth.canSyncCloud && dialog.open) dialog.close();
  }

  function selected() { return Array.from(options.querySelectorAll("input:checked"), ({ value }) => value); }

  function refreshOptions() {
    const categories = selected();
    hiddenOptions.hidden = !store.auth.canCurateSite || !categories.includes("hidden");
    submit.disabled = saving || !categories.length;
  }

  function review() {
    const summary = pending();
    if (!summary.length || dialog.open) return;
    options.replaceChildren(...summary.map(([key, count]) => {
      const label = document.createElement("label");
      label.className = "editor-check";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = key;
      input.checked = true;
      label.append(input, labels[key] + "（" + count + "）");
      return label;
    }));
    status.hidden = true;
    hiddenDestination.value = "personal";
    refreshOptions();
    dialog.showModal();
  }

  byId("local-sync-review").addEventListener("click", review);
  byId("local-sync-dismiss").addEventListener("click", () => {
    dismissed = true;
    try { sessionStorage.setItem(dismissedKey, "1"); } catch {}
    refresh();
  });
  options.addEventListener("change", refreshOptions);
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving || submit.disabled) return;
    saving = true;
    refreshOptions();
    cancel.disabled = true;
    status.hidden = false;
    status.textContent = "正在合并…";
    const categories = selected();
    try {
      await store.mergeLocalToCloud({ categories, promoteHiddenToGlobal: !hiddenOptions.hidden && hiddenDestination.value === "global" });
      dialog.close();
      const remaining = store.pendingLocalMergeSummary();
      notice.show(categories.some((category) => remaining[category]) ? "已合并一批，尚有本机数据可继续合并。" : "已合并所选本机数据。");
    } catch (error) {
      status.textContent = error.message;
    } finally {
      saving = false;
      cancel.disabled = false;
      refreshOptions();
    }
  });
  store.subscribe((reason) => {
    if (["auth", "cloud-sync", "sync", "preferences", "gallery"].includes(reason)) refresh();
  });
  refresh();
  return { review, get hasPending() { return pending().length > 0; } };
}
