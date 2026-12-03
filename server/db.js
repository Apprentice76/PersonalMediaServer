const fs = require("fs");
const os = require("os");
const path = require("path");
const Database = require("better-sqlite3");

const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const THUMB_DIR = path.join(DATA_DIR, "thumbs");

const DEFAULT_SOURCE = path.join(os.homedir(), "Downloads", "VideoWallPapers");

function open() {
  fs.mkdirSync(THUMB_DIR, { recursive: true });
  const db = new Database(path.join(DATA_DIR, "library.db"));
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS sources (
      id INTEGER PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS videos (
      id INTEGER PRIMARY KEY,
      source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      rel_path TEXT NOT NULL,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      mtime INTEGER NOT NULL,
      duration REAL,
      thumb_state TEXT NOT NULL DEFAULT 'pending',
      thumb_error TEXT,
      missing INTEGER NOT NULL DEFAULT 0,
      discovered_at INTEGER NOT NULL,
      UNIQUE(source_id, rel_path)
    );
    CREATE TABLE IF NOT EXISTS progress (
      video_id INTEGER PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
      position REAL NOT NULL DEFAULT 0,
      last_watched_at INTEGER,
      completed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS favorites (
      video_id INTEGER PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS history (
      id INTEGER PRIMARY KEY,
      video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      position REAL NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(video_id, day)
    );
    CREATE INDEX IF NOT EXISTS idx_videos_source ON videos(source_id);
    CREATE INDEX IF NOT EXISTS idx_history_day ON history(updated_at);
  `);
  db.prepare("UPDATE videos SET thumb_state = 'pending' WHERE thumb_state = 'working'").run();
  const cols = db.prepare("PRAGMA table_info(videos)").all().map((c) => c.name);
  if (!cols.includes("birth")) db.exec("ALTER TABLE videos ADD COLUMN birth INTEGER");
  if (!cols.includes("thumb_frames")) db.exec("ALTER TABLE videos ADD COLUMN thumb_frames INTEGER");
  db.exec(`
    UPDATE videos
    SET thumb_state = 'pending', thumb_error = NULL
    WHERE missing = 0
      AND thumb_state = 'ready'
      AND thumb_frames IS NULL
      AND duration >= 1485
  `);

  const count = db.prepare("SELECT COUNT(*) AS n FROM sources").get().n;
  if (count === 0 && fs.existsSync(DEFAULT_SOURCE)) {
    db.prepare(
      "INSERT INTO sources (path, name, created_at) VALUES (?, ?, ?)"
    ).run(DEFAULT_SOURCE, path.basename(DEFAULT_SOURCE), Date.now());
  }
  return db;
}

module.exports = { open, DATA_DIR, THUMB_DIR, ROOT };
