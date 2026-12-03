/**
 * Locate ffmpeg/ffprobe.
 *
 * Order: explicit env -> app/bin -> PATH (system, preferred) -> npm static.
 * ffmpeg 6.0 static hangs on -stream_loop with the runtime's filter graph, so a
 * Homebrew/system build is preferred whenever one exists.
 * The renderer reads FFMPEG/FFPROBE from the environment at import time, so
 * applyRuntimeEnv() must run before the skill runtime is imported.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BIN_DIR, CONFIG } from './config.mjs';

let cached = null;

function works(exe, args) {
  if (!exe) return false;
  try {
    execFileSync(exe, args, { stdio: 'ignore', timeout: 20000 });
    return true;
  } catch {
    return false;
  }
}

function versionOf(exe) {
  try {
    return execFileSync(exe, ['-version'], { encoding: 'utf8', timeout: 20000 }).split('\n')[0].trim();
  } catch {
    return null;
  }
}

async function npmBinary(name) {
  try {
    const mod = await import(name);
    const candidate = typeof mod.default === 'string' ? mod.default : mod.default?.path;
    if (candidate && fs.existsSync(candidate)) return candidate;
  } catch {
    /* optional dependency not installed */
  }
  return null;
}

function localBinary(name) {
  const exe = path.join(BIN_DIR, name);
  return fs.existsSync(exe) ? exe : null;
}

async function resolveOne(kind, envValue, npmName) {
  const attempts = [];
  if (envValue) attempts.push(['env', envValue]);
  attempts.push(['app/bin', localBinary(kind)]);
  attempts.push(['PATH', kind]);
  attempts.push(['npm', await npmBinary(npmName)]);

  for (const [source, exe] of attempts) {
    if (!exe) continue;
    if (!works(exe, ['-version'])) continue;
    return { path: exe, source, version: versionOf(exe) };
  }
  return { path: null, source: 'missing', version: null };
}

export async function resolveBinaries({ refresh = false } = {}) {
  if (cached && !refresh) return cached;
  const ffmpeg = await resolveOne('ffmpeg', CONFIG.ffmpegEnv, 'ffmpeg-static');
  const ffprobe = await resolveOne('ffprobe', CONFIG.ffprobeEnv, 'ffprobe-static');
  cached = {
    ffmpeg,
    ffprobe,
    ok: Boolean(ffmpeg.path && ffprobe.path),
    hint: 'Cài bằng: brew install ffmpeg  (hoặc để trống, app dùng bản static trong node_modules)',
  };
  return cached;
}

/**
 * Must be called before importing anything from the skill runtime.
 */
export function applyRuntimeEnv(binaries) {
  if (binaries.ffmpeg.path) process.env.FFMPEG = binaries.ffmpeg.path;
  if (binaries.ffprobe.path) process.env.FFPROBE = binaries.ffprobe.path;
}
