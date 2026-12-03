/**
 * Content-addressed cache for generated speech lines.
 *
 * A line is reused when its normalized text, voice, model and sample rate are
 * unchanged, so editing one cue never regenerates the whole video.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeLine, probeAudio, stubLine } from './audio.mjs';
import { speak } from './tts.mjs';
import { ensureDir, hashFile, readJson, round, sha256, writeJson } from './util.mjs';

export function lineKey({ text, voice, model, sampleRate }) {
  return sha256(
    JSON.stringify({
      v: 1,
      text: String(text).normalize('NFC').trim(),
      voice: String(voice).normalize('NFC'),
      model,
      sampleRate,
    }),
  );
}

export function lineFile(projectDir, key) {
  return path.join(projectDir, 'audio', 'lines', key.slice(0, 2), `${key}.wav`);
}

function metaFile(wavFile) {
  return wavFile.replace(/\.wav$/, '.json');
}

/**
 * Return a normalized 48 kHz mono WAV for this line, generating it only when
 * the cache is missing or the text/voice changed.
 */
export async function getLine({ projectDir, text, voice, mode = 'tts', bins, cfg }) {
  const key = lineKey({
    text,
    voice,
    model: mode === 'stub' ? 'stub' : cfg.vieneuModel,
    sampleRate: cfg.sampleRate,
  });
  const finalFile = lineFile(projectDir, key);
  const meta = readJson(metaFile(finalFile), null);

  if (fs.existsSync(finalFile) && meta?.sha256 === hashFile(finalFile)) {
    return { key, file: finalFile, duration: meta.duration, cached: true, mode, voice, text };
  }

  ensureDir(path.dirname(finalFile));
  const rawFile = `${finalFile}.raw.wav`;
  try {
    if (mode === 'stub') {
      await stubLine(bins, rawFile, text, { sampleRate: cfg.sampleRate });
    } else {
      await speak({ text, voice, outFile: rawFile, cfg });
    }
    const info = await normalizeLine(bins, rawFile, finalFile, { sampleRate: cfg.sampleRate });
    writeJson(metaFile(finalFile), {
      key,
      text: text.normalize('NFC'),
      voice,
      mode,
      model: mode === 'stub' ? 'stub' : cfg.vieneuModel,
      sample_rate: cfg.sampleRate,
      duration: round(info.duration, 3),
      source_duration: info.source_duration,
      trimmed: info.trimmed,
      created_at: new Date().toISOString(),
      sha256: hashFile(finalFile),
    });
    return { key, file: finalFile, duration: round(info.duration, 3), cached: false, mode, voice, text };
  } finally {
    fs.rmSync(rawFile, { force: true });
  }
}

export async function describeLine(file, bins) {
  const info = await probeAudio(bins, file);
  return info;
}
