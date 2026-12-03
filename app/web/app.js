const SAMPLE = `Người dẫn chuyện: Bạn có bao giờ tự hỏi vì sao mình cứ trì hoãn?

Mai: Mình có cả đống việc, nhưng lại ngồi xem video. [thở dài]
Mai: Thật ra, mình không lười. Mình chỉ sợ bắt đầu.

Người dẫn chuyện: Năm 2026, một khảo sát cho thấy 80% người trẻ nói rằng họ trì hoãn mỗi ngày.
Người dẫn chuyện: Khi bạn ngồi xuống, mở máy tính, rồi mở hàng chục tab, kiểm tra tin nhắn, xem thông báo, và cuối cùng là không làm gì cả, bạn đang trì hoãn.

Nam: Vậy thì bắt đầu bằng một việc nhỏ nhất, trong hai phút.
Người dẫn chuyện: Nghe đơn giản, nhưng hiệu quả đến bất ngờ.`;

const $ = (id) => document.getElementById(id);
const state = {
  projectId: null,
  studio: null,
  analysis: null,
  voices: [],
  job: null,
  es: null,
  poll: null,
  busy: false,
  voiceReady: false,
  lastPreviewSha: null,
  autoSaved: false,
  tts: null,
  ttsState: null,
  mode: 'template',
  ai: null,
};

/* -------------------------------------------------------------- tts server */

function formatUptime(ms) {
  if (!ms) return '';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

function renderTts() {
  const t = state.tts;
  if (!t) return;
  const labels = {
    ready: ['sẵn sàng', 'ok'],
    starting: ['đang khởi động…', 'warn'],
    external: ['chạy ngoài UI', 'warn'],
    off: ['đang tắt', ''],
    error: ['lỗi', 'bad'],
  };
  const [label, tone] = labels[t.state] || [t.state, ''];
  const pill = $('tts-state');
  pill.textContent = label;
  pill.className = `pill ${tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : tone === 'bad' ? 'bad' : ''}`;

  $('tts-start').disabled = ['ready', 'starting', 'external'].includes(t.state);
  $('tts-stop').disabled = !t.owned;

  const parts = [];
  if (t.pid) parts.push(`PID ${t.pid}`);
  if (t.uptime_ms) parts.push(`chạy ${formatUptime(t.uptime_ms)}`);
  parts.push(t.url);
  $('tts-meta').textContent = parts.join(' · ');

  $('tts-hint').textContent = t.hint || '';

  const logs = (t.logs || []).map((entry) => entry.text).join('\n');
  $('tts-log').textContent = logs || '(chưa có log)';
  const box = $('tts-log-box');
  if (t.state === 'starting' || t.state === 'error') box.open = true;

  if (t.state === 'off') box.open = false;
}

async function loadTts() {
  try {
    const data = await api('/api/tts');
    const previous = state.ttsState;
    state.tts = data;
    state.ttsState = data.state;
    renderTts();
    if (data.state !== previous) {
      if (data.state === 'ready' || data.state === 'external') {
        await loadVoices();
        await loadHealth();
      } else {
        state.voices = [];
        state.voiceReady = false;
      }
      updateButtons();
    }
    return data;
  } catch (error) {
    $('tts-state').textContent = 'không kiểm tra được';
    $('tts-hint').textContent = error.message;
    return null;
  }
}

async function startTts() {
  $('tts-start').disabled = true;
  try {
    const data = await api('/api/tts/start', { method: 'POST' });
    state.tts = data;
    renderTts();
    setHint('tts-hint', data.external ? 'Máy chủ đã chạy sẵn từ bên ngoài.' : 'Đang nạp model, thường mất 20–30 giây…');
  } catch (error) {
    $('tts-hint').textContent = `${error.code || 'Lỗi'}: ${error.message}`;
    if (error.details?.fix) $('tts-hint').textContent += ` — ${error.details.fix}`;
  } finally {
    await loadTts();
  }
}

async function stopTts() {
  $('tts-stop').disabled = true;
  try {
    await api('/api/tts/stop', { method: 'POST' });
  } catch (error) {
    $('tts-hint').textContent = `${error.code || 'Lỗi'}: ${error.message}`;
  } finally {
    await loadTts();
    await loadHealth();
    updateButtons();
  }
}

/* --------------------------------------------------------------- ai director */

async function loadAi() {
  try {
    const data = await api('/api/ai');
    state.ai = data;
    const { ai, kino } = data;
    const elStatus = $('ai-status');
    if (!kino.available) {
      elStatus.textContent = `Chưa cài Stickman Kino (${kino.dir}).`;
    } else if (!ai.ready) {
      elStatus.textContent = 'Chưa có AI_API_KEY — tạo .env từ .env.example rồi khởi động lại studio.';
    } else {
      elStatus.textContent = `Sẵn sàng · ${ai.model} · Kino ${kino.version || ''}`;
    }
    updateButtons();
    return data;
  } catch (error) {
    $('ai-status').textContent = `Không kiểm tra được AI: ${error.message}`;
    return null;
  }
}

function setMode(mode) {
  state.mode = mode;
  for (const button of document.querySelectorAll('.mode')) {
    button.classList.toggle('active', button.dataset.mode === mode);
  }
  $('panel-template').classList.toggle('hidden', mode !== 'template');
  $('panel-ai').classList.toggle('hidden', mode !== 'ai');
}

function renderCast() {
  const box = $('cast');
  box.replaceChildren();
  const cast = state.studio?.kino?.cast;
  if (!cast) {
    box.append(el('p', 'hint', 'Bấm "Chọn nhân vật" để xem dàn nhân vật (AI chọn nếu có key).'));
    return;
  }
  for (const character of Object.values(cast)) {
    const card = el('div', 'cast-card');
    const swatch = el('span', 'dot-shirt');
    swatch.style.background = character.shirt;
    const info = el('div');
    info.append(el('div', 'who', character.label));
    const traits = [character.preset];
    if (character.hair) traits.push(`tóc ${character.hair}`);
    if (character.glasses) traits.push('kính');
    info.append(el('div', 'what', traits.join(' · ')));
    card.append(swatch, info);
    box.append(card);
  }
}

async function runCast() {
  if (state.busy) return;
  try {
    const id = await ensureProject();
    await api(`/api/projects/${id}`, {
      method: 'PUT',
      body: { title: $('title').value.trim(), script: $('script').value },
    });
    $('cast-run').disabled = true;
    const data = await api(`/api/projects/${id}/cast`, { method: 'POST' });
    state.studio = data.studio;
    renderCast();
    setHint('ai-status', 'Đã chọn nhân vật. Có thể đổi bằng cách bấm lại (AI sẽ chọn khác).');
  } catch (error) {
    showError(error);
  } finally {
    $('cast-run').disabled = false;
    updateButtons();
  }
}

async function startKino() {
  if (state.busy) return;
  try {
    const id = await ensureProject();
    await api(`/api/projects/${id}`, {
      method: 'PUT',
      body: { title: $('title').value.trim(), script: $('script').value },
    });
    const data = await api(`/api/projects/${id}/kino`, {
      method: 'POST',
      body: { theme: $('kino-theme').value, music: $('kino-music').value },
    });
    watchJob(data.job.id, 'kino');
  } catch (error) {
    showError(error);
  }
}

/* ------------------------------------------------------------------ helpers */

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const error = new Error(data.error?.message || `HTTP ${response.status}`);
    error.code = data.error?.code || 'E-UNKNOWN';
    error.details = data.error || null;
    throw error;
  }
  return data;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setEnv(text, tone = '') {
  const env = $('env');
  env.textContent = text;
  env.className = `env ${tone}`;
}

function setHint(id, text) {
  const node = $(id);
  if (node) node.textContent = text || '';
}

function stageLabel(stage) {
  return {
    draft: 'chưa có preview',
    preview_ready: 'preview sẵn sàng',
    approved: 'đã duyệt',
    done: 'đã có phim',
  }[stage] || stage || 'chưa có';
}

/* -------------------------------------------------------------- health/voices */

async function loadHealth() {
  try {
    const data = await api('/health');
    if (data.render_ready) {
      setEnv('sẵn sàng', 'ok');
      if (!state.voiceReady) {
        await loadVoices();
        updateButtons();
      }
    }
    else if (data.ok) setEnv('thiếu máy chủ giọng đọc', 'warn');
    else setEnv('thiếu thành phần bắt buộc', 'bad');
    return data;
  } catch {
    setEnv('không kết nối được studio', 'bad');
    return null;
  }
}

async function loadVoices() {
  try {
    const data = await api('/api/voices');
    state.voices = data.voices || [];
    state.voiceReady = state.voices.length > 0;
    return state.voices;
  } catch (error) {
    state.voices = [];
    state.voiceReady = false;
    setHint('create-hint', `Chưa lấy được giọng: ${error.message}`);
    return [];
  }
}

/* ---------------------------------------------------------------- projects */

async function loadProjects() {
  try {
    const data = await api('/api/projects');
    const select = $('project-select');
    select.replaceChildren();
    if (!data.projects.length) {
      select.append(new Option('Chưa có dự án', ''));
      return data.projects;
    }
    for (const project of data.projects) {
      select.append(new Option(`${project.title} · ${stageLabel(project.stage)}`, project.id));
    }
    const remembered = localStorage.getItem('studio.project');
    const pick = data.projects.find((p) => p.id === remembered)?.id || data.projects[0].id;
    select.value = pick;
    return data.projects;
  } catch (error) {
    setEnv(error.message, 'bad');
    return [];
  }
}

async function openProject(id) {
  if (!id) return;
  const data = await api(`/api/projects/${id}`);
  localStorage.setItem('studio.project', id);
  applyProject(data);
  if (data.active_job) watchJob(data.active_job.id, data.active_job.kind, true);
}

function applyProject(data) {
  state.projectId = data.studio.id;
  state.studio = data.studio;
  state.analysis = data.analysis;
  $('project-select').value = data.studio.id;
  $('title').value = data.studio.title || '';
  if ($('script').value !== data.studio.script) $('script').value = data.studio.script || '';
  const sha = data.studio.preview?.sha256 || null;
  if (sha !== state.lastPreviewSha) {
    state.lastPreviewSha = sha;
    $('approve-check').checked = false;
  }
  state.autoSaved = false;
  renderAnalysis();
  renderCast();
  renderVisibility();
  updateButtons();
}

async function ensureProject() {
  if (state.projectId) return state.projectId;
  const data = await api('/api/projects', {
    method: 'POST',
    body: { title: $('title').value.trim() || 'Video mới', script: $('script').value || SAMPLE },
  });
  localStorage.setItem('studio.project', data.studio.id);
  applyProject(data);
  await loadProjects();
  return data.studio.id;
}

async function newProject() {
  if (state.busy) return;
  const data = await api('/api/projects', {
    method: 'POST',
    body: { title: 'Video mới', script: SAMPLE },
  });
  localStorage.setItem('studio.project', data.studio.id);
  await loadProjects();
  applyProject(data);
  $('script').focus();
}

async function analyze() {
  const id = await ensureProject();
  const data = await api(`/api/projects/${id}`, {
    method: 'PUT',
    body: { title: $('title').value.trim(), script: $('script').value },
  });
  applyProject(data);
  setHint('save-hint', 'Đã lưu.');
  setTimeout(() => setHint('save-hint', ''), 1500);
}

/* ---------------------------------------------------------------- analysis */

function defaultVoiceFor(speaker, index) {
  if (!state.voices.length) return '';
  if (/dẫn chuyện|narrator|người kể/i.test(speaker.name)) return state.voices[0].name;
  return state.voices[(index + 1) % state.voices.length].name;
}

function renderAnalysis() {
  const warningsBox = $('warnings');
  const speakersBox = $('speakers');
  const cuesBox = $('cues');
  warningsBox.replaceChildren();
  speakersBox.replaceChildren();
  cuesBox.replaceChildren();
  $('stats').textContent = '—';

  if (!state.analysis) {
    $('stats').textContent = 'chưa phân tích';
    return;
  }
  if (state.analysis.error) {
    const node = el('div', 'warning', `[${state.analysis.error.code}] ${state.analysis.error.message}`);
    warningsBox.append(node);
    $('stats').textContent = 'lỗi kịch bản';
    return;
  }

  const { stats, warnings, speakers, cues } = state.analysis;
  $('stats').textContent = `${stats.cues} câu · ${stats.words} từ · ${stats.speakers} nhân vật`;

  for (const warning of warnings) {
    const node = el('div', `warning ${warning.level === 'info' ? 'info' : ''}`);
    node.append(el('b', '', `${warning.code} · `), document.createTextNode(warning.message));
    warningsBox.append(node);
  }

  const mapping = state.studio?.voices || {};
  speakers.forEach((speaker, index) => {
    const row = el('div', 'speaker');
    row.append(el('span', 'name', speaker.name));
    row.append(el('span', 'count', `${speaker.cues} câu`));

    const select = el('select');
    select.dataset.speaker = speaker.name;
    if (!state.voices.length) {
      select.append(new Option('(chưa có giọng)', ''));
    } else {
      for (const voice of state.voices) {
        select.append(new Option(voice.name, voice.name));
      }
      select.value = mapping[speaker.name] || defaultVoiceFor(speaker, index);
    }
    select.addEventListener('change', () => {
      saveVoices().catch(showError);
    });
    row.append(select);

    const listen = el('button', 'ghost', 'Nghe thử');
    listen.addEventListener('click', () => audition(select.value, listen));
    row.append(listen);

    speakersBox.append(row);
  });

  const table = el('table');
  const head = el('thead');
  const headRow = el('tr');
  ['#', 'Nhân vật', 'Lời thoại', 'Từ'].forEach((title) => headRow.append(el('th', '', title)));
  head.append(headRow);
  table.append(head);

  const body = el('tbody');
  for (const cue of cues.slice(0, 60)) {
    const row = el('tr');
    row.append(el('td', 'num', String(cue.index + 1)));
    row.append(el('td', 'who', cue.speaker));
    row.append(el('td', '', cue.caption));
    row.append(el('td', 'num', String(cue.words)));
    body.append(row);
  }
  table.append(body);
  cuesBox.append(table);

  if (cues.length > 60) {
    cuesBox.append(el('p', 'hint', `… và ${cues.length - 60} câu nữa.`));
  }

  // Persist the visible defaults once, so the server uses exactly what is shown.
  const missing = speakers.some((speaker) => !mapping[speaker.name]);
  if (missing && state.voices.length && !state.autoSaved) {
    state.autoSaved = true;
    saveVoices().catch(() => {});
  }
}

async function saveVoices() {
  if (!state.projectId) return;
  const voices = {};
  for (const select of document.querySelectorAll('select[data-speaker]')) {
    if (select.value) voices[select.dataset.speaker] = select.value;
  }
  const data = await api(`/api/projects/${state.projectId}`, { method: 'PUT', body: { voices } });
  state.studio = data.studio;
  state.analysis = data.analysis;
  renderVisibility();
  updateButtons();
  setHint('save-hint', 'Đã đổi giọng — cần tạo lại preview.');
}

/* ----------------------------------------------------------------- audition */

async function audition(voice, button) {
  if (!voice) return;
  button.disabled = true;
  const original = button.textContent;
  button.textContent = 'Đang tạo…';
  try {
    const response = await fetch('/api/audition', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voice }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error?.message || `HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const audio = new Audio(URL.createObjectURL(blob));
    audio.addEventListener('ended', () => URL.revokeObjectURL(audio.src));
    await audio.play();
  } catch (error) {
    setHint('create-hint', `Không nghe thử được: ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

/* -------------------------------------------------------------------- jobs */

function jobBox(kind) {
  if (kind === 'full') return $('job-full');
  if (kind === 'kino') return $('job-kino');
  return $('job-preview');
}

function renderJob(box, job) {
  box.classList.remove('hidden', 'error', 'done');
  if (job.status === 'error') box.classList.add('error');
  if (job.status === 'done') box.classList.add('done');
  box.replaceChildren();

  box.append(el('div', 'stage', `${job.status === 'error' ? '✗' : job.status === 'done' ? '✓' : '•'} ${job.stage || ''}`));
  if (job.detail) box.append(el('div', 'detail', job.detail));

  const bar = el('div', 'bar');
  const fill = el('i');
  const total = job.progress?.total || 0;
  const pct = job.status === 'done' ? 100 : total ? Math.round((job.progress.current / total) * 100) : 0;
  fill.style.width = `${pct}%`;
  bar.append(fill);
  box.append(bar);
  if (total) box.append(el('div', 'detail', `${job.progress.current}/${total}`));

  const events = el('div', 'events');
  for (const event of (job.events || []).slice(-6)) {
    events.append(el('div', '', `· ${event.message}`));
  }
  box.append(events);
}

function stopWatching() {
  if (state.es) {
    state.es.close();
    state.es = null;
  }
  if (state.poll) {
    clearInterval(state.poll);
    state.poll = null;
  }
}

function watchJob(jobId, kind, attach = false) {
  stopWatching();
  state.busy = true;
  state.job = { id: jobId, kind };
  $('cancel').classList.remove('hidden');
  const box = jobBox(kind);
  box.classList.remove('hidden');
  updateButtons();

  const es = new EventSource(`/api/jobs/${jobId}/events`);
  state.es = es;
  es.onmessage = (event) => {
    const job = JSON.parse(event.data);
    state.job = job;
    renderJob(box, job);
    if (job.status !== 'running') {
      es.close();
      state.es = null;
      finishJob(job, kind);
    }
  };
  es.onerror = () => {
    es.close();
    state.es = null;
    pollJob(jobId, kind);
  };
}

function pollJob(jobId, kind) {
  const box = jobBox(kind);
  state.poll = setInterval(async () => {
    try {
      const { job } = await api(`/api/jobs/${jobId}`);
      state.job = job;
      renderJob(box, job);
      if (job.status !== 'running') {
        clearInterval(state.poll);
        state.poll = null;
        finishJob(job, kind);
      }
    } catch (error) {
      clearInterval(state.poll);
      state.poll = null;
      setEnv(error.message, 'bad');
    }
  }, 1000);
}

async function finishJob(job, kind) {
  state.busy = false;
  $('cancel').classList.add('hidden');
  updateButtons();
  if (job.status !== 'done') {
    if (job.status === 'cancelled') setHint('create-hint', 'Đã huỷ.');
    return;
  }
  await reloadProject();
  if (kind === 'preview') {
    setHint('save-hint', '');
    $('preview-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else if (kind === 'kino') {
    $('kino-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else {
    $('film-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

async function reloadProject() {
  if (!state.projectId) return;
  const data = await api(`/api/projects/${state.projectId}`);
  applyProject(data);
  await loadProjects();
  $('project-select').value = state.projectId;
}

async function startPreview() {
  if (state.busy) return;
  try {
    const id = await ensureProject();
    await api(`/api/projects/${id}`, {
      method: 'PUT',
      body: { title: $('title').value.trim(), script: $('script').value },
    });
    setHint('create-hint', '');
    const data = await api(`/api/projects/${id}/preview`, { method: 'POST' });
    watchJob(data.job.id, 'preview');
  } catch (error) {
    showError(error);
  }
}

async function approveAndRender() {
  if (state.busy || !state.studio?.fingerprint) return;
  try {
    await api(`/api/projects/${state.projectId}/approve`, {
      method: 'POST',
      body: { fingerprint: state.studio.fingerprint },
    });
    const data = await api(`/api/projects/${state.projectId}/render`, { method: 'POST' });
    watchJob(data.job.id, 'full');
  } catch (error) {
    showError(error);
  }
}

async function cancelCurrent() {
  if (!state.job?.id) return;
  try {
    await api(`/api/jobs/${state.job.id}`, { method: 'DELETE' });
  } catch (error) {
    showError(error);
  }
}

function showError(error) {
  const kind = state.job?.kind;
  const box = jobBox(kind === 'full' ? 'full' : kind === 'kino' ? 'kino' : 'preview');
  box.classList.remove('hidden', 'done');
  box.classList.add('error');
  box.replaceChildren();
  box.append(el('div', 'stage', `✗ ${error.code || 'Lỗi'}: ${error.message}`));
  if (error.details?.fix) box.append(el('div', 'detail', error.details.fix));
  if (error.details?.detail) box.append(el('div', 'detail', error.details.detail));
}

/* ----------------------------------------------------------------- display */

function renderVisibility() {
  const studio = state.studio;
  const previewUrl = studio?.preview?.file
    ? `/api/projects/${studio.id}/media/${studio.preview.file}?v=${studio.preview.sha256 || ''}`
    : null;
  const filmUrl = studio?.film?.file
    ? `/api/projects/${studio.id}/media/${studio.film.file}?v=${studio.film.sha256 || ''}`
    : null;

  const kinoUrl = studio?.kino?.file
    ? `/api/projects/${studio.id}/media/${studio.kino.file}?v=${encodeURIComponent(studio.kino.at || '')}`
    : null;

  $('preview-box').classList.toggle('hidden', !previewUrl);
  $('film-box').classList.toggle('hidden', !filmUrl);
  $('kino-box').classList.toggle('hidden', !kinoUrl);
  $('empty-hint').classList.toggle('hidden', Boolean(previewUrl || filmUrl));
  $('stage-pill').textContent = stageLabel(studio?.stage);

  if (previewUrl) {
    if ($('preview-video').src !== new URL(previewUrl, location.href).href) $('preview-video').src = previewUrl;
    $('preview-srt').href = `/api/projects/${studio.id}/media/output/preview.srt?download=1`;
    $('preview-meta').textContent =
      `${studio.preview.duration.toFixed(2)}s · ${studio.preview.captions} caption · fingerprint ${String(studio.fingerprint || '').slice(0, 12)}…`;
  }
  if (kinoUrl) {
    if ($('kino-video').src !== new URL(kinoUrl, location.href).href) $('kino-video').src = kinoUrl;
    $('kino-mp4').href = `/api/projects/${studio.id}/media/${studio.kino.file}?download=1`;
    const subtitle = studio.kino.subtitle
      ? `/api/projects/${studio.id}/media/kino/${studio.kino.subtitle}`
      : null;
    if (subtitle) {
      const track = $('kino-track');
      if (track.getAttribute('src') !== subtitle) track.setAttribute('src', subtitle);
      $('kino-srt').href = `${subtitle}?download=1`;
      $('kino-srt').classList.remove('hidden');
    } else {
      $('kino-srt').classList.add('hidden');
    }
    const castCount = studio.kino.cast ? Object.keys(studio.kino.cast).length : 0;
    $('kino-meta').textContent = `${studio.kino.duration?.toFixed?.(2) ?? '?'}s · 1080p · ${castCount} nhân vật`;
  }
  if (filmUrl) {
    if ($('film-video').src !== new URL(filmUrl, location.href).href) $('film-video').src = filmUrl;
    $('film-mp4').href = `/api/projects/${studio.id}/media/output/film.mp4?download=1`;
    $('film-srt').href = `/api/projects/${studio.id}/media/output/film.srt?download=1`;
    $('film-meta').textContent = `${studio.film.duration.toFixed(2)}s · ${studio.film.captions} caption`;
  }
}

function updateButtons() {
  const hasScript = Boolean($('script').value.trim());
  const hasAnalysis = Boolean(state.analysis && !state.analysis.error && state.analysis.cues?.length);
  $('create').disabled = state.busy || !hasScript || !hasAnalysis || !state.voiceReady;
  $('analyze').disabled = state.busy;
  const aiReady = Boolean(state.ai?.ai?.ready && state.ai?.kino?.available);
  $('kino-create').disabled = state.busy || !aiReady || !hasScript || !hasAnalysis;
  $('cast-run').disabled = state.busy || !hasScript || !hasAnalysis;
  $('render-full').disabled = state.busy || !$('approve-check').checked || !state.studio?.preview;
  if (!state.voiceReady) {
    setHint('create-hint', 'Cần chạy máy chủ VieNeu-TTS để lấy danh sách giọng.');
  } else if (!hasScript) {
    setHint('create-hint', 'Nhập kịch bản trước.');
  } else if (!hasAnalysis) {
    setHint('create-hint', 'Bấm "Phân tích & lưu" để tách câu và phân vai.');
  } else if (state.busy) {
    setHint('create-hint', 'Đang chạy tác vụ…');
  } else {
    setHint('create-hint', '');
  }
}

/* ------------------------------------------------------------------- wiring */

$('analyze').addEventListener('click', () => analyze().catch(showError));
$('new-project').addEventListener('click', () => newProject().catch(showError));
$('create').addEventListener('click', startPreview);
$('cancel').addEventListener('click', cancelCurrent);
$('render-full').addEventListener('click', approveAndRender);
$('approve-check').addEventListener('change', updateButtons);
$('script').addEventListener('input', () => {
  updateButtons();
  setHint('save-hint', 'Có thay đổi chưa lưu.');
});
$('project-select').addEventListener('change', (event) => {
  openProject(event.target.value).catch(showError);
});
$('tts-start').addEventListener('click', startTts);
$('tts-stop').addEventListener('click', stopTts);
for (const button of document.querySelectorAll('.mode')) {
  button.addEventListener('click', () => setMode(button.dataset.mode));
}
// Be explicit about audio: some browsers keep a previous mute/volume state
// when the src is replaced, which looks like a silent render.
for (const id of ['preview-video', 'kino-video']) {
  const video = $(id);
  video.addEventListener('loadedmetadata', () => {
    video.muted = false;
    if (!(video.volume > 0)) video.volume = 1;
  });
}
$('cast-run').addEventListener('click', runCast);
$('kino-create').addEventListener('click', startKino);

async function loadConfig() {
  try {
    const data = await api('/api/config');
    $('config').textContent = `preview ${data.preview_seconds}s · ${data.sample_rate} Hz`;
  } catch {
    /* not critical */
  }
}

async function init() {
  setEnv('đang kiểm tra…');
  await loadTts();
  await loadAi();
  setMode(state.ai?.ai?.ready && state.ai?.kino?.available ? 'ai' : 'template');
  const health = await loadHealth();
  if (health?.render_ready || state.ttsState === 'external') await loadVoices();
  await loadConfig();
  const projects = await loadProjects();
  if (projects.length) {
    await openProject($('project-select').value);
  } else {
    $('script').value = SAMPLE;
    $('title').value = 'Video mới';
    renderVisibility();
    updateButtons();
  }
  setInterval(loadHealth, 15000);
  setInterval(loadTts, 3000);
}

init().catch((error) => {
  setEnv(error.message, 'bad');
  showError(error);
});
