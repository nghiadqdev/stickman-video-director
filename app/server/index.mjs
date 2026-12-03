/**
 * Local-only HTTP server for Stickman Studio.
 *
 * Binds 127.0.0.1, rejects foreign Host headers (DNS rebinding), serves the
 * static UI, project state, job progress and rendered media with HTTP Range.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { CONFIG, DATA_ROOT, WEB_ROOT } from './config.mjs';
import { doctor } from './doctor.mjs';
import { coverageSummary } from './glyphs.mjs';
import { activeJobFor, cancelJob, createJob, getJob, publicJob } from './jobs.mjs';
import { previewCast, runFull, runKino, runPreview } from './pipeline.mjs';
import { aiReady, aiSettings } from './ai.mjs';
import { kinoAvailable, kinoDir, kinoVersion } from './kino.mjs';
import * as ttsService from './tts-service.mjs';
import {
  approve,
  assertProjectId,
  createProject,
  listProjects,
  loadStudio,
  projectDir,
  saveStudio,
} from './projects.mjs';
import { parseScript } from './text.mjs';
import { findVoice, listVoices } from './tts.mjs';
import { getLine } from './cache.mjs';
import { resolveBinaries } from './binaries.mjs';
import { ensureDir, fail, StudioError } from './util.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
};

let healthCache = { at: 0, value: null };

function sendJson(res, status, body) {
  const payload = `${JSON.stringify(body, null, 2)}\n`;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function sendError(res, status, error) {
  const body = error instanceof StudioError
    ? { error: { code: error.code, message: error.message, ...error.details } }
    : { error: { code: 'E-UNKNOWN', message: error.message } };
  sendJson(res, status, body);
}

function hostAllowed(req) {
  const raw = (req.headers.host || '').trim();
  const host = raw.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

async function readJson(req, limit = 2 * 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail('E-HTTP-05', 'Dữ liệu gửi lên quá lớn.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail('E-HTTP-06', 'JSON không hợp lệ.');
  }
  return {};
}

function contentType(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/**
 * Serve a file with HTTP Range so the browser can seek in the video.
 */
function serveFile(req, res, file, { download = false } = {}) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    sendJson(res, 404, { error: { code: 'E-HTTP-02', message: 'Không thấy file.' } });
    return;
  }
  if (!stat.isFile()) {
    sendJson(res, 404, { error: { code: 'E-HTTP-02', message: 'Không thấy file.' } });
    return;
  }
  const headers = {
    'Content-Type': contentType(file),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    ...(download ? { 'Content-Disposition': `attachment; filename="${path.basename(file)}"` } : {}),
  };
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      let start = match[1] ? Number(match[1]) : 0;
      let end = match[2] ? Number(match[2]) : stat.size - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        sendJson(res, 416, { error: { code: 'E-HTTP-07', message: 'Range không hợp lệ.' } });
        return;
      }
      start = Math.max(0, Math.min(start, stat.size - 1));
      end = Math.max(start, Math.min(end, stat.size - 1));
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  fs.createReadStream(file).pipe(res);
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.resolve(WEB_ROOT, rel);
  if (!file.startsWith(WEB_ROOT + path.sep)) {
    sendJson(res, 403, { error: { code: 'E-HTTP-01', message: 'Đường dẫn không hợp lệ.' } });
    return;
  }
  if (!fs.existsSync(file)) {
    sendJson(res, 404, { error: { code: 'E-HTTP-02', message: 'Không thấy trang.' } });
    return;
  }
  serveFile({ headers: {} }, res, file);
}

function analyze(studio) {
  if (!studio.script || !studio.script.trim()) return null;
  try {
    const parsed = parseScript(studio.script);
    return {
      speakers: parsed.speakers,
      cues: parsed.cues.map((cue) => ({
        index: cue.index,
        speaker: cue.speaker,
        speakerId: cue.speakerId,
        text: cue.text,
        caption: cue.caption,
        words: cue.words,
        chars: cue.chars,
      })),
      warnings: parsed.warnings,
      stats: parsed.stats,
    };
  } catch (error) {
    return { error: { code: error.code || 'E-INPUT-01', message: error.message } };
  }
}

function projectPayload(studio) {
  return {
    studio,
    analysis: analyze(studio),
    active_job: publicJob(activeJobFor(studio.id)),
  };
}

function startJob(req, res, studio, kind, options = {}) {
  const job = createJob({
    projectId: studio.id,
    kind,
    run: (created) => {
      const projectPath = projectDir(studio.id);
      return resolveBinaries()
        .then((bins) => {
          if (!bins.ok) fail('E-ENV-01', 'Thiếu ffmpeg/ffprobe.', { fix: bins.hint });
          if (kind === 'kino') {
            return runKino(created, { studio, projectDir: projectPath, bins, options });
          }
          return kind === 'full'
            ? runFull(created, { studio, projectDir: projectPath, bins })
            : runPreview(created, { studio, projectDir: projectPath, bins });
        })
        ;
    },
  });
  sendJson(res, 202, { job: publicJob(job) });
}

function serveEvents(req, res, job) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  let closed = false;
  const send = () => {
    if (closed) return;
    res.write(`data: ${JSON.stringify(publicJob(job))}\n\n`);
  };
  send();
  const timer = setInterval(() => {
    send();
    if (job.status !== 'running') {
      clearInterval(timer);
      res.end();
    }
  }, 600);
  req.on('close', () => {
    closed = true;
    clearInterval(timer);
  });
}

async function handle(req, res) {
  if (!hostAllowed(req)) {
    sendJson(res, 403, { error: { code: 'E-HTTP-03', message: 'Chỉ chấp nhận truy cập qua localhost.' } });
    return;
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const route = url.pathname;
  const method = req.method;

  // ---- health / static meta -------------------------------------------------
  if (route === '/health' || route === '/api/health') {
    const now = Date.now();
    if (!healthCache.value || now - healthCache.at > 5000) {
      healthCache = { at: now, value: await doctor() };
    }
    sendJson(res, 200, healthCache.value);
    return;
  }

  if (route === '/api/voices') {
    try {
      const voices = await listVoices(CONFIG);
      sendJson(res, 200, { url: CONFIG.vieneuUrl, count: voices.length, voices });
    } catch (error) {
      sendError(res, 502, error);
    }
    return;
  }

  if (route === '/api/ai' && method === 'GET') {
    const settings = aiSettings();
    sendJson(res, 200, {
      ai: {
        ready: aiReady(),
        model: settings.model,
        base_url: settings.baseUrl,
        has_key: Boolean(settings.apiKey),
        max_repairs: settings.maxRepairs,
      },
      kino: {
        available: kinoAvailable(),
        dir: kinoDir(),
        version: kinoVersion(),
      },
    });
    return;
  }

  if (route === '/api/fonts') {
    sendJson(res, 200, { fonts: coverageSummary() });
    return;
  }

  if (route === '/api/tts' && method === 'GET') {
    sendJson(res, 200, await ttsService.status());
    return;
  }

  if (route === '/api/tts/start' && method === 'POST') {
    const result = await ttsService.start();
    healthCache.at = 0;
    sendJson(res, 200, result);
    return;
  }

  if (route === '/api/tts/stop' && method === 'POST') {
    const result = await ttsService.stop();
    healthCache.at = 0;
    sendJson(res, 200, result);
    return;
  }

  if (route === '/api/config') {
    sendJson(res, 200, {
      vieneu_url: CONFIG.vieneuUrl,
      sample_rate: CONFIG.sampleRate,
      preview_seconds: CONFIG.previewSeconds,
    });
    return;
  }

  // ---- projects -------------------------------------------------------------
  if (route === '/api/projects' && method === 'GET') {
    sendJson(res, 200, { projects: listProjects() });
    return;
  }

  if (route === '/api/projects' && method === 'POST') {
    const body = await readJson(req);
    const studio = createProject({ title: body.title, script: body.script || '' });
    sendJson(res, 201, projectPayload(studio));
    return;
  }

  const projectMatch = /^\/api\/projects\/([a-z0-9-]{1,64})(?:\/([a-z-]+))?(?:\/(.*))?$/.exec(route);
  if (projectMatch) {
    const [, id, action, rest] = projectMatch;
    assertProjectId(id);
    const studio = loadStudio(id);

    if (!action && method === 'GET') {
      sendJson(res, 200, projectPayload(studio));
      return;
    }

    if (!action && (method === 'PUT' || method === 'PATCH')) {
      const body = await readJson(req);
      const next = { ...studio };
      const invalidate = (kind) => {
        next.stage = 'draft';
        next.fingerprint = null;
        next.approval = null;
        next.preview = null;
        next.film = null;
        next.invalidated_by = kind;
      };
      if (typeof body.title === 'string' && body.title.trim() && body.title !== studio.title) {
        next.title = body.title.trim();
      }
      if (typeof body.script === 'string' && body.script !== studio.script) {
        next.script = body.script;
        invalidate('script');
      }
      if (body.voices && typeof body.voices === 'object') {
        next.voices = body.voices;
        invalidate('voices');
      }
      if (body.narrator_voice !== undefined) {
        next.narrator_voice = body.narrator_voice;
        invalidate('voices');
      }
      saveStudio(next);
      sendJson(res, 200, projectPayload(next));
      return;
    }

    if (action === 'preview' && method === 'POST') {
      startJob(req, res, studio, 'preview');
      return;
    }

    if (action === 'approve' && method === 'POST') {
      const body = await readJson(req);
      const updated = approve(studio, body.fingerprint, body.reviewer || 'user');
      sendJson(res, 200, { studio: updated });
      return;
    }

    if (action === 'render' && method === 'POST') {
      startJob(req, res, studio, 'full');
      return;
    }

    if (action === 'kino' && method === 'POST') {
      if (!aiReady()) {
        fail('E-AI-01', 'Chưa cấu hình AI_API_KEY.', {
          fix: 'Tạo file .env từ .env.example ở thư mục gốc repo, điền AI_API_KEY của DeepSeek, rồi khởi động lại studio.',
        });
      }
      if (!kinoAvailable()) {
        fail('E-KINO-01', 'Chưa cài Stickman Kino.', {
          dir: kinoDir(),
          fix: 'git clone https://github.com/dsauce/stickman-kino ~/tools/stickman-kino && cd ~/tools/stickman-kino && npm install && node bin/stickman.mjs setup',
        });
      }
      const body = await readJson(req);
      startJob(req, res, studio, 'kino', { theme: body.theme, music: body.music });
      return;
    }

    if (action === 'cast' && method === 'POST') {
      const result = await previewCast({ studio });
      sendJson(res, 200, { ...result, studio: loadStudio(id) });
      return;
    }

    if (action === 'media' && method === 'GET') {
      const base = projectDir(id);
      const relative = decodeURIComponent(rest || '');
      const file = path.resolve(base, relative);
      if (!file.startsWith(base + path.sep)) {
        sendJson(res, 403, { error: { code: 'E-HTTP-01', message: 'Đường dẫn không hợp lệ.' } });
        return;
      }
      serveFile(req, res, file, { download: url.searchParams.get('download') === '1' });
      return;
    }

    sendJson(res, 404, { error: { code: 'E-HTTP-04', message: 'Không có endpoint này.' } });
    return;
  }

  // ---- jobs -----------------------------------------------------------------
  if (route === '/api/audition' && method === 'POST') {
    const body = await readJson(req);
    const text = String(body.text || 'Xin chào, đây là giọng đọc thử.').slice(0, 160);
    const available = await listVoices(CONFIG);
    const match = findVoice(available, body.voice);
    if (!match) fail('E-TTS-03', `Không có giọng "${body.voice}".`);
    const bins = await resolveBinaries();
    if (!bins.ok) fail('E-ENV-01', 'Thiếu ffmpeg/ffprobe.');
    const dir = ensureDir(path.join(DATA_ROOT, '_audition'));
    const line = await getLine({ projectDir: dir, text, voice: match.name, mode: 'tts', bins, cfg: CONFIG });
    serveFile(req, res, line.file);
    return;
  }

  const jobMatch = /^\/api\/jobs\/(job_[a-f0-9]{12})(?:\/(events))?$/.exec(route);
  if (jobMatch) {
    const job = getJob(jobMatch[1]);
    if (!job) {
      sendJson(res, 404, { error: { code: 'E-JOB-03', message: 'Không thấy tác vụ.' } });
      return;
    }
    if (jobMatch[2] === 'events' && method === 'GET') {
      serveEvents(req, res, job);
      return;
    }
    if (method === 'DELETE') {
      sendJson(res, 200, { job: publicJob(cancelJob(job.id)) });
      return;
    }
    if (method === 'GET') {
      sendJson(res, 200, { job: publicJob(job) });
      return;
    }
  }

  if (method === 'GET') {
    serveStatic(res, route);
    return;
  }

  sendJson(res, 405, { error: { code: 'E-HTTP-04', message: 'Phương thức không hỗ trợ.' } });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error('[studio]', error);
    const status = error.code === 'E-JOB-01' ? 409 : String(error.code || '').startsWith('E-PROJ') ? 404 : 500;
    if (!res.headersSent) sendError(res, status, error);
    else res.end();
  });
});

async function listen(port, attempts = 10) {
  for (let i = 0; i < attempts; i += 1) {
    const candidate = port + i;
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          server.off('error', onError);
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(candidate, CONFIG.host);
      });
      return candidate;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      console.warn(`[studio] cổng ${candidate} đang bận, thử cổng khác...`);
    }
  }
  throw new Error(`Không tìm được cổng trống từ ${port}.`);
}

const actualPort = await listen(CONFIG.port);
console.log(`Stickman Studio: http://${CONFIG.host}:${actualPort}`);
console.log(`VieNeu-TTS:     ${CONFIG.vieneuUrl}`);
console.log(`Kiểm tra:       curl -s http://${CONFIG.host}:${actualPort}/health | head -40`);

const shutdown = async () => {
  console.log('\n[studio] đang dừng...');
  await ttsService.shutdown().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
