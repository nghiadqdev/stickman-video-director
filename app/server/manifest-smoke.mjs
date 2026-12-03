#!/usr/bin/env node
/**
 * Phase 3 acceptance tool: plan.json -> project.json -> runtime validate.
 *
 *   node server/manifest-smoke.mjs --project plan-real
 *   node server/manifest-smoke.mjs --project plan-smoke --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, DATA_ROOT } from './config.mjs';
import { applyRuntimeEnv, resolveBinaries } from './binaries.mjs';
import { makeAmbience, probeAudio } from './audio.mjs';
import { buildManifest, describeManifest } from './manifest.mjs';
import { checkMotion } from './motion-check.mjs';
import { explain, validateLoop } from './validate.mjs';
import { readJson, writeJson } from './util.mjs';

const args = process.argv.slice(2);
const option = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};

const projectId = option('--project', 'plan-real');
const projectDir = path.join(DATA_ROOT, projectId);
const asJson = args.includes('--json');
const skipMotion = args.includes('--no-motion');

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

  const planFile = path.join(projectDir, 'plan.json');
  if (!fs.existsSync(planFile)) {
    console.error(`✗ Không thấy ${planFile}. Chạy: npm run plan -- --project ${projectId}`);
    process.exitCode = 1;
    return;
  }
  const plan = readJson(planFile);

  const voiceFile = path.join(projectDir, 'narration.wav');
  if (!fs.existsSync(voiceFile)) {
    console.error(`✗ Không thấy ${voiceFile}. Chạy lại phase 2.`);
    process.exitCode = 1;
    return;
  }
  const audio = await probeAudio(bins, voiceFile);
  if (Math.abs(audio.duration - plan.duration) > 0.06) {
    console.error(`✗ narration.wav dài ${audio.duration}s nhưng plan ghi ${plan.duration}s.`);
    console.error('  Tạo lại plan: npm run plan -- --project ' + projectId);
    process.exitCode = 1;
    return;
  }

  const ambienceFile = path.join(projectDir, 'ambience.wav');
  let ambienceReady = false;
  if (fs.existsSync(ambienceFile)) {
    try {
      const info = await probeAudio(bins, ambienceFile);
      ambienceReady = info.duration >= plan.duration + 0.05;
    } catch {
      ambienceReady = false;
    }
  }
  if (!ambienceReady) {
    // Must cover the whole film: the bundled ffmpeg 6.0 static build hangs when
    // -stream_loop is combined with the renderer's audio filter graph.
    await makeAmbience(bins, ambienceFile, {
      seconds: Math.ceil((plan.duration + 0.5) * 10) / 10,
      sampleRate: CONFIG.sampleRate,
    });
    if (!asJson) console.log('  • Đã tạo ambience.wav (room tone rất nhỏ, không phải nhạc).');
  }

  const save = (dir, manifest) => writeJson(path.join(dir, 'project.json'), manifest);
  const built = buildManifest(plan, { projectDir, cfg: CONFIG, motionDensity: 0 });
  const summary = describeManifest(built);

  if (!asJson) {
    console.log(rule('═'));
    console.log(`Dự án:   ${projectId}`);
    console.log(`Audio:   ${audio.duration}s · ${audio.sampleRate} Hz · ${audio.channels} kênh`);
    console.log(`Manifest: ${summary.shots} shot · ${summary.layers} layer · ${summary.moving_layers} layer chuyển động · ${summary.sfx} SFX`);
  }

  const result = await validateLoop({
    projectDir,
    bins,
    attempts: 3,
    build: ({ motionDensity }) =>
      buildManifest(plan, { projectDir, cfg: CONFIG, motionDensity }),
    save,
    log: ({ attempt, ok, info }) => {
      if (!asJson) {
        const label = ok ? '✓ hợp lệ' : `✗ ${info.code} · ${info.message}`;
        console.log(`  [lần ${attempt + 1}] motion_density=${attempt} → ${label}`);
      }
    },
  });

  let motion = null;
  if (result?.ok && !skipMotion) {
    applyRuntimeEnv(bins);
    try {
      motion = await checkMotion(path.join(projectDir, 'project.json'));
    } catch (error) {
      motion = { ok: false, error: error.message };
    }
    if (!asJson) {
      if (motion.ok) {
        console.log(
          `  Pixel gate:  ✓ ${motion.windows} cửa sổ · thay đổi nhỏ nhất ${motion.min_changed_pixels} px ` +
            `(ngưỡng 8)`,
        );
      } else {
        console.log(`  Pixel gate:  ✗ ${motion.error || 'không đủ pixel thay đổi'}`);
      }
    }
    if (!motion.ok) process.exitCode = 1;
  }

  if (asJson) {
    console.log(JSON.stringify({
      ok: Boolean(result?.ok),
      attempts: (result?.attempt ?? 0) + 1,
      project: projectDir,
      summary,
      report: result?.report ?? null,
      motion,
      error: result?.ok ? null : result?.info,
      stderr: result?.ok ? undefined : (result?.stderr || '').split('\n').slice(-6).join('\n'),
    }, null, 2));
  } else if (result?.ok) {
    console.log(rule('─'));
    console.log('Runtime validate: OK');
    console.log(`File: ${path.join(projectDir, 'project.json')}`);
    if (result.report) {
      console.log(`Fingerprint: ${result.report.fingerprint.slice(0, 16)}…`);
      console.log(`Duration:    ${result.report.duration}s · ${result.report.shots} shot`);
    }
    console.log('\nBước tiếp theo: render preview (Phase 4).');
  } else {
    const info = result?.info || explain(result?.stderr || '');
    console.log(rule('─'));
    console.log(`✗ Validate thất bại: ${info.code} · ${info.message}`);
    console.log(`  Cách xử lý: ${info.fix}`);
    const detail = (result?.stderr || '').trim().split('\n').filter(Boolean).slice(-6).join('\n');
    if (detail) console.log(`\n${detail}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`\n✗ ${error.code ? `[${error.code}] ` : ''}${error.message}`);
  if (error.details?.fix) console.error(`  → ${error.details.fix}`);
  process.exitCode = 1;
});
