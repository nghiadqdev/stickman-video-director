/**
 * Central configuration for Stickman Studio.
 * All paths are absolute so the runtime never depends on cwd.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './env.mjs';

loadEnv();

const here = path.dirname(fileURLToPath(import.meta.url));

export const APP_ROOT = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(APP_ROOT, '..');
export const SKILL_ROOT = path.join(REPO_ROOT, 'skills', 'directing-stickman-videos');
export const DATA_ROOT = path.join(APP_ROOT, 'data');
export const FONT_DIR = path.join(APP_ROOT, 'fonts');
export const WEB_ROOT = path.join(APP_ROOT, 'web');
export const BIN_DIR = path.join(APP_ROOT, 'bin');

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const CONFIG = {
  host: '127.0.0.1',
  port: num(process.env.STUDIO_PORT, 7777),

  // VieNeu-TTS local server (uv run python -m apps.openai_speech)
  vieneuUrl: (process.env.VIENEU_URL || 'http://127.0.0.1:8000').replace(/\/+$/, ''),
  vieneuKey: process.env.VIENEU_API_KEY || '',
  vieneuModel: process.env.VIENEU_MODEL || 'vieneu-v3-turbo',

  sampleRate: 48000,
  previewSeconds: 30,
  lead: 0.15,
  tail: 0.35,

  // Pauses inserted between generated lines.
  gapSameSpeaker: 0.14,
  gapOtherSpeaker: 0.32,
  gapAfterQuestion: 0.45,

  // ffmpeg/ffprobe search order: env -> app/bin -> PATH (system) -> npm static
  ffmpegEnv: process.env.FFMPEG || '',
  ffprobeEnv: process.env.FFPROBE || '',

  fonts: {
    // Scene text / headings (Caveat has no Vietnamese glyphs; Playpen Sans does).
    text: path.join(FONT_DIR, 'PlaypenSans-Regular.ttf'),
    textBold: path.join(FONT_DIR, 'PlaypenSans-Bold.ttf'),
    // B1 landscape captions use the runtime's bundled Noto Sans, which covers Vietnamese.
    caption: path.join(SKILL_ROOT, 'assets', 'fonts', 'NotoSans.ttf'),
  },
};

export function projectDir(projectId) {
  return path.join(DATA_ROOT, projectId);
}
