/**
 * Run the runtime's principal-picture pixel gate without encoding a video.
 *
 * `validate` only checks keyframe geometry; this paints the real frames with
 * the runtime painter and verifies every 2.5s window has >= 8 changed pixels.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SKILL_ROOT } from './config.mjs';

const mod = (name) => pathToFileURL(path.join(SKILL_ROOT, 'scripts', name)).href;

export async function checkMotion(manifestFile) {
  const core = await import(mod('autopilot-core.mjs'));
  const project = core.loadProject(manifestFile);
  const { painter } = await import(mod('autopilot-render.mjs'));
  const { checkBStyleMotionPaint } = await import(mod('b-style-quality.mjs'));

  const draw = await painter(project);
  const report = await checkBStyleMotionPaint(project, draw);
  const changed = report.windows.map((window) => window.changed_pixels);
  return {
    ok: report.windows.every((window) => window.changed_pixels >= 8),
    windows: report.windows.length,
    intervals: report.intervals.length,
    min_changed_pixels: changed.length ? Math.min(...changed) : 0,
    max_changed_pixels: changed.length ? Math.max(...changed) : 0,
    detail: report.windows.map((window) => ({
      start: Number(window.start.toFixed(2)),
      end: Number(window.end.toFixed(2)),
      id: window.id,
      changed_pixels: window.changed_pixels,
    })),
  };
}
