#!/usr/bin/env node
/**
 * AI director CLI: script -> cast -> VieNeu voices -> DeepSeek scenes.js -> Kino render.
 *
 *   node server/ai-director.mjs --script kich-ban.txt
 *   node server/ai-director.mjs --script kich-ban.txt --dry-run
 *   node server/ai-director.mjs --script kich-ban.txt --voices "Hùng=Thiện Minh"
 */
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, DATA_ROOT } from './config.mjs';
import { directFilm } from './director.mjs';
import { aiSettings, aiReady } from './ai.mjs';
import { kinoAvailable, kinoDir } from './kino.mjs';
import { slugify } from './projects.mjs';
import { ensureDir, StudioError } from './util.mjs';

const args = process.argv.slice(2);
const option = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};

const scriptPath = option('--script', null);
const inline = option('--text', null);
const dryRun = args.includes('--dry-run');
const noBuild = args.includes('--no-build');
const theme = option('--theme', 'auto');
const music = option('--music', 'auto');

function parseVoiceMap(value) {
  const map = {};
  if (!value) return map;
  for (const pair of value.split(',')) {
    const [name, voice] = pair.split('=').map((part) => part.trim());
    if (name && voice) map[name] = voice;
  }
  return map;
}

async function main() {
  if (!scriptPath && !inline) {
    console.error('Dùng: node server/ai-director.mjs --script kich-ban.txt [--dry-run]');
    process.exitCode = 1;
    return;
  }
  const script = inline || fs.readFileSync(scriptPath, 'utf8');
  const title = option('--title', path.basename(scriptPath || 'video', '.txt'));
  const projectId = option('--id', `${slugify(title) || 'kino'}-${Date.now().toString(36)}`);
  const voiceMap = parseVoiceMap(option('--voices', ''));

  const ai = aiSettings();
  console.log('═'.repeat(78));
  console.log(`Dự án:     ${projectId}`);
  console.log(`Kino:      ${kinoDir()}${kinoAvailable() ? '' : '  (CHƯA CÀI)'}`);
  console.log(`AI:        ${ai.model} · ${ai.baseUrl}${ai.apiKey ? ' · có key' : ' · CHƯA có key'}`);
  console.log(`VieNeu:    ${CONFIG.vieneuUrl}`);
  console.log('─'.repeat(78));

  const result = await directFilm({
    script,
    title,
    projectId,
    theme,
    music,
    voiceMap,
    dryRun,
    noBuild,
    log: (line) => console.log(line),
  });

  console.log('─'.repeat(78));
  console.log(`Film dir:  ${result.filmDir}`);
  if (result.dryRun) {
    console.log('Dry run xong. Thêm AI_API_KEY vào .env rồi chạy lại (bỏ --dry-run) để AI viết scenes.js và render.');
    return;
  }
  if (result.scenes && !result.built) {
    console.log('Đã có scenes.js nhưng chưa render (--no-build).');
    console.log(`  node ${path.join(kinoDir(), 'bin', 'stickman.mjs')} build ${result.filmDir}`);
    return;
  }
  console.log(`Video:     ${result.delivered}`);
  if (result.usage) console.log(`Tokens:    ${result.usage.total_tokens ?? '?'} (AI)`);
  console.log(`Mở:        open "${result.delivered}"`);
}

main().catch((error) => {
  console.error(`\n✗ ${error.code ? `[${error.code}] ` : ''}${error.message}`);
  if (error.details?.fix) console.error(`  → ${error.details.fix}`);
  if (error.details?.detail) console.error(`\n${error.details.detail}`);
  process.exitCode = 1;
});
