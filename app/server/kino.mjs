/**
 * Thin wrapper around the Stickman Kino CLI (visual engine).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandHome } from './env.mjs';
import { StudioError } from './util.mjs';

export function kinoDir() {
  return expandHome(process.env.KINO_DIR || path.join(os.homedir(), 'tools', 'stickman-kino'));
}

export function kinoBin() {
  return path.join(kinoDir(), 'bin', 'stickman.mjs');
}

export function kinoAvailable() {
  return fs.existsSync(kinoBin());
}

export function assertKino() {
  if (!kinoAvailable()) {
    throw new StudioError('E-KINO-01', 'Chưa cài Stickman Kino.', {
      dir: kinoDir(),
      fix: 'Xem README: git clone https://github.com/dsauce/stickman-kino ~/tools/stickman-kino && npm install && node bin/stickman.mjs setup',
    });
  }
}

export function runKino(args, { timeout = 900000 } = {}) {
  assertKino();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [kinoBin(), ...args], {
      cwd: kinoDir(),
      env: { ...process.env },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new StudioError('E-KINO-02', 'Kino chạy quá lâu.', { fix: 'Kiểm tra render hoặc giảm số cảnh.' }));
    }, timeout);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 200000) stderr = stderr.slice(-200000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout, stderr });
    });
  });
}

export async function checkFilm(filmDir) {
  return runKino(['check', filmDir], { timeout: 300000 });
}

export async function buildFilm(filmDir) {
  return runKino(['build', filmDir], { timeout: 1800000 });
}

export function kinoVersion() {
  const pkg = path.join(kinoDir(), 'package.json');
  try {
    return JSON.parse(fs.readFileSync(pkg, 'utf8')).version || null;
  } catch {
    return null;
  }
}
