import { cleanTuning, defaultTuning } from "../shared/schema.mjs";
import { sourceLabels } from "../shared/scheduler.mjs";

export const fitOptions = [["cover", "铺满裁剪"], ["contain", "完整显示"], ["blur-fill", "模糊填充"]];
const units = [["seconds", "秒"], ["minutes", "分钟"]];

const scheduleFields = [
  ["mode", "播放模式", [["rotate", "自动轮播"], ["fixed", "固定单张"], ["off", "关闭轮播"]]],
  ["sourceType", "片单来源", Object.entries(sourceLabels)],
  ["sourceId", "片单", []],
  ["mediaMode", "媒体形态", [["auto", "动态优先"], ["video-only", "仅动态"], ["image-only", "仅静态"], ["mixed-shader", "含 GLSL 着色器"]]],
  ["mediaQuality", "画质", [["hd", "原片优先"], ["smart", "预览优先（全屏播放原片）"], ["lite", "省流静图"]]],
  ["strategy", "切换策略", [["shuffle-bag", "洗牌不重复"], ["weighted-rating", "评分加权"], ["color-match", "色系接力"],
    ["deterministic", "确定性随机"], ["sequential", "顺序播放"]]],
  ["colorMatchMode", "色系匹配", [["smooth-chain", "跟随上一张"], ["fixed-hue", "锁定目标色相"]]],
  ["targetHue", "目标色相", { number: [0, 359] }],
  ["deterministicSeed", "确定性种子", { text: 80, placeholder: "daily" }],
  ["trigger", "轮换触发", [["interval", "固定间隔"], ["media", "按播放次数"], ["hour", "每小时"], ["manual", "手动切换"]]],
  ["intervalValue", "切换间隔", { number: [1, 1440] }],
  ["intervalUnit", "间隔单位", units],
  ["videoPlayCount", "动态壁纸播放遍数", { number: [1, 20] }],
  ["imageDurationValue", "静图停留时长", { number: [1, 1440] }],
  ["imageDurationUnit", "静图时间单位", units],
  ["pauseOnHover", "悬停操作区暂停", true],
  ["pauseWhenOffscreen", "滚出视口暂停", true],
  ["pauseWhenHidden", "切后台暂停", true],
  ["preloadNext", "预加载下一张封面", true],
  ["showProgressBar", "轮播进度条", true],
  ["showFilmstrip", "默认显示队列", true],
  ["autoHideControls", "放映台闲置时隐藏控件", true],
  ["cinemaClock", "全屏时钟", true],
  ["cinemaClockPos", "时钟位置", [["bottom-left", "左下"], ["center", "中央"], ["top-right", "右上"]]],
  ["clockFormat", "时钟制式", [["24h", "24 小时"], ["12h", "12 小时"]]],
  ["preventSleep", "全屏时防止息屏", true],
  ["extendPageBackdrop", "整页氛围背景", true],
];

const visualFields = [
  ["visual.fit", "适配模式", fitOptions],
  ["visual.blurPx", "模糊", { range: [0, 40], suffix: " px" }],
  ["visual.dim", "全局压暗", { range: [0, 90], suffix: "%" }],
  ["visual.textBandDim", "文案区压暗", { range: [0, 80], suffix: "%" }],
  ["visual.textBandPos", "文案遮罩位置", [["left", "左侧"], ["center", "中央"], ["bottom", "底部"]]],
  ["visual.vignette", "暗角", { range: [0, 100], suffix: "%" }],
  ["visual.saturation", "饱和度", { range: [0, 200], suffix: "%" }],
  ["visual.contrast", "对比度", { range: [50, 180], suffix: "%" }],
  ["visual.temperature", "色温", { range: [-100, 100] }],
  ["visual.filmGrain", "胶片颗粒", { range: [0, 100], suffix: "%" }],
  ["visual.transition", "切图转场", [["fade", "淡入"], ["zoom-fade", "缩放溶解"], ["blur-fade", "模糊溶解"], ["slide-up", "向上滑入"], ["none", "直接切换"]]],
  ["visual.transitionMs", "转场时长", { range: [200, 800, 10], suffix: " ms" }],
  ["visual.atmosphere", "氛围粒子", [["none", "关闭"], ["snow", "微雪"], ["rain", "细雨"], ["dust", "浮尘"]]],
  ["visual.parallaxStrength", "鼠标微视差", { range: [0, 100], suffix: "%" }],
  ["visual.kenBurns", "静态图运镜", true],
];

const smartFields = [
  ["smart.fpsLimit", "特效帧率上限", [[15, "15 FPS"], [30, "30 FPS"], [60, "60 FPS"]]],
  ["smart.autoReadability", "自动补偿文字可读性", true],
  ["smart.motionEffects", "动效适配", [["auto", "随弱网与系统动效偏好减少"], ["on", "使用设定动效"]]],
  ["smart.nightSoftDim", "深夜柔和压暗", true],
  ["smart.themeFollow", "主题色联动", [["off", "使用默认主题色"], ["wallpaper", "跟随壁纸"]]],
  ["scenes.enabled", "按时段切换场景", true],
  ["scenes.dayStart", "白天开始（小时）", { number: [0, 23] }],
  ["scenes.nightStart", "夜间开始（小时）", { number: [0, 23] }],
  ["scenes.dayPreset", "白天画面预设", []],
  ["scenes.nightPreset", "夜间画面预设", []],
  ["scenes.daySource", "白天片单", []],
  ["scenes.nightSource", "夜间片单", []],
];

export const configGroups = { schedule: scheduleFields, visual: visualFields, smart: smartFields };

export function button(text, handler, primary = false) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = "button compact" + (primary ? " is-primary" : "");
  node.textContent = text;
  node.addEventListener("click", handler);
  return node;
}

export function section(title, className = "settings-group") {
  const node = document.createElement("section");
  node.className = className;
  const heading = document.createElement("h3");
  heading.textContent = title;
  node.append(heading);
  return node;
}

export function field(name, type, value, handler) {
  const label = document.createElement("label");
  const caption = document.createElement("span");
  caption.textContent = name;
  let input;
  let output;
  if (Array.isArray(type)) {
    input = document.createElement("select");
    input.append(...type.map(([key, text]) => new Option(text, key)));
  } else {
    input = document.createElement("input");
    input.type = type === true ? "checkbox" : type.range ? "range" : type.number ? "number" : "text";
    if (type === true) label.classList.add("editor-check");
    if (type.range || type.number) {
      const [min, max, step] = type.range ?? type.number;
      input.min = String(min);
      input.max = String(max);
      input.step = String(step ?? 1);
    }
    if (type.text) input.maxLength = type.text;
    if (type.placeholder) input.placeholder = type.placeholder;
    if (type.range) {
      output = document.createElement("output");
      output.setAttribute("aria-hidden", "true");
    }
  }
  const numeric = Boolean(type.range || type.number || (Array.isArray(type) && typeof type[0]?.[0] === "number"));
  const read = () => type === true ? input.checked : numeric ? Number(input.value) : input.value;
  const paint = () => { if (output) output.value = input.value + (type.suffix ?? ""); };
  label.append(caption, input);
  if (output) {
    caption.append(output);
    input.addEventListener("input", paint);
  }
  const commit = () => {
    if (numeric && (!input.value || !input.validity.valid)) return;
    handler(read());
  };
  input.addEventListener("change", commit);
  if (type.range || type.number) input.addEventListener("input", commit);
  const set = (next) => {
    if (type === true) input.checked = Boolean(next);
    else input.value = String(next ?? "");
    paint();
  };
  set(value);
  return { label, input, set, read };
}

export function populateOptions(input, options, value) {
  const key = JSON.stringify(options);
  if (input.dataset.options !== key) {
    input.dataset.options = key;
    input.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
  }
  input.value = options.some(([id]) => String(id) === String(value)) ? String(value) : "";
}

export function mountTuning(store, container, entry, setStatus, { focusSliders = true, publishSite = true } = {}) {
  const grid = document.createElement("div");
  grid.className = "editor-grid";
  const fields = new Map();
  const descriptions = [
    ["fit", "适配模式", fitOptions],
    ...(focusSliders ? [["focusX", "焦点 X", { range: [0, 100], suffix: "%" }],
      ["focusY", "焦点 Y", { range: [0, 100], suffix: "%" }]] : []),
    ["dimOffset", "压暗偏移", { range: [-50, 60], suffix: "%" }],
    ["speed", "视频倍速", { range: [.25, 2, .05], suffix: "×" }],
  ];
  for (const [key, name, type] of descriptions) {
    const control = field(name, type, defaultTuning[key], (value) => {
      const item = entry();
      if (!item) return;
      store.setTuning(item.id, { [key]: value });
    });
    fields.set(key, control);
    grid.append(control.label);
  }
  const reset = button("恢复单张默认", () => {
    const item = entry();
    if (!item) return;
    store.setTuning(item.id, null);
    setStatus("已恢复单张默认");
    refresh();
  });
  const publish = button("保存全站构图", async () => {
    if (!entry() || !store.isAdmin) return;
    const id = entry().id;
    try {
      await store.write("meta", "PUT", { id, tuning: cleanTuning(store.tuning(id)) });
      store.setTuning(id, null);
      setStatus("已保存全站构图");
    } catch (error) {
      setStatus(error.message);
    }
  });
  const actions = document.createElement("div");
  actions.className = "settings-actions";
  actions.append(reset);
  if (publishSite) actions.append(publish);
  container.append(grid, actions);
  function refresh() {
    const item = entry();
    const tuning = store.tuning(item?.id);
    for (const [key, control] of fields) {
      control.input.disabled = !item;
      if (document.activeElement !== control.input) control.set(tuning[key]);
    }
    reset.disabled = !item;
    publish.hidden = !store.isAdmin || !item || item.id.startsWith("builtin-") || store.isLocalWallpaper(item.id);
  }
  refresh();
  return refresh;
}
