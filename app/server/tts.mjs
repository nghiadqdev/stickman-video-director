/**
 * VieNeu-TTS client for the local OpenAI-compatible server.
 *
 * Local server:  uv run python -m apps.openai_speech   (127.0.0.1:8000)
 *   POST /v1/audio/speech   {model, input, voice, response_format, sample_rate}
 *   GET  /v1/voices
 *   POST /v1/voices         multipart: name, file, denoise
 *
 * The local server holds cloned voices in memory only, so callers must
 * re-enrol clips after a restart.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from './config.mjs';
import { StudioError, ensureDir, fail, round } from './util.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function authHeaders(extra = {}) {
  return CONFIG.vieneuKey ? { ...extra, Authorization: `Bearer ${CONFIG.vieneuKey}` } : extra;
}

function classifyStatus(status) {
  if (status === 401 || status === 403) return ['E-TTS-04', 'Khoá/đăng nhập của máy chủ TTS bị từ chối.', false];
  if (status === 404) return ['E-TTS-05', 'Không thấy endpoint TTS. Kiểm tra VIENEU_URL.', false];
  if (status === 409) return ['E-TTS-06', 'Tên giọng bị trùng với giọng có sẵn.', false];
  if (status === 413) return ['E-TTS-06', 'File mẫu giọng quá lớn (tối đa 20MB).', false];
  if (status === 429) return ['E-TTS-07', 'Máy chủ TTS đang bận (429).', true];
  if (status >= 500) return ['E-TTS-08', 'Máy chủ TTS gặp lỗi nội bộ (5xx).', true];
  if (status === 400) return ['E-TTS-03', 'Yêu cầu TTS không hợp lệ (400).', false];
  return ['E-TTS-09', `Máy chủ TTS trả mã ${status}.`, false];
}

async function errorDetail(response) {
  try {
    const text = (await response.text()).slice(0, 400);
    try {
      const parsed = JSON.parse(text);
      return parsed.detail || parsed.error?.message || parsed.message || text;
    } catch {
      return text;
    }
  } catch {
    return '';
  }
}

async function fetchWithRetry(url, init, { code, label, attempts = 3, timeout = 120000 } = {}) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
      if (response.ok) return response;
      const [errorCode, message, retryable] = classifyStatus(response.status);
      const detail = await errorDetail(response);
      const error = new StudioError(errorCode, `${message}${detail ? ` → ${detail}` : ''}`, {
        status: response.status,
        endpoint: url,
      });
      error.retryable = retryable;
      throw error;
    } catch (error) {
      last = error;
      if (error instanceof StudioError) {
        if (!error.retryable || attempt === attempts - 1) throw error;
      } else if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        if (attempt === attempts - 1) {
          fail('E-TTS-02', `${label} quá thời gian chờ (${Math.round(timeout / 1000)}s).`, { endpoint: url });
        }
      } else if (error.code === 'ECONNREFUSED' || error.cause?.code === 'ECONNREFUSED') {
        fail('E-TTS-01', 'Chưa kết nối được máy chủ VieNeu-TTS.', {
          endpoint: url,
          fix: 'Chạy: cd ~/tools/VieNeu-TTS && uv run python -m apps.openai_speech',
        });
      } else if (attempt === attempts - 1) {
        throw error;
      }
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw last;
}

export async function health(cfg = CONFIG) {
  const url = `${cfg.vieneuUrl}/health`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) {
      return { ok: false, code: 'E-TTS-08', status: response.status, url, message: `Máy chủ TTS trả ${response.status}.` };
    }
    const body = await response.json().catch(() => ({}));
    return { ok: true, url, ...body };
  } catch (error) {
    const refused = error.cause?.code === 'ECONNREFUSED' || error.code === 'ECONNREFUSED';
    return {
      ok: false,
      code: refused ? 'E-TTS-01' : 'E-TTS-02',
      url,
      message: refused
        ? 'Chưa chạy máy chủ VieNeu-TTS.'
        : 'Không kiểm tra được máy chủ VieNeu-TTS.',
      fix: 'cd ~/tools/VieNeu-TTS && uv run python -m apps.openai_speech',
    };
  }
}

function normalizeVoice(entry) {
  if (typeof entry === 'string') return { id: entry, name: entry };
  return {
    id: entry.id ?? entry.name,
    name: entry.name ?? entry.id,
    gender: entry.gender || null,
    description: entry.description || null,
    featured: Boolean(entry.featured),
    aliases: Array.isArray(entry.aliases) ? entry.aliases : [],
  };
}

export async function listVoices(cfg = CONFIG) {
  const url = `${cfg.vieneuUrl}/v1/voices`;
  const response = await fetchWithRetry(url, { headers: authHeaders() }, {
    code: 'E-TTS-01',
    label: 'Lấy danh sách giọng',
    timeout: 15000,
    attempts: 2,
  });
  const body = await response.json().catch(() => null);
  const rows = Array.isArray(body) ? body : body?.data ?? body?.voices ?? [];
  if (!Array.isArray(rows) || !rows.length) fail('E-TTS-10', 'Máy chủ TTS không trả giọng nào.');
  return rows.map(normalizeVoice);
}

export function findVoice(voices, wanted) {
  if (!wanted) return null;
  const target = wanted.trim().normalize('NFC').toLowerCase();
  return (
    voices.find((v) => v.id.normalize('NFC').toLowerCase() === target) ||
    voices.find((v) => v.name.normalize('NFC').toLowerCase() === target) ||
    voices.find((v) => v.aliases.some((a) => a.normalize('NFC').toLowerCase() === target)) ||
    null
  );
}

export async function speak({ text, voice, outFile, cfg = CONFIG }) {
  if (!text || !text.trim()) fail('E-INPUT-01', 'Câu thoại rỗng, không thể tạo giọng.');
  const url = `${cfg.vieneuUrl}/v1/audio/speech`;
  const response = await fetchWithRetry(url, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      model: cfg.vieneuModel,
      input: text,
      voice,
      response_format: 'wav',
      sample_rate: cfg.sampleRate,
    }),
  }, { label: 'Tạo giọng nói' });

  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 512) fail('E-TTS-11', 'Máy chủ TTS trả file âm thanh rỗng.');
  const type = response.headers.get('content-type') || '';
  if (!/audio|octet-stream/i.test(type)) {
    fail('E-TTS-11', `Máy chủ TTS trả định dạng lạ: ${type || 'không rõ'}.`);
  }
  ensureDir(path.dirname(outFile));
  const tmp = `${outFile}.part`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, outFile);
  return { file: outFile, bytes: bytes.length };
}

export async function cloneVoice({ name, clipFile, denoise = true, cfg = CONFIG }) {
  if (!/^[^\W_][\w .-]{0,63}$/u.test(name)) {
    fail('E-TTS-06', `Tên giọng "${name}" không hợp lệ (1–64 ký tự chữ/số, dấu cách, chấm, gạch).`);
  }
  if (!fs.existsSync(clipFile)) fail('E-TTS-06', `Không thấy file mẫu giọng: ${clipFile}`);
  const stat = fs.statSync(clipFile);
  if (stat.size > 20 * 1024 * 1024) fail('E-TTS-06', 'File mẫu giọng vượt 20MB.');
  if (stat.size < 20 * 1024) fail('E-TTS-06', 'File mẫu giọng quá nhỏ (cần 3–8 giây).');

  const form = new FormData();
  form.append('name', name);
  form.append('denoise', denoise ? 'true' : 'false');
  form.append('file', new Blob([fs.readFileSync(clipFile)]), path.basename(clipFile));

  const url = `${cfg.vieneuUrl}/v1/voices`;
  const response = await fetchWithRetry(url, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  }, { label: 'Đăng ký giọng' });

  const body = await response.json().catch(() => ({}));
  return { id: body.id || name, name: body.name || name };
}

export function secondsFor(text, charsPerSecond = 14) {
  return round(Math.max(0.4, text.trim().length / charsPerSecond), 3);
}
