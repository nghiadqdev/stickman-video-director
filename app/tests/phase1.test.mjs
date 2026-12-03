import assert from 'node:assert/strict';
import test from 'node:test';
import { CONFIG } from '../server/config.mjs';
import { lineKey } from '../server/cache.mjs';
import { FONTS, missingChars } from '../server/glyphs.mjs';
import { gapAfter, planNarration } from '../server/narration.mjs';

const cfg = {
  ...CONFIG,
  lead: 0.1,
  tail: 0.2,
  gapSameSpeaker: 0.1,
  gapOtherSpeaker: 0.3,
  gapAfterQuestion: 0.4,
};

test('lineKey is stable and voice-sensitive', () => {
  const base = { text: 'Xin chào', voice: 'Mai Anh', model: 'm', sampleRate: 48000 };
  assert.equal(lineKey(base), lineKey({ ...base }));
  assert.notEqual(lineKey(base), lineKey({ ...base, voice: 'Adam' }));
  assert.notEqual(lineKey(base), lineKey({ ...base, text: 'Xin chào!' }));
});

test('lineKey normalises unicode but keeps the spoken text', () => {
  const composed = 'Tiếng Việt';
  const decomposed = composed.normalize('NFD');
  assert.equal(
    lineKey({ text: composed, voice: 'v', model: 'm', sampleRate: 48000 }),
    lineKey({ text: decomposed, voice: 'v', model: 'm', sampleRate: 48000 }),
  );
});

test('gaps follow speaker change, questions and tail', () => {
  const a = { speaker: 'a', text: 'Câu hỏi?' };
  const b = { speaker: 'a', text: 'Câu kể.' };
  const c = { speaker: 'b', text: 'Đáp.' };
  assert.equal(gapAfter(a, b, cfg), cfg.gapAfterQuestion);
  assert.equal(gapAfter(b, b, cfg), cfg.gapSameSpeaker);
  assert.equal(gapAfter(b, c, cfg), cfg.gapOtherSpeaker);
  assert.equal(gapAfter(b, null, cfg), cfg.tail);
});

test('planNarration produces contiguous cues ending at the planned total', () => {
  const segments = [
    { index: 0, speaker: 'a', text: 'Câu hỏi?', duration: 1 },
    { index: 1, speaker: 'b', text: 'Trả lời.', duration: 2 },
  ];
  const plan = planNarration({ segments, cfg });
  assert.equal(plan.cues[0].start, 0.1);
  assert.equal(plan.cues[0].end, 1.1);
  assert.equal(plan.cues[1].start, 1.5);
  assert.equal(plan.cues[1].end, 3.5);
  assert.equal(plan.total, 3.7);
  for (let i = 1; i < plan.cues.length; i += 1) {
    assert.ok(plan.cues[i].start > plan.cues[i - 1].end);
  }
});

test('Playpen Sans covers Vietnamese, Caveat does not', () => {
  const sample = 'ăâđơư ạ Ấ ỹ Ự Đ';
  assert.deepEqual(missingChars(FONTS.studioRegular, sample), []);
  assert.ok(missingChars(pathToCaveat(), 'ơ').includes('ơ'));
});

function pathToCaveat() {
  return new URL('../../skills/directing-stickman-videos/assets/fonts/Caveat.ttf', import.meta.url).pathname;
}

test('whitespace and combining marks are not reported as missing', () => {
  assert.deepEqual(missingChars(FONTS.studioRegular, '  \n\t'), []);
});
