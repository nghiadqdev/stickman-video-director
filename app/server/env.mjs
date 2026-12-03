/**
 * Loads .env from the repo root (or app/) without any dependency.
 * Node 20.12+ ships process.loadEnvFile; older env vars keep precedence.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(here, '..');
const REPO_ROOT = path.resolve(APP_ROOT, '..');

let loaded = false;

export function loadEnv() {
  if (loaded) return;
  loaded = true;
  for (const file of [path.join(REPO_ROOT, '.env'), path.join(APP_ROOT, '.env')]) {
    if (!fs.existsSync(file)) continue;
    try {
      if (typeof process.loadEnvFile === 'function') process.loadEnvFile(file);
      else parseFallback(file);
    } catch {
      parseFallback(file);
    }
  }
}

function parseFallback(file) {
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const value = match[2].replace(/^["']|["']$/g, '');
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}

export function expandHome(value) {
  if (!value) return value;
  return value.startsWith('~') ? path.join(process.env.HOME || '', value.slice(1)) : value;
}
