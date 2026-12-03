import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { defaultCast, validateCast, PRESETS } from '../server/casting.mjs';
import {
  extractCode,
  filmJson,
  missingScenes,
  resolveLook,
  splitClips,
  staticProblems,
  writeKinoAudioManifest,
} from '../server/director.mjs';

function cue(index, speakerId, speaker, text, words) {
  return { index, speakerId, speaker, text, caption: text, words };
}

test('splitClips merges dangling short tails into the same speaker', () => {
  const parsed = {
    cues: [
      cue(0, 'hung', 'Hùng', 'Chết rồi! Cà phê đổ hết lên áo trắng của tớ rồi!', 12),
      cue(1, 'hung', 'Hùng', 'Mọi người ngoài kia chắc chắn sẽ chỉ trỏ và cười nhạo', 11),
      cue(2, 'hung', 'Hùng', 'tớ cả ngày mất!', 4),
      cue(3, 'linh', 'Linh', 'Bình tĩnh nào, chẳng ai để ý kỹ đến vậy đâu.', 9),
    ],
  };
  const clips = splitClips(parsed);
  // The 4-word tail belongs to the same continuous speech, so it merges back:
  // one Hùng clip + one Linh clip, never a dangling 0.8s scene.
  assert.equal(clips.length, 2);
  assert.ok(clips.every((clip) => clip.words >= 6), JSON.stringify(clips.map((c) => c.words)));
  assert.deepEqual(clips.map((c) => c.id), ['c01', 'c02']);
  assert.equal(clips[0].speaker, 'Hùng');
  assert.match(clips[0].text, /tớ cả ngày mất/);
  assert.equal(clips[1].speaker, 'Linh');
});

test('splitClips keeps one speaker per clip', () => {
  const parsed = {
    cues: [
      cue(0, 'a', 'A', 'Một câu của A.', 4),
      cue(1, 'b', 'B', 'Một câu của B.', 4),
    ],
  };
  const clips = splitClips(parsed);
  assert.equal(clips.length, 2);
  assert.notEqual(clips[0].speakerId, clips[1].speakerId);
});

test('filmJson writes the file-provider contract', () => {
  const clips = [{ id: 'c01', speaker: 'A', text: 'Xin chào.' }, { id: 'c02', speaker: 'B', text: 'Tạm biệt.' }];
  const film = filmJson({ title: 'T', clips, theme: 'paper', music: 'lofi' });
  assert.equal(film.voice.provider, 'files');
  assert.equal(film.format, '16:9');
  assert.equal(film.theme, 'paper');
  assert.equal(film.clips.length, 2);
  assert.equal(film.clips[0].id, 'c01');
  assert.equal(film.clips.at(-1).tail, 2);
  // Kino's burned-in captions are disabled; our own semantic SRT is used.
  assert.equal(film.captions, false);
});

test('extractCode accepts fenced and raw output', () => {
  const fenced = '```js\nconst film = SM.film();\n```';
  assert.match(extractCode(fenced), /SM\.film\(\)/);
  assert.match(extractCode('const film = SM.film();'), /SM\.film\(\)/);
  assert.throws(() => extractCode('không phải code'), /E-DIR-02|scenes\.js/);
});

test('missingScenes reports every clip without a scene', () => {
  const code = 'const film = SM.film();\nfilm.scene("c01", sc => {});';
  assert.deepEqual(missingScenes(code, [{ id: 'c01' }, { id: 'c02' }]), ['c02']);
  assert.deepEqual(missingScenes(code, [{ id: 'c01' }]), []);
});

test('defaultCast gives the narrator glasses and distinct shirts', () => {
  const speakers = [
    { id: 'nguoi_dan_chuyen', name: 'Người dẫn chuyện', cues: 3 },
    { id: 'hung', name: 'Hùng', cues: 2 },
    { id: 'linh', name: 'Linh', cues: 2 },
  ];
  const cast = defaultCast(speakers);
  assert.equal(cast['Người dẫn chuyện'].preset, 'office');
  assert.equal(cast['Người dẫn chuyện'].glasses, true);
  const shirts = Object.values(cast).map((c) => c.shirt);
  assert.equal(new Set(shirts).size, shirts.length);
  for (const item of Object.values(cast)) assert.ok(PRESETS.includes(item.preset));
});

test('validateCast rejects unknown presets and bad colours', () => {
  const speakers = [{ id: 'a', name: 'A', cues: 1 }];
  const base = defaultCast(speakers);
  const cast = validateCast({ A: { preset: 'dragon', shirt: 'red', hair: 'mohawk', glasses: 'yes' } }, speakers);
  assert.equal(cast.A.preset, base.A.preset);
  assert.equal(cast.A.shirt, base.A.shirt);
  assert.equal(cast.A.hair, null);
  assert.equal(cast.A.glasses, base.A.glasses);

  const good = validateCast({ A: { preset: 'robot', shirt: '#112233', hair: 'bob', glasses: true } }, speakers);
  assert.equal(good.A.preset, 'robot');
  assert.equal(good.A.shirt, '#112233');
  assert.equal(good.A.hair, 'bob');
  assert.equal(good.A.glasses, true);
});

test('staticProblems rejects numeric chart data', () => {
  assert.equal(staticProblems('sc.barChart({ data: [90, 30] })').length, 1);
  assert.equal(staticProblems('sc.barChart({ data: [{ label: "a", value: 1 }] })').length, 0);
  assert.equal(staticProblems('sc.counter({ value: 5 })').length, 1);
});

test('resolveLook maps a topic to theme and music, explicit choices win', () => {
  assert.deepEqual(resolveLook({ title: 'AI và robot', script: '', theme: 'auto', music: 'auto' }), {
    theme: 'dark',
    music: 'uplifting',
  });
  assert.deepEqual(resolveLook({ title: 'Bài giảng toán', script: '', theme: 'auto', music: 'auto' }), {
    theme: 'chalkboard',
    music: 'calm-piano',
  });
  assert.deepEqual(resolveLook({ title: 'AI', script: '', theme: 'sunset', music: 'epic' }), {
    theme: 'sunset',
    music: 'epic',
  });
});

test('filmJson keeps intro/outro out of narration clips', () => {
  const clips = [{ id: 'c01', speaker: 'A', text: 'Mở đầu.' }, { id: 'c02', speaker: 'B', text: 'Kết.' }];
  const film = filmJson({ title: 'T', clips, theme: 'paper', music: 'lofi' });
  assert.equal(film.clips[0].intro, undefined);
  assert.equal(film.clips.at(-1).outro, undefined);
  assert.equal(film.music.lufs, -25);
});

test('writeKinoAudioManifest gives check the real VO durations', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kino-audio-'));
  try {
    writeKinoAudioManifest(dir, [{ id: 'c01' }, { id: 'c02' }], { c01: 2.624, c02: 3.37 });
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'assets', 'audio.json'), 'utf8'));
    assert.equal(manifest.vo.c01.duration, 2.624);
    assert.equal(manifest.vo.c02.file, 'assets/vo/c02.wav');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('staticProblems quality floor asks for context, action and camera', () => {
  const clips = [{ id: 'c01' }, { id: 'c02' }, { id: 'c03' }];
  const problems = staticProblems('const film = SM.film(); film.scene("c01", sc => {});', clips);
  assert.ok(problems.some((line) => /bối cảnh/i.test(line)));
  assert.ok(problems.some((line) => /hành động/i.test(line)));
  assert.ok(problems.some((line) => /camera/i.test(line)));
});
