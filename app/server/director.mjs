/**
 * Layer 1 — AI director.
 *
 * Deterministic parts (parsing, voices, film.json, validation) stay in code;
 * the LLM only writes scenes.js, then a check/repair loop polishes it.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, DATA_ROOT } from './config.mjs';
import { getLine } from './cache.mjs';
import { aiReady, chat } from './ai.mjs';
import {
  castCodeHint,
  castPromptBlock,
  castingJsonPrompt,
  castingUserPrompt,
  defaultCast,
  validateCast,
} from './casting.mjs';
import { CAPABILITIES, CHARACTERS, POSES, PROPS, THEMES, THEME_GUIDE } from './kino-catalog.mjs';
import { buildFilm, checkFilm, kinoDir } from './kino.mjs';
import { resolveVoices } from './pipeline.mjs';
import { parseScript } from './text.mjs';
import { StudioError, ensureDir, writeJson } from './util.mjs';
import { writeSubtitles } from './subtitles.mjs';

const clipId = (n) => `c${String(n).padStart(2, '0')}`;

export function splitClips(parsed, { maxWords = 26, maxCues = 4 } = {}) {
  const clips = [];
  let current = null;
  for (const cue of parsed.cues) {
    const fits =
      current &&
      current.speakerId === cue.speakerId &&
      current.cues.length < maxCues &&
      current.words + cue.words <= maxWords;
    if (!fits) {
      if (current) clips.push(current);
      current = { speakerId: cue.speakerId, speaker: cue.speaker, cues: [], words: 0 };
    }
    current.cues.push(cue);
    current.words += cue.words;
  }
  if (current) clips.push(current);

  // A sentence split at the cue limit can leave a 1–2 word tail; merge short
  // fragments back so no clip is a dangling "…tớ cả ngày mất!".
  const merged = [];
  for (const clip of clips) {
    const previous = merged[merged.length - 1];
    const mergeable =
      previous &&
      previous.speakerId === clip.speakerId &&
      (clip.words < 6 || previous.words < 6) &&
      previous.words + clip.words <= maxWords + 10;
    if (mergeable) {
      previous.cues.push(...clip.cues);
      previous.words += clip.words;
      previous.text = `${previous.text} ${clip.text}`.trim();
      previous.caption = `${previous.caption} ${clip.caption}`.trim();
      continue;
    }
    merged.push(clip);
  }

  return merged.map((clip, index) => ({
    id: clipId(index + 1),
    speaker: clip.speaker,
    speakerId: clip.speakerId,
    text: clip.cues.map((cue) => cue.text).join(' '),
    caption: clip.cues.map((cue) => cue.caption).join(' '),
    words: clip.words,
    cues: clip.cues.map((cue) => ({ index: cue.index, text: cue.text, caption: cue.caption })),
  }));
}

/**
 * Kino's intro/outro presets assume their own clip (no VO). Putting them on a
 * narration clip makes the title overlap the first line and shifts every later
 * clip boundary, so the app uses an in-scene title beat instead (see prompt).
 * Music sits under the voice at a fixed loudness.
 */
export function filmJson({ title, clips, theme = 'paper', music = 'lofi' }) {
  return {
    title,
    format: '16:9',
    theme,
    voice: { provider: 'files' },
    // Captions are burned by our own SRT pass (semantic cues, no crossfade).
    captions: false,
    music: { style: music, volume: 0.75, lufs: -25 },
    clips: clips.map((clip, index) => ({
      id: clip.id,
      label: clip.speaker,
      duration: 'auto',
      vo: clip.text,
      ...(index === clips.length - 1 ? { tail: 2 } : {}),
    })),
  };
}

/**
 * Pick a look from the topic when the user leaves theme/music on "auto".
 * Explicit choices always win.
 */
const LOOK_RULES = [
  { test: /(trí tuệ nhân tạo|\bai\b|robot|công nghệ|lập trình|\bcode\b|dữ liệu|thuật toán|tương lai|neon|game|máy tính)/i, theme: 'dark', music: 'uplifting' },
  { test: /(học|giáo dục|bài giảng|giải thích|vật lý|toán|khoa học|lịch sử|triết)/i, theme: 'chalkboard', music: 'calm-piano' },
  { test: /(tiền|tài chính|đầu tư|kinh doanh|bán hàng|lợi nhuận|ngân sách|startup|thị trường)/i, theme: 'light', music: 'corporate' },
  { test: /(động lực|thói quen|mục tiêu|thiền|sức khỏe|tâm lý|vượt qua|truyền cảm hứng|chiến thắng)/i, theme: 'sunset', music: 'uplifting' },
  { test: /(vũ trụ|không gian|thiên nhiên|biển|du lịch|khám phá|hành tinh)/i, theme: 'blueprint', music: 'ambient' },
];

export function resolveLook({ title = '', script = '', theme = 'auto', music = 'auto' } = {}) {
  const text = `${title} ${script}`;
  const picked = LOOK_RULES.find((rule) => rule.test.test(text)) || { theme: 'paper', music: 'lofi' };
  return {
    theme: !theme || theme === 'auto' ? picked.theme : theme,
    music: !music || music === 'auto' ? picked.music : music,
  };
}

const SYSTEM = `Bạn là đạo diễn hình ảnh kiêm animator cho phim hoạt hình stickman bằng engine Stickman Kino.
Bạn KHÔNG vẽ ảnh. Bạn viết JavaScript gọi API của engine để dựng cảnh.

MỤC TIÊU: mỗi cảnh kể MỘT ý bằng hình — có bối cảnh, có hành động, có điểm nhấn.
Không được làm slide "nhân vật đứng + một prop + tiêu đề góc trái" cho mọi cảnh.

QUY TẮC BẮT BUỘC:
1. Chỉ trả về một khối code JS duy nhất trong \`\`\`js ... \`\`\`, không giải thích.
2. Code bắt đầu bằng: const film = SM.film();
3. Với MỖI clip id được liệt kê, tạo đúng một film.scene("<id>", sc => { ... }); theo đúng thứ tự.
4. Dùng đúng ngoại hình nhân vật trong CAST, không đổi preset/màu.
5. Chỉ dùng prop/pose/character/API trong danh mục được cấp. Không import, không Math.random,
   không tài nguyên ngoài, không setTimeout, không vòng lặp vô hạn.
6. sc.cue CHỈ nhận MỘT từ (hoặc [từ, lần]); không truyền cụm nhiều từ như "ngay lập".
   Từ phải có thật trong VO của clip đó. Nếu không chắc, dùng số giây.
7. sc.fx.* phải đủ toạ độ: burst/confetti/sparkle/thought/impact/sweat/ripple/emphasis/puff/explode
   là (x, y, t); smoke là (x, y, t0, t1); zap là (x1, y1, x2, y2, t). Không gọi thiếu x,y.
8. Mở cảnh bằng sc.enter(...) và kết bằng sc.exit(...) — cùng loại ở hai bên cắt cảnh.
9. Giữ trạng thái cuối ≥ 0.4s trước khi exit; đừng cắt ngang hành động.
10. Cảnh đầu mở bằng sc.title hoặc câu text ngắn làm hook; cảnh cuối chốt bằng hành động +
    câu ngắn. Không dùng intro/outro preset của film.json.

NGỮ PHÁP MỘT CẢNH (bắt buộc):
- 3 nhịp: (a) thiết lập bối cảnh + đưa nhân vật vào khung, (b) hành động chính gắn với từ khoá,
  (c) kết quả/phản ứng. Mỗi cảnh chỉ 1 ý.
- Bối cảnh: dùng sc.env.* ở đa số cảnh (room, office, park, city, stage, night, space...).
  Nếu cảnh trừu tượng, dùng sc.rect/sc.circle/sc.ground để tạo lớp nền — không để trống.
- 3 lớp: world (env + prop layer "world"), nhân vật (mặc định/back/front), UI (text/chart layer "ui").
- Nhân vật: toàn cảnh size 520–620; trung cảnh 650–760; cận cảnh 780–860.
  Không vượt 880. Nếu camera zoom > 1.04, giảm size thêm 10%. Đặt y: sc.groundY khi đứng.
  Đỉnh đầu phải cách mép trên ≥ 0.08H; nếu không, giảm size hoặc bỏ zoom.
  1–2 nhân vật/cảnh; nhân vật thứ hai phải có vai trò, không đứng cho đủ.
- Prop: 2–4 prop/cảnh. Prop phải được cầm/nắm/chạm/chỉ/với tới (hold/reach/point/tap) hoặc đặt
  trên bàn/giá; không để prop trôi lơ lửng. Dùng layer "back"/"world" cho nền, "front" cho vật che.
- Bố cục: đa dạng. Không lặp "nhân vật trái + prop phải" quá 2 cảnh liền. Đổi vị trí, cỡ cảnh,
  hướng nhìn; dùng 1/3, 2/3, đối xứng hoặc âm bản.
- Camera: tối đa 1 chuyển động/cảnh, có lý do (focus vào hành động, follow khi đi, push khi cao trào).
  Không push/zoom ở mọi cảnh; zoom tối đa 1.08, và ≤ 1.04 khi nhân vật size > 760.
- Chữ: KHÔNG đặt tiêu đề ở mọi cảnh. Chỉ dùng sc.text cho một cụm từ khoá (≤6 từ) ở khoảng một nửa
  số cảnh; dùng sc.title cho intro, sc.lowerThird cho tên/vai, sc.label cho chú thích, sc.list/quote
  khi liệt kê/trích dẫn. Không đặt chữ trong dải y > 0.72H (dành cho caption).
- Nền tối: sc.env.night()/space(), theme dark/neon hoặc sân khấu tối → chữ phải
  color: "paper" hoặc "#FFFFFF"; không dùng "ink" trên nền tối. Nền sáng thì ngược lại.
- Không đặt title ngay trên đầu nhân vật. Đặt ở góc trống (trái/phải) hoặc trên đầu khung;
  nếu chữ nằm trên cảnh nhiều chi tiết, thêm bg: "paper" hoặc outline/shadow để luôn đọc được.
  Không đặt nhân vật chính giữa khung cùng trục dọc với title.
- Biểu đồ/sơ đồ: rộng ≥ 520, có label + value; highlight điểm chính. Dùng flow/timeline/versus/matrix/
  funnel khi có quan hệ, thứ tự hoặc so sánh — đừng chỉ dùng barChart cho mọi số liệu.
  Chart/sơ đồ phải che lúc chuyển cảnh rồi mới hiện, nếu không lớp enter sẽ che chữ:
  const chart = sc.barChart({...}); chart.hide(0); chart.show(0.5); chart.grow(0.6, 0.9, 0.15);
  sc.label(...).in(0.8) — không đặt .in(0) hay .grow(0).
- Màu: dùng token a1 (vấn đề), a2 (giải pháp), a3 (phần thưởng) có chủ đích; không tô mỗi áo một màu.
- Chuyển cảnh: đa dạng fade/wipe/slide/iris/zoom; không dùng zoom ở mọi cảnh.
- Nhịp: mỗi 2.5s phải có thay đổi thị giác có nghĩa; thêm blink/emote/nod để nhân vật sống.
- Liên tục: giữ bối cảnh/trang phục giữa các cảnh liền kề nếu cùng địa điểm; đổi cỡ cảnh thay vì
  đổi địa điểm liên tục.

DỮ LIỆU BIỂU ĐỒ BẮT BUỘC:
- barChart / pieChart: data là MẢNG OBJECT, ví dụ
  sc.barChart({ x, y, w: 760, h: 380, data: [{ label: "Ngay", value: 90 }, { label: "Dài hạn", value: 30 }], max: 100, suffix: "%", values: true })
- KHÔNG BAO GIỜ dùng mảng số trần như data: [90, 30] — engine sẽ tạo NaN và check fail.
- lineChart dùng values: [..] hoặc series: [{ values: [..], label }].

BA VÍ DỤ ĐÚNG KIỂU (thay từ trong sc.cue bằng từ có thật trong VO):

// A · toàn cảnh có bối cảnh, hai nhân vật, hành động thật
film.scene("c01", sc => {
  sc.enter("fade");
  sc.env.park();
  sc.ground({ style: "grass" });
  const a = sc.character("grad", { x: 420, y: sc.groundY, size: 720, shirt: "#E9A23B", hair: "ponytail", glasses: false, face: "dots" });
  const b = sc.character("office", { x: 1320, y: sc.groundY, size: 680, shirt: "#2E86AB", glasses: true, face: "dots", facing: -1 });
  const t = a.walkTo(760, sc.cue("đi"));
  a.point(b.x, b.headPos().y, t + 0.15);
  b.emote("surprised", t + 0.2);
  sc.camera.focus(960, sc.H * 0.52, 1.06, 0, 2.2, "sine.inOut");
  sc.exit("fade");
});

// B · cận cảnh cảm xúc, có prop cầm tay
film.scene("c02", sc => {
  sc.enter("slide-left");
  sc.env.room({ night: true, windowX: 1480 });
  sc.ground();
  const a = sc.character("grad", { x: sc.W * 0.46, y: sc.groundY, size: 820, shirt: "#E9A23B", hair: "ponytail", glasses: false, face: "dots" });
  a.sitFloor(sc.cue("mệt"));
  a.emote("worried", sc.cue("mệt") + 0.2);
  const phone = a.hold("phone", sc.cue("video"), { size: 130, hand: "R" });
  phone.glow(sc.cue("video") + 0.2, 0.6, "a2");
  sc.camera.focus(a.x, sc.H * 0.58, 1.10, sc.cue("mệt"), 1.1);
  sc.exit("slide-left");
});

// C · cảnh số liệu: biểu đồ lớn, có nhãn và highlight
film.scene("c03", sc => {
  sc.enter("wipe-up");
  sc.env.office({ x: 260 });
  sc.ground();
  const a = sc.character("scientist", { x: 300, y: sc.groundY, size: 740, shirt: "#2E86AB", glasses: true, face: "dots" });
  a.present(sc.cue("não"));
  const chart = sc.barChart({ x: 760, y: sc.H * 0.26, w: 760, h: 380, layer: "ui", data: [{ label: "Ngay", value: 90 }, { label: "Dài hạn", value: 35 }], max: 100, suffix: "%", values: true });
  chart.hide(0);
  chart.show(0.55);
  chart.grow(0.65, 0.8, 0.15);
  chart.highlight(0, 1.5);
  sc.label("thưởng ngay", 1260, sc.H * 0.30, 1180, sc.H * 0.42, { color: "ink" }).in(sc.cue("thưởng") + 0.3);
  sc.exit("wipe-up");
});`;

function userPrompt({ title, cast, clips, theme, durations = {} }) {
  const clipBlocks = clips
    .map((clip) => {
      const seconds = durations[clip.id] ? `~${Number(durations[clip.id]).toFixed(1)}s` : 'auto';
      const cueList = clip.cues.map((cue) => `"${cue.caption || cue.text}"`).join(' · ');
      return [
        `- id "${clip.id}" · ${clip.speaker} · ${clip.cues.length} câu · ${clip.words} từ · ${seconds}`,
        `  VO: ${clip.text}`,
        `  caption: ${clip.caption}`,
        `  cues: ${cueList}`,
      ].join('\n');
    })
    .join('\n');

  return `TIÊU ĐỀ PHIM: ${title}
THEME: ${theme} — ${THEME_GUIDE[theme] || 'giữ đúng tinh thần chủ đề.'}

QUY TRÌNH (làm trong đầu, không in ra):
1. Với mỗi clip, chọn bối cảnh (sc.env.*), cỡ cảnh (toàn/trung/cận), vị trí nhân vật.
2. Chọn 3 nhịp: thiết lập → hành động theo từ khoá → kết quả/phản ứng.
3. Chọn 2–4 prop có tương tác thật và 1 điểm nhấn (camera, biểu đồ, hiệu ứng).
4. Chỉ sau đó mới viết code.

CAST (dùng đúng những dòng này):
${castPromptBlock(cast)}

GỢI Ý CODE NHÂN VẬT (thay x/size cho phù hợp từng cảnh, giữ nguyên preset/màu):
${castCodeHint(cast)}

CÁC CLIP (mỗi clip = một cảnh; thời lượng thật để canh nhịp):
${clipBlocks}

DANH MỤC ENGINE ĐƯỢC PHÉP:
- characters: ${CHARACTERS.join(', ')}
- poses: ${POSES.join(', ')}
- props: ${PROPS.join(', ')}
- API:
${CAPABILITIES.map((line) => `  ${line}`).join('\n')}

Hãy viết toàn bộ scenes.js cho ${clips.length} clip ở trên. Đa dạng bố cục, bối cảnh và cỡ cảnh;
không lặp lại một công thức cho tất cả các cảnh.`;
}

export function extractCode(text) {
  const fenced = /```(?:js|javascript)?\s*\n([\s\S]*?)```/i.exec(text);
  const code = (fenced ? fenced[1] : text).trim();
  if (!code.includes('SM.film()')) {
    throw new StudioError('E-DIR-02', 'AI không trả về scenes.js hợp lệ.', { raw: text.slice(0, 400) });
  }
  return code;
}

/** Count top-level arguments of every `sc.fx.<name>(...)` call. */
function fxArityProblems(code) {
  const minimum = {
    burst: 3, confetti: 3, sparkle: 3, thought: 3, impact: 3, sweat: 3,
    ripple: 3, emphasis: 3, puff: 3, explode: 3, smoke: 4, zap: 5,
  };
  const problems = [];
  for (const [name, min] of Object.entries(minimum)) {
    const re = new RegExp(`sc\\.fx\\.${name}\\s*\\(`, 'g');
    let match;
    while ((match = re.exec(code))) {
      let index = re.lastIndex;
      let depth = 1;
      let commas = 0;
      while (index < code.length && depth > 0) {
        const char = code[index++];
        if (char === '(') depth += 1;
        else if (char === ')') depth -= 1;
        else if (char === ',' && depth === 1) commas += 1;
      }
      if (commas + 1 < min) problems.push(`sc.fx.${name} cần ít nhất ${min} tham số (x, y, t…).`);
    }
  }
  return problems;
}

export function staticProblems(code, clips = null) {
  const problems = [];
  if (/barChart\s*\(|pieChart\s*\(/.test(code) && /data\s*:\s*\[\s*-?\d/.test(code)) {
    problems.push('barChart/pieChart data phải là [{ label, value }], không phải mảng số trần.');
  }
  if (/sc\.counter\s*\(\s*\{/.test(code)) {
    problems.push('sc.counter(value, opts) nhận số trước, object sau.');
  }
  const phraseCues = [...code.matchAll(/sc\.cue\(\s*["'`]([^"'`]+)["'`]/g)]
    .map((match) => match[1].trim())
    .filter((word) => /\s/.test(word));
  if (phraseCues.length) {
    problems.push(`sc.cue chỉ nhận một từ, không nhận cụm: ${phraseCues.slice(0, 3).map((w) => `"${w}"`).join(', ')}.`);
  }
  problems.push(...fxArityProblems(code));

  // Quality floor: only run when the caller has the clip list, so the unit
  // tests for the two schema rules above stay focused.
  if (Array.isArray(clips) && clips.length >= 3) {
    if (!/sc\.env\./.test(code)) {
      problems.push('Thiếu bối cảnh: dùng sc.env.* (room/office/park/city/stage/night/space) ở đa số cảnh, đừng để nền trống.');
    }
    if (!/(?:walkTo|runTo|jumpTo|sneakTo|climbTo|moveTo|reach|point|tap|present|hold|throw|pose|sitFloor|standUp|emote|nod|wave|lookAt)\s*\(/.test(code)) {
      problems.push('Thiếu hành động thật: nhân vật phải đi/với/chỉ/cầm/nắm/chạm hoặc phản ứng, không chỉ đứng yên.');
    }
    if (!/sc\.camera\./.test(code)) {
      problems.push('Thiếu camera: thêm ít nhất một focus/follow/push có lý do ở cảnh cao trào.');
    }
    if (!/(?:\.hold|\.reach|\.point|\.tap)\s*\(/.test(code)) {
      problems.push('Prop chưa được tương tác: phải có ít nhất một prop được cầm/chạm/chỉ/với tới, không trôi lơ lửng.');
    }
    const texts = (code.match(/sc\.text\s*\(/g) || []).length;
    if (texts >= clips.length) {
      problems.push('Không dùng sc.text làm tiêu đề ở mọi cảnh; chỉ khoảng một nửa số cảnh, còn lại dùng title/lowerThird/label/list/quote.');
    }
    if (!/size:\s*(?:7\d\d|8\d\d|9\d\d|1\d{3})/.test(code)) {
      problems.push('Cỡ cảnh đơn điệu: cần ít nhất một trung/cận cảnh với nhân vật size 700–860, không phải 520 ở mọi cảnh.');
    }
    const characterArgs = [...code.matchAll(/sc\.character\(\s*["'][^"']+["']\s*,\s*\{([\s\S]{0,400}?)\}\s*\)/g)]
      .map((match) => match[1]);
    if (characterArgs.some((args) => /size:\s*(?:9\d{2}|1\d{3})/.test(args))) {
      problems.push('Nhân vật quá lớn (size ≥ 900) dễ bị cắt đầu; dùng tối đa 860, và giảm thêm nếu có camera zoom.');
    }
    if (/sc\.env\.(?:night|space)\s*\(/.test(code)
      && !/color:\s*["'](?:paper|white|#fff(?:fff)?)["']/i.test(code)) {
      problems.push('Cảnh nền tối (night/space) phải đặt chữ color: "paper" hoặc "#FFFFFF", không dùng ink tối.');
    }
    if (/sc\.text\s*\(/.test(code) && !/(?:bg|outline|shadow)\s*:/.test(code)) {
      problems.push('Chữ trên cảnh phải có bg/outline/shadow (hoặc đặt ở góc trống) để không chìm vào nhân vật/nền.');
    }
    const clipText = clips.map((clip) => clip.text || '').join(' ');
    const wantsData = /\d|phần trăm|tăng|giảm|so với|hơn|kém|mục tiêu|tỷ lệ/i.test(clipText);
    if (wantsData && !/(?:barChart|pieChart|lineChart|flow|timeline|versus|matrix|venn|funnel|table|balance|stat|counter|progress|gauge)\s*\(/.test(code)) {
      problems.push('Thiếu điểm nhấn dữ liệu/hình ảnh: thêm chart, sơ đồ, counter hoặc stat khi câu có số liệu/quan hệ.');
    }
    const hasChart = /(?:barChart|pieChart|lineChart|flow|timeline|versus|matrix|venn|funnel|table|balance|gauge|progress)\s*\(/.test(code);
    if (hasChart && !/\.hide\s*\(/.test(code)) {
      problems.push('Chart/sơ đồ phải .hide(0) rồi .show(0.5) trước khi grow/build; nếu không lớp enter che chữ và check fail.');
    }
    if (/\.(?:grow|build|draw|in)\s*\(\s*0(?:\.0+)?\s*[,)]/.test(code)) {
      problems.push('Không bắt đầu chart/text từ t=0; dời lên ≥ 0.5s để qua lớp chuyển cảnh.');
    }
  }
  return problems;
}

export function missingScenes(code, clips) {
  return clips.map((clip) => clip.id).filter((id) => !new RegExp(`film\\.scene\\(\\s*["']${id}["']`).test(code));
}

function syntaxCheck(file) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return { ok: result.status === 0, error: (result.stderr || '').slice(-1200) };
}

function checkTail(result) {
  const text = `${result.stdout}\n${result.stderr}`;
  const lines = text.split('\n').filter((line) => /✗|error|Error|failed|overlap|outside|undefined|not a function/.test(line));
  return lines.slice(0, 25).join('\n') || text.slice(-2000);
}

/** A rendered film must contain an audio stream (VO + music). */
function hasAudioStream(file, ffprobe) {
  if (!ffprobe?.path) return true;
  const result = spawnSync(ffprobe.path, [
    '-v', 'error',
    '-select_streams', 'a',
    '-show_entries', 'stream=codec_type',
    '-of', 'csv=p=0',
    file,
  ], { encoding: 'utf8' });
  return result.status === 0 && /audio/.test(result.stdout);
}

export async function generateVo({ clips, voiceMap, filmDir, bins, log = () => {} }) {
  const voDir = ensureDir(path.join(filmDir, 'assets', 'vo'));
  const cacheDir = path.join(DATA_ROOT, '_kino-vo');
  const durations = {};
  for (const clip of clips) {
    const voice = voiceMap[clip.speaker];
    if (!voice) throw new StudioError('E-DIR-03', `Chưa có giọng cho "${clip.speaker}".`);
    const line = await getLine({ projectDir: cacheDir, text: clip.text, voice, mode: 'tts', bins, cfg: CONFIG });
    fs.copyFileSync(line.file, path.join(voDir, `${clip.id}.wav`));
    durations[clip.id] = line.duration;
    log(`  ${clip.id} ${line.duration.toFixed(2)}s · ${clip.speaker} · ${voice}${line.cached ? ' (cache)' : ''}`);
  }
  return durations;
}

/**
 * Kino's `check` composes with `assets/audio.json` before `build` refreshes it.
 * Writing the real VO durations here keeps the pre-check composition identical
 * to the render (otherwise `auto` durations fall back to a word estimate and
 * scene boundaries drift onto the checker's sample points).
 */
export function writeKinoAudioManifest(filmDir, clips, durations) {
  const file = path.join(filmDir, 'assets', 'audio.json');
  let manifest = { vo: {}, sfx: {} };
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    // First run: start with an empty manifest.
  }
  manifest.vo = manifest.vo || {};
  for (const clip of clips) {
    if (!durations[clip.id]) continue;
    manifest.vo[clip.id] = {
      file: `assets/vo/${clip.id}.wav`,
      duration: durations[clip.id],
      hash: 'file',
    };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

export async function chooseCast({ parsed, script, log = () => {} }) {
  if (!aiReady()) {
    log('  AI chưa cấu hình — dùng casting mặc định.');
    return defaultCast(parsed.speakers);
  }
  try {
    const { chatJson } = await import('./ai.mjs');
    const result = await chatJson({
      messages: [
        castingJsonPrompt(parsed.speakers),
        { role: 'user', content: castingUserPrompt(parsed.speakers, script) },
      ],
      temperature: 0.5,
      maxTokens: 800,
    });
    const cast = validateCast(result.data, parsed.speakers);
    log(`  AI casting: ${Object.values(cast).map((c) => `${c.label}→${c.preset}`).join(', ')}`);
    return cast;
  } catch (error) {
    log(`  AI casting lỗi (${error.code || error.message}) — dùng mặc định.`);
    return defaultCast(parsed.speakers);
  }
}

export async function directFilm({
  script,
  title,
  projectId,
  theme = 'auto',
  music = 'auto',
  voiceMap = {},
  dryRun = false,
  noBuild = false,
  castOverride = null,
  deliveryDir = null,
  log = () => {},
}) {
  const parsed = parseScript(script);
  if (!parsed.cues.length) throw new StudioError('E-INPUT-02', 'Kịch bản không có câu nào dùng được.');
  log(`Kịch bản: ${parsed.cues.length} cue · ${parsed.speakers.length} nhân vật`);

  const { mapping } = await resolveVoices({ studio: { voices: voiceMap }, speakers: parsed.speakers });
  log(`Giọng: ${Object.entries(mapping).map(([k, v]) => `${k}=${v}`).join(', ')}`);

  const cast = castOverride || (await chooseCast({ parsed, script, log }));
  const clips = splitClips(parsed);
  log(`Chia ${clips.length} clip`);

  const look = resolveLook({ title, script, theme, music });
  theme = look.theme;
  music = look.music;
  log(`Look: theme=${theme} · music=${music}`);

  const filmDir = path.join(kinoDir(), 'videos', projectId);
  ensureDir(filmDir);
  const film = filmJson({ title, clips, theme, music });
  writeJson(path.join(filmDir, 'film.json'), film);

  const bins = await (await import('./binaries.mjs')).resolveBinaries();
  (await import('./binaries.mjs')).applyRuntimeEnv(bins);
  log('Tạo giọng đọc (VieNeu):');
  const durations = await generateVo({ clips, voiceMap: mapping, filmDir, bins, log });
  writeKinoAudioManifest(filmDir, clips, durations);

  const brief = {
    project_id: projectId,
    title,
    theme,
    cast,
    clips: clips.map((clip) => ({
      id: clip.id,
      speaker: clip.speaker,
      text: clip.text,
      caption: clip.caption,
      duration: durations[clip.id],
      cues: clip.cues,
    })),
    voices: mapping,
  };
  writeJson(path.join(filmDir, 'brief.json'), brief);

  const prompt = { system: SYSTEM, user: userPrompt({ title, cast, clips, theme, durations }) };
  fs.writeFileSync(path.join(filmDir, 'director-prompt.txt'), `${prompt.system}\n\n---\n\n${prompt.user}\n`);

  if (dryRun) {
    log('Dry run: đã tạo film.json, VO, brief.json, director-prompt.txt');
    return { filmDir, brief, cast, clips, dryRun: true };
  }

  if (!aiReady()) {
    throw new StudioError('E-AI-01', 'Chưa cấu hình AI_API_KEY.', {
      fix: 'Copy .env.example → .env, điền AI_API_KEY của DeepSeek, rồi chạy lại (hoặc dùng --dry-run).',
    });
  }

  log('Gọi AI viết scenes.js…');
  let { content, usage } = await chat({
    messages: [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ],
    temperature: 0.35,
    maxTokens: 8000,
  });
  let code = extractCode(content);
  let scenesFile = path.join(filmDir, 'scenes.js');

  const maxRepairs = Number(process.env.AI_MAX_REPAIRS ?? 2);
  for (let attempt = 0; attempt <= maxRepairs; attempt += 1) {
    fs.writeFileSync(scenesFile, code);
    const missing = missingScenes(code, clips);
    const statics = staticProblems(code, clips);
    const syntax = syntaxCheck(scenesFile);
    if (syntax.ok && !missing.length && !statics.length) {
      const check = await checkFilm(filmDir);
      if (check.ok) break;
      if (attempt === maxRepairs) {
        throw new StudioError('E-DIR-04', 'Kino check vẫn lỗi sau khi sửa.', {
          detail: checkTail(check),
        });
      }
      log(`  Check lỗi (lần ${attempt + 1}) — nhờ AI sửa…`);
      const repair = await chat({
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
          { role: 'assistant', content: '```js\n' + code + '\n```' },
          {
            role: 'user',
            content: `Kino báo lỗi. Sửa scenes.js, giữ nguyên cấu trúc và trả lại TOÀN BỘ file trong một khối \`\`\`js.\n\nLỖI:\n${checkTail(check)}`,
          },
        ],
        temperature: 0.2,
        maxTokens: 8000,
      });
      code = extractCode(repair.content);
      usage = usage || repair.usage;
      continue;
    }
    if (attempt === maxRepairs) {
      throw new StudioError('E-DIR-05', 'Không sinh được scenes.js hợp lệ.', {
        detail: `${syntax.error}\nthiếu cảnh: ${missing.join(', ')}\n${statics.join('\n')}`,
      });
    }
    log(`  Sửa lỗi (${missing.length ? 'thiếu cảnh ' + missing.join(', ') : statics.length ? statics[0] : 'cú pháp'}) — lần ${attempt + 1}`);
    const repair = await chat({
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
        { role: 'assistant', content: '```js\n' + code + '\n```' },
        {
          role: 'user',
          content: `File có lỗi. Trả lại TOÀN BỘ scenes.js đã sửa trong một khối \`\`\`js.\n\n${syntax.error}\n${missing.length ? 'Thiếu cảnh: ' + missing.join(', ') : ''}\n${statics.join('\n')}`,
        },
      ],
      temperature: 0.2,
      maxTokens: 8000,
    });
    code = extractCode(repair.content);
    usage = usage || repair.usage;
  }

  log('Kino check OK');
  if (noBuild) {
    return { filmDir, brief, cast, clips, scenes: true, built: false, usage };
  }

  log('Render bằng Kino…');
  const build = await buildFilm(filmDir);
  if (!build.ok) {
    const detail = checkTail(build);
    throw new StudioError('E-DIR-06', 'Render thất bại.', { detail });
  }
  const rel = /renders\/([^\s]+\.mp4)/.exec(build.stdout);
  const video = rel ? path.join(filmDir, 'renders', rel[1]) : null;
  if (!video || !fs.existsSync(video)) {
    throw new StudioError('E-DIR-07', 'Không tìm thấy file MP4 sau khi render.', { stdout: build.stdout.slice(-800) });
  }
  if (!hasAudioStream(video, bins.ffprobe)) {
    throw new StudioError('E-DIR-08', 'Video render không có luồng âm thanh.', {
      fix: 'Kiểm tra cờ voice.provider=files, assets/vo/*.wav và music trong film.json.',
      video,
    });
  }

  const outDir = ensureDir(deliveryDir || path.join(DATA_ROOT, 'kino', projectId));
  const delivered = path.join(outDir, 'film.mp4');
  fs.copyFileSync(video, delivered);

  // Semantic subtitles from our own cue split, timed on Kino's real VO windows.
  let subtitles = null;
  try {
    const subs = writeSubtitles({ filmDir, brief });
    fs.copyFileSync(subs.srt, path.join(outDir, 'film.srt'));
    fs.copyFileSync(subs.vtt, path.join(outDir, 'film.vtt'));
    subtitles = { file: 'film.srt', cues: subs.cues };
  } catch (error) {
    log(`  Không tạo được phụ đề: ${error.message}`);
  }

  writeJson(path.join(outDir, 'report.json'), { projectId, filmDir, video, delivered, subtitles, cast, clips: clips.length, audio: true, usage });

  return { filmDir, video, delivered, brief, cast, clips, built: true, usage, subtitles };
}
