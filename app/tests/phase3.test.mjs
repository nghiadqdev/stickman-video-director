import assert from 'node:assert/strict';
import test from 'node:test';
import { buildManifest, describeManifest } from '../server/manifest.mjs';
import { explain } from '../server/validate.mjs';

const CFG = { fonts: { text: '/tmp/fonts/PlaypenSans-Regular.ttf' } };

function fixture() {
  return {
    schema: 1,
    project_id: 'test',
    title: 'Test',
    duration: 6,
    durationExact: 5.9996,
    cues: [
      { index: 0, speakerId: 'a', speaker: 'A', caption: 'Một ý tưởng.', start: 0.1, end: 2.4, duration: 2.3 },
      { index: 1, speakerId: 'b', speaker: 'B', caption: 'Bắt đầu thôi.', start: 2.7, end: 6, duration: 3.3 },
    ],
    shots: [
      {
        index: 0,
        start: 0,
        end: 2.55,
        cueIndex: 0,
        caption: 'Một ý tưởng.',
        prop: { file: '@b1/idea-bulb-crayon.png', label: 'bóng đèn', keyword: 'ý tưởng' },
      },
      {
        index: 1,
        start: 2.55,
        end: 6,
        cueIndex: 1,
        caption: 'Bắt đầu thôi.',
        prop: { file: '@b1/clapper-crayon.png', label: 'clapper', keyword: 'bắt đầu' },
      },
    ],
  };
}

test('manifest keeps the B1 contract', () => {
  const manifest = buildManifest(fixture(), { projectDir: '/tmp', cfg: CFG });
  assert.equal(manifest.version, 1);
  assert.equal(manifest.style, 'B1');
  assert.equal(manifest.width, 1280);
  assert.equal(manifest.height, 720);
  assert.equal(manifest.fps, 30);
  assert.equal(manifest.voice.lead, 0);
  assert.equal(manifest.voice.tail, 0);
  assert.equal(manifest.voice.path, 'narration.wav');
  assert.equal(manifest.captions.length, 2);
  assert.equal(manifest.shots.length, 2);
  assert.equal(manifest.shots[0].start, 0);
  assert.equal(manifest.shots.at(-1).end, 6);
});

test('shots are contiguous and captions never overlap', () => {
  const manifest = buildManifest(fixture(), { projectDir: '/tmp', cfg: CFG });
  let end = 0;
  for (const shot of manifest.shots) {
    assert.ok(Math.abs(shot.start - end) < 0.002);
    assert.ok(shot.end > shot.start);
    end = shot.end;
  }
  assert.ok(Math.abs(end - 6) < 0.002);
  let previous = 0;
  for (const cue of manifest.captions) {
    assert.ok(cue.start >= previous - 0.002);
    assert.ok(cue.end > cue.start);
    previous = cue.end;
  }
});

test('every shot has one declared local motion with a story reason', () => {
  const manifest = buildManifest(fixture(), { projectDir: '/tmp', cfg: CFG });
  const ids = new Set();
  for (const shot of manifest.shots) {
    const moving = shot.layers.filter((layer) => layer.motion);
    assert.equal(moving.length, 1);
    assert.equal(moving[0].motion.role, 'prop');
    assert.ok(moving[0].motion.reason.length > 10);
    for (const layer of shot.layers) {
      assert.ok(layer.id && !ids.has(layer.id), `trùng id ${layer.id}`);
      ids.add(layer.id);
    }
  }
});

test('layers are not full-frame and keys stay inside the shot', () => {
  const manifest = buildManifest(fixture(), { projectDir: '/tmp', cfg: CFG });
  for (const shot of manifest.shots) {
    const span = shot.end - shot.start;
    for (const layer of shot.layers) {
      if (layer.type === 'image') assert.ok(layer.w < 1280 * 0.45);
      let previous = -1;
      for (const key of layer.keys) {
        assert.ok(key.t > previous, 'key times phải tăng dần');
        assert.ok(key.t <= span, `key ${key.t} vượt span ${span}`);
        previous = key.t;
      }
    }
  }
});

test('ambience is a continuous non-muted bed', () => {
  const manifest = buildManifest(fixture(), { projectDir: '/tmp', cfg: CFG });
  const bed = manifest.ambience?.[0];
  assert.ok(bed);
  assert.equal(bed.start, 0);
  // Exact value, not the rounded plan duration (which would be 6 > 5.9996).
  assert.equal(bed.end, 5.9996);
  assert.ok(bed.gain > 0 && bed.gain <= 0.2);
  // loop:false by design: the ffmpeg 6.0 static build hangs on -stream_loop with
  // this filter graph, so the bed file is generated to cover the whole film.
  assert.equal(bed.loop, false);
});

test('sfx only fires when the prop changes', () => {
  const plan = fixture();
  plan.shots[1].prop = { ...plan.shots[0].prop };
  const manifest = buildManifest(plan, { projectDir: '/tmp', cfg: CFG });
  assert.equal(manifest.sfx.length, 1);
  assert.ok(manifest.sfx[0].gain <= 0.3);
});

test('motion density adds keys without breaking order', () => {
  const plan = fixture();
  plan.shots[1].end = plan.duration;
  const base = buildManifest(plan, { projectDir: '/tmp', cfg: CFG, motionDensity: 0 });
  const dense = buildManifest(plan, { projectDir: '/tmp', cfg: CFG, motionDensity: 2 });
  const baseKeys = base.shots[1].layers.find((l) => l.type === 'image').keys.length;
  const denseKeys = dense.shots[1].layers.find((l) => l.type === 'image').keys.length;
  assert.ok(denseKeys >= baseKeys);
  for (const key of dense.shots[1].layers.find((l) => l.type === 'image').keys) {
    assert.ok(key.t >= 0 && key.t <= 6 - 2.55 + 0.001);
  }
  assert.deepEqual(describeManifest(dense), {
    shots: 2,
    captions: 2,
    layers: 4,
    moving_layers: 2,
    sfx: 2,
    duration: 6,
  });
});

test('error mapping explains runtime failures in Vietnamese', () => {
  const motion = explain('B1 principal picture inactive for over 2.5s');
  assert.equal(motion.code, 'E-MAN-18');
  assert.equal(motion.action, 'more-motion');
  assert.match(motion.fix, /keyframe/i);

  const font = explain('Missing font: /x/y.ttf');
  assert.equal(font.code, 'E-MAN-15');
  assert.equal(font.action, 'font');

  const ambience = explain('Invalid audio ambience end');
  assert.equal(ambience.code, 'E-MAN-31');
  assert.equal(ambience.action, 'rebuild');
});
