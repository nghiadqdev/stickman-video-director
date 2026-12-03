/**
 * Build a B1 manifest (project.json) from plan.json.
 *
 * The runtime already paints the warm paper background, the faint grid and the
 * captions, so a shot only needs its artwork layers:
 *   - one pose sprite (actor)
 *   - one prop image with declared local motion
 *
 * Every shot gets at least one keyframed prop so the 2.5s principal-picture
 * gate is satisfied by construction.
 */
import path from 'node:path';
import { pickProp } from './planner.mjs';
import { round } from './util.mjs';

const WIDTH = 1280;
const HEIGHT = 720;
const POSE_ASPECT = 793 / 661; // character-pose-sheet-v6.png, one cell

const LAYOUTS = [
  { pose: { x: 110, y: 80, w: 380 }, prop: { x: 790, y: 150, w: 240 } },
  { pose: { x: 790, y: 80, w: 380 }, prop: { x: 250, y: 160, w: 250 } },
  { pose: { x: 300, y: 90, w: 420 }, prop: { x: 830, y: 140, w: 230 } },
];

function poseKeys(x, duration) {
  const enter = round(Math.min(0.3, duration * 0.4), 3);
  return [
    { t: 0, x: round(x - 14, 2), alpha: 0 },
    { t: enter, x, alpha: 1 },
  ].filter((key, index, list) => index === 0 || key.t > list[index - 1].t);
}

/**
 * Prop entrance + drift. Key deltas are >= 2 design units so the runtime
 * registers them as motion intervals; the pixel gate needs >= 8 changed pixels,
 * which a 240px prop moving 26px satisfies comfortably.
 */
function propKeys({ x, y, duration, density = 0 }) {
  // Use the exact span: the validator rejects a key at t > shot.end - shot.start.
  const dur = duration;
  const t1 = round(Math.min(0.35, Math.max(0.12, dur * 0.18)), 3);
  const t2 = round(Math.min(dur - 0.04, Math.max(t1 + 0.4, t1 + 1.4)), 3);
  const keys = [
    { t: 0, x, y: round(y + 22, 2), alpha: 0 },
    { t: t1, x, y, alpha: 1 },
  ];
  if (t2 > t1 + 0.02 && t2 < dur) {
    keys.push({ t: t2, x: round(x + 26, 2), y: round(y - 6, 2), alpha: 1 });
  }
  if (density > 0 && dur > 3) {
    const step = round(dur / (density + 2), 3);
    for (let t = step; t < dur - 0.05; t += step) {
      if (keys.every((key) => Math.abs(key.t - round(t, 3)) > 0.05)) {
        keys.push({ t: round(t, 3), x: round(x + 30 + 6 * density, 2), y: round(y + (keys.length % 2 ? 4 : -4), 2), alpha: 1 });
      }
    }
  }
  keys.push({ t: dur, x: round(x + 34 + 6 * density, 2), y, alpha: 1 });
  keys.sort((a, b) => a.t - b.t);
  return keys.filter((key, index, list) => index === 0 || key.t > list[index - 1].t + 0.001);
}

function poseIndexFor(plan) {
  const order = new Map();
  for (const cue of plan.cues) {
    if (!order.has(cue.speakerId)) order.set(cue.speakerId, order.size % 3);
  }
  return order;
}

export function buildManifest(plan, { projectDir, cfg, motionDensity = 0 }) {
  const poses = poseIndexFor(plan);
  let previousProp = null;
  const sfx = [];

  const shots = plan.shots.map((shot, index) => {
    const layout = LAYOUTS[index % LAYOUTS.length];
    const duration = shot.end - shot.start;
    const prop = shot.prop || pickProp(shot.caption || '');
    const pose = poses.get(plan.cues[shot.cueIndex]?.speakerId) ?? 0;

    const propLayer = {
      type: 'image',
      id: `s${index}-prop`,
      path: prop.file,
      x: layout.prop.x,
      y: layout.prop.y,
      w: layout.prop.w,
      motion: {
        role: 'prop',
        reason: prop.keyword
          ? `Vật thể "${prop.label}" xuất hiện khi lời kể nhắc tới "${prop.keyword}".`
          : `Vật thể "${prop.label}" vào khung để giữ mạch hình cho câu này.`,
      },
      keys: propKeys({ x: layout.prop.x, y: layout.prop.y, duration, density: motionDensity }),
    };

    const poseLayer = {
      type: 'pose',
      id: `s${index}-pose`,
      pose,
      x: layout.pose.x,
      y: layout.pose.y,
      w: layout.pose.w,
      keys: poseKeys(layout.pose.x, duration),
    };

    if (prop.file !== previousProp) {
      sfx.push({ time: round(shot.start + Math.min(0.35, duration * 0.3), 3), kind: 'pop', gain: 0.02 });
      previousProp = prop.file;
    }

    return {
      index,
      start: round(shot.start, 3),
      end: round(shot.end, 3),
      layers: [poseLayer, propLayer],
      caption: shot.caption,
      cue: shot.cueIndex,
    };
  });

  const captions = plan.cues.map((cue) => ({
    start: round(cue.start, 3),
    end: round(cue.end, 3),
    text: cue.caption,
  }));

  const manifest = {
    version: 1,
    style: 'B1',
    width: WIDTH,
    height: HEIGHT,
    fps: 30,
    font: path.resolve(cfg.fonts.text),
    voice: {
      path: 'narration.wav',
      lead: 0,
      tail: 0,
    },
    captions,
    shots,
    sfx,
    ambience: [{
      path: 'ambience.wav',
      start: 0,
      // Must equal the unrounded ffprobe duration within 2ms, without going
      // over it: use the exact value carried from narration, never a rounded one.
      end: Number(plan.durationExact ?? plan.duration),
      gain: 0.1,
      // loop:false on purpose: ffmpeg 6.0 static hangs on -stream_loop plus this
      // filter graph, so the bed file is generated long enough instead.
      loop: false,
      fadeIn: 0.5,
      fadeOut: 0.5,
    }],
    metadata: {
      // Deliberately excludes the title and a plan hash: renaming a project
      // must not invalidate an approved preview fingerprint.
      studio: 1,
      project_id: plan.project_id,
      motion_density: motionDensity,
      music_omitted_by_user: true,
    },
  };

  return manifest;
}

export function describeManifest(manifest) {
  const layers = manifest.shots.reduce((sum, shot) => sum + shot.layers.length, 0);
  const moving = manifest.shots.reduce(
    (sum, shot) => sum + shot.layers.filter((layer) => layer.motion).length,
    0,
  );
  return {
    shots: manifest.shots.length,
    captions: manifest.captions.length,
    layers,
    moving_layers: moving,
    sfx: manifest.sfx.length,
    duration: manifest.shots.at(-1)?.end ?? 0,
  };
}
