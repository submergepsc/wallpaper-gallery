-- 1. 全站黑名单（管理员维护，访客默认不可见且永不进入默认轮播）
CREATE TABLE IF NOT EXISTS wallpaper_blacklist (
  wallpaper_id TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 2. 壁纸扩展元数据与单张默认精调（标题、自定义标签、构图焦点、独立压暗、倍速）
CREATE TABLE IF NOT EXISTS wallpaper_meta (
  wallpaper_id TEXT PRIMARY KEY NOT NULL,
  title TEXT,
  custom_tags_json TEXT NOT NULL DEFAULT '[]',
  fit TEXT CHECK (fit IS NULL OR fit IN ('cover', 'contain', 'blur-fill')),
  focus_x REAL CHECK (focus_x IS NULL OR (focus_x >= 0 AND focus_x <= 100)),
  focus_y REAL CHECK (focus_y IS NULL OR (focus_y >= 0 AND focus_y <= 100)),
  dim_offset REAL CHECK (dim_offset IS NULL OR (dim_offset >= -50 AND dim_offset <= 60)),
  speed REAL CHECK (speed IS NULL OR (speed >= 0.25 AND speed <= 2.0)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 3. 手动合集（官方策展合集）
CREATE TABLE IF NOT EXISTS wallpaper_collections (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  wallpaper_ids_json TEXT NOT NULL DEFAULT '[]',
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 4. 智能合集（规则动态求值）
CREATE TABLE IF NOT EXISTS wallpaper_smart_collections (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 5. 场景视觉预设
CREATE TABLE IF NOT EXISTS wallpaper_presets (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 6. 自定义 GLSL 着色器
CREATE TABLE IF NOT EXISTS wallpaper_custom_shaders (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  fragment_source TEXT NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

-- 7. 站点级配置键值（首页默认轮播配置、公开隐私策略、全局修订号）
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

INSERT OR IGNORE INTO site_settings (key, value_json) VALUES
  ('state_revision', '1'),
  ('public_policy', '{"ratingVisibility":"order-only","catalogBlacklistFilter":true}');
