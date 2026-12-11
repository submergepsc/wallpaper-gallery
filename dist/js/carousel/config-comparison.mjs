import { mergeCarousel } from "../shared/schema.mjs";
import { configGroups } from "./settings-fields.mjs";

const fields = [
  ["fixedWallpaperId", "固定壁纸"],
  ["customQueueIds", "自定义队列"],
  ...Object.values(configGroups).flat(),
];

export function carouselConfigRows(personalConfig, siteDefaultConfig) {
  const personal = mergeCarousel(personalConfig);
  const site = mergeCarousel(siteDefaultConfig);
  const read = (config, path) => path.split(".").reduce((value, key) => value[key], config);
  return fields.map(([key, label]) => ({ key, label, personalValue: read(personal, key), siteValue: read(site, key) }));
}

export function diffCarouselConfigs(personalConfig, siteDefaultConfig) {
  return carouselConfigRows(personalConfig, siteDefaultConfig)
    .filter(({ personalValue, siteValue }) => JSON.stringify(personalValue) !== JSON.stringify(siteValue));
}

export function carouselDiffLabel(count) {
  return count ? count + " 项与全站默认不同" : "与全站默认一致";
}

export function displayCarouselValue(key, value) {
  const options = fields.find(([field]) => field === key)?.[2];
  if (Array.isArray(options)) return options.find(([id]) => id === value)?.[1] ?? (value || "—");
  if (Array.isArray(value)) return value.length ? value.join("、") : "空队列";
  if (typeof value === "boolean") return value ? "开启" : "关闭";
  if (typeof value === "number") return value + (options?.suffix ?? "");
  return value || "—";
}
