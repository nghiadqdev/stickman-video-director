/**
 * Turn timed cues into a shot plan.
 *
 * Rules:
 *  - shots tile [0, duration] with no gaps or overlaps
 *  - a shot never runs longer than maxSeconds (each shot needs local motion)
 *  - a caption always sits entirely inside its cue, never split by a cut
 */
import { round } from './util.mjs';

export const SHOT_LIMITS = Object.freeze({
  maxSeconds: 5,
  minSeconds: 0.6,
});

/** Meaning-based prop choice, used later by the motion scheduler. */
export const PROPS = [
  { file: '@b1/idea-bulb-crayon.png', keywords: ['ý tưởng', 'sáng kiến', 'phát minh', 'nghĩ ra', 'brainstorm'], label: 'bóng đèn ý tưởng' },
  { file: '@b1/calendar-crayon.png', keywords: ['thời gian', 'lịch', 'deadline', 'ngày mai', 'tuần', 'tháng', 'năm'], label: 'lịch' },
  { file: '@b1/camera-handdrawn.png', keywords: ['quay', 'camera', 'máy ảnh', 'ghi hình'], label: 'máy quay' },
  { file: '@b1/youtube-crayon.png', keywords: ['youtube', 'kênh', 'đăng video', 'subscriber', 'view'], label: 'YouTube' },
  { file: '@b1/clapper-crayon.png', keywords: ['bắt đầu', 'hành động', 'làm thử', 'triển khai'], label: 'bảng clapper' },
  { file: '@b1/script-page-crayon.png', keywords: ['kịch bản', 'viết', 'nội dung', 'bài viết', 'câu chữ'], label: 'trang kịch bản' },
  { file: '@b1/open-source-crayon.png', keywords: ['chia sẻ', 'cộng đồng', 'mã nguồn mở', 'đóng góp'], label: 'chia sẻ' },
  { file: '@b1/idea-note-crayon.png', keywords: ['ghi chú', 'kế hoạch', 'danh sách', 'việc', 'nhiệm vụ', 'mục tiêu'], label: 'ghi chú' },
];

const DEFAULT_PROP = PROPS[PROPS.length - 1];

export function pickProp(text) {
  const haystack = text.toLocaleLowerCase('vi');
  for (const prop of PROPS) {
    const keyword = prop.keywords.find((word) => haystack.includes(word));
    if (keyword) return { file: prop.file, label: prop.label, keyword };
  }
  return { file: DEFAULT_PROP.file, label: DEFAULT_PROP.label, keyword: null };
}

function mergeTinyCuts(cuts, { maxSeconds, minSeconds }) {
  const out = [cuts[0]];
  for (let i = 1; i < cuts.length - 1; i += 1) {
    const previous = out[out.length - 1];
    const size = cuts[i] - previous;
    const next = cuts[i + 1] - cuts[i];
    const canMerge = size < minSeconds && cuts[i + 1] - previous <= maxSeconds;
    if (canMerge) continue; // drop this cut, extend the previous shot
    if (next < minSeconds && cuts[i + 1] - previous <= maxSeconds) {
      out.push(cuts[i + 1]);
      i += 1;
      continue;
    }
    out.push(cuts[i]);
  }
  out.push(cuts[cuts.length - 1]);
  return [...new Set(out)];
}

export function planShots({ cues, duration, limits = SHOT_LIMITS }) {
  if (!cues.length) return [];
  const cuts = [0];
  for (const cue of cues) {
    const start = round(cue.start, 3);
    if (start > cuts[cuts.length - 1] + 0.001) cuts.push(start);
    const span = cue.end - cue.start;
    const pieces = Math.max(1, Math.ceil((span - 1e-6) / limits.maxSeconds));
    for (let k = 1; k < pieces; k += 1) {
      cuts.push(round(cue.start + (span * k) / pieces, 3));
    }
  }
  cuts.push(round(duration, 3));

  const unique = [...new Set(cuts)].filter((value, index, list) => index === 0 || value > list[index - 1] + 0.001);
  const merged = mergeTinyCuts(unique, limits);

  const shots = [];
  for (let i = 0; i < merged.length - 1; i += 1) {
    const start = merged[i];
    const end = merged[i + 1];
    if (end - start <= 0.001) continue;
    const cue =
      cues.find((c) => c.start - 0.001 <= start && start < c.end - 0.001) ||
      cues.find((c) => c.start >= start) ||
      cues[cues.length - 1];
    shots.push({
      index: shots.length,
      start: round(start, 3),
      end: round(end, 3),
      duration: round(end - start, 3),
      cueIndex: cue.index,
      cueStart: round(cue.start, 3),
      cueEnd: round(cue.end, 3),
      speaker: cue.speaker,
      text: cue.text,
      caption: cue.caption,
      prop: pickProp(cue.caption),
    });
  }

  if (shots.length) {
    shots[0].start = 0;
    shots[0].duration = round(shots[0].end - shots[0].start, 3);
    const last = shots[shots.length - 1];
    last.end = round(duration, 3);
    last.duration = round(last.end - last.start, 3);
  }
  return shots;
}

export function validatePlan(plan) {
  const errors = [];
  const push = (code, message) => errors.push({ code, message });

  if (!(plan.duration > 0)) push('E-PLAN-01', 'Thời lượng phải lớn hơn 0.');

  let previousEnd = 0;
  for (const cue of plan.cues) {
    if (!(cue.end > cue.start)) push('E-PLAN-02', `Cue ${cue.index}: thời lượng không dương.`);
    if (cue.start < previousEnd - 0.002) push('E-PLAN-03', `Cue ${cue.index}: chồng lấn cue trước.`);
    if (cue.end > plan.duration + 0.002) push('E-PLAN-04', `Cue ${cue.index}: vượt quá thời lượng video.`);
    if (cue.caption.length > 240) push('E-PLAN-05', `Cue ${cue.index}: caption dài ${cue.caption.length} ký tự.`);
    previousEnd = cue.end;
  }

  let end = 0;
  for (const shot of plan.shots) {
    if (Math.abs(shot.start - end) > 0.002) push('E-PLAN-06', `Shot ${shot.index}: hở/chồng ${round(shot.start - end, 3)}s.`);
    if (!(shot.end > shot.start)) push('E-PLAN-07', `Shot ${shot.index}: thời lượng không dương.`);
    if (shot.duration > SHOT_LIMITS.maxSeconds + 0.001) push('E-PLAN-08', `Shot ${shot.index}: dài ${shot.duration}s.`);
    end = shot.end;
  }
  if (Math.abs(end - plan.duration) > 0.06) push('E-PLAN-09', `Shot cuối kết thúc ${round(end, 3)}s, cần ${plan.duration}s.`);

  return { ok: errors.length === 0, errors };
}

export function buildPlan({
  projectId,
  title = '',
  style = 'B1',
  ratio = '16:9',
  width = 1280,
  height = 720,
  fps = 30,
  parsed,
  narration,
  cfg,
}) {
  if (narration.cues.length !== parsed.cues.length) {
    throw new Error(`E-PLAN-10: số cue lệch (narration ${narration.cues.length}, script ${parsed.cues.length}).`);
  }
  const cues = narration.cues.map((cue, index) => {
    const source = parsed.cues[index];
    return {
      index,
      speakerId: source.speakerId,
      speaker: source.speaker,
      voice: source.voice || null,
      text: source.text,
      caption: source.caption,
      start: cue.start,
      end: cue.end,
      duration: cue.duration,
      words: source.words,
      chars: source.chars,
    };
  });

  const shots = planShots({ cues, duration: narration.duration });

  const plan = {
    schema: 1,
    project_id: projectId,
    title,
    style,
    ratio,
    width,
    height,
    fps,
    language: 'vi',
    duration: narration.duration,
    durationExact: narration.duration_exact ?? narration.duration,
    lead: cfg.lead,
    tail: cfg.tail,
    font: cfg.fonts.text,
    speakers: parsed.speakers,
    cues,
    shots,
    warnings: parsed.warnings,
    methods: {
      timing: 'concat:exact-line-durations (ffprobe)',
      cue_split: 'tối đa 12 từ / 240 ký tự mỗi cue',
      shot_split: `tối đa ${SHOT_LIMITS.maxSeconds}s/shot`,
    },
  };

  const validation = validatePlan(plan);
  plan.validation = validation;
  return plan;
}
