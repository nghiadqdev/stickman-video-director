#!/usr/bin/env node
/**
 * Phase 4 CLI: render a 30s preview (default) or the full film, then verify the
 * encoded file with ffprobe.
 *
 *   npm run render -- --project plan-real
 *   npm run render -- --project plan-real --seconds 15
 *   npm run render -- --project plan-real --full
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, DATA_ROOT } from './config.mjs';
import { resolveBinaries } from './binaries.mjs';
import { verifyRender } from './render-check.mjs';
import { explain } from './validate.mjs';
import { humanBytes, readJson, writeJson } from './util.mjs';

const args = process.argv.slice(2);
const option = (flag, fallback) => {
  const index = args.indexOf(flag);
  if (index < 0) return fallback;
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : fallback;
};

const projectId = option('--project', 'plan-real');
const full = args.includes('--full');
const seconds = Math.min(60, Math.max(1, Number(option('--seconds', CONFIG.previewSeconds)) || CONFIG.previewSeconds));
const replace = args.includes('--replace');
const projectDir = path.join(DATA_ROOT, projectId);
const manifest = path.join(projectDir, 'project.json');

function rule(char = '─', width = 78) {
  return char.repeat(width);
}

async function probeMedia(file) {
  const bins = await resolveBinaries();
  const { run } = await import('./audio.mjs');
  const { stdout } = await run(bins.ffprobe.path, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ]);
  const data = JSON.parse(stdout);
  const video = data.streams.find((stream) => stream.codec_type === 'video');
  const audio = data.streams.find((stream) => stream.codec_type === 'audio');
  return {
    duration: Number(data.format?.duration),
    size: Number(data.format?.size),
    video: video ? { codec: video.codec_name, width: video.width, height: video.height, pix_fmt: video.pix_fmt, frames: video.nb_frames ? Number(video.nb_frames) : null } : null,
    audio: audio ? { codec: audio.codec_name, sample_rate: Number(audio.sample_rate), channels: audio.channels } : null,
  };
}

async function main() {
  if (!fs.existsSync(manifest)) {
    console.error(`✗ Không thấy ${manifest}. Chạy: npm run manifest -- --project ${projectId}`);
    process.exitCode = 1;
    return;
  }
  const plan = readJson(path.join(projectDir, 'plan.json'), null);
  const expected = plan ? (full ? plan.duration : Math.min(plan.duration, seconds)) : null;

  console.log(rule('═'));
  console.log(`Dự án:  ${projectId}`);
  console.log(`Chế độ: ${full ? 'toàn bộ phim' : `preview ${seconds}s`}`);
  console.log(`Output: ${path.join(projectDir, 'output')}`);

  const child = spawn(process.execPath, [
    path.join(import.meta.dirname, 'render-worker.mjs'),
    manifest,
    ...(full ? ['--full'] : ['--seconds', String(seconds)]),
    ...(replace ? ['--replace'] : []),
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let stderr = '';
  let done = null;
  let error = null;
  let buffer = '';

  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        console.log(line);
        continue;
      }
      if (event.type === 'start') {
        console.log(`Bắt đầu: ${event.frames} frame · ${event.fps} fps · ${event.shots} shot`);
      } else if (event.type === 'stage') {
        console.log(`  • ${event.stage} (${(event.elapsed_ms / 1000).toFixed(1)}s)`);
      } else if (event.type === 'tick') {
        process.stdout.write(`  … ${(event.elapsed_ms / 1000).toFixed(0)}s\r`);
      } else if (event.type === 'done') {
        done = event;
      } else if (event.type === 'error') {
        error = event;
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    if (stderr.length > 20000) stderr = stderr.slice(-20000);
  });

  const code = await new Promise((resolve) => child.on('close', resolve));
  process.stdout.write(' '.repeat(30) + '\r');

  if (code !== 0 || !done) {
    const text = `${error?.message || ''}\n${stderr}`;
    const info = explain(text);
    console.log(rule('─'));
    console.log(`✗ Render thất bại: ${info.code} · ${info.message}`);
    console.log(`  Cách xử lý: ${info.fix}`);
    const detail = text.trim().split('\n').filter(Boolean).slice(-5).join('\n');
    if (detail) console.log(`\n${detail}`);
    process.exitCode = 1;
    return;
  }

  const report = done.report;
  const file = report.output;
  const media = await probeMedia(file);
  const { problems } = verifyRender({ media, expected, report });

  console.log(rule('─'));
  console.log(`File:      ${file}`);
  console.log(`Thời lượng: ${media.duration.toFixed(3)}s (dự kiến ${expected ? expected.toFixed(3) : '?'}s)`);
  console.log(`Video:     ${media.video ? `${media.video.codec} ${media.video.width}x${media.video.height} ${media.video.pix_fmt}` : 'không có'}`);
  console.log(`Audio:     ${media.audio ? `${media.audio.codec} ${media.audio.sample_rate}Hz ${media.audio.channels}ch` : 'không có'}`);
  console.log(`Dung lượng: ${humanBytes(media.size)}`);
  console.log(`Thời gian render: ${(done.elapsed_ms / 1000).toFixed(1)}s`);
  console.log(`Subtitle:  ${report.output.replace(/\.mp4$/, '.srt')}`);
  console.log(`Contact:   ${report.output.replace(/\.mp4$/, '-contact-sheet.png')}`);

  const summary = {
    schema: 1,
    project: projectId,
    kind: full ? 'film' : 'preview',
    requested_seconds: full ? null : seconds,
    file,
    sha256: report.output_sha256,
    fingerprint: report.fingerprint,
    duration: media.duration,
    size: media.size,
    video: media.video,
    audio: media.audio,
    frames: report.frames,
    captions: report.caption_count,
    shots: report.shot_count,
    elapsed_ms: done.elapsed_ms,
    full_decode: report.full_decode,
    local_motion: report.local_motion ?? null,
    visual_acceptance: report.visual_acceptance ?? 'not_reviewed',
    problems,
    created_at: new Date().toISOString(),
  };
  writeJson(path.join(projectDir, 'output', 'studio-render.json'), summary);

  if (problems.length) {
    console.log(rule('─'));
    console.log('✗ Có vấn đề:');
    for (const problem of problems) console.log(`  • ${problem}`);
    process.exitCode = 1;
    return;
  }

  console.log(rule('─'));
  console.log('✓ Render OK. Xem bằng:');
  console.log(`  open "${file}"`);
  if (!full) {
    console.log('\nDuyệt xong thì render toàn bộ:');
    console.log(`  npm run render -- --project ${projectId} --full`);
  }
}

main().catch((error) => {
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
});
