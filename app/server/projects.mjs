/**
 * Project state stored next to its media in app/data/<id>/studio.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './config.mjs';
import { ensureDir, fail, nowIso, readJson, writeJson } from './util.mjs';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function assertProjectId(id) {
  if (!ID_RE.test(String(id || ''))) fail('E-PROJ-01', 'Mã dự án không hợp lệ.');
  return id;
}

export function projectDir(id) {
  assertProjectId(id);
  return path.join(DATA_ROOT, id);
}

const MARK = /\p{M}/gu;

export function slugify(title, fallback = 'video') {
  const base = String(title || '')
    .normalize('NFD')
    .replace(MARK, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || fallback;
}

export function uniqueProjectId(title) {
  const base = slugify(title);
  let id = base;
  let n = 2;
  while (fs.existsSync(path.join(DATA_ROOT, id))) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

export function createProject({ title, script = '' }) {
  ensureDir(DATA_ROOT);
  const id = uniqueProjectId(title || 'video');
  const dir = path.join(DATA_ROOT, id);
  ensureDir(dir);
  const studio = {
    schema: 1,
    id,
    title: title || 'Video chưa đặt tên',
    script,
    voices: {},
    narrator_voice: null,
    created_at: nowIso(),
    updated_at: nowIso(),
    stage: 'draft',
    fingerprint: null,
    approval: null,
    preview: null,
    film: null,
    warnings: [],
  };
  writeJson(path.join(dir, 'studio.json'), studio);
  return studio;
}

export function loadStudio(id) {
  const file = path.join(projectDir(id), 'studio.json');
  const studio = readJson(file, null);
  if (!studio) fail('E-PROJ-02', 'Không thấy dự án.', { id });
  return studio;
}

export function saveStudio(studio) {
  studio.updated_at = nowIso();
  writeJson(path.join(projectDir(studio.id), 'studio.json'), studio);
  return studio;
}

export function listProjects() {
  if (!fs.existsSync(DATA_ROOT)) return [];
  const out = [];
  for (const entry of fs.readdirSync(DATA_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    const studio = readJson(path.join(DATA_ROOT, entry.name, 'studio.json'), null);
    if (!studio) continue;
    out.push({
      id: studio.id,
      title: studio.title,
      stage: studio.stage,
      updated_at: studio.updated_at,
      has_preview: Boolean(studio.preview),
      has_film: Boolean(studio.film),
    });
  }
  return out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
}

/**
 * Fingerprint bound approvals: any edit invalidates the previous approval.
 */
export function setFingerprint(studio, fingerprint) {
  if (studio.fingerprint && studio.fingerprint !== fingerprint) {
    studio.approval = null;
    if (studio.stage === 'approved') studio.stage = 'preview_ready';
  }
  studio.fingerprint = fingerprint;
  saveStudio(studio);
  return studio;
}

export function approve(studio, fingerprint, reviewer = 'user') {
  if (!studio.fingerprint) fail('E-APPROVAL-01', 'Chưa có bản preview để duyệt.');
  if (studio.fingerprint !== fingerprint) {
    fail('E-APPROVAL-02', 'Preview đã thay đổi sau khi bạn xem. Hãy xem lại rồi duyệt.', {
      current: studio.fingerprint,
      submitted: fingerprint,
    });
  }
  studio.approval = {
    fingerprint,
    approved_at: nowIso(),
    reviewer: { id: reviewer, kind: 'human', independent: true },
  };
  studio.stage = 'approved';
  saveStudio(studio);
  return studio;
}
