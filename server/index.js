const fs = require("fs");
const path = require("path");
const express = require("express");
const { open, THUMB_DIR, ROOT } = require("./db");
const { walk, probeDuration, buildSprite, safeResolve, isInside, normalizeDir } = require("./media");

const PORT = Number(process.env.PORT) || 4731;
const HOST = "127.0.0.1";
const SCAN_MS = 15000;

const db = open();
const app = express();
app.use(express.json({ limit: "32kb" }));

const INDEX_SLOTS = 1;

const state = {
  scanning: false,
  running: [],
  lastError: null,
};

function pendingCount() {
  return db.prepare(
    "SELECT COUNT(*) AS n FROM videos WHERE missing = 0 AND thumb_state = 'pending'"
  ).get().n;
}

function scanAll() {
  if (state.scanning) return;
  state.scanning = true;
  try {
    const sources = db.prepare("SELECT * FROM sources").all();
    const insert = db.prepare(`
      INSERT INTO videos (source_id, rel_path, name, size, mtime, birth, discovered_at, thumb_state, missing)
      VALUES (@source_id, @rel_path, @name, @size, @mtime, @birth, @discovered_at, 'pending', 0)
      ON CONFLICT(source_id, rel_path) DO UPDATE SET
        name = excluded.name,
        size = excluded.size,
        mtime = excluded.mtime,
        birth = COALESCE(videos.birth, excluded.birth),
        missing = 0,
        thumb_state = CASE
          WHEN videos.size != excluded.size OR videos.mtime != excluded.mtime THEN 'pending'
          ELSE videos.thumb_state
        END,
        thumb_error = CASE
          WHEN videos.size != excluded.size OR videos.mtime != excluded.mtime THEN NULL
          ELSE videos.thumb_error
        END
    `);
    const markMissing = db.prepare(
      "UPDATE videos SET missing = 1 WHERE source_id = ? AND rel_path = ?"
    );
    const tx = db.transaction((source, files) => {
      const seen = new Set();
      for (const file of files) {
        const rel = path.relative(source.path, file);
        seen.add(rel);
        const stat = fs.statSync(file);
        insert.run({
          source_id: source.id,
          rel_path: rel,
          name: path.basename(file),
          size: stat.size,
          mtime: Math.floor(stat.mtimeMs),
          birth: Math.floor(stat.birthtimeMs || stat.mtimeMs),
          discovered_at: Date.now(),
        });
      }
      const existing = db.prepare(
        "SELECT rel_path FROM videos WHERE source_id = ? AND missing = 0"
      ).all(source.id);
      for (const row of existing) {
        if (!seen.has(row.rel_path)) markMissing.run(source.id, row.rel_path);
      }
    });
    for (const source of sources) {
      if (!fs.existsSync(source.path)) continue;
      tx(source, walk(source.path));
    }
  } catch (err) {
    state.lastError = err.message;
  } finally {
    state.scanning = false;
  }
}

function claimNext() {
  const video = db.prepare(`
    SELECT v.*, s.path AS source_path
    FROM videos v JOIN sources s ON s.id = v.source_id
    WHERE v.missing = 0 AND v.thumb_state = 'pending'
    ORDER BY v.id ASC LIMIT 1
  `).get();
  if (!video) return null;
  const claimed = db.prepare(
    "UPDATE videos SET thumb_state = 'working' WHERE id = ? AND thumb_state = 'pending'"
  ).run(video.id);
  return claimed.changes === 1 ? video : null;
}

async function indexOne() {
  const video = claimNext();
  if (!video) return false;
  const job = { id: video.id, name: video.name, started: Date.now() };
  state.running.push(job);
  const dest = path.join(THUMB_DIR, String(video.id));
  try {
    const full = safeResolve(video.source_path, video.rel_path);
    if (!full || !fs.existsSync(full)) throw new Error("File missing");
    const duration = await probeDuration(full);
    const built = await buildSprite(full, dest, duration);
    db.prepare(`
      UPDATE videos SET duration = ?, thumb_frames = ?, thumb_state = 'ready', thumb_error = NULL WHERE id = ?
    `).run(duration, built.frames, video.id);
  } catch (err) {
    db.prepare(`
      UPDATE videos SET thumb_state = 'error', thumb_error = ? WHERE id = ?
    `).run(err.message.slice(0, 400), video.id);
    state.lastError = `${video.name}: ${err.message.slice(0, 180)}`;
  } finally {
    state.lastIndexMs = Date.now() - job.started;
    state.running = state.running.filter((item) => item !== job);
  }
  return true;
}

async function worker() {
  while (await indexOne()) {}
}

function loop() {
  Promise.all(Array.from({ length: INDEX_SLOTS }, () => worker())).finally(() => {
    const wait = pendingCount() > 0 || state.running.length > 0 ? 40 : 700;
    setTimeout(loop, wait);
  });
}

const SORTS = {
  modified: "v.mtime DESC",
  added: "v.discovered_at DESC",
  name: "v.name COLLATE NOCASE ASC",
  name_desc: "v.name COLLATE NOCASE DESC",
  duration: "COALESCE(v.duration, 0) DESC",
  duration_asc: "COALESCE(v.duration, 0) ASC",
  watched: "COALESCE(p.last_watched_at, 0) DESC",
  progress: "(CASE WHEN v.duration > 0 THEN COALESCE(p.position, 0) / v.duration ELSE 0 END) DESC",
};

app.get("/api/status", (_req, res) => {
  const counts = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(thumb_state = 'ready') AS ready
    FROM videos WHERE missing = 0
  `).get();
  const pending = pendingCount();
  const total = counts.total || 0;
  const ready = counts.ready || 0;
  res.json({
    scanning: state.scanning,
    pending,
    total,
    ready,
    progress: total ? Math.round((ready / total) * 100) : 0,
    running: state.running,
    lastIndexMs: state.lastIndexMs || null,
    lastError: state.lastError,
    active: state.running.length > 0 || pending > 0 || state.scanning,
  });
});

app.get("/api/sources", (_req, res) => {
  const rows = db.prepare(`
    SELECT s.id, s.path, s.name,
      (SELECT COUNT(*) FROM videos v WHERE v.source_id = s.id AND v.missing = 0) AS count,
      (SELECT COUNT(*) FROM videos v JOIN favorites f ON f.video_id = v.id
        WHERE v.source_id = s.id AND v.missing = 0) AS favorite_count
    FROM sources s ORDER BY s.name COLLATE NOCASE
  `).all();
  res.json(rows);
});

app.post("/api/sources", (req, res) => {
  let resolved;
  try {
    resolved = normalizeDir(req.body?.path);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message || "Use a full folder path." });
  }
  const dataDir = path.resolve(ROOT, "data");
  if (isInside(dataDir, resolved)) {
    return res.status(400).json({ error: "That folder is the app data directory." });
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return res.status(400).json({ error: "Folder not found." });
  }
  try {
    const info = db.prepare(
      "INSERT INTO sources (path, name, created_at) VALUES (?, ?, ?)"
    ).run(resolved, path.basename(resolved) || resolved, Date.now());
    scanAll();
    res.json({ id: info.lastInsertRowid });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "That folder is already a source." });
    }
    res.status(500).json({ error: "Could not add source." });
  }
});

app.delete("/api/sources/:id", (req, res) => {
  const id = Number(req.params.id);
  const source = db.prepare("SELECT id FROM sources WHERE id = ?").get(id);
  if (!source) return res.status(404).json({ error: "Unknown source." });
  const ids = db.prepare("SELECT id FROM videos WHERE source_id = ?").all(id);
  db.prepare("DELETE FROM favorites WHERE video_id IN (SELECT id FROM videos WHERE source_id = ?)").run(id);
  db.prepare("DELETE FROM progress WHERE video_id IN (SELECT id FROM videos WHERE source_id = ?)").run(id);
  db.prepare("DELETE FROM history WHERE video_id IN (SELECT id FROM videos WHERE source_id = ?)").run(id);
  db.prepare("DELETE FROM videos WHERE source_id = ?").run(id);
  db.prepare("DELETE FROM sources WHERE id = ?").run(id);
  for (const row of ids) {
    fs.rmSync(path.join(THUMB_DIR, String(row.id)), { recursive: true, force: true });
  }
  res.json({ ok: true });
});

app.get("/api/videos", (req, res) => {
  const sort = SORTS[req.query.sort] || SORTS.modified;
  const q = String(req.query.q || "").trim().toLowerCase();
  const sourceId = req.query.source ? Number(req.query.source) : null;
  const favorites = req.query.favorites === "1";
  const continueWatching = req.query.continue === "1";
  const clauses = ["v.missing = 0"];
  const params = {};
  if (sourceId) {
    clauses.push("v.source_id = @source");
    params.source = sourceId;
  }
  if (favorites) clauses.push("f.video_id IS NOT NULL");
  if (continueWatching) {
    clauses.push("p.position > 5");
    clauses.push("p.completed = 0");
  }
  if (q) {
    clauses.push("instr(lower(v.name), @q) > 0");
    params.q = q;
  }
  const rows = db.prepare(`
    SELECT v.id, v.source_id, v.name, v.rel_path, v.mtime, v.birth, v.duration, v.thumb_state,
      v.thumb_frames, v.discovered_at, s.name AS source_name,
      COALESCE(p.position, 0) AS position,
      COALESCE(p.completed, 0) AS completed,
      p.last_watched_at,
      CASE WHEN f.video_id IS NULL THEN 0 ELSE 1 END AS favorite
    FROM videos v
    JOIN sources s ON s.id = v.source_id
    LEFT JOIN progress p ON p.video_id = v.id
    LEFT JOIN favorites f ON f.video_id = v.id
    WHERE ${clauses.join(" AND ")}
    ORDER BY ${sort}
  `).all(params);
  res.json(rows);
});

app.get("/api/videos/:id", (req, res) => {
  const row = db.prepare(`
    SELECT v.id, v.source_id, v.name, v.rel_path, v.mtime, v.birth, v.duration, v.thumb_state,
      v.thumb_frames, v.discovered_at, s.name AS source_name,
      COALESCE(p.position, 0) AS position,
      COALESCE(p.completed, 0) AS completed,
      p.last_watched_at,
      CASE WHEN f.video_id IS NULL THEN 0 ELSE 1 END AS favorite
    FROM videos v
    JOIN sources s ON s.id = v.source_id
    LEFT JOIN progress p ON p.video_id = v.id
    LEFT JOIN favorites f ON f.video_id = v.id
    WHERE v.id = ? AND v.missing = 0
  `).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json(row);
});

app.post("/api/videos/:id/progress", (req, res) => {
  const id = Number(req.params.id);
  const video = db.prepare("SELECT duration FROM videos WHERE id = ? AND missing = 0").get(id);
  if (!video) return res.status(404).json({ error: "Not found" });
  if (req.body == null || req.body.position == null || Number.isNaN(Number(req.body.position))) {
    return res.status(400).json({ error: "Missing position" });
  }
  const position = Math.max(0, Number(req.body.position));
  const duration = Number(req.body?.duration) || video.duration || 0;
  const completed = duration > 0 && position >= duration * 0.92 ? 1 : 0;
  const stored = completed ? 0 : position;
  db.prepare(`
    INSERT INTO progress (video_id, position, last_watched_at, completed)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET
      position = excluded.position,
      last_watched_at = excluded.last_watched_at,
      completed = excluded.completed
  `).run(id, stored, Date.now(), completed);
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  db.prepare(`
    INSERT INTO history (video_id, day, position, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(video_id, day) DO UPDATE SET
      position = excluded.position,
      updated_at = excluded.updated_at
  `).run(id, day, position, Date.now());
  if (duration && !video.duration) {
    db.prepare("UPDATE videos SET duration = ? WHERE id = ?").run(duration, id);
  }
  res.json({ ok: true, position: stored, completed });
});

function validDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(day || ""));
}

app.delete("/api/history", (req, res) => {
  const day = req.body?.day;
  const videoId = Number(req.body?.videoId);
  if (day && videoId) {
    if (!validDay(day)) return res.status(400).json({ error: "Bad date" });
    db.prepare("DELETE FROM history WHERE video_id = ? AND day = ?").run(videoId, day);
  } else if (day) {
    if (!validDay(day)) return res.status(400).json({ error: "Bad date" });
    db.prepare("DELETE FROM history WHERE day = ?").run(day);
  } else if (req.body?.all) {
    db.prepare("DELETE FROM history").run();
  } else {
    return res.status(400).json({ error: "Nothing to delete" });
  }
  res.json({ ok: true });
});

app.get("/api/history", (_req, res) => {
  const rows = db.prepare(`
    SELECT h.day, h.position, h.updated_at, v.id, v.name, v.duration, v.thumb_state, s.name AS source_name
    FROM history h
    JOIN videos v ON v.id = h.video_id
    JOIN sources s ON s.id = v.source_id
    WHERE v.missing = 0
    ORDER BY h.updated_at DESC
    LIMIT 200
  `).all();
  res.json(rows);
});

app.post("/api/videos/:id/favorite", (req, res) => {
  const id = Number(req.params.id);
  const video = db.prepare("SELECT id FROM videos WHERE id = ? AND missing = 0").get(id);
  if (!video) return res.status(404).json({ error: "Not found" });
  const on = Boolean(req.body?.on);
  if (on) {
    db.prepare("INSERT OR IGNORE INTO favorites (video_id, created_at) VALUES (?, ?)").run(id, Date.now());
  } else {
    db.prepare("DELETE FROM favorites WHERE video_id = ?").run(id);
  }
  res.json({ favorite: on });
});

app.get("/media/:id", (req, res) => {
  const row = db.prepare(`
    SELECT v.rel_path, s.path AS source_path
    FROM videos v JOIN sources s ON s.id = v.source_id
    WHERE v.id = ? AND v.missing = 0
  `).get(Number(req.params.id));
  if (!row) return res.status(404).end();
  const full = safeResolve(row.source_path, row.rel_path);
  if (!full || !fs.existsSync(full)) return res.status(404).end();
  res.sendFile(full, { acceptRanges: true });
});

app.get("/thumbs/:id/:file", (req, res) => {
  const file = req.params.file === "sprite" ? "sprite.jpg" : req.params.file === "poster" ? "poster.jpg" : null;
  if (!file) return res.status(404).end();
  const full = path.join(THUMB_DIR, String(Number(req.params.id)), file);
  if (!full.startsWith(THUMB_DIR) || !fs.existsSync(full)) return res.status(404).end();
  res.sendFile(full);
});

app.use("/vendor/roboto", express.static(path.join(ROOT, "node_modules/@fontsource/roboto")));
app.use(express.static(path.join(ROOT, "public")));

app.listen(PORT, HOST, () => {
  console.log(`Media server at http://${HOST}:${PORT}`);
  scanAll();
  setTimeout(loop, 200);
  setInterval(scanAll, SCAN_MS);
});
