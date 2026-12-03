import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyRender } from '../server/render-check.mjs';

const media = {
  duration: 29.633,
  size: 1670849,
  video: { codec: 'h264', width: 1280, height: 720, pix_fmt: 'yuv420p' },
  audio: { codec: 'aac', sample_rate: 48000, channels: 1 },
};
const report = { frames: 889, full_decode: 'pass' };

test('a complete render passes', () => {
  assert.deepEqual(verifyRender({ media, expected: 29.631, report }), { ok: true, problems: [] });
});

test('missing audio is reported', () => {
  const result = verifyRender({ media: { ...media, audio: null }, expected: 29.631, report });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /âm thanh/.test(p)));
});

test('duration drift is reported', () => {
  const result = verifyRender({ media: { ...media, duration: 24 }, expected: 29.631, report });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /lệch/.test(p)));
});

test('a tiny file is reported', () => {
  const result = verifyRender({ media: { ...media, size: 1024 }, expected: 29.631, report });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /quá nhỏ/.test(p)));
});

test('non-universal pixel format is reported', () => {
  const result = verifyRender({
    media: { ...media, video: { ...media.video, pix_fmt: 'yuv444p' } },
    expected: 29.631,
    report,
  });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /Pixel format/.test(p)));
});

test('a failed full decode is reported', () => {
  const result = verifyRender({ media, expected: 29.631, report: { ...report, full_decode: 'fail' } });
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /Decode/.test(p)));
});
