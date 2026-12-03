#!/usr/bin/env node
/**
 * Phase 1 acceptance tool: synthesize 3 voices x 5 Vietnamese lines, then
 * build narration.wav and print the measured timing.
 *
 *   node server/tts-smoke.mjs                # real VieNeu-TTS
 *   node server/tts-smoke.mjs --stub         # no server needed (tone audio)
 *   node server/tts-smoke.mjs --voices "Mai Anh,Adam" --lines 3
 */
import path from 'node:path';
import { CONFIG, DATA_ROOT } from './config.mjs';
import { resolveBinaries, applyRuntimeEnv } from './binaries.mjs';
import { getLine } from './cache.mjs';
import { assertCoverage, FONTS } from './glyphs.mjs';
import { buildNarration } from './narration.mjs';
import { cloneVoice, findVoice, health, listVoices } from './tts.mjs';
import { ensureDir, writeJson } from './util.mjs';

const FIXTURE = [
  'Bạn có bao giờ tự hỏi vì sao mình cứ trì hoãn?',
  'Ngày mai, ngày mai, rồi lại ngày mai.',
  'Mình có cả đống việc, nhưng lại ngồi xem video.',
  'Năm 2026, tám mươi phần trăm người nói rằng họ trì hoãn mỗi ngày.',
  'Vậy làm sao để thoát ra? [thở dài]',
];

const args = process.argv.slice(2);
const option = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};

const mode = args.includes('--stub') ? 'stub' : 'tts';
const projectId = option('--project', 'smoke');
const lineCount = Math.max(1, Math.min(FIXTURE.length, Number(option('--lines', FIXTURE.length)) || FIXTURE.length));
const voiceNames = option('--voices', 'Mai Anh,Adam,Hải Đăng')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);

// Cue tags such as [thở dài] are spoken but never shown in captions.
const captionText = (text) => text.replace(/\[[^\]]{1,20}\]/g, '').replace(/\s+/g, ' ').trim();

function line(char = '─', width = 78) {
  return char.repeat(width);
}

const isTTY = Boolean(process.stdout.isTTY);

async function main() {
  const bins = await resolveBinaries();
  if (!bins.ok) {
    console.error('✗ Thiếu ffmpeg/ffprobe.');
    console.error(`  ${bins.hint}`);
    process.exitCode = 1;
    return;
  }
  applyRuntimeEnv(bins);

  const projectDir = path.join(DATA_ROOT, projectId);
  ensureDir(projectDir);

  const sentences = FIXTURE.slice(0, lineCount).map(captionText);
  assertCoverage(FONTS.studioRegular, sentences.join(' '), 'Chữ trong cảnh');
  assertCoverage(FONTS.skillCaption, sentences.join(' '), 'Caption');

  let voices = voiceNames.map((name) => ({ id: name, name, source: mode === 'stub' ? 'stub' : 'preset' }));

  if (mode === 'tts') {
    const state = await health(CONFIG);
    if (!state.ok) {
      console.error('✗ Chưa kết nối được VieNeu-TTS.');
      console.error(`  ${state.message}`);
      console.error(`  ${state.fix}`);
      console.error('\n  Hoặc chạy thử không cần server:  node server/tts-smoke.mjs --stub');
      process.exitCode = 1;
      return;
    }

    const cloneClip = option('--clone-clip', null);
    if (cloneClip) {
      const name = option('--clone-name', 'studio_clone');
      const cloned = await cloneVoice({ name, clipFile: cloneClip, cfg: CONFIG });
      voices.push({ id: cloned.id, name: cloned.name, source: 'clone' });
      console.log(`• Đã đăng ký giọng clone: ${cloned.name}`);
    }

    const available = await listVoices(CONFIG);
    for (const [index, voice] of voices.entries()) {
      if (voice.source === 'clone') continue;
      const match = findVoice(available, voice.name);
      if (!match) {
        console.error(`✗ Không có giọng "${voice.name}" trên máy chủ.`);
        console.error(`  Giọng đang có: ${available.map((v) => v.name).join(', ')}`);
        process.exitCode = 1;
        return;
      }
      voices[index] = { ...voice, id: match.id, name: match.name, gender: match.gender };
    }
    console.log(`• VieNeu: ${available.length} giọng, dùng: ${voices.map((v) => v.name).join(', ')}`);
  } else {
    console.log('• Chế độ --stub: tạo âm thanh giả để kiểm tra pipeline (không cần VieNeu).');
  }

  const segments = [];
  let index = 0;
  const started = Date.now();
  for (const voice of voices) {
    for (const text of sentences) {
      if (isTTY) {
        process.stdout.write(
          `  ${String(index + 1).padStart(2)}/${voices.length * sentences.length} ${voice.name} · ${text.slice(0, 38)}…\r`,
        );
      }
      const result = await getLine({
        projectDir,
        text,
        voice: voice.id,
        mode,
        bins,
        cfg: CONFIG,
      });
      segments.push({
        index,
        speaker: voice.name,
        voice: voice.id,
        text,
        spoken_text: text,
        file: result.file,
        duration: result.duration,
        cached: result.cached,
      });
      index += 1;
    }
  }
  if (isTTY) process.stdout.write(' '.repeat(110) + '\r');
  else console.log(`• Đã tạo ${index} câu thoại.`);

  const narration = await buildNarration({ bins, projectDir, segments, cfg: CONFIG });

  console.log(line('═'));
  console.log('Bảng thời lượng');
  console.log(line('─'));
  console.log(' #  giọng           bắt đầu    kết thúc   giây    cache');
  for (const cue of narration.cues) {
    const segment = segments[cue.index];
    console.log(
      `${String(cue.index + 1).padStart(2)}  ${cue.speaker.padEnd(14).slice(0, 14)}  ` +
        `${cue.start.toFixed(2).padStart(8)}  ${cue.end.toFixed(2).padStart(9)}  ` +
        `${cue.duration.toFixed(2).padStart(5)}  ${segment.cached ? 'có' : 'mới'}`,
    );
  }
  console.log(line('─'));

  console.log(`Câu:           ${segments.length} (${voices.length} giọng × ${sentences.length} câu)`);
  console.log(`Thời lượng:    ${narration.duration.toFixed(3)}s (ffprobe)`);
  console.log(`Kế hoạch:      ${narration.planned.toFixed(3)}s`);
  console.log(`Lệch:          ${narration.drift.toFixed(3)}s ${Math.abs(narration.drift) <= 0.06 ? '✓' : '⚠ kiểm tra lại'}`);
  console.log(`File:          ${narration.file}`);
  console.log(`Captions:      ${narration.cues.length} cue`);
  console.log(`Thời gian tạo: ${((Date.now() - started) / 1000).toFixed(1)}s`);

  const report = {
    schema: 1,
    mode,
    created_at: new Date().toISOString(),
    voices,
    sentences,
    segments: segments.map((s) => ({ ...s, file: path.relative(projectDir, s.file) })),
    narration: {
      file: path.relative(projectDir, narration.file),
      duration: narration.duration,
      planned: narration.planned,
      drift: narration.drift,
      cues: narration.cues,
    },
    gaps: narration.gap_seconds,
  };
  writeJson(path.join(projectDir, 'report.json'), report);

  if (Math.abs(narration.drift) > 0.06) {
    console.log('\n⚠ Lệch thời lượng > 60ms — không dùng số tính tay, phải dùng ffprobe.');
    process.exitCode = 1;
  } else {
    console.log('\n✓ Phase 1 OK. Nghe thử:');
    console.log(`  open "${narration.file}"`);
  }
}

main().catch((error) => {
  console.error(`\n✗ ${error.code ? `[${error.code}] ` : ''}${error.message}`);
  if (error.details?.fix) console.error(`  → ${error.details.fix}`);
  process.exitCode = 1;
});
