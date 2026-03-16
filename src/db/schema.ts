import Database from 'better-sqlite3';

export function initializeDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT UNIQUE NOT NULL,
      filename TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK(media_type IN ('photo', 'video')),
      file_size INTEGER NOT NULL,
      partial_hash TEXT NOT NULL,
      mime_type TEXT,
      width INTEGER,
      height INTEGER,
      duration_seconds REAL,
      created_at TEXT,
      latitude REAL,
      longitude REAL,
      location_name TEXT,
      camera_make TEXT,
      camera_model TEXT,
      exif_json TEXT,
      tag_status TEXT NOT NULL DEFAULT 'pending' CHECK(tag_status IN ('pending', 'processing', 'done', 'error')),
      tag_error TEXT,
      tags_json TEXT,
      description TEXT,
      embedding BLOB,
      ingested_at TEXT NOT NULL DEFAULT (datetime('now')),
      tagged_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_assets_partial_hash ON assets(partial_hash);
    CREATE INDEX IF NOT EXISTS idx_assets_tag_status ON assets(tag_status);
    CREATE INDEX IF NOT EXISTS idx_assets_media_type ON assets(media_type);
    CREATE INDEX IF NOT EXISTS idx_assets_created_at ON assets(created_at);

    CREATE TABLE IF NOT EXISTS segments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      start_time REAL NOT NULL,
      end_time REAL NOT NULL,
      duration REAL NOT NULL,
      keyframe_path TEXT,
      tag_status TEXT NOT NULL DEFAULT 'pending' CHECK(tag_status IN ('pending', 'processing', 'done', 'error')),
      tag_error TEXT,
      tags_json TEXT,
      description TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_segments_asset_id ON segments(asset_id);
    CREATE INDEX IF NOT EXISTS idx_segments_tag_status ON segments(tag_status);

    CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    -- FTS5 virtual table for full-text search
    CREATE VIRTUAL TABLE IF NOT EXISTS assets_fts USING fts5(
      description,
      tags_json,
      location_name,
      content='assets',
      content_rowid='id'
    );

    -- Face embeddings table
    CREATE TABLE IF NOT EXISTS faces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      person_name TEXT NOT NULL,
      embedding BLOB NOT NULL,
      source_path TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_faces_person_name ON faces(person_name);

    -- Triggers to keep FTS in sync
    CREATE TRIGGER IF NOT EXISTS assets_fts_insert AFTER INSERT ON assets BEGIN
      INSERT INTO assets_fts(rowid, description, tags_json, location_name)
      VALUES (new.id, new.description, new.tags_json, new.location_name);
    END;

    CREATE TRIGGER IF NOT EXISTS assets_fts_update AFTER UPDATE OF description, tags_json, location_name ON assets BEGIN
      INSERT INTO assets_fts(assets_fts, rowid, description, tags_json, location_name)
      VALUES ('delete', old.id, old.description, old.tags_json, old.location_name);
      INSERT INTO assets_fts(rowid, description, tags_json, location_name)
      VALUES (new.id, new.description, new.tags_json, new.location_name);
    END;

    CREATE TRIGGER IF NOT EXISTS assets_fts_delete AFTER DELETE ON assets BEGIN
      INSERT INTO assets_fts(assets_fts, rowid, description, tags_json, location_name)
      VALUES ('delete', old.id, old.description, old.tags_json, old.location_name);
    END;
  `);

  return db;
}
