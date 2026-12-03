import assert from 'node:assert/strict';
import test from 'node:test';
import { captionFor, normalizeText, parseScript, splitLongSentence, splitSentences } from '../server/text.mjs';
import { pickProp, planShots, validatePlan } from '../server/planner.mjs';

test('normalize keeps Vietnamese diacritics and converts typographic punctuation', () => {
  const { text } = normalizeText('  “Xin chào” – Tiếng Việt…  ');
  assert.equal(text, '"Xin chào" - Tiếng Việt...');
  assert.equal(text.normalize('NFC'), text);
});

test('normalize counts removed emoji, markdown and unknown tags', () => {
  const { text, removed } = normalizeText('**Đậm** 🎯 [thở dài] [hát] nội dung');
  assert.equal(text, 'Đậm [thở dài] nội dung');
  assert.equal(removed.emoji, 1);
  assert.deepEqual(removed.tags, ['hát']);
  assert.ok(removed.markdown >= 2);
});

test('caption strips supported tags but keeps the words', () => {
  assert.equal(captionFor('[thở dài] Mình mệt quá.'), 'Mình mệt quá.');
  assert.equal(captionFor('Không có tag.'), 'Không có tag.');
});

test('splitSentences keeps terminal punctuation', () => {
  assert.deepEqual(splitSentences('Một. Hai! Ba? Bốn'), ['Một.', 'Hai!', 'Ba?', 'Bốn']);
});

test('splitSentences does not split URLs, decimals or abbreviations', () => {
  assert.deepEqual(splitSentences('Xem tại https://example.com/video nhé.'), [
    'Xem tại https://example.com/video nhé.',
  ]);
  assert.deepEqual(splitSentences('Giá là 3.5 triệu.'), ['Giá là 3.5 triệu.']);
  assert.deepEqual(splitSentences('Ở TP.HCM có mưa.'), ['Ở TP.HCM có mưa.']);
});

test('splitLongSentence keeps connectors out of cue edges', () => {
  const limits = { maxWordsPerCue: 6, minWordsPerCue: 2, maxCharsPerCue: 240 };
  const chunks = splitLongSentence('một hai ba bốn năm và sáu bảy tám chín mười', limits);
  assert.ok(chunks.length >= 2);
  assert.ok(!/\bvà$/i.test(chunks[0]), `chunk 0 kết thúc bằng connector: ${chunks[0]}`);
  assert.ok(!/^và\b/i.test(chunks[0]), `chunk 0 bắt đầu bằng connector: ${chunks[0]}`);
});

test('splitLongSentence keeps a real Vietnamese sentence readable', () => {
  const limits = { maxWordsPerCue: 12, minWordsPerCue: 3, maxCharsPerCue: 240 };
  const sentence =
    'Khi bạn ngồi xuống, mở máy tính, rồi mở hàng chục tab, kiểm tra tin nhắn, xem thông báo, và cuối cùng là không làm gì cả, bạn đang trì hoãn.';
  const chunks = splitLongSentence(sentence, limits);
  assert.ok(chunks.length >= 2 && chunks.length <= 4, JSON.stringify(chunks));
  for (const chunk of chunks) {
    assert.ok(chunk.split(/\s+/).length <= 12, chunk);
    assert.ok(!/\b(và|rằng|nhưng|vì|nên)$/i.test(chunk), `kết thúc bằng connector: ${chunk}`);
  }
  assert.ok(chunks.some((chunk) => chunk.includes('thông báo')), JSON.stringify(chunks));
});

test('splitLongSentence enforces the word limit', () => {
  const limits = { maxWordsPerCue: 5, minWordsPerCue: 2, maxCharsPerCue: 240 };
  const sentence = Array.from({ length: 23 }, (_, i) => `từ${i + 1}`).join(' ');
  for (const chunk of splitLongSentence(sentence, limits)) {
    assert.ok(chunk.split(/\s+/).length <= 5, chunk);
  }
});

test('parseScript detects accented speakers and per-speaker cue counts', () => {
  const parsed = parseScript('Người dẫn chuyện: Mở đầu.\nMai: Chào bạn.\nMai: Mình là Mai.');
  assert.equal(parsed.speakers.length, 2);
  assert.equal(parsed.cues.length, 3);
  assert.equal(parsed.cues[0].speaker, 'Người dẫn chuyện');
  assert.equal(parsed.speakers.find((s) => s.name === 'Mai').cues, 2);
  assert.equal(parsed.cues[0].speakerId, 'nguoi_dan_chuyen');
});

test('parseScript falls back to a single narrator', () => {
  const parsed = parseScript('Xin chào. Đây là câu thứ hai.');
  assert.equal(parsed.speakers.length, 1);
  assert.equal(parsed.speakers[0].name, 'Người dẫn chuyện');
  assert.ok(parsed.warnings.some((w) => w.code === 'W-INPUT-05'));
});

test('parseScript merges short cues inside one paragraph only', () => {
  const merged = parseScript('Mai: Ừ. Được. Mình đồng ý với cách làm này.');
  assert.ok(merged.cues.every((cue) => cue.chars <= 240));
  assert.equal(merged.cues.length, 2, JSON.stringify(merged.cues.map((c) => c.text)));
  assert.equal(merged.cues[0].text, 'Ừ. Được.');

  // Line breaks are beats: keep them as separate spoken cues.
  const separate = parseScript('Mai: Ừ.\nMai: Được.');
  assert.equal(separate.cues.length, 2);
});

test('parseScript warns about numbers and heavy English', () => {
  const parsed = parseScript('Narrator: Năm 2026 có 80% người dùng youtube channel subscriber algorithm.');
  const codes = parsed.warnings.map((w) => w.code);
  assert.ok(codes.includes('W-INPUT-01'));
  assert.ok(codes.includes('W-INPUT-03'));
});

test('parseScript rejects empty input', () => {
  assert.throws(() => parseScript('   \n  '), /E-INPUT-01|rỗng/);
});

test('planShots tiles the timeline and respects the 5s limit', () => {
  const cues = [
    { index: 0, start: 0.15, end: 3.15, speaker: 'a', caption: 'Một', text: 'Một' },
    { index: 1, start: 3.5, end: 9.5, speaker: 'a', caption: 'Hai', text: 'Hai' },
  ];
  const shots = planShots({ cues, duration: 10 });
  assert.equal(shots[0].start, 0);
  assert.equal(shots[shots.length - 1].end, 10);
  for (let i = 0; i < shots.length; i += 1) {
    assert.ok(shots[i].duration <= 5);
    if (i) assert.ok(Math.abs(shots[i].start - shots[i - 1].end) < 0.002);
  }
  const plan = { duration: 10, cues, shots };
  assert.deepEqual(validatePlan(plan), { ok: true, errors: [] });
});

test('planShots splits a long cue into several shots', () => {
  const cues = [{ index: 0, start: 0.2, end: 12.2, speaker: 'a', caption: 'Dài', text: 'Dài' }];
  const shots = planShots({ cues, duration: 12.6 });
  assert.ok(shots.length >= 3);
  assert.ok(shots.every((shot) => shot.duration <= 5.001));
});

test('validatePlan reports overlaps', () => {
  const cues = [
    { index: 0, start: 0, end: 2, caption: 'a' },
    { index: 1, start: 1.5, end: 3, caption: 'b' },
  ];
  const shots = [{ index: 0, start: 0, end: 3, duration: 3 }];
  const result = validatePlan({ duration: 3, cues, shots });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.code === 'E-PLAN-03'));
});

test('pickProp follows meaning', () => {
  assert.equal(pickProp('một ý tưởng mới').file, '@b1/idea-bulb-crayon.png');
  assert.equal(pickProp('kiểm tra lịch và deadline').file, '@b1/calendar-crayon.png');
  assert.match(pickProp('không có từ khoá').file, /^@b1\//);
});

test('parseScript does not mistake a URL for a speaker', () => {
  const parsed = parseScript('Xem tại https://example.com/video\nMai: Chào bạn.');
  assert.ok(!parsed.speakers.some((s) => /^https?$/i.test(s.name)));
  assert.ok(parsed.cues.some((c) => c.caption.includes('https://example.com/video')));
});
