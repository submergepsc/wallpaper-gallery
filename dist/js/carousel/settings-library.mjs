import { defaultGalleryPrefs, LIMIT, mergeCarousel } from "../shared/schema.mjs";
import { validateShader } from "../shared/shader-source.mjs";
import { builtinPresets } from "../shared/visual-profile.mjs";
import { buildConfig, mergeLocal, readConfig } from "../state/config-transfer.mjs";
import { downloadBlob } from "../ui/download.mjs";
import { shaderLayer } from "./shader-renderer.mjs";
import { button, field, populateOptions, section } from "./settings-fields.mjs";

const starter = "precision mediump float;\nuniform vec2 u_resolution;\nvoid main() {\n  vec2 uv = gl_FragCoord.xy / u_resolution;\n  gl_FragColor = vec4(uv * 0.6, 0.72, 1.0);\n}";

function actions(...children) {
  const group = document.createElement("div");
  group.className = "settings-actions";
  group.append(...children);
  return group;
}

function inputArea() {
  const area = document.createElement("div");
  area.className = "editor-grid";
  return area;
}

function download(config) {
  downloadBlob(new Blob([JSON.stringify(config, null, 2)], { type: "application/json" }), "wallpaper-gallery-config.json");
}

export function mountSettingsLibrary(store, player, visualPane, libraryPane, show) {
  const attempt = async (action, label) => {
    try { await action(); if (label) show(label); }
    catch (error) { show(error.message || "操作失败。"); }
  };
  const presets = () => [...builtinPresets, ...store.server.presets.map((item) => ({ ...item, scope: "site" })),
    ...store.local.localPresets.map((item) => ({ ...item, scope: "local" }))];
  const visuals = section("画面预设");
  const preset = field("预设", [], "", () => {});
  const presetName = field("新预设名称", { text: 80 }, "", () => {});
  const presetPublic = field("全站公开", true, false, () => {});
  const presetInputs = inputArea();
  presetInputs.append(preset.label, presetName.label, presetPublic.label);
  const deletePreset = button("删除选中预设", () => attempt(async () => {
    const chosen = presets().find(({ id }) => id === preset.input.value);
    if (!chosen?.scope) return;
    if (chosen.scope === "site") await store.write("presets/" + chosen.id, "DELETE");
    else store.localEdit((draft) => { draft.localPresets = draft.localPresets.filter(({ id }) => id !== chosen.id); });
  }, "已删除预设"));
  visuals.append(presetInputs, actions(button("套用预设", () => {
    const chosen = presets().find(({ id }) => id === preset.input.value);
    if (chosen) {
      store.setCarousel({ visual: mergeCarousel({ visual: chosen.config }).visual });
      show("已套用「" + chosen.name + "」");
    }
  }), button("保存当前画面", () => attempt(async () => {
    const name = presetName.input.value.trim();
    if (!name) throw new Error("请输入预设名称。");
    const config = store.carouselConfig.visual;
    if (store.isAdmin) await store.write("presets", "PUT", { name, config, isPublic: presetPublic.input.checked });
    else {
      if (store.local.localPresets.length >= LIMIT.presets) throw new Error("已达到本地预设数量上限。");
      store.localEdit((draft) => { draft.localPresets.push({ id: "local-" + crypto.randomUUID(), name, config }); });
    }
  }, "已保存画面预设")), deletePreset));
  visualPane.append(visuals);

  const shaders = () => [...store.siteShaders.map((item) => item.source === "builtin-shader" ? item : { ...item, scope: "site" }),
    ...store.local.localShaders.map((item) => ({ ...item, scope: "local" }))];
  const shaderBox = section("GLSL 着色器");
  let source;
  let loadedId;
  const shaderList = field("着色器", [], "", (id) => loadShader(id));
  const shaderName = field("着色器名称", { text: 80 }, "", () => {});
  const shaderPublic = field("全站公开", true, false, () => {});
  const shaderInputs = inputArea();
  shaderInputs.append(shaderList.label, shaderName.label, shaderPublic.label);
  const sourceLabel = document.createElement("label");
  sourceLabel.textContent = "GLSL 片段代码";
  source = document.createElement("textarea");
  source.value = starter;
  source.maxLength = LIMIT.shader;
  source.rows = 8;
  source.spellcheck = false;
  sourceLabel.append(source);
  shaderInputs.append(sourceLabel);
  function loadShader(id) {
    const item = shaders().find((item) => item.id === id);
    loadedId = id;
    shaderName.set(item?.title ?? "");
    source.value = item?.fragmentSource ?? starter;
    shaderPublic.set(item?.scope === "site" && item.isPublic);
    shaderSave.textContent = item?.scope ? "保存着色器" : "另存为自定义";
  }
  const test = (shader) => {
    const layer = shaderLayer(shader);
    layer.draw();
    layer.dispose();
  };
  const shaderSave = button("另存为自定义", () => attempt(async () => {
    const title = shaderName.input.value.trim();
    if (!title) throw new Error("请输入着色器名称。");
    const fragmentSource = source.value;
    const issue = validateShader(fragmentSource);
    if (issue) throw new Error(issue);
    test({ fragmentSource });
    const chosen = shaders().find(({ id }) => id === loadedId);
    if (store.isAdmin) {
      const result = await store.write("shaders", "PUT", {
        ...(chosen?.scope === "site" && { id: chosen.id }), title, fragmentSource, isPublic: shaderPublic.input.checked,
      });
      shaderList.set(result.shader.id);
      loadShader(result.shader.id);
    } else {
      const editing = chosen?.scope === "local";
      if (!editing && store.local.localShaders.length >= LIMIT.shaders) throw new Error("已达到本地着色器数量上限。");
      const id = editing ? chosen.id : "local-shader-" + crypto.randomUUID();
      store.localEdit((draft) => {
        draft.localShaders = [...draft.localShaders.filter((item) => item.id !== id), { id, title, fragmentSource }];
      });
      shaderList.set(id);
      loadShader(id);
    }
  }, "已保存 GLSL 着色器"));
  const shaderStudio = button("打开着色器工坊", () => { if (store.isAdmin) player.openShaderStudio(); });
  shaderStudio.hidden = true;
  shaderBox.append(shaderInputs, actions(
    button("编译测试", () => attempt(() => {
      const chosen = shaders().find(({ id }) => id === loadedId);
      test(chosen?.source === "builtin-shader" && source.value === chosen.fragmentSource ? chosen : { fragmentSource: source.value });
    }, "GLSL 编译通过")),
    shaderSave,
    shaderStudio,
    button("在首页试播", () => {
      const entry = store.byId.get(loadedId);
      if (!entry || !store.liveEntries.some(({ id }) => id === entry.id)) { show("请选择已保存且未拉黑的着色器。"); return; }
      store.setCarousel({ mode: "fixed", fixedWallpaperId: entry.id, mediaMode: "mixed-shader" });
      player.jump(entry);
    }),
    button("删除选中着色器", () => attempt(async () => {
      const chosen = shaders().find(({ id }) => id === loadedId);
      if (!chosen?.scope || (chosen.scope === "site" && !store.isAdmin)) return;
      if (chosen.scope === "site") await store.write("shaders/" + chosen.id, "DELETE");
      else store.localEdit((draft) => { draft.localShaders = draft.localShaders.filter(({ id }) => id !== chosen.id); });
      shaderList.set("");
      loadShader("");
    }, "已删除着色器")),
  ));
  libraryPane.append(shaderBox);

  const transfer = section("配置导入与导出");
  const transferChoice = field("导入位置", [["local", "本地偏好"], ["site", "全站策展"]], "local", () => {});
  const transferMode = field("导入方式", [["merge", "合并"], ["replace", "覆盖"]], "merge", () => {});
  const picker = document.createElement("input");
  picker.type = "file";
  picker.setAttribute("aria-label", "选择配置 JSON");
  picker.accept = "application/json,.json";
  picker.hidden = true;
  const transferGrid = inputArea();
  transferGrid.append(transferChoice.label, transferMode.label, picker);
  const savePublic = button("导出全站策展", () => { if (store.isAdmin) download(buildConfig(undefined, store.siteConfigSnapshot)); });
  transfer.append(transferGrid, actions(button("导出本地配置", () => download(buildConfig(store.local))),
    savePublic, button("导入配置", () => picker.click())));
  picker.addEventListener("change", () => attempt(async () => {
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    if (file.size > LIMIT.storage) throw new Error("配置文件超过 512 KB。");
    const decoded = readConfig(JSON.parse(await file.text()));
    const mode = transferMode.input.value;
    if (store.isAdmin && transferChoice.input.value === "site") {
      if (!decoded.site) throw new Error("此文件没有全站策展数据。");
      await store.write("import", "POST", { mode, payload: decoded.site, schemaVersion: decoded.schemaVersion });
    } else {
      const incoming = mode === "replace" ? decoded.local : mergeLocal(store.local, decoded.local);
      store.localEdit((draft) => Object.assign(draft, incoming), "preferences");
    }
  }, "已导入配置"));
  libraryPane.append(transfer);

  const diagnostics = section("运行诊断");
  const stats = document.createElement("dl");
  stats.className = "diagnostic-list";
  const errors = document.createElement("ol");
  errors.className = "diagnostic-events";
  const reset = button("重置本地偏好", () => {
    store.localEdit((draft) => {
      draft.galleryPrefs = { ...defaultGalleryPrefs };
      draft.carouselOverride = null;
      draft.localTuning = {};
    }, "preferences");
    show("已重置本地显示偏好");
  });
  diagnostics.append(stats, errors, actions(reset));
  libraryPane.append(diagnostics);
  let trace = "";
  let webgl;
  const updateDiagnostics = () => {
    if (webgl === undefined) {
      const gl = document.createElement("canvas").getContext("webgl");
      webgl = Boolean(gl);
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    }
    const rows = [
      ["舞台状态", player.renderer.status], ["当前媒体", player.kind || "静态封面"],
      ["目录 / 可见", store.entries.length + " / " + store.liveEntries.length],
      ["全站 / 本地拉黑", (store.isAdmin ? store.globalBlocked.size : "—") + " / " + store.localBlocked.size],
      ["着色器数量", shaders().length], ["本地存储", store.localStore.bytes + " / " + LIMIT.storage + " B" + (store.localStore.persisted ? "" : "（会话内）")],
      ["同步修订", store.server.revision ?? "未连接"],
      ["浏览器能力", (webgl ? "WebGL" : "静态兼容") + " · " + (document.fullscreenEnabled ? "原生全屏" : "页面全屏")
        + (navigator.connection?.saveData ? " · 省流" : "") + (matchMedia("(prefers-reduced-motion: reduce)").matches ? " · 减动效" : "")],
    ];
    const next = JSON.stringify([rows, player.renderer.events]);
    if (next === trace) return;
    trace = next;
    stats.replaceChildren(...rows.flatMap(([label, value]) => {
      const key = document.createElement("dt");
      const cell = document.createElement("dd");
      key.textContent = label;
      cell.textContent = value;
      return [key, cell];
    }));
    errors.replaceChildren(...player.renderer.events.map(({ time, message }) => {
      const item = document.createElement("li");
      item.textContent = time + " · " + message;
      return item;
    }));
  };
  return {
    refresh() {
      populateOptions(preset.input, presets().map(({ id, name }) => [id, name]), preset.input.value || presets()[0].id);
      populateOptions(shaderList.input, [["", "新建着色器"], ...shaders().map(({ id, title }) => [id, title])], shaderList.input.value);
      presetPublic.label.hidden = !store.isAdmin;
      shaderPublic.label.hidden = !store.isAdmin;
      shaderStudio.hidden = !store.isAdmin;
      savePublic.hidden = !store.isAdmin;
      transferChoice.label.hidden = !store.isAdmin;
      updateDiagnostics();
    },
    updateDiagnostics,
  };
}
