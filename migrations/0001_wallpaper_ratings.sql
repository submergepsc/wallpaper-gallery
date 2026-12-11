CREATE TABLE wallpaper_ratings (
  wallpaper_id TEXT PRIMARY KEY NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5)
) STRICT;

CREATE TABLE wallpaper_admin_auth (
  digest TEXT PRIMARY KEY NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('ticket', 'session')),
  expires_at INTEGER NOT NULL
) STRICT;

