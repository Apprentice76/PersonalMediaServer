const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const ffmpegPath = require("ffmpeg-static");

const VIDEO_EXT = new Set([
  ".mp4", ".m4v", ".webm", ".mkv", ".mov", ".avi", ".ogv", ".mpeg", ".mpg",
]);

function isVideo(filePath) {
  return VIDEO_EXT.has(path.extname(filePath).toLowerCase());
}

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && isVideo(full)) out.push(full);
  }
  return out;
}

function run(bin, args) {
  return new Promise((resolve, reject) => {
    if (!bin) {
      reject(new Error("ffmpeg binary missing for this platform"));
      return;
    }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr.trim().slice(-500) || `exit ${code}`));
    });
  });
}

async function probeDuration(filePath) {
  if (!ffmpegPath) throw new Error("ffmpeg binary missing for this platform");
  const stderr = await new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ["-hide_banner", "-i", filePath], {
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", reject);
    child.on("close", () => resolve(err));
  });
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const n = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function frameCount(duration) {
  const dur = duration && duration > 0 ? duration : 8;
  return Math.min(48, Math.max(16, Math.round(dur / 90)));
}

async function buildSprite(filePath, destDir, duration) {
  fs.mkdirSync(destDir, { recursive: true });
  const sprite = path.join(destDir, "sprite.jpg");
  const poster = path.join(destDir, "poster.jpg");
  const dur = duration && duration > 0 ? duration : 8;
  const frames = frameCount(dur);
  const fps = (frames / dur).toFixed(6);
  await run(ffmpegPath, [
    "-y", "-i", filePath,
    "-vf", `fps=${fps},scale=320:-2,tile=${frames}x1`,
    "-frames:v", "1",
    sprite,
  ]);
  const ss = Math.max(0, dur * 0.45);
  await run(ffmpegPath, [
    "-y", "-ss", String(ss), "-i", filePath,
    "-frames:v", "1",
    "-vf", "scale=480:-2",
    poster,
  ]);
  return { sprite, poster, frames };
}

function isInside(root, candidate) {
  const base = path.resolve(root);
  const full = path.resolve(candidate);
  const from = process.platform === "win32" ? base.toLowerCase() : base;
  const to = process.platform === "win32" ? full.toLowerCase() : full;
  const rel = path.relative(from, to);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function safeResolve(sourcePath, relPath) {
  const root = path.resolve(sourcePath);
  const full = path.resolve(root, relPath);
  if (!isInside(root, full)) return null;
  return full;
}

function normalizeDir(raw) {
  let input = String(raw || "").trim().replace(/^["']|["']$/g, "");
  if (input === "~") input = os.homedir();
  else if (input.startsWith("~/") || input.startsWith("~\\")) {
    input = path.join(os.homedir(), input.slice(2));
  }
  if (!path.isAbsolute(input)) {
    const err = new Error("Use a full folder path.");
    err.status = 400;
    throw err;
  }
  const resolved = path.resolve(input);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

module.exports = {
  walk, probeDuration, buildSprite, frameCount, safeResolve, isInside, normalizeDir, isVideo,
};
