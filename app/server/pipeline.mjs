/**
 * Studio pipeline: script -> voices -> narration -> plan -> manifest -> render.
 * Every long step reports through the job object so the UI can show progress.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.mjs';
import { makeAmbience, probeAudio } from './audio.mjs';
import { getLine } from './cache.mjs';
import { assertCoverage, FONTS } from './glyphs.mjs';
import { buildManifest } from './manifest.mjs';
import { buildNarration } from './narration.mjs';
import { buildPlan } from './planner.mjs';
import { saveStudio } from './projects.mjs';
import { parseScript } from './text.mjs';
import { findVoice, health, listVoices } from './tts.mjs';
import { explain, validateLoop } from './validate.mjs';
import { ensureDir, fail, StudioError } from './util.mjs';

const WORKER = path.join(import.meta.dirname, 'render-worker.mjs');

function cancelled(job) {
  if (job.isCancelled()) fail('E-JOB-02', 'Đã huỷ tác vụ.');
}

function isNarrator(name) {
  return /dẫn chuyện|narrator|người kể/i.test(name);
}

/**
 * Resolve and validate the speaker -> voice mapping against the running server.
 */
export async function resolveVoices({ studio, speakers, cfg = CONFIG }) {
  const state = await health(cfg);
  if (!state.ok) {
    fail('E-TTS-01', state.message, { fix: state.fix });
  }
  const available = await listVoices(cfg);
  const pool = available.map((voice) => voice.name);
  const mapping = {};

  for (const [index, speaker] of speakers.entries()) {
    const requested = studio.voices?.[speaker.name] || null;
    if (requested) {
      const match = findVoice(available, requested);
      if (!match) {
        fail('E-TTS-03', `Không có giọng "${requested}" cho nhân vật "${speaker.name}".`, {
          available: pool.join(', '),
        });
      }
      mapping[speaker.name] = match.name;
      continue;
    }
    if (isNarrator(speaker.name)) {
      const wanted = studio.narrator_voice || pool[0];
      mapping[speaker.name] = findVoice(available, wanted)?.name || pool[0];
    } else {
      // Same default the UI shows: the speaker's position in the cast decides
      // the voice, so what the user sees is what actually gets used.
      mapping[speaker.name] = pool[(index + 1) % pool.length];
    }
  }
  return { mapping, available: pool };
}

async function ensureAmbience({ bins, projectDir, duration, cfg }) {
  const file = path.join(projectDir, 'ambience.wav');
  if (fs.existsSync(file)) {
    try {
      const info = await probeAudio(bins, file);
      if (info.duration >= duration + 0.05) return;
    } catch {
      /* rebuild below */
    }
  }
  await makeAmbience(bins, file, {
    seconds: Math.ceil((duration + 0.5) * 10) / 10,
    sampleRate: cfg.sampleRate,
  });
}

/**
 * Everything up to a validated manifest. Shared by preview and full render so
 * both use identical audio, timing and artwork.
 */
export async function prepareProject(job, { studio, projectDir, bins, cfg = CONFIG }) {
  job.emit('stage', 'Đọc kịch bản');
  const parsed = parseScript(studio.script);
  if (!parsed.cues.length) fail('E-INPUT-02', 'Kịch bản không có câu nào dùng được.');
  assertCoverage(FONTS.studioRegular, parsed.cues.map((cue) => cue.caption).join(' '), 'Chữ trong cảnh');
  assertCoverage(FONTS.skillCaption, parsed.cues.map((cue) => cue.caption).join(' '), 'Caption');
  job.setProgress(0, parsed.cues.length);

  job.emit('stage', 'Kiểm tra giọng đọc');
  const { mapping } = await resolveVoices({ studio, speakers: parsed.speakers, cfg });
  for (const cue of parsed.cues) cue.voice = mapping[cue.speaker];
  studio.voices = mapping;
  saveStudio(studio);

  job.emit('stage', 'Tạo giọng đọc', { detail: `${parsed.cues.length} câu` });
  const segments = [];
  for (const [index, cue] of parsed.cues.entries()) {
    cancelled(job);
    const line = await getLine({
      projectDir,
      text: cue.text,
      voice: cue.voice,
      mode: 'tts',
      bins,
      cfg,
    });
    segments.push({
      index,
      speaker: cue.speaker,
      voice: cue.voice,
      text: cue.text,
      file: line.file,
      duration: line.duration,
    });
    job.setProgress(index + 1, parsed.cues.length);
    job.emit('progress', `Giọng ${index + 1}/${parsed.cues.length}`);
  }

  job.emit('stage', 'Ghép lời thoại');
  const narration = await buildNarration({ bins, projectDir, segments, cfg });
  cancelled(job);

  job.emit('stage', 'Lập kế hoạch cảnh');
  const plan = buildPlan({
    projectId: studio.id,
    title: studio.title,
    parsed,
    narration,
    cfg,
  });
  if (!plan.validation.ok) {
    fail('E-PLAN-01', `Kế hoạch cảnh không hợp lệ: ${plan.validation.errors[0].message}`);
  }

  job.emit('stage', 'Sinh manifest');
  await ensureAmbience({ bins, projectDir, duration: narration.duration, cfg });
  const manifestFile = path.join(projectDir, 'project.json');
  const built = await validateLoop({
    projectDir,
    bins,
    attempts: 3,
    build: ({ motionDensity }) =>
      buildManifest(plan, { projectDir, cfg, motionDensity }),
    save: (dir, manifest) => {
      fs.writeFileSync(path.join(dir, 'project.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    },
    log: ({ attempt, ok, info }) => {
      job.emit('stage', ok ? 'Manifest hợp lệ' : `Manifest lỗi: ${info.code}`, { detail: `lần ${attempt + 1}` });
    },
  });
  if (!built?.ok) {
    const info = built?.info || { code: 'E-MAN-99', message: 'Validate thất bại.', fix: 'Xem log.' };
    fail(info.code, `${info.message} ${info.fix || ''}`.trim(), { detail: (built?.stderr || '').split('\n').slice(-4).join('\n') });
  }

  const fingerprint = built.report?.fingerprint;
  if (!fingerprint) fail('E-MAN-99', 'Không đọc được fingerprint của manifest.');
  job.emit('stage', 'Manifest sẵn sàng', { detail: fingerprint.slice(0, 12) });

  return { parsed, narration, plan, manifestFile, fingerprint, voices: mapping };
}

function renderChild(job, { manifestFile, full, seconds }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      WORKER,
      manifestFile,
      ...(full ? ['--full'] : ['--seconds', String(seconds)]),
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    job.onCancel = () => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    };

    let buffer = '';
    let report = null;
    let workerError = '';
    let stderr = '';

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
          continue;
        }
        if (event.type === 'stage') job.emit('stage', `Render: ${event.stage}`);
        else if (event.type === 'tick') job.emit('render-tick', `Đang render… ${(event.elapsed_ms / 1000).toFixed(0)}s`);
        else if (event.type === 'done') report = event.report;
        else if (event.type === 'error') workerError = event.message;
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });
    child.on('close', (code) => {
      job.onCancel = null;
      if (job.isCancelled()) {
        reject(new StudioError('E-JOB-02', 'Đã huỷ render.'));
        return;
      }
      if (code !== 0 || !report) {
        const text = `${workerError}\n${stderr}`;
        const info = explain(text);
        reject(new StudioError(info.code, `${info.message} ${info.fix}`.trim(), {
          detail: text.trim().split('\n').filter(Boolean).slice(-5).join('\n'),
        }));
        return;
      }
      resolve(report);
    });
  });
}

export async function runPreview(job, { studio, projectDir, bins, cfg = CONFIG }) {
  ensureDir(projectDir);
  const prepared = await prepareProject(job, { studio, projectDir, bins, cfg });
  const seconds = Math.min(cfg.previewSeconds, prepared.plan.duration);

  job.emit('stage', 'Render preview');
  job.setProgress(0, 1);
  const report = await renderChild(job, {
    manifestFile: prepared.manifestFile,
    full: false,
    seconds,
  });

  studio.fingerprint = prepared.fingerprint;
  studio.approval = null;
  studio.stage = 'preview_ready';
  studio.warnings = prepared.parsed.warnings;
  studio.preview = {
    file: 'output/preview.mp4',
    duration: report.duration,
    seconds,
    at: new Date().toISOString(),
    sha256: report.output_sha256,
    captions: report.caption_count,
  };
  saveStudio(studio);

  return {
    kind: 'preview',
    fingerprint: prepared.fingerprint,
    preview: studio.preview,
    plan: {
      duration: prepared.plan.duration,
      shots: prepared.plan.shots.length,
      cues: prepared.plan.cues.length,
      speakers: prepared.parsed.speakers,
    },
    warnings: prepared.parsed.warnings,
    voices: prepared.voices,
    report: {
      frames: report.frames,
      duration: report.duration,
      sha256: report.output_sha256,
      visual_acceptance: report.visual_acceptance,
    },
  };
}

export async function runFull(job, { studio, projectDir, bins, cfg = CONFIG }) {
  if (!studio.approval || studio.approval.fingerprint !== studio.fingerprint) {
    fail('E-APPROVAL-01', 'Cần duyệt đúng bản preview hiện tại trước khi render toàn bộ.', {
      fix: 'Xem preview rồi bấm "Tôi đã xem và duyệt".',
    });
  }
  ensureDir(projectDir);

  // Rebuild so the film matches the approved fingerprint; TTS and rendered
  // shots are cached, so unchanged work is not repeated.
  const prepared = await prepareProject(job, { studio, projectDir, bins, cfg });
  if (prepared.fingerprint !== studio.approval.fingerprint) {
    studio.approval = null;
    saveStudio(studio);
    fail('E-APPROVAL-02', 'Nội dung đã thay đổi so với bản đã duyệt. Hãy tạo và duyệt lại preview.');
  }

  job.emit('stage', 'Render toàn bộ phim');
  const report = await renderChild(job, {
    manifestFile: prepared.manifestFile,
    full: true,
  });

  studio.stage = 'done';
  studio.film = {
    file: 'output/film.mp4',
    duration: report.duration,
    at: new Date().toISOString(),
    sha256: report.output_sha256,
    captions: report.caption_count,
  };
  saveStudio(studio);

  return {
    kind: 'film',
    fingerprint: prepared.fingerprint,
    film: studio.film,
    plan: {
      duration: prepared.plan.duration,
      shots: prepared.plan.shots.length,
      cues: prepared.plan.cues.length,
    },
    report: {
      frames: report.frames,
      duration: report.duration,
      sha256: report.output_sha256,
      visual_acceptance: report.visual_acceptance,
    },
  };
}


/**
 * AI Director path: DeepSeek writes scenes.js, Stickman Kino renders.
 * The delivered MP4 lives inside the project so the existing media route serves it.
 */
export async function runKino(job, { studio, projectDir, bins, options = {}, cfg = CONFIG }) {
  if (!studio.script || !studio.script.trim()) fail('E-INPUT-01', 'Kịch bản rỗng.');
  const { directFilm } = await import('./director.mjs');
  job.emit('stage', 'AI Director: chuẩn bị');
  const result = await directFilm({
    script: studio.script,
    title: studio.title,
    projectId: studio.id,
    theme: options.theme || 'auto',
    music: options.music || 'auto',
    voiceMap: studio.voices || {},
    deliveryDir: path.join(projectDir, 'kino'),
    log: (line) => {
      const text = String(line || '').trim();
      if (!text) return;
      if (/^c\d+\s/.test(text)) {
        job.emit('progress', text);
        return;
      }
      job.emit('stage', text.length > 140 ? `${text.slice(0, 137)}…` : text);
    },
  });
  cancelled(job);
  const info = await probeAudio(bins, result.delivered);
  studio.kino = {
    file: 'kino/film.mp4',
    duration: info.duration,
    at: new Date().toISOString(),
    cast: result.cast,
    filmDir: result.filmDir,
    subtitle: result.subtitles?.file || null,
    usage: result.usage || null,
  };
  studio.stage = 'kino_done';
  saveStudio(studio);
  return { kind: 'kino', kino: studio.kino, cast: result.cast, usage: result.usage || null };
}

/**
 * Casting only (no render). Uses the AI when configured, otherwise the
 * deterministic default so the UI can always show something.
 */
export async function previewCast({ studio, cfg = CONFIG }) {
  if (!studio.script || !studio.script.trim()) fail('E-INPUT-01', 'Kịch bản rỗng.');
  const parsed = parseScript(studio.script);
  const { chooseCast } = await import('./director.mjs');
  const cast = await chooseCast({ parsed, script: studio.script });
  studio.kino = { ...(studio.kino || {}), cast };
  saveStudio(studio);
  return { cast, speakers: parsed.speakers };
}
