/**
 * Manages the VieNeu-TTS server as a child process of the studio.
 *
 * - Start/stop from the web UI
 * - Detects a server started outside the UI (does not kill what it does not own)
 * - Keeps a small log ring so a failed start is explainable
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONFIG } from './config.mjs';
import { expandHome } from './env.mjs';
import { health } from './tts.mjs';
import { fail } from './util.mjs';

// `.env` commonly stores `VIENEU_DIR=~/tools/VieNeu-TTS`; expand the tilde
// before touching the filesystem (fs does not do shell expansion).
const SERVICE_DIR = process.env.VIENEU_DIR
  ? expandHome(process.env.VIENEU_DIR)
  : path.join(os.homedir(), 'tools', 'VieNeu-TTS');
const LOG_LIMIT = 300;
const KEEP_ALIVE = process.env.STUDIO_KEEP_TTS === '1';

let child = null;
let startedAt = null;
let lastExit = null;
let starting = false;
let logs = [];

function log(stream, chunk) {
  for (const raw of String(chunk).split('\n')) {
    const text = raw.trimEnd();
    if (!text) continue;
    logs.push({ at: Date.now(), stream, text: text.slice(0, 400) });
  }
  if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT);
}

function resolveUv() {
  const explicit = process.env.UV;
  if (explicit) return explicit;
  for (const candidate of ['/opt/homebrew/bin/uv', '/usr/local/bin/uv']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'uv';
}

export function serviceDir() {
  return SERVICE_DIR;
}

export function isOwned() {
  return Boolean(child && child.exitCode === null);
}

/**
 * @param {{checkHealth?: boolean}} options
 */
export async function status({ checkHealth = true } = {}) {
  const owned = isOwned();
  let healthState = { ok: false, message: null };
  if (checkHealth) healthState = await health(CONFIG);

  const state = healthState.ok
    ? owned
      ? 'ready'
      : 'external'
    : owned
      ? 'starting'
      : lastExit
        ? 'error'
        : 'off';

  return {
    state,
    owned,
    external: !owned && healthState.ok,
    pid: owned ? child.pid : null,
    url: CONFIG.vieneuUrl,
    dir: SERVICE_DIR,
    uptime_ms: owned && startedAt ? Date.now() - startedAt : null,
    starting,
    last_exit: lastExit,
    health: { ok: healthState.ok, message: healthState.message || null },
    keep_alive: KEEP_ALIVE,
    logs: logs.slice(-30),
    hint:
      state === 'external'
        ? 'Máy chủ đang chạy nhưng không do UI khởi động — UI không tắt hộ.'
        : state === 'error'
          ? lastExit?.message || `Máy chủ thoát với mã ${lastExit?.code}.`
          : state === 'off'
            ? 'Bật máy chủ để tạo giọng đọc.'
            : null,
  };
}

export async function start() {
  if (isOwned()) return status({ checkHealth: true });

  const current = await health(CONFIG);
  if (current.ok) {
    return { ...(await status({ checkHealth: false })), external: true };
  }

  const entry = path.join(SERVICE_DIR, 'apps', 'openai_speech.py');
  if (!fs.existsSync(entry)) {
    fail('E-TTS-SVC-01', 'Chưa cài VieNeu-TTS trên máy này.', {
      dir: SERVICE_DIR,
      fix: 'Chạy: bash scripts/setup-vieneu.sh (từ thư mục repo)',
    });
  }

  lastExit = null;
  starting = true;
  logs = [];
  startedAt = Date.now();

  const proc = spawn(resolveUv(), ['run', 'python', '-m', 'apps.openai_speech'], {
    cwd: SERVICE_DIR,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child = proc;
  log('system', `Khởi động: uv run python -m apps.openai_speech (cwd ${SERVICE_DIR})`);
  proc.stdout.on('data', (chunk) => log('stdout', chunk));
  proc.stderr.on('data', (chunk) => log('stderr', chunk));
  proc.on('error', (error) => {
    lastExit = { code: 'spawn', message: `Không chạy được uv: ${error.message}`, at: Date.now() };
    child = null;
    starting = false;
    log('system', lastExit.message);
  });
  proc.on('exit', (code, signal) => {
    lastExit = { code, signal, at: Date.now() };
    child = null;
    starting = false;
    startedAt = null;
    log('system', `Máy chủ dừng (code ${code}${signal ? `, ${signal}` : ''}).`);
  });

  return status({ checkHealth: false });
}

export async function stop() {
  if (!isOwned()) {
    const current = await health(CONFIG);
    if (current.ok) {
      return { stopped: false, reason: 'external', ...(await status({ checkHealth: true })) };
    }
    return { stopped: false, reason: 'off', ...(await status({ checkHealth: false })) };
  }

  const proc = child;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const exited = new Promise((resolve) => proc.once('exit', resolve));
  proc.kill('SIGTERM');
  await Promise.race([exited, sleep(8000)]);
  if (proc.exitCode === null) {
    proc.kill('SIGKILL');
    for (let i = 0; i < 30 && proc.exitCode === null; i += 1) await sleep(100);
  }
  // A deliberate stop is not a crash: clear the exit record so status is 'off'.
  lastExit = null;
  starting = false;
  startedAt = null;
  if (proc.exitCode !== null) child = null;
  log('system', 'Đã tắt máy chủ theo yêu cầu.');
  return { stopped: true, ...(await status({ checkHealth: false })) };
}

/**
 * Called when the studio shuts down. Leaves an externally started server alone.
 */
export async function shutdown() {
  if (KEEP_ALIVE) return;
  try {
    await stop();
  } catch {
    /* best effort */
  }
}
