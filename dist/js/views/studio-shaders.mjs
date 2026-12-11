import { field, populateOptions } from "../carousel/settings-fields.mjs";
import { mountShaderPreview } from "../carousel/shader-renderer.mjs";
import { cleanText, defaultShaderUniforms, LIMIT, mergeCarousel } from "../shared/schema.mjs";
import { validateShader } from "../shared/shader-source.mjs";
import { builtinPresets } from "../shared/visual-profile.mjs";
import { element, studioButton, studioPanel } from "./studio-ui.mjs";

const starter = `precision mediump float;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_energy;
uniform vec3 u_accent;

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float wave = 0.5 + 0.5 * sin(uv.x * 6.0 + uv.y * 3.0 + u_time);
  vec3 night = vec3(0.04, 0.06, 0.12);
  vec3 glow = mix(night, u_accent, wave * (0.35 + 0.25 * u_energy));
  gl_FragColor = vec4(glow, 1.0);
}`;

export function mountStudioShaders(host, store, { canUse, navigate, notice }) {
  const layout = element("div", "studio-shader-layout");
  const sidebar = studioPanel("着色器");
  const list = element("div", "studio-shader-list");
  const form = element("form", "studio-panel studio-shader-editor");
  const editorControls = element("fieldset", "studio-controls");
  const title = field("名称", { text: 80 }, "", () => {});
  title.input.required = true;
  const publicShader = field("全站公开", true, false, () => {});
  const sourceLabel = element("label", "studio-code-field", "GLSL 片段代码");
  const code = element("textarea", "studio-code");
  code.spellcheck = false;
  code.wrap = "off";
  code.rows = 15;
  sourceLabel.append(code);
  const reference = element("p", "studio-muted studio-uniform-reference",
    "最多 16 KB · float u_time / u_energy / u_intensity · vec2 u_resolution / u_mouse · vec3 u_accent");
  const uniformControls = {
    speed: field("速度", { range: [0, 3, .05], suffix: "×" }, 1, updateUniforms),
    intensity: field("强度", { range: [0, 2, .01] }, .7, updateUniforms),
    energy: field("能量", { range: [0, 2, .01] }, .22, updateUniforms),
    accent: field("强调色", { text: 7 }, defaultShaderUniforms.accent, updateUniforms),
    pointer: field("指针互动", true, true, updateUniforms),
  };
  uniformControls.accent.input.type = "color";
  uniformControls.accent.input.addEventListener("input", updateUniforms);
  const uniforms = () => Object.fromEntries(Object.entries(uniformControls).map(([key, control]) => [key, control.read()]));
  const uniformGrid = element("div", "studio-controls studio-uniform-grid");
  uniformGrid.append(...Object.values(uniformControls).map(({ label }) => label));
  const save = element("button", "button compact is-primary", "保存着色器");
  save.type = "submit";
  const previewPanel = studioPanel("WebGL 预览");
  const previewHost = element("div", "studio-shader-canvas");
  const errors = element("pre", "studio-compile-error");
  errors.setAttribute("role", "status");
  const compileStatus = element("p", "studio-muted");
  compileStatus.setAttribute("aria-live", "polite");
  const preview = mountShaderPreview(previewHost, (error) => {
    errors.hidden = !error;
    errors.textContent = error;
    compileStatus.textContent = error ? "GLSL 预览失败" : "编译通过";
  });
  const presetsPanel = studioPanel("场景与调校预设");
  const preset = field("预设", [], "", loadPreset);
  const presetName = field("名称", { text: 80 }, "", () => {});
  const publicPreset = field("全站公开", true, false, () => {});
  const presetGrid = element("div", "studio-controls");
  presetGrid.append(preset.label, presetName.label, publicPreset.label);

  let shaderId = "";
  let compileTimer;
  let busy = false;
  const selected = () => store.siteShaders.find(({ id }) => id === shaderId);
  const isBuiltin = (shader) => shader?.source === "builtin-shader";
  const presets = () => [...builtinPresets, ...store.server.presets];
  const chosenPreset = () => presets().find(({ id }) => id === preset.input.value);
  const mutablePreset = () => store.server.presets.find(({ id }) => id === preset.input.value);
  const ready = () => canUse() && !busy;

  const add = studioButton("新建着色器", ready, () => { loadShader(""); title.input.focus(); });
  const toggle = studioButton("停用", ready, () => {
    const item = selected();
    if (item) void write(() => store.write("shaders/" + item.id + "/settings", "PUT", { enabled: item.enabled === false }),
      item.enabled === false ? "已启用着色器" : "已停用着色器");
  });
  const remove = studioButton("删除着色器", ready, () => {
    const item = selected();
    if (!item || isBuiltin(item) || !window.confirm("删除「" + item.title + "」？")) return;
    void write(async () => {
      await store.write("shaders/" + item.id, "DELETE");
      if (canUse()) loadShader(store.siteShaders[0]?.id ?? "");
    }, "已删除着色器");
  });
  const compileButton = studioButton("重新编译", ready, () => { compile(); });
  const saveTuning = studioButton("保存调校", ready, () => {
    const item = selected();
    if (item) void write(() => store.write("shaders/" + item.id + "/settings", "PUT", { uniforms: uniforms() }), "已保存着色器调校");
  });
  const play = studioButton("在放映台试播", ready, () => {
    if (store.liveEntries.some(({ id }) => id === shaderId)) navigate("stage", { id: shaderId });
  });
  const applyPreset = studioButton("套用到个人预览", ready, () => {
    const selected = chosenPreset();
    if (!selected) return;
    const { config } = selected;
    if (config.shaderUniforms) setUniforms(config.shaderUniforms);
    store.setCarousel({ visual: mergeCarousel({ visual: config }).visual });
    notice.show("已套用「" + selected.name + "」");
  });
  const savePreset = studioButton("另存为预设", ready, () => savePresetConfig());
  const updatePreset = studioButton("更新选中预设", ready, () => {
    const item = mutablePreset();
    if (item) savePresetConfig(item.id);
  });
  const deletePreset = studioButton("删除预设", ready, () => {
    const item = mutablePreset();
    if (item && window.confirm("删除预设「" + item.name + "」？")) {
      void write(() => store.write("presets/" + item.id, "DELETE"), "已删除预设");
    }
  });

  function loadPreset() {
    if (!canUse()) return;
    const item = chosenPreset();
    presetName.set(item?.name ?? "");
    publicPreset.set(item?.isPublic === true);
    paintControls();
  }

  function savePresetConfig(id) {
    const name = cleanText(presetName.input.value, 80);
    if (!name) { presetName.input.focus(); notice.show("请输入预设名称。"); return; }
    void write(async () => {
      const response = await store.write("presets", "PUT", {
        ...(id && { id }), name, isPublic: publicPreset.input.checked,
        config: { ...store.carouselConfig.visual, shaderUniforms: uniforms() },
      });
      if (canUse()) { populatePresets(response.preset.id); loadPreset(); }
    }, "已保存预设");
  }

  function updateUniforms() {
    if (canUse()) preview.setUniforms(uniforms());
  }

  function setUniforms(values) {
    for (const [key, control] of Object.entries(uniformControls)) control.set(values?.[key] ?? defaultShaderUniforms[key]);
    updateUniforms();
  }

  function loadShader(id) {
    shaderId = id;
    const item = selected();
    title.set(item?.title);
    code.value = item?.fragmentSource ?? starter;
    publicShader.set(item?.isPublic);
    setUniforms(item?.uniforms);
    refresh();
    compile();
  }

  function compile() {
    clearTimeout(compileTimer);
    if (!canUse()) return false;
    const item = selected();
    const shader = isBuiltin(item) && code.value === item.fragmentSource ? item : {};
    return preview.start({ ...shader, fragmentSource: code.value, uniforms: uniforms() });
  }

  code.addEventListener("input", () => {
    if (!ready()) return;
    clearTimeout(compileTimer);
    compileStatus.textContent = "等待重新编译…";
    compileTimer = setTimeout(compile, 280);
  });

  async function write(action, message) {
    if (!ready()) return;
    busy = true;
    refresh();
    try { await action(); if (canUse()) notice.show(message); }
    catch (error) { if (canUse()) notice.show(error.message || "保存失败，请重试。"); }
    finally { busy = false; if (canUse()) refresh(); }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!ready()) return;
    const name = cleanText(title.input.value, 80);
    if (!name) { title.input.focus(); return; }
    const fragmentSource = code.value;
    const issue = validateShader(fragmentSource);
    if (issue) {
      clearTimeout(compileTimer);
      preview.stop();
      errors.hidden = false;
      errors.textContent = issue;
      compileStatus.textContent = "GLSL 源码需修改";
      return;
    }
    if (!compile()) return;
    const item = selected();
    void write(async () => {
      const response = await store.write("shaders", "PUT", {
        ...(item && !isBuiltin(item) && { id: item.id }),
        title: name, isPublic: publicShader.input.checked, fragmentSource, uniforms: uniforms(),
      });
      if (canUse()) loadShader(response.shader.id);
    }, "已保存着色器");
  });

  function populatePresets(id) {
    populateOptions(preset.input, presets().map(({ id, name }) => [id, name]), id);
  }

  function paintControls() {
    const item = selected();
    toggle.disabled = busy || !item;
    toggle.textContent = item?.enabled === false ? "启用着色器" : "停用着色器";
    toggle.setAttribute("aria-pressed", String(Boolean(item && item.enabled !== false)));
    remove.disabled = busy || !item || isBuiltin(item);
    save.textContent = isBuiltin(item) ? "另存为自定义着色器" : "保存着色器";
    saveTuning.disabled = busy || !item;
    play.disabled = busy || !store.liveEntries.some(({ id }) => id === shaderId);
    add.disabled = editorControls.disabled = code.disabled = save.disabled = compileButton.disabled = busy;
    for (const control of [preset.input, presetName.input, publicPreset.input, savePreset]) control.disabled = busy;
    applyPreset.disabled = busy || !chosenPreset() || !store.auth.canSyncCloud;
    updatePreset.disabled = deletePreset.disabled = busy || !mutablePreset();
  }

  function refresh() {
    if (!canUse()) return;
    const signature = JSON.stringify([shaderId, busy, store.siteShaders.map(({ id, title, isPublic, enabled }) => [id, title, isPublic, enabled])]);
    if (list.dataset.shaders !== signature) {
      list.dataset.shaders = signature;
      list.replaceChildren(...store.siteShaders.map((item) => {
        const choice = studioButton(item.title, ready, () => loadShader(item.id));
        choice.setAttribute("aria-pressed", String(shaderId === item.id));
        choice.disabled = busy;
        choice.append(element("small", "", [
          isBuiltin(item) ? "内置" : item.isPublic ? "公开" : "私有",
          item.enabled === false ? "已停用" : "已启用",
        ].join(" · ")));
        return choice;
      }));
    }
    populatePresets(preset.input.value || builtinPresets[0].id);
    paintControls();
  }

  const row = (...children) => {
    const actions = element("div", "studio-actions");
    actions.append(...children);
    return actions;
  };
  sidebar.append(add, list, row(toggle, remove));
  editorControls.append(title.label, publicShader.label);
  form.append(element("h2", "", "着色器编辑器"), editorControls, uniformGrid, sourceLabel, reference, row(save, saveTuning));
  previewPanel.append(previewHost, compileStatus, errors, row(compileButton, play));
  presetsPanel.append(presetGrid, row(applyPreset, savePreset, updatePreset, deletePreset));
  layout.append(sidebar, form, previewPanel);
  const root = element("section", "studio-shaders");
  root.append(layout, presetsPanel);
  host.append(root);
  loadShader(store.siteShaders[0]?.id ?? "");
  loadPreset();
  return {
    refresh,
    leave() { clearTimeout(compileTimer); preview.stop(); },
  };
}
