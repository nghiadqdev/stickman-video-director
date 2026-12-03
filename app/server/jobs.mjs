/**
 * In-process job registry. One job per project at a time; render work still
 * runs in a child process so a crash cannot take the studio down.
 */
import crypto from 'node:crypto';
import { StudioError } from './util.mjs';

const jobs = new Map();
const activeByProject = new Map();
const MAX_EVENTS = 200;

export function createJob({ projectId, kind, run }) {
  if (activeByProject.has(projectId)) {
    throw new StudioError('E-JOB-01', 'Dự án này đang có tác vụ chạy.', {
      fix: 'Chờ tác vụ hiện tại xong hoặc bấm Huỷ.',
    });
  }
  const id = `job_${crypto.randomBytes(6).toString('hex')}`;
  const job = {
    id,
    projectId,
    kind,
    status: 'running',
    stage: 'Bắt đầu',
    detail: '',
    progress: { current: 0, total: 0 },
    events: [],
    started_at: Date.now(),
    ended_at: null,
    result: null,
    error: null,
    cancelled: false,
    onCancel: null,
  };

  job.emit = (type, message, extra = {}) => {
    job.events.push({ at: Date.now(), type, message, ...extra });
    if (job.events.length > MAX_EVENTS) job.events.splice(0, job.events.length - MAX_EVENTS);
    if (type === 'stage') {
      job.stage = message;
      job.detail = extra.detail || '';
    }
  };
  job.setProgress = (current, total) => {
    job.progress = { current, total };
  };
  job.isCancelled = () => job.cancelled;

  jobs.set(id, job);
  activeByProject.set(projectId, id);

  Promise.resolve()
    .then(() => run(job))
    .then((result) => {
      if (job.cancelled) {
        job.status = 'cancelled';
      } else {
        job.status = 'done';
        job.stage = 'Hoàn tất';
        job.result = result;
        job.emit('done', 'Hoàn tất');
      }
    })
    .catch((error) => {
      if (job.cancelled) {
        job.status = 'cancelled';
      } else {
        job.status = 'error';
        job.error = { code: error.code || 'E-JOB-99', message: error.message, details: error.details || null };
        job.emit('error', error.message);
      }
    })
    .finally(() => {
      job.ended_at = Date.now();
      if (activeByProject.get(projectId) === id) activeByProject.delete(projectId);
    });

  return job;
}

export function getJob(id) {
  return jobs.get(id) || null;
}

export function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return null;
  if (job.status !== 'running') return job;
  job.cancelled = true;
  job.emit('cancel', 'Đang huỷ…');
  if (typeof job.onCancel === 'function') {
    try {
      job.onCancel();
    } catch {
      /* ignore */
    }
  }
  return job;
}

export function activeJobFor(projectId) {
  const id = activeByProject.get(projectId);
  return id ? jobs.get(id) : null;
}

export function publicJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    projectId: job.projectId,
    kind: job.kind,
    status: job.status,
    stage: job.stage,
    detail: job.detail,
    progress: job.progress,
    events: job.events.slice(-30),
    started_at: job.started_at,
    ended_at: job.ended_at,
    result: job.result,
    error: job.error,
  };
}
