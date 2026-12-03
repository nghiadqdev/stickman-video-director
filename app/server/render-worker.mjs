#!/usr/bin/env node
/**
 * Render worker. Runs in a child process so a crash or OOM cannot take the
 * studio down, and so the UI can cancel it cleanly.
 *
 *   node render-worker.mjs <project.json> [--full] [--seconds 30] [--replace]
 *
 * Emits one JSON object per line on stdout.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SKILL_ROOT } from './config.mjs';
import { applyRuntimeEnv, resolveBinaries } from './binaries.mjs';

const args = process.argv.slice(2);
const manifest = args[0];
if (!manifest) {
  console.log(JSON.stringify({ type: 'error', message: 'Thiếu đường dẫn project.json' }));
  process.exit(2);
}
const flag = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? Number(args[index + 1]) : fallback;
};

const full = args.includes('--full');
const seconds = full ? undefined : flag('--seconds', 30);
const replace = args.includes('--replace');
const projectFile = path.resolve(manifest);
const outputDir = path.join(path.dirname(projectFile), 'output');
const checkpoint = path.join(outputDir, 'checkpoint.json');

const emit = (event) => console.log(JSON.stringify(event));

function readCheckpoint() {
  try {
    return JSON.parse(fs.readFileSync(checkpoint, 'utf8'));
  } catch {
    return null;
  }
}

const bins = await resolveBinaries();
applyRuntimeEnv(bins);

const core = await import(pathToFileURL(path.join(SKILL_ROOT, 'scripts', 'autopilot-core.mjs')).href);
const { render } = await import(pathToFileURL(path.join(SKILL_ROOT, 'scripts', 'autopilot-render.mjs')).href);

let project;
try {
  project = core.loadProject(projectFile, full ? {} : { seconds });
} catch (error) {
  emit({ type: 'error', message: error.message, stage: 'load' });
  process.exit(1);
}

const started = Date.now();
emit({
  type: 'start',
  kind: full ? 'film' : 'preview',
  seconds: full ? project.duration : Math.min(project.duration, seconds),
  frames: Math.ceil((full ? project.duration : Math.min(project.duration, seconds)) * project.fps),
  fps: project.fps,
  shots: project.shots.length,
  fingerprint: project.fingerprint,
});

let lastStage = null;
let lastTick = 0;
const timer = setInterval(() => {
  const state = readCheckpoint();
  if (state?.stage && state.stage !== lastStage) {
    lastStage = state.stage;
    emit({ type: 'stage', stage: state.stage, elapsed_ms: Date.now() - started });
  }
  if (Date.now() - lastTick > 5000) {
    lastTick = Date.now();
    emit({ type: 'tick', elapsed_ms: Date.now() - started });
  }
}, 500);
timer.unref();

try {
  const report = await render(project, { full, seconds, replace });
  clearInterval(timer);
  emit({ type: 'done', report, elapsed_ms: Date.now() - started });
} catch (error) {
  clearInterval(timer);
  emit({
    type: 'error',
    message: error.message,
    stack: (error.stack || '').split('\n').slice(1, 4).join('\n'),
    elapsed_ms: Date.now() - started,
  });
  process.exitCode = 1;
}
