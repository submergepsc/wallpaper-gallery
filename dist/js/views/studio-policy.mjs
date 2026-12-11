import { field } from "../carousel/settings-fields.mjs";
import { cleanPublicPolicy, LIMIT } from "../shared/schema.mjs";
import { buildConfig, mergeLocal, readConfig } from "../state/config-transfer.mjs";
import { downloadBlob } from "../ui/download.mjs";
import { detailRows, element, studioButton, studioPanel } from "./studio-ui.mjs";

export const policyLabels = { "order-only": "仅排序", "tier-only": "公开高分档位", exact: "公开具体星级" };

export function mountStudioPolicy(host, store, { canUse, diagnostics, notice }) {
  const settings = studioPanel("访客公开策略");
  const settingsGrid = element("div", "studio-controls studio-policy-controls");
  const note = element("p", "studio-muted");
  const visibility = field("评分可见性", Object.entries(policyLabels), "order-only", commit);
  const blacklist = field("访客目录过滤全站黑名单", true, true, commit);
  const favorites = field("公开只读「站长收藏」合集", true, false, commit);
  settingsGrid.append(visibility.label, blacklist.label, favorites.label);
  settings.append(settingsGrid, note);
  const transfer = studioPanel("配置备份");
  const transferFields = element("div", "studio-controls");
  const target = field("导入位置", [["local", "本机数据"], ["personal", "个人云端"], ["site", "全站配置"]], "local", () => {});
  const mode = field("导入方式", [["merge", "合并"], ["replace", "覆盖"]], "merge", () => {});
  const picker = element("input");
  picker.type = "file";
  picker.accept = "application/json,.json";
  picker.hidden = true;
  picker.setAttribute("aria-label", "选择配置 JSON");
  transferFields.append(target.label, mode.label, picker);
  const actions = element("div", "studio-actions");
  const diagnosticPanel = studioPanel("系统诊断");
  const rows = element("dl", "studio-details");
  const events = element("ol", "studio-diagnostic-events");
  const traceTitle = element("h3", "", "近期媒体降级记录");
  let saving = false;
  let importing = false;
  const ready = () => canUse() && !importing;

  function exportConfig(config, name) {
    downloadBlob(new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }), name);
  }

  const personalExport = studioButton("导出个人配置", ready, () => exportConfig(
    buildConfig(store.local, undefined, store.auth.canSyncCloud ? store.personalConfig : undefined),
    "wallpaper-gallery-personal.json",
  ));
  const siteExport = studioButton("导出全站配置", ready, () => exportConfig(
    buildConfig(undefined, store.siteConfigSnapshot), "wallpaper-gallery-site.json",
  ));
  const importButton = studioButton("导入 JSON 配置", ready, () => picker.click(), true);
  actions.append(personalExport, siteExport, importButton);
  transfer.append(transferFields, actions);

  async function commit() {
    if (!canUse() || !store.auth.canManagePolicy || saving || importing) return;
    const policy = {
      ratingVisibility: visibility.input.value,
      catalogBlacklistFilter: blacklist.input.checked,
      showOwnerFavorites: favorites.input.checked,
    };
    saving = true;
    paintPolicy(policy);
    try { await store.savePublicPolicy(policy); if (canUse()) notice.show("已保存访客公开策略"); }
    catch (error) { if (canUse()) notice.show(error.message || "公开策略保存失败。"); }
    finally { saving = false; if (canUse()) refresh(); }
  }

  picker.addEventListener("change", async () => {
    if (!ready()) return;
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    const destination = target.input.value;
    const how = mode.input.value;
    if (how === "replace" && !window.confirm("用所选备份覆盖" + target.input.selectedOptions[0].text + "？")) return;
    importing = true;
    refresh();
    try {
      if (file.size > LIMIT.storage) throw new Error("配置文件超过 512 KB。");
      const raw = await file.text();
      if (!canUse()) return;
      let data;
      try { data = JSON.parse(raw); }
      catch { throw new Error("文件包含无效的 JSON。"); }
      const decoded = readConfig(data);
      if (destination === "site") {
        if (!decoded.site) throw new Error("此文件没有全站策展数据。");
        await store.write("import", "POST", { mode: how, payload: decoded.site, schemaVersion: decoded.schemaVersion });
      } else if (destination === "personal") {
        if (!decoded.personal || !store.auth.canSyncCloud) throw new Error("此文件没有可恢复的个人云端配置。");
        await store.importPersonalConfig(decoded.personal, how);
      } else {
        const incoming = how === "replace" ? decoded.local : mergeLocal(store.local, decoded.local);
        store.localEdit((draft) => Object.assign(draft, incoming), "gallery");
      }
      if (canUse()) notice.show("已导入配置");
    } catch (error) {
      if (canUse()) notice.show(error.message || "无法导入配置。");
    } finally {
      importing = false;
      if (canUse()) refresh();
    }
  });

  const clearHistory = studioButton("清空本机播放记录", canUse, () => {
    store.localEdit((draft) => { draft.history = []; }, "history");
    notice.show("已清空本机播放记录");
    refresh();
  });
  diagnosticPanel.append(rows, traceTitle, events, clearHistory);
  const probe = document.createElement("canvas").getContext("webgl");
  const webgl = Boolean(probe);
  probe?.getExtension("WEBGL_lose_context")?.loseContext();

  function paintPolicy(policy) {
    const editable = store.auth.canManagePolicy && !saving && !importing;
    for (const control of [visibility, blacklist, favorites]) control.input.disabled = !editable;
    visibility.set(policy.ratingVisibility);
    blacklist.set(policy.catalogBlacklistFilter);
    favorites.set(policy.showOwnerFavorites);
    note.textContent = {
      "order-only": "评分用于排序，访客界面隐藏星级徽章与筛选。",
      "tier-only": "访客可以筛选 3 星及以上、4 星及以上和 5 星精选。",
      exact: "访客可以查看具体星级并按星级筛选。",
    }[policy.ratingVisibility];
  }

  function refresh() {
    if (!canUse()) return;
    if (!saving) paintPolicy(cleanPublicPolicy(store.server.publicPolicy));
    for (const control of [target.input, mode.input, importButton, personalExport, siteExport]) control.disabled = importing;
    target.input.querySelector('[value="personal"]').disabled = !store.auth.canSyncCloud;
    const { userId, role, capabilities } = store.auth.principal;
    detailRows(rows, [
      ["D1 revision", store.server.revision ?? "—"], ["本机存储版本", store.local.schemaVersion],
      ["账号 ID", userId ?? "—"], ["会话角色", role],
      ["权限", Object.entries(capabilities).map(([name, on]) => name + " " + (on ? "✓" : "—")).join(" · ")],
      ["本机存储", store.localStore.bytes.toLocaleString() + " B" + (store.localStore.persisted ? "" : "（会话内）")],
      ["浏览器能力", [
        webgl && "WebGL", document.fullscreenEnabled && "全屏", "wakeLock" in navigator && "Wake Lock",
        navigator.connection?.saveData && "省流模式",
      ].filter(Boolean).join(" · ") || "基础模式"],
    ]);
    const records = diagnostics().slice(-30).reverse();
    events.replaceChildren(...records.map(({ time, message }) => element("li", "", time + " · " + message)));
    traceTitle.hidden = events.hidden = !records.length;
    clearHistory.disabled = !store.local.history.length;
  }

  const root = element("div", "studio-policy");
  root.append(settings, transfer, diagnosticPanel);
  host.append(root);
  refresh();
  return { refresh };
}
