/**
 * Layer 2 — character casting.
 *
 * We never invent new rigs at random: every speaker gets a stable preset plus
 * hair/glasses/shirt colours, and the same bible is reused for every scene.
 */
import crypto from 'node:crypto';

export const PRESETS = [
  'classic', 'filled', 'zeke', 'office', 'exec', 'builder', 'scientist',
  'grad', 'king', 'chef', 'dress', 'kid', 'robot', 'agent',
];
export const HAIRS = ['bun', 'ponytail', 'spiky', 'bob'];
export const SHIRTS = ['#E63946', '#2E86AB', '#E9A23B', '#6A4C93', '#2A9D8F', '#D1495B', '#457B9D', '#F4A261'];

const ROTATION = ['zeke', 'dress', 'grad', 'exec', 'builder', 'scientist', 'kid', 'agent', 'office', 'chef'];

function hash(value) {
  return crypto.createHash('sha1').update(String(value)).digest()[0];
}

function isNarrator(name) {
  return /dẫn chuyện|narrator|người kể/i.test(name);
}

export function defaultCast(speakers) {
  const cast = {};
  let index = 0;
  for (const speaker of speakers) {
    if (isNarrator(speaker.name)) {
      cast[speaker.name] = {
        id: speaker.id,
        label: speaker.name,
        preset: 'office',
        shirt: SHIRTS[1],
        hair: null,
        glasses: true,
      };
      continue;
    }
    const preset = ROTATION[index % ROTATION.length];
    cast[speaker.name] = {
      id: speaker.id,
      label: speaker.name,
      preset,
      shirt: SHIRTS[(index + 2) % SHIRTS.length],
      hair: HAIRS[hash(speaker.name + index) % HAIRS.length],
      glasses: index % 3 === 1,
    };
    index += 1;
  }
  return cast;
}

const HEX = /^#[0-9a-f]{6}$/i;

export function validateCast(raw, speakers) {
  const fallback = defaultCast(speakers);
  if (!raw || typeof raw !== 'object') return fallback;
  const cast = {};
  for (const speaker of speakers) {
    const base = fallback[speaker.name];
    const item = raw[speaker.name];
    if (!item || typeof item !== 'object') {
      cast[speaker.name] = base;
      continue;
    }
    cast[speaker.name] = {
      ...base,
      preset: PRESETS.includes(item.preset) ? item.preset : base.preset,
      shirt: HEX.test(item.shirt || '') ? item.shirt : base.shirt,
      hair: HAIRS.includes(item.hair) ? item.hair : null,
      glasses: typeof item.glasses === 'boolean' ? item.glasses : base.glasses,
    };
  }
  return cast;
}

export function castPromptBlock(cast) {
  const lines = Object.values(cast).map((c) => {
    const parts = [`preset "${c.preset}"`, `shirt "${c.shirt}"`, `glasses ${c.glasses ? 'true' : 'false'}`];
    parts.push(c.hair ? `hair "${c.hair}"` : 'hair none');
    return `- "${c.label}" (id: ${c.id}): ${parts.join(', ')}`;
  });
  return lines.join('\n');
}

export function castCodeHint(cast) {
  return Object.values(cast)
    .map((c) => {
      const extra = [`shirt: "${c.shirt}"`, `glasses: ${c.glasses}`, 'stroke: 0.021'];
      if (c.hair) extra.push(`hair: "${c.hair}"`);
      return `  // ${c.label}\n  const ${c.id} = sc.character("${c.preset}", { x: 0, y: sc.groundY, size: 760, ${extra.join(', ')} });`;
    })
    .join('\n');
}

export function castingJsonPrompt(speakers) {
  return {
    role: 'system',
    content: [
      'Bạn là giám đốc hình ảnh cho phim hoạt hình stickman.',
      'Chọn ngoại hình cho từng nhân vật từ danh sách có sẵn, giữ nhất quán và dễ phân biệt.',
      `preset chỉ được là: ${PRESETS.join(', ')}.`,
      `hair chỉ được là: ${HAIRS.join(', ')} hoặc null.`,
      `shirt là mã màu hex, chọn từ: ${SHIRTS.join(', ')}.`,
      'Trả về DUY NHẤT JSON dạng: {"<tên nhân vật>": {"preset":"zeke","shirt":"#E9A23B","hair":"spiky","glasses":false}}.',
      'Không thêm giải thích, không markdown.',
    ].join('\n'),
  };
}

export function castingUserPrompt(speakers, script) {
  const list = speakers.map((s) => `- ${s.name} (${s.cues} câu)`).join('\n');
  return [
    'Nhân vật:',
    list,
    '',
    'Trích kịch bản:',
    script.slice(0, 3000),
    '',
    'Chọn ngoại hình phù hợp tính cách và để mỗi người trông khác nhau rõ ràng.',
  ].join('\n');
}
