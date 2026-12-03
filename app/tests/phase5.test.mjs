import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { approve, assertProjectId, projectDir, slugify } from '../server/projects.mjs';
import { cancelJob, createJob, publicJob } from '../server/jobs.mjs';
import { status as ttsStatus } from '../server/tts-service.mjs';

test('slugify handles Vietnamese titles', () => {
  assert.equal(slugify('Vì sao ta trì hoãn'), 'vi-sao-ta-tri-hoan');
  assert.equal(slugify('Đường về nhà!'), 'duong-ve-nha');
  assert.equal(slugify('   '), 'video');
  assert.equal(slugify('A'.repeat(80)).length, 48);
});

test('project ids are restricted to a safe slug', () => {
  assert.equal(assertProjectId('e2e-tri-hoan'), 'e2e-tri-hoan');
  for (const bad of ['../etc', 'A', '', 'has space', 'x'.repeat(80), '-leading']) {
    assert.throws(() => assertProjectId(bad), /không hợp lệ/i, bad);
  }
});

test('approval requires the current fingerprint', () => {
  const id = `test-approve-${process.pid}`;
  const studio = { id, fingerprint: 'abc', approval: null, stage: 'preview_ready' };
  try {
    assert.throws(() => approve(studio, 'other'), /thay đổi|E-APPROVAL-02/);
    const updated = approve(studio, 'abc');
    assert.equal(updated.approval.fingerprint, 'abc');
    assert.equal(updated.stage, 'approved');
    assert.equal(updated.approval.reviewer.kind, 'human');
  } finally {
    fs.rmSync(projectDir(id), { recursive: true, force: true });
  }
});

test('approval without a fingerprint is rejected', () => {
  assert.throws(() => approve({ id: 'x', fingerprint: null }, 'abc'), /Chưa có bản preview|E-APPROVAL-01/i);
});

test('a job exposes a public snapshot and finishes', async () => {
  const projectId = `test-job-${process.pid}`;
  const job = createJob({ projectId, kind: 'preview', run: async (created) => {
    created.emit('stage', 'Làm việc');
    created.setProgress(1, 2);
    return { ok: true };
  } });
  assert.equal(job.status, 'running');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const snapshot = publicJob(job);
  assert.equal(snapshot.status, 'done');
  assert.equal(snapshot.stage, 'Hoàn tất');
  assert.deepEqual(snapshot.result, { ok: true });
});

test('a second job for the same project is rejected', async () => {
  const projectId = `test-busy-${process.pid}`;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const job = createJob({ projectId, kind: 'preview', run: async () => {
    await gate;
    return {};
  } });
  assert.throws(() => createJob({ projectId, kind: 'full', run: async () => ({}) }), /đang có tác vụ|E-JOB-01/);
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(job.status, 'done');
});

test('cancelling a job marks it cancelled', async () => {
  const projectId = `test-cancel-${process.pid}`;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const job = createJob({ projectId, kind: 'preview', run: async (created) => {
    await gate;
    created.isCancelled();
    return {};
  } });
  cancelJob(job.id);
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(job.status, 'cancelled');
});

test('paths stay inside the project directory', () => {
  const dir = projectDir('abc');
  assert.ok(dir.endsWith(path.join('data', 'abc')));
});

test('tts service snapshot has a stable shape', async () => {
  const snapshot = await ttsStatus({ checkHealth: false });
  assert.ok(['off', 'starting', 'ready', 'external', 'error'].includes(snapshot.state));
  assert.equal(typeof snapshot.owned, 'boolean');
  assert.ok(Array.isArray(snapshot.logs));
  assert.equal(snapshot.url, 'http://127.0.0.1:8000');
});
