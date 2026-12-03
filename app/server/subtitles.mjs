/**
 * Semantic subtitles for Kino films.
 *
 * Kino's own burned-in captions chunk by word count and crossfade at
 * boundaries, which both looks glitchy and trips the layout checker. We turn
 * them off, then build an SRT from our own cue split and Kino's real clip
 * timing (film.js).
 */
import fs from 'node:fs';
import path from 'node:path';

const pad = (n, size = 2) => String(n).padStart(size, '0');

export function srtTime(seconds, comma = true) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rest = ms % 1000;
  return `${pad(h)}:${pad(m)}:${pad(s)}${comma ? ',' : '.'}${pad(rest, 3)}`;
}

export function readFilmMeta(filmDir) {
  const file = path.join(filmDir, 'film.js');
  const text = fs.readFileSync(file, 'utf8');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('film.js không hợp lệ');
  return JSON.parse(text.slice(start, end + 1));
}

function wordCount(text) {
  return Math.max(1, String(text).trim().split(/\s+/).filter(Boolean).length);
}

/**
 * Cue splitting can stop mid-phrase ("…hơn mục" / "tiêu dài hạn."). For
 * subtitles, merge fragments until a sentence ending or three cues, so each
 * line reads as a whole phrase.
 */
function sentenceGroups(list) {
  const groups = [];
  let current = [];
  for (const item of list) {
    current.push(item);
    const text = item.caption || item.text || '';
    if (/[.!?…]\s*$/.test(text) || current.length >= 3) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

/**
 * One subtitle line per semantic cue, timed proportionally inside the real
 * voice-over window of its clip.
 */
export function buildCues({ meta, brief }) {
  const byId = new Map((brief.clips || []).map((clip) => [clip.id, clip]));
  const cues = [];
  for (const clip of meta.clips || []) {
    const source = byId.get(clip.id);
    if (!source) continue;
    const list = source.cues?.length
      ? source.cues
      : [{ text: source.text, caption: source.caption || source.text }];
    const groups = sentenceGroups(list);
    const weights = groups.map((group) =>
      group.reduce((sum, item) => sum + wordCount(item.caption || item.text), 0),
    );
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let cursor = clip.start + (clip.voStart ?? 0.4);
    groups.forEach((group, index) => {
      const span = (clip.voDuration || clip.duration) * (weights[index] / total);
      const start = cursor;
      const end = Math.min(clip.start + clip.duration, start + Math.max(0.45, span));
      const text = group
        .map((item) => (item.caption || item.text || '').trim())
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      cues.push({ start, end: Math.max(start + 0.35, end), text });
      cursor += span;
    });
  }
  return cues.filter((cue) => cue.text);
}

export function writeSubtitles({ filmDir, brief }) {
  const meta = readFilmMeta(filmDir);
  const cues = buildCues({ meta, brief });
  const srt = cues
    .map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`)
    .join('\n');
  const vtt = `WEBVTT\n\n${cues
    .map((cue) => `${srtTime(cue.start, false)} --> ${srtTime(cue.end, false)}\n${cue.text}\n`)
    .join('\n')}`;
  const srtFile = path.join(filmDir, 'film.srt');
  const vttFile = path.join(filmDir, 'film.vtt');
  fs.writeFileSync(srtFile, srt);
  fs.writeFileSync(vttFile, vtt);
  return { srt: srtFile, vtt: vttFile, cues: cues.length };
}
