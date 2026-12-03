#!/usr/bin/env node
/**
 * Phase 2 acceptance tool: script -> cues -> narration -> shots -> plan.json.
 *
 *   node server/plan-smoke.mjs --stub
 *   node server/plan-smoke.mjs --script ./kich-ban.txt --voices "Mai Anh,Adam"
 */
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, DATA_ROOT } from './config.mjs';
import { applyRuntimeEnv, resolveBinaries } from './binaries.mjs';
import { getLine } from './cache.mjs';
import { assertCoverage, FONTS } from './glyphs.mjs';
import { buildNarration } from './narration.mjs';
import { buildPlan } from './planner.mjs';
import { assignVoices, parseScript } from './text.mjs';
import { findVoice, health, listVoices } from './tts.mjs';
import { ensureDir, writeJson } from './util.mjs';

const FIXTURE = `Người dẫn chuyện: Bạn có bao giờ tự hỏi vì sao mình cứ trì hoãn?

Mai: Mình có cả đống việc, nhưng lại ngồi xem video. [thở dài]
Mai: **Thật ra**, mình không lười. Mình chỉ sợ bắt đầu.

Người dẫn chuyện: Năm 2026, một khảo sát cho thấy 80% người trẻ nói rằng họ trì hoãn mỗi ngày.
Người dẫn chuyện: Khi bạn ngồi xuống, mở máy tính, rồi mở hàng chục tab, kiểm tra tin nhắn, xem thông báo, và cuối cùng là không làm gì cả, bạn đang trì hoãn.

Nam: Vậy thì bắt đầu bằng một việc nhỏ nhất, trong hai phút.
Người dẫn chuyện: Nghe đơn giản, nhưng hiệu quả đến bất ngờ 🎯.`;

const args = process.argv.slice(2);
const option = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};

const mode = args.includes('--stub') ? 'stub' : 'tts';
const projectId = option('--project', 'plan-smoke');
const title = option('--title', 'Vì sao ta trì hoãn');
const scriptPath = option('--script', null);
const voiceNames = option('--voices', 'Mai Anh,Adam,Hải Đăng')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);

const projectDir = path.join(DATA_ROOT, projectId);

function rule(char = '─', width = 78) {
  return char.repeat(width);
}

async function main() {
  const bins = await resolveBinaries();
  if (!bins.ok) {
    console.error('✗ Thiếu ffmpeg/ffprobe.');
    process.exitCode = 1;
    return;
  }
  applyRuntimeEnv(bins);
  ensureDir(projectDir);

  const raw = scriptPath ? fs.readFileSync(scriptPath, 'utf8') : FIXTURE;

  // ---- 1. parse -----------------------------------------------------------
  const parsed = parseScript(raw);
  console.log(rule('═'));
  console.log(`Kịch bản: ${parsed.stats.cues} cue · ${parsed.stats.words} từ · ${parsed.stats.speakers} nhân vật`);
  for (const speaker of parsed.speakers) {
    console.log(`  • ${speaker.name} (${speaker.cues} cue)`);
  }

  assertCoverage(FONTS.studioRegular, parsed.cues.map((c) => c.caption).join(' '), 'Chữ trong cảnh');
  assertCoverage(FONTS.skillCaption, parsed.cues.map((c) => c.caption).join(' '), 'Caption');

  // ---- 2. voices ----------------------------------------------------------
  let voiceList = voiceNames;
  if (mode === 'tts') {
    const state = await health(CONFIG);
    if (!state.ok) {
      console.error(`✗ ${state.message}`);
      console.error(`  ${state.fix}`);
      console.error('  Hoặc chạy: node server/plan-smoke.mjs --stub');
      process.exitCode = 1;
      return;
    }
    const available = await listVoices(CONFIG);
    voiceList = [];
    for (const name of voiceNames) {
      const match = findVoice(available, name);
      if (!match) {
        console.error(`✗ Không có giọng "${name}". Đang có: ${available.map((v) => v.name).join(', ')}`);
        process.exitCode = 1;
        return;
      }
      voiceList.push(match.name);
    }
  }

  const assigned = assignVoices({
    cues: parsed.cues,
    speakers: parsed.speakers,
    voices: voiceList,
    narratorVoice: voiceList[0],
  });
  parsed.cues = assigned;

  const mapping = new Map();
  for (const cue of assigned) {
    mapping.set(cue.speaker, cue.voice);
  }
  console.log('\nGiọng:');
  for (const [speaker, voice] of mapping) console.log(`  • ${speaker} → ${voice}`);

  // ---- 3. speech ----------------------------------------------------------
  const segments = [];
  const started = Date.now();
  const isTTY = Boolean(process.stdout.isTTY);
  for (const cue of assigned) {
    if (isTTY) process.stdout.write(`  ${cue.index + 1}/${assigned.length} ${cue.speaker}…\r`);
    const result = await getLine({
      projectDir,
      text: cue.text,
      voice: cue.voice,
      mode,
      bins,
      cfg: CONFIG,
    });
    segments.push({
      index: cue.index,
      speaker: cue.speaker,
      voice: cue.voice,
      text: cue.text,
      file: result.file,
      duration: result.duration,
    });
  }
  if (isTTY) process.stdout.write(' '.repeat(80) + '\r');
  else console.log(`\n• Đã tạo ${segments.length} câu thoại.`);

  // ---- 4. narration + plan ------------------------------------------------
  const narration = await buildNarration({ bins, projectDir, segments, cfg: CONFIG });
  const plan = buildPlan({
    projectId,
    title,
    parsed,
    narration,
    cfg: CONFIG,
  });

  writeJson(path.join(projectDir, 'script.json'), {
    schema: 1,
    project_id: projectId,
    title,
    style: 'B1',
    ratio: '16:9',
    language: 'vi',
    voices: Object.fromEntries(mapping),
    speakers: parsed.speakers,
    cues: assigned.map((c) => ({
      index: c.index,
      speaker: c.speaker,
      voice: c.voice,
      text: c.text,
      caption: c.caption,
    })),
    normalized_script: parsed.text,
    warnings: parsed.warnings,
  });
  writeJson(path.join(projectDir, 'plan.json'), plan);

  // ---- 5. report ----------------------------------------------------------
  console.log(rule('─'));
  console.log('Cue');
  console.log(' #  nhân vật          bắt đầu  kết thúc  từ  caption');
  for (const cue of plan.cues) {
    console.log(
      `${String(cue.index + 1).padStart(2)}  ${cue.speaker.padEnd(16).slice(0, 16)} ` +
        `${cue.start.toFixed(2).padStart(7)}  ${cue.end.toFixed(2).padStart(8)}  ${String(cue.words).padStart(2)}  ` +
        cue.caption.slice(0, 42),
    );
  }
  console.log(rule('─'));
  const shotLengths = plan.shots.map((shot) => shot.duration);
  console.log(`Shots:        ${plan.shots.length} (dài nhất ${Math.max(...shotLengths).toFixed(2)}s)`);
  console.log(`Thời lượng:   ${plan.duration.toFixed(3)}s`);
  console.log(`Narration:    ${narration.file}`);
  console.log(`Plan:         ${path.join(projectDir, 'plan.json')}`);
  console.log(`Tạo trong:    ${((Date.now() - started) / 1000).toFixed(1)}s`);

  if (parsed.warnings.length) {
    console.log(rule('─'));
    console.log('Cảnh báo:');
    for (const warning of parsed.warnings) {
      console.log(`  [${warning.level}] ${warning.code} · ${warning.message}`);
    }
  }

  if (!plan.validation.ok) {
    console.log('\n✗ Plan KHÔNG hợp lệ:');
    for (const error of plan.validation.errors) console.log(`  • ${error.code} ${error.message}`);
    process.exitCode = 1;
    return;
  }
  console.log('\n✓ Phase 2 OK: 0 chồng lấn, shots liền mạch, kết thúc đúng thời lượng.');
  console.log(`  Mở: ${path.join(projectDir, 'plan.json')}`);
}

main().catch((error) => {
  console.error(`\n✗ ${error.code ? `[${error.code}] ` : ''}${error.message}`);
  if (error.details?.fix) console.error(`  → ${error.details.fix}`);
  process.exitCode = 1;
});
