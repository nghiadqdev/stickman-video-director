/**
 * Vietnamese script normalisation and cue splitting.
 *
 * Goals:
 *  - one cue per spoken phrase, short enough for a single caption line
 *  - captions never cut inside a connector ("và", "nhưng", ...)
 *  - emotion tags stay in the spoken text and disappear from captions
 *  - every transformation is explainable through a warning code
 */
import { fail } from './util.mjs';

export const LIMITS = Object.freeze({
  maxWordsPerCue: 12,
  minWordsPerCue: 3,
  maxCharsPerCue: 240,
  maxSpeakerChars: 32,
});

const ALLOWED_TAGS = new Set(['cười', 'thở dài', 'hắng giọng']);

const CONNECTORS = new Set([
  'và', 'nhưng', 'vì', 'nên', 'rằng', 'là', 'của', 'với', 'để', 'mà', 'thì',
  'khi', 'nếu', 'do', 'bởi', 'hoặc', 'hay', 'còn', 'rồi', 'tại', 'nhờ', 'về',
]);

const SPEAKER_RE = /^\s*([\p{L}][\p{L}\p{N} ._-]{0,31}?)\s*[:：]\s*(.*)$/u;

const EMOJI_RE = /\p{Extended_Pictographic}/gu;
const MARK_RE = /\p{M}/gu;

function count(text, regex) {
  return (text.match(regex) || []).length;
}

/**
 * Normalise one block of text. Returns the cleaned text plus what was removed
 * so the UI can say "đã bỏ 3 emoji" instead of silently changing the script.
 */
export function normalizeText(input) {
  const source = String(input ?? '');
  const removed = { emoji: 0, tags: [], markdown: 0, control: 0 };

  let text = source.normalize('NFC');

  // Invisible / control characters and non-breaking spaces.
  const invisible = /[\u00a0\u200b-\u200f\u202a-\u202e\ufeff\u2060]/g;
  removed.control += count(text, invisible);
  text = text.replace(invisible, ' ');
  removed.control += count(text, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g);
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

  // Typographic punctuation -> plain, so captions and TTS agree.
  text = text
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...');

  // Markdown and link syntax.
  const markdownBefore = count(text, /[*_~`#>]|\]\(/g);
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[\s>]*#{1,6}\s*/gm, '')
    .replace(/^[\s>]*[-*+]\s+/gm, '')
    .replace(/^[\s>]*\d+[.)]\s+/gm, '')
    .replace(/[*_~`]/g, '');
  removed.markdown = Math.max(0, markdownBefore - count(text, /[*_~`#>]|\]\(/g));

  // Emoji (kept out of both speech and captions).
  removed.emoji = count(text, EMOJI_RE);
  text = text.replace(EMOJI_RE, ' ');

  // Inline cue tags: only the three the engine supports survive.
  text = text.replace(/\[([^\]]{1,24})\]/g, (match, inner) => {
    const key = inner.trim().toLowerCase();
    if (ALLOWED_TAGS.has(key)) return `[${key}]`;
    removed.tags.push(inner.trim());
    return ' ';
  });

  text = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();

  return { text, removed };
}

export function captionFor(text) {
  return text
    .replace(/\[[^\]]{1,24}\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .trim();
}

const wordCount = (text) => text.trim().split(/\s+/).filter(Boolean).length;

function isConnector(word) {
  const clean = word
    .toLocaleLowerCase('vi')
    .replace(/[.,!?;:"'()\-]+$/g, '')
    .replace(/^["'()]+/g, '');
  return CONNECTORS.has(clean);
}

/**
 * Split one sentence that is too long, preferring punctuation, then words.
 * A cut never leaves a connector stranded at the start of the next cue, and
 * avoids ending a cue on a connector when a nearby boundary allows it.
 */
export function splitLongSentence(sentence, limits = LIMITS) {
  const { maxWordsPerCue: maxWords, minWordsPerCue: minWords, maxCharsPerCue: maxChars } = limits;
  const clean = sentence.trim();
  if (!clean) return [];
  if (wordCount(clean) <= maxWords && clean.length <= maxChars) return [clean];

  const words = clean.split(/\s+/);
  const minCut = Math.max(minWords, Math.ceil(maxWords / 2));
  const chunks = [];
  let cursor = 0;

  while (cursor < words.length) {
    const remaining = words.length - cursor;
    if (remaining <= maxWords) {
      chunks.push(words.slice(cursor).join(' '));
      break;
    }

    const window = words.slice(cursor, cursor + maxWords);
    let cut = window.length;
    let atPunctuation = false;
    for (let k = window.length - 1; k >= minCut - 1; k -= 1) {
      if (/[,;:]$/.test(window[k])) {
        cut = k + 1;
        atPunctuation = true;
        break;
      }
    }
    // Punctuation is a real prosodic break. Only a hard cut needs the connector
    // guard, otherwise we would slice a phrase like "thông báo," in half.
    if (!atPunctuation) {
      while (
        cut > minCut &&
        (isConnector(words[cursor + cut] || '') || isConnector(words[cursor + cut - 1] || ''))
      ) {
        cut -= 1;
      }
    }

    chunks.push(window.slice(0, cut).join(' '));
    cursor += cut;
  }

  // Character limit can still be exceeded (long words); split by words.
  const bounded = [];
  for (const chunk of chunks) {
    if (chunk.length <= maxChars) {
      bounded.push(chunk);
      continue;
    }
    let line = '';
    for (const word of chunk.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (next.length > maxChars && line) {
        bounded.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) bounded.push(line);
  }
  return bounded.filter(Boolean);
}

/**
 * Split a paragraph into sentences, keeping terminal punctuation.
 */
export function splitSentences(paragraph) {
  const text = String(paragraph).trim();
  if (!text) return [];
  const sentences = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!'.!?'.includes(ch)) continue;
    let end = i;
    while (end + 1 < text.length && '.!?'.includes(text[end + 1])) end += 1;
    let after = end + 1;
    while (after < text.length && /["'”’)\]]/.test(text[after])) after += 1;
    const terminated = after >= text.length || /\s/.test(text[after]);
    // A dot inside a URL, decimal or abbreviation is not a sentence end.
    if (!terminated) {
      i = end;
      continue;
    }
    sentences.push(text.slice(start, after).trim());
    start = after;
    i = after - 1;
  }
  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences.filter(Boolean);
}

/**
 * Merge a cue that is too short into the previous one when limits allow.
 */
function mergeShortCues(cues, limits = LIMITS) {
  const out = [];
  for (const cue of cues) {
    const previous = out[out.length - 1];
    const tooShort = wordCount(cue.text) < limits.minWordsPerCue;
    const fits =
      previous &&
      wordCount(previous.text) + wordCount(cue.text) <= limits.maxWordsPerCue &&
      previous.text.length + cue.text.length + 1 <= limits.maxCharsPerCue;
    if (tooShort && fits) {
      previous.text = `${previous.text} ${cue.text}`.replace(/\s+/g, ' ').trim();
      previous.caption = captionFor(previous.text);
      continue;
    }
    out.push(cue);
  }
  return out;
}

function slug(name) {
  const base = name
    .normalize('NFD')
    .replace(MARK_RE, '')
    .replace(/đ/gi, 'd')
    .toLocaleLowerCase('vi')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base || 'speaker';
}

function validSpeakerName(name) {
  return name.length <= LIMITS.maxSpeakerChars && !/\d/.test(name) && !/[,;:]$/.test(name);
}

/**
 * Parse a script that may use "Tên: nội dung" lines, or plain narration.
 */
export function parseScript(raw, { limits = LIMITS, knownVoices = null } = {}) {
  const { text, removed } = normalizeText(raw);
  if (!text.trim()) fail('E-INPUT-01', 'Kịch bản rỗng sau khi chuẩn hoá.');

  const lines = text.split('\n');
  const warnings = [];
  const blocks = []; // {speaker, text}
  let currentSpeaker = null;

  const seenNames = new Set();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = SPEAKER_RE.exec(trimmed);
    const candidate = match?.[1]?.trim();
    // "https://..." looks like a speaker line; reject protocol-like prefixes.
    const looksLikeUrl = /^\s*\/\//.test(match?.[2] || '') || /^(https?|ftp|mailto|file)$/i.test(candidate || '');
    if (candidate && validSpeakerName(candidate) && !looksLikeUrl) {
      seenNames.add(candidate);
      currentSpeaker = candidate;
      blocks.push({ speaker: candidate, text: match[2].trim() });
      continue;
    }
    if (currentSpeaker) {
      blocks.push({ speaker: currentSpeaker, text: trimmed });
    } else {
      blocks.push({ speaker: null, text: trimmed });
    }
  }

  const hasSpeakers = seenNames.size > 0;
  if (!hasSpeakers) {
    warnings.push({
      code: 'W-INPUT-05',
      level: 'info',
      message: 'Không thấy phân vai, dùng một giọng kể (narrator).',
    });
  }

  const speakers = new Map();
  const ensureSpeaker = (name) => {
    const key = name || 'Người dẫn chuyện';
    if (!speakers.has(key)) {
      const id = slug(key);
      let unique = id;
      let n = 2;
      while ([...speakers.values()].some((s) => s.id === unique)) {
        unique = `${id}_${n}`;
        n += 1;
      }
      speakers.set(key, { id: unique, name: key, cues: 0 });
    }
    return speakers.get(key);
  };

  const cues = [];
  for (const block of blocks) {
    const speaker = ensureSpeaker(block.speaker);
    const sentences = splitSentences(block.text);
    const blockCues = [];
    for (const sentence of sentences) {
      for (const piece of splitLongSentence(sentence, limits)) {
        const caption = captionFor(piece);
        if (!caption) continue;
        blockCues.push({
          speakerId: speaker.id,
          speaker: speaker.name,
          text: piece,
          caption,
          words: wordCount(caption),
          chars: caption.length,
        });
      }
    }
    for (const cue of mergeShortCues(blockCues, limits)) cues.push(cue);
  }

  if (!cues.length) fail('E-INPUT-02', 'Kịch bản không có câu nào dùng được.');

  cues.forEach((cue, index) => {
    cue.index = index;
    const speaker = [...speakers.values()].find((s) => s.id === cue.speakerId);
    if (speaker) speaker.cues += 1;
  });

  // ---- warnings -----------------------------------------------------------
  const joined = cues.map((c) => c.caption).join(' ');
  if (/\d/.test(joined)) {
    warnings.push({
      code: 'W-INPUT-01',
      level: 'warn',
      message: 'Có chữ số trong kịch bản — nghe lại cách đọc số (ví dụ "2026", "80%").',
    });
  }
  if (/\b(TP|Thành phố|Mr|Mrs|Ms|Dr|GS|TS|PGS|vs|etc|v\.v)\./i.test(joined)) {
    warnings.push({
      code: 'W-INPUT-02',
      level: 'warn',
      message: 'Có viết tắt — kiểm tra cách đọc tên riêng/viết tắt.',
    });
  }
  const asciiWords = joined.match(/\b[A-Za-z][A-Za-z'-]{2,}\b/g) || [];
  const totalWords = wordCount(joined);
  if (totalWords > 0 && asciiWords.length / totalWords > 0.2) {
    warnings.push({
      code: 'W-INPUT-03',
      level: 'warn',
      message: 'Có nhiều từ tiếng Anh — giọng Việt có thể đọc lơ; nghe lại trước khi duyệt.',
    });
  }
  if (removed.emoji) {
    warnings.push({ code: 'W-INPUT-04', level: 'info', message: `Đã bỏ ${removed.emoji} emoji.` });
  }
  if (removed.tags.length) {
    warnings.push({
      code: 'W-INPUT-06',
      level: 'info',
      message: `Đã bỏ thẻ không hỗ trợ: ${[...new Set(removed.tags)].join(', ')}.`,
    });
  }
  if (removed.markdown) {
    warnings.push({ code: 'W-INPUT-07', level: 'info', message: `Đã bỏ ${removed.markdown} ký tự định dạng markdown.` });
  }

  const speakerList = [...speakers.values()];
  if (hasSpeakers) {
    for (const speaker of speakerList) {
      if (speaker.cues === 1) {
        warnings.push({
          code: 'W-INPUT-08',
          level: 'warn',
          message: `Nhân vật "${speaker.name}" chỉ có 1 câu — kiểm tra lại phân vai.`,
        });
      }
    }
    if (knownVoices) {
      for (const speaker of speakerList) {
        if (!knownVoices.has(speaker.name) && !knownVoices.has(speaker.id)) {
          warnings.push({
            code: 'W-INPUT-09',
            level: 'info',
            message: `"${speaker.name}" chưa có giọng riêng; sẽ dùng giọng mặc định cho tới khi bạn chọn.`,
          });
        }
      }
    }
  }

  return {
    text,
    speakers: speakerList,
    cues,
    warnings,
    stats: {
      speakers: speakerList.length,
      cues: cues.length,
      words: cues.reduce((sum, cue) => sum + cue.words, 0),
      longestCue: cues.reduce((max, cue) => Math.max(max, cue.chars), 0),
      removed,
    },
  };
}

/**
 * Split a parsed cue list into spoken segments with a voice per speaker.
 */
export function assignVoices({ cues, speakers, voices, narratorVoice }) {
  if (!voices.length) fail('E-INPUT-03', 'Chưa có giọng nào để gán.');
  const byName = new Map();
  const hasNarrator = speakers.some((speaker) => /dẫn chuyện|narrator/i.test(speaker.name));
  // Keep the narrator's voice for the narrator when possible.
  let cursor = hasNarrator && (narratorVoice || voices[0]) === voices[0] ? 1 : 0;
  for (const speaker of speakers) {
    const explicit = speaker.voice || null;
    if (explicit) {
      byName.set(speaker.id, explicit);
      continue;
    }
    const isNarrator = /dẫn chuyện|narrator/i.test(speaker.name);
    const voice = isNarrator ? narratorVoice || voices[0] : voices[cursor++ % voices.length];
    byName.set(speaker.id, voice);
  }
  return cues.map((cue) => ({ ...cue, voice: byName.get(cue.speakerId) || voices[0] }));
}
