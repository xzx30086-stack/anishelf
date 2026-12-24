export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  canonical_title TEXT NOT NULL,
  original_title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  cover_path TEXT,
  backdrop_path TEXT,
  year TEXT NOT NULL DEFAULT '',
  rating REAL NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  group_key TEXT NOT NULL DEFAULT '',
  metadata_locked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_series_group_key ON series(group_key);

CREATE TABLE IF NOT EXISTS seasons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  season_number INTEGER NOT NULL DEFAULT 1,
  season_type TEXT NOT NULL DEFAULT 'tv',
  title TEXT NOT NULL,
  original_title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  bgm_subject_id INTEGER,
  tmdb_id INTEGER,
  episode_offset INTEGER NOT NULL DEFAULT 0,
  total_episodes INTEGER NOT NULL DEFAULT 0,
  air_date TEXT NOT NULL DEFAULT '',
  rating REAL NOT NULL DEFAULT 0,
  cover_path TEXT,
  backdrop_path TEXT,
  collection_status INTEGER NOT NULL DEFAULT 0,
  folder_path TEXT NOT NULL DEFAULT '',
  match_source TEXT NOT NULL DEFAULT 'local',
  last_synced_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_seasons_series_id ON seasons(series_id);
CREATE INDEX IF NOT EXISTS idx_seasons_bgm_subject_id ON seasons(bgm_subject_id);
CREATE INDEX IF NOT EXISTS idx_seasons_folder_path ON seasons(folder_path);

CREATE TABLE IF NOT EXISTS episodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  episode_number REAL NOT NULL,
  sort_order REAL NOT NULL,
  is_special INTEGER NOT NULL DEFAULT 0,
  bgm_episode_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  title_cn TEXT NOT NULL DEFAULT '',
  air_date TEXT NOT NULL DEFAULT '',
  duration_seconds REAL NOT NULL DEFAULT 0,
  watch_state TEXT NOT NULL DEFAULT 'unwatched',
  last_position_seconds REAL NOT NULL DEFAULT 0,
  progress_percent REAL NOT NULL DEFAULT 0,
  watched_at INTEGER,
  bgm_synced INTEGER NOT NULL DEFAULT 0,
  thumbnail_path TEXT,
  preferred_file_id INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE(season_id, is_special, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_episodes_season_id ON episodes(season_id);

CREATE TABLE IF NOT EXISTS media_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  episode_id INTEGER NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  mtime_ms INTEGER NOT NULL DEFAULT 0,
  raw_episode_number REAL NOT NULL,
  is_special INTEGER NOT NULL DEFAULT 0,
  version_tag TEXT NOT NULL DEFAULT '',
  subgroup TEXT NOT NULL DEFAULT '',
  subtitle_paths_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_media_files_episode_id ON media_files(episode_id);
CREATE INDEX IF NOT EXISTS idx_media_files_season_id ON media_files(season_id);

CREATE TABLE IF NOT EXISTS watch_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  episode_id INTEGER NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  position_seconds REAL NOT NULL DEFAULT 0,
  duration_seconds REAL NOT NULL DEFAULT 0,
  progress_percent REAL NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  played_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_watch_history_played_at ON watch_history(played_at DESC);
CREATE INDEX IF NOT EXISTS idx_watch_history_series_id ON watch_history(series_id, played_at DESC);

CREATE TABLE IF NOT EXISTS sync_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_type TEXT NOT NULL,
  bgm_subject_id INTEGER NOT NULL,
  bgm_episode_id INTEGER,
  episode_sort REAL,
  target_status INTEGER NOT NULL,
  season_id INTEGER,
  episode_id INTEGER,
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status, created_at ASC);

CREATE TABLE IF NOT EXISTS unmatched_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folder_path TEXT NOT NULL UNIQUE,
  guessed_title TEXT NOT NULL,
  guessed_season INTEGER NOT NULL DEFAULT 1,
  sample_files_json TEXT NOT NULL DEFAULT '[]',
  file_count INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  candidates_json TEXT NOT NULL DEFAULT '[]',
  ignored INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
`
