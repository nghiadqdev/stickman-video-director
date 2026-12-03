/**
 * Run the installed runtime validator and translate its errors into actionable
 * Vietnamese messages. Only mechanical problems are auto-fixed; content is
 * never rewritten silently.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { CONFIG, SKILL_ROOT } from './config.mjs';

const AUTOPILOT = `${SKILL_ROOT}/scripts/autopilot.mjs`;

export async function validateProject(dir, bins, { timeout = 180000 } = {}) {
  // The runtime CLI expects the manifest file, not the directory.
  const manifestFile = path.join(dir, 'project.json');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--no-warnings', AUTOPILOT, 'validate', manifestFile], {
      cwd: SKILL_ROOT,
      env: {
        ...process.env,
        ...(bins?.ffmpeg?.path ? { FFMPEG: bins.ffmpeg.path } : {}),
        ...(bins?.ffprobe?.path ? { FFPROBE: bins.ffprobe.path } : {}),
      },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ ok: false, timedOut: true, stdout, stderr, report: null, message: 'Validate quá thời gian.' });
    }, timeout);

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 100000) stderr = stderr.slice(-100000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout, stderr, report: null, message: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let report = null;
      try {
        report = JSON.parse(stdout.trim().split('\n').filter(Boolean).at(-1));
      } catch {
        report = null;
      }
      resolve({ ok: code === 0, code, stdout, stderr, report });
    });
  });
}

const RULES = [
  {
    test: /principal picture inactive for over 2\.5s|no isolated-layer pixel change/i,
    code: 'E-MAN-18',
    action: 'more-motion',
    message: 'Một đoạn hình đứng yên quá 2,5 giây.',
    fix: 'Tăng mật độ keyframe của prop rồi build lại.',
  },
  {
    test: /gap\/overlap or nonpositive duration/i,
    code: 'E-MAN-05',
    action: 'rebuild',
    message: 'Các shot bị hở hoặc chồng thời gian.',
    fix: 'Build lại timeline từ plan.',
  },
  {
    test: /Shots end at .*; .* ends at/i,
    code: 'E-MAN-06',
    action: 'rebuild',
    message: 'Shot cuối không khớp thời lượng audio.',
    fix: 'Build lại từ duration thật của narration.',
  },
  {
    test: /Motion diagnostics require unique layer ids/i,
    code: 'E-MAN-20',
    action: 'rebuild',
    message: 'Layer id bị trùng.',
    fix: 'Build lại với id theo số shot.',
  },
  {
    test: /Local motion requires a unique layer id, role and story reason/i,
    code: 'E-MAN-21',
    action: 'rebuild',
    message: 'Layer chuyển động thiếu id/role/reason.',
    fix: 'Build lại manifest.',
  },
  {
    test: /full-frame image or scene-scale group transform/i,
    code: 'E-MAN-23',
    action: 'smaller-prop',
    message: 'Chuyển động bị coi là toàn khung hình.',
    fix: 'Giảm kích thước prop.',
  },
  {
    test: /Key times must increase/i,
    code: 'E-MAN-11',
    action: 'rebuild',
    message: 'Keyframe không tăng dần.',
    fix: 'Build lại (hàm đã sắp xếp key).',
  },
  {
    test: /Missing font/i,
    code: 'E-MAN-15',
    action: 'font',
    message: 'Không thấy file font.',
    fix: 'Kiểm tra app/fonts và chạy lại doctor.',
  },
  {
    test: /Invalid audio ambience end|continuous ambience bed|ambience has an uncovered gap/i,
    code: 'E-MAN-31',
    action: 'rebuild',
    message: 'Audio nền không khớp thời lượng video (ambience).',
    fix: 'Build lại manifest: ambience phải phủ đúng duration thật của narration.',
  },
  {
    test: /Invalid audio|audio clip|audio start|audio gain/i,
    code: 'E-MAN-30',
    action: 'rebuild',
    message: 'Cấu hình audio trong manifest không hợp lệ.',
    fix: 'Build lại manifest từ plan; kiểm tra ambience/SFX.',
  },
  {
    test: /B1 caption preset invalidated|caption preset invalidated/i,
    code: 'E-MAN-24',
    action: 'caption',
    message: 'Cấu hình caption bị đổi so với preset B1.',
    fix: 'Không đặt captionFont/captionSize; caption dùng Noto Sans của runtime.',
  },
  {
    test: /Text layer must be 1–400 characters/i,
    code: 'E-MAN-07',
    action: 'rebuild',
    message: 'Layer chữ quá dài.',
    fix: 'Rút ngắn heading hoặc bỏ heading.',
  },
  {
    test: /Narration has no audio stream/i,
    code: 'E-MAN-04',
    action: 'audio',
    message: 'narration.wav không có luồng âm thanh.',
    fix: 'Tạo lại narration (npm run plan).',
  },
  {
    test: /Expected version 1 and style B1, B2, B3 or B4/i,
    code: 'E-MAN-01',
    action: 'rebuild',
    message: 'Sai version/style trong manifest.',
    fix: 'Build lại manifest.',
  },
];

export function explain(text = '') {
  for (const rule of RULES) {
    if (rule.test.test(text)) return rule;
  }
  return {
    code: 'E-MAN-99',
    action: 'surface',
    message: 'Runtime từ chối manifest với lỗi chưa được ánh xạ.',
    fix: 'Xem chi tiết lỗi bên dưới.',
  };
}

/**
 * Build -> validate -> retry with denser motion. Structural errors are surfaced
 * immediately instead of being guessed at.
 */
export async function validateLoop({ projectDir, build, save, bins, attempts = 3, log = () => {} }) {
  let last = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const manifest = build({ motionDensity: attempt });
    save(projectDir, manifest);
    const result = await validateProject(projectDir, bins);
    const info = explain(`${result.stderr}\n${result.stdout}`);
    last = { ...result, info, attempt, manifest };
    log({ attempt, ok: result.ok, info });
    if (result.ok) return last;
    if (info.action !== 'more-motion') return last;
  }
  return last;
}
