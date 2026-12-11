const darkBackground = "#101116";
const defaultAccent = "#c9c4ff";
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function rgb(hex) {
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255) : null;
}

function luminance(parts) {
  return parts.map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((total, value, index) => total + value * [.2126, .7152, .0722][index], 0);
}

export function contrastRatio(foreground, background = darkBackground) {
  const a = luminance(rgb(foreground));
  const b = luminance(rgb(background));
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

export function safeAccent(palette) {
  for (const color of palette ?? []) {
    const parts = rgb(color);
    if (!parts) continue;
    const [r, g, b] = parts;
    const max = Math.max(...parts);
    const min = Math.min(...parts);
    const diff = max - min;
    if (diff < .08) continue;
    const hue = ((max === r ? (g - b) / diff : max === g ? 2 + (b - r) / diff : 4 + (r - g) / diff) + 6) % 6;
    const lightness = clamp((max + min) / 2, .72, .86);
    const saturation = clamp(diff / (1 - Math.abs(max + min - 1)), .45, .85);
    const chroma = (1 - Math.abs(lightness * 2 - 1)) * saturation;
    const x = chroma * (1 - Math.abs(hue % 2 - 1));
    const channels = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][Math.floor(hue)];
    const candidate = "#" + channels.map((channel) => Math.round((channel + lightness - chroma / 2) * 255).toString(16).padStart(2, "0")).join("");
    if (contrastRatio(candidate) >= 4.5) return candidate;
  }
  return defaultAccent;
}

export function profiles(config, tuning, feature, hour = new Date().getHours()) {
  const visual = config.visual;
  const deepNight = hour >= 22 || hour < 6;
  const night = hour >= 19 || hour < 7;
  const extraDim = config.smart.nightSoftDim ? deepNight ? 18 : night ? 8 : 0 : 0;
  const readability = config.smart.autoReadability ? clamp(((feature?.luma ?? .32) - .32) * 80, 0, 55) : 0;
  return {
    dim: clamp(visual.dim + tuning.dimOffset + extraDim, 0, 90) / 100,
    band: clamp(visual.textBandDim + readability, 0, 90) / 100,
    accent: config.smart.themeFollow === "wallpaper" ? safeAccent(feature?.palette) : "",
  };
}

export const builtinPresets = [
  { id: "builtin-clear", name: "默认通透", config: { dim: 0, vignette: 12, saturation: 100, transition: "fade" } },
  { id: "builtin-night-cinema", name: "暗夜影院", config: { dim: 38, vignette: 45, transition: "zoom-fade" } },
  { id: "builtin-rain", name: "雨夜蓝调", config: { temperature: -24, atmosphere: "rain", transition: "blur-fade" } },
  { id: "builtin-film", name: "胶片暖雾", config: { temperature: 22, filmGrain: 28, kenBurns: true } },
];
