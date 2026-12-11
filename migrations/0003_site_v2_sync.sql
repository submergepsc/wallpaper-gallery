-- Personal cloud data uses an account-scoped key from the first migration.
CREATE TABLE IF NOT EXISTS user_favorites (
  user_id TEXT NOT NULL,
  wallpaper_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, wallpaper_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_user_favorites_user_time
  ON user_favorites (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_hidden (
  user_id TEXT NOT NULL,
  wallpaper_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, wallpaper_id)
) STRICT;

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, key)
) STRICT;

INSERT OR IGNORE INTO site_settings (key, value_json) VALUES
  ('public_policy', '{"ratingVisibility":"order-only","catalogBlacklistFilter":true,"showOwnerFavorites":false}');
