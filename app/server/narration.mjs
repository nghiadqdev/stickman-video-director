/**
 * Timeline and narration assembly.
 *
 * Timing is derived from the actual normalized WAV durations (ffprobe), never
 * from word counts, so captions and shots stay in sync with the real audio.
 */
import path from 'node:path';
import { concatWavs, makeSilence, probeAudio } from './audio.mjs';
import { ensureDir, round, writeJson } from './util.mjs';

export function gapAfter(segment, next, cfg) {
  if (!next) return cfg.tail;
  if (/[?？]\s*$/.test(segment.text)) return cfg.gapAfterQuestion;
  if (segment.speaker === next.speaker) return cfg.gapSameSpeaker;
  return cfg.gapOtherSpeaker;
}

export function planNarration({ segments, cfg }) {
  if (!segments.length) return { cues: [], total: round(cfg.lead + cfg.tail, 3) };
  let cursor = cfg.lead;
  const cues = [];
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const start = round(cursor, 3);
    const end = round(start + segment.duration, 3);
    cues.push({
      index: segment.index,
      speaker: segment.speaker,
      voice: segment.voice,
      text: segment.text,
      start,
      end,
      duration: round(end - start, 3),
    });
    cursor = end + gapAfter(segment, segments[i + 1], cfg);
  }
  return { cues, total: round(cursor, 3) };
}

async function silenceAt(bins, projectDir, seconds, sampleRate) {
  const ms = Math.round(seconds * 1000);
  const file = path.join(projectDir, 'audio', 'silence', `${ms}ms.wav`);
  await makeSilence(bins, file, seconds, { sampleRate });
  return file;
}

/**
 * Concatenate lead silence + every line + gaps + tail into narration.wav.
 */
export async function buildNarration({ bins, projectDir, segments, cfg }) {
  const plan = planNarration({ segments, cfg });
  ensureDir(projectDir);

  const files = [];
  files.push(await silenceAt(bins, projectDir, cfg.lead, cfg.sampleRate));
  for (let i = 0; i < segments.length; i += 1) {
    files.push(segments[i].file);
    const gap = i < segments.length - 1 ? gapAfter(segments[i], segments[i + 1], cfg) : cfg.tail;
    files.push(await silenceAt(bins, projectDir, gap, cfg.sampleRate));
  }

  const outFile = path.join(projectDir, 'narration.wav');
  await concatWavs(bins, outFile, files, { sampleRate: cfg.sampleRate });
  const final = await probeAudio(bins, outFile);
  const drift = round(final.duration - plan.total, 3);

  writeJson(path.join(projectDir, 'captions.json'), {
    schema: 1,
    method: 'concat:exact-line-durations',
    lead: cfg.lead,
    tail: cfg.tail,
    duration: final.duration,
    duration_exact: final.durationExact ?? final.duration,
    cues: plan.cues,
  });

  return {
    file: outFile,
    duration: final.duration,
    duration_exact: final.durationExact ?? final.duration,
    planned: plan.total,
    drift,
    cues: plan.cues,
    gap_seconds: {
      same_speaker: cfg.gapSameSpeaker,
      other_speaker: cfg.gapOtherSpeaker,
      after_question: cfg.gapAfterQuestion,
      lead: cfg.lead,
      tail: cfg.tail,
    },
  };
}
