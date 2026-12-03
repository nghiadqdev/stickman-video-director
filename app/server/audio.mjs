/**
 * Audio helpers. Every external process failure is wrapped in a StudioError
 * with a stable code so the UI can show a actionable Vietnamese message.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, fail, round } from './util.mjs';

export function run(exe, args, { timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(Object.assign(new Error(`Quá thời gian chạy ${path.basename(exe)}`), { code: 'E-AUDIO-TIMEOUT' }));
    }, timeout);

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve({ stdout, stderr });
      const error = new Error(`${path.basename(exe)} lỗi (exit ${code}): ${stderr.trim().split('\n').slice(-2).join(' ')}`);
      error.code = 'E-AUDIO-FFMPEG';
      error.stderr = stderr;
      error.args = args;
      return reject(error);
    });
  });
}

export async function probeAudio(binaries, file) {
  if (!binaries.ffprobe.path) fail('E-ENV-01', 'Chưa tìm thấy ffprobe.', binaries.hint);
  if (!fs.existsSync(file)) fail('E-AUDIO-01', `Không thấy file âm thanh: ${file}`);
  const { stdout } = await run(binaries.ffprobe.path, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ]);
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    fail('E-AUDIO-02', `ffprobe trả dữ liệu không đọc được cho ${path.basename(file)}`);
  }
  const streams = data.streams || [];
  const audio = streams.find((s) => s.codec_type === 'audio');
  if (!audio) fail('E-AUDIO-03', `${path.basename(file)} không có luồng âm thanh.`);
  const duration = Number(audio.duration ?? data.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    fail('E-AUDIO-04', `Không đọc được thời lượng của ${path.basename(file)}.`);
  }
  return {
    file,
    // Keep the raw value: the runtime compares ambience coverage against the
    // unrounded ffprobe duration.
    duration: round(duration, 3),
    durationExact: duration,
    codec: audio.codec_name,
    sampleRate: Number(audio.sample_rate),
    channels: Number(audio.channels),
    bitRate: Number(data.format?.bit_rate || 0),
  };
}

/**
 * Trim leading/trailing silence and normalise to 48 kHz mono PCM16.
 * Falls back to a plain re-encode when trimming would remove too much audio.
 */
export async function normalizeLine(binaries, inFile, outFile, { sampleRate = 48000 } = {}) {
  ensureDir(path.dirname(outFile));
  // A streaming WAV from the TTS server can carry an unknown length header, so
  // the pre-probe is best-effort and never blocks the re-encode that fixes it.
  let before = null;
  try {
    before = await probeAudio(binaries, inFile);
  } catch {
    before = null;
  }

  const filter = [
    'silenceremove=start_periods=1:start_duration=0:start_threshold=-50dB:start_silence=0.08',
    'areverse',
    'silenceremove=start_periods=1:start_duration=0:start_threshold=-50dB:start_silence=0.08',
    'areverse',
  ].join(',');

  const tmp = `${outFile}.part`;
  const encode = async (useFilter) => {
    const args = ['-v', 'error', '-y', '-i', inFile];
    if (useFilter) args.push('-af', filter);
    args.push('-ar', String(sampleRate), '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmp);
    await run(binaries.ffmpeg.path, args);
  };

  await encode(true);
  let after = null;
  try {
    after = await probeAudio(binaries, tmp);
  } catch {
    after = null;
  }

  // A quiet recording plus an aggressive threshold can eat the line; keep the
  // untrimmed version instead of shipping a truncated sentence.
  const tooShort = !after || after.duration < Math.max(0.25, (before?.duration || 0) * 0.45);
  if (tooShort) {
    await encode(false);
    after = await probeAudio(binaries, tmp);
    after.trimmed_fallback = true;
  }
  fs.renameSync(tmp, outFile);
  return { ...after, source_duration: before?.duration ?? after.duration, trimmed: !after.trimmed_fallback };
}

export async function makeSilence(binaries, outFile, seconds, { sampleRate = 48000 } = {}) {
  if (fs.existsSync(outFile)) {
    try {
      const existing = await probeAudio(binaries, outFile);
      if (Math.abs(existing.duration - seconds) <= 0.02) return existing;
    } catch {
      /* corrupt cache entry: rebuild below */
    }
    fs.rmSync(outFile, { force: true });
  }
  ensureDir(path.dirname(outFile));
  const tmp = `${outFile}.part`;
  await run(binaries.ffmpeg.path, [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `anullsrc=r=${sampleRate}:cl=mono`,
    '-t', seconds.toFixed(3),
    '-c:a', 'pcm_s16le',
    '-f', 'wav', tmp,
  ]);
  fs.renameSync(tmp, outFile);
  return probeAudio(binaries, outFile);
}

function escapeConcatPath(file) {
  return path.resolve(file).replace(/'/g, "'\\''");
}

export async function concatWavs(binaries, outFile, files, { sampleRate = 48000 } = {}) {
  if (!files.length) fail('E-AUDIO-05', 'Không có đoạn âm thanh nào để ghép.');
  ensureDir(path.dirname(outFile));
  const listFile = `${outFile}.concat.txt`;
  fs.writeFileSync(listFile, files.map((f) => `file '${escapeConcatPath(f)}'`).join('\n') + '\n');
  const tmp = `${outFile}.part`;
  try {
    await run(binaries.ffmpeg.path, [
      '-v', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', listFile,
      '-ar', String(sampleRate), '-ac', '1', '-c:a', 'pcm_s16le',
      '-f', 'wav', tmp,
    ]);
  } finally {
    fs.rmSync(listFile, { force: true });
  }
  fs.renameSync(tmp, outFile);
  return probeAudio(binaries, outFile);
}

/**
 * Speech-shape tone used by --stub so the whole pipeline is testable without
 * the VieNeu server. Duration is derived from text length at a natural pace.
 */
export async function stubLine(binaries, outFile, text, { sampleRate = 48000 } = {}) {
  const words = Math.max(1, text.trim().split(/\s+/).length);
  const seconds = Math.min(8, Math.max(0.9, words / 3.1));
  ensureDir(path.dirname(outFile));
  const tmp = `${outFile}.part`;
  await run(binaries.ffmpeg.path, [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=${sampleRate}:duration=${seconds.toFixed(3)}`,
    '-af', 'volume=0.08',
    '-ac', '1', '-c:a', 'pcm_s16le',
    '-f', 'wav', tmp,
  ]);
  fs.renameSync(tmp, outFile);
  return probeAudio(binaries, outFile);
}

/**
 * Very quiet room tone used as the B1 ambience bed. The runtime requires a
 * continuous, non-muted bed; this is sound design, not music.
 */
export async function makeAmbience(binaries, outFile, { seconds = 12, sampleRate = 48000 } = {}) {
  ensureDir(path.dirname(outFile));
  const tmp = `${outFile}.part`;
  await run(binaries.ffmpeg.path, [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `anoisesrc=color=brown:sample_rate=${sampleRate}:amplitude=0.6:duration=${seconds}`,
    '-af', 'highpass=f=90,lowpass=f=1100,volume=0.45',
    '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', tmp,
  ]);
  fs.renameSync(tmp, outFile);
  return probeAudio(binaries, outFile);
}
