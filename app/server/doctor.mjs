/**
 * Environment check used by /health, the CLI doctor and the UI status panel.
 * Every check returns {ok, value, hint} and never throws.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, DATA_ROOT, FONT_DIR, SKILL_ROOT } from './config.mjs';
import { resolveBinaries } from './binaries.mjs';
import { health, listVoices } from './tts.mjs';
import { FONTS, coverageSummary, entryFor } from './glyphs.mjs';
import { diskFreeBytes, ensureDir, humanBytes } from './util.mjs';

const REQUIRED_PROPS = [
  'idea-bulb-crayon.png',
  'calendar-crayon.png',
  'camera-handdrawn.png',
  'youtube-crayon.png',
  'clapper-crayon.png',
  'script-page-crayon.png',
  'idea-note-crayon.png',
  'open-source-crayon.png',
  'character-pose-sheet-v6.png',
];

function check(ok, value, hint = null, critical = true) {
  return { ok: Boolean(ok), value, hint, critical };
}

function writable(dir) {
  try {
    ensureDir(dir);
    const file = path.join(dir, `.write-test-${process.pid}`);
    fs.writeFileSync(file, 'ok');
    fs.rmSync(file);
    return true;
  } catch {
    return false;
  }
}

export async function doctor({ withTts = true, refreshBins = false } = {}) {
  const bins = await resolveBinaries({ refresh: refreshBins });
  const checks = {};

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.node = check(nodeMajor >= 20, process.versions.node, 'Cần Node 20 trở lên.');

  checks.ffmpeg = check(
    Boolean(bins.ffmpeg.path),
    bins.ffmpeg.version || 'không thấy',
    'Chạy: brew install ffmpeg (hoặc npm install trong app/).',
  );
  checks.ffprobe = check(
    Boolean(bins.ffprobe.path),
    bins.ffprobe.version || 'không thấy',
    'Chạy: brew install ffmpeg (hoặc npm install trong app/).',
  );

  const runtime = path.join(SKILL_ROOT, 'scripts', 'autopilot-render.mjs');
  checks.skill_runtime = check(fs.existsSync(runtime), runtime, 'Thiếu skill runtime; kiểm tra thư mục skills/.');

  const runtimeFonts = [FONTS.skillCaption, path.join(SKILL_ROOT, 'assets', 'fonts', 'Nunito.ttf')];
  checks.runtime_fonts = check(
    runtimeFonts.every((f) => fs.existsSync(f)),
    runtimeFonts.map((f) => path.basename(f)).join(', '),
    'Thiếu font của runtime.',
  );

  let studioCoverage = null;
  try {
    entryFor(FONTS.studioRegular);
    entryFor(FONTS.studioBold);
    studioCoverage = coverageSummary().filter((f) => f.file.startsWith('PlaypenSans'));
  } catch (error) {
    studioCoverage = { error: error.message };
  }
  checks.studio_font = check(
    fs.existsSync(FONTS.studioRegular) && fs.existsSync(FONTS.studioBold) && Array.isArray(studioCoverage),
    Array.isArray(studioCoverage)
      ? studioCoverage.map((f) => `${f.family} (${f.vietnamese_ok ? 'đủ dấu' : 'THIẾU DẤU'})`).join(', ')
      : 'thiếu coverage.json',
    'Chạy: python3 tools/font-coverage.py app/fonts/*.ttf',
  );

  const assetsDir = path.join(SKILL_ROOT, 'assets', 'b1');
  const missingAssets = REQUIRED_PROPS.filter((f) => !fs.existsSync(path.join(assetsDir, f)));
  checks.skill_assets = check(
    missingAssets.length === 0,
    missingAssets.length ? `thiếu: ${missingAssets.join(', ')}` : `${REQUIRED_PROPS.length} asset`,
    'Repo thiếu asset B1; chạy git status / git checkout.',
  );

  checks.data_dir = check(writable(DATA_ROOT), DATA_ROOT, 'Không ghi được vào app/data.');

  const free = diskFreeBytes(DATA_ROOT);
  checks.disk = check(
    free === null ? true : free > 1.5 * 1024 ** 3,
    free === null ? 'không đọc được' : humanBytes(free),
    'Cần thêm dung lượng: 1 phút audio ≈ 6 MB, 1 video 30 phút ≈ 1 GB.',
    false,
  );

  let tts = { ok: false, message: 'chưa kiểm tra', url: CONFIG.vieneuUrl };
  if (withTts) {
    tts = await health(CONFIG);
    if (tts.ok) {
      try {
        const voices = await listVoices(CONFIG);
        tts.voices = voices.length;
        tts.voice_sample = voices.slice(0, 5).map((v) => v.name);
      } catch (error) {
        tts.ok = false;
        tts.message = error.message;
      }
    }
  }
  checks.vieneu = check(
    tts.ok,
    tts.ok ? `${tts.voices} giọng · ${tts.url}` : tts.message,
    tts.fix || 'Chạy: cd ~/tools/VieNeu-TTS && uv run python -m apps.openai_speech',
    false,
  );

  const criticalOk = Object.values(checks).filter((c) => c.critical).every((c) => c.ok);
  const renderReady = criticalOk && checks.vieneu.ok;
  return {
    ok: criticalOk,
    render_ready: renderReady,
    checked_at: new Date().toISOString(),
    checks,
    binaries: {
      ffmpeg: { path: bins.ffmpeg.path, source: bins.ffmpeg.source },
      ffprobe: { path: bins.ffprobe.path, source: bins.ffprobe.source },
    },
    tts,
    fonts: FONT_DIR,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await doctor({ refreshBins: true });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}
