#!/usr/bin/env node
/**
 * make-batches.mjs — cut the audit output into deterministic LLM work batches.
 *
 * Reads docs/cleaning/audit-report.json, selects the rows that need work,
 * sorts them by the agreed execution order (worst defect first, then by rank),
 * and writes JSONL batches plus a manifest with content hashes.
 *
 * Batching rules:
 *   - 20 entries per batch  (fits ~2.5k prompt tokens + 1.2k output tokens)
 *   - a batch never mixes `auto_fix` rows with `llm_rewrite` rows
 *   - ids are stable: batch id = sha1(kind + first id + count).slice(0,10)
 *   - rerunning on unchanged input reproduces identical batch files
 *
 * Usage:
 *   node scripts/cleaning/make-batches.mjs --kind llm_rewrite --size 20 \
 *        --out-dir docs/cleaning/batches --max 60
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const argv = process.argv.slice(2);
const arg = (n, d = null) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const AUDIT = path.resolve(arg('--audit', path.join(ROOT, 'docs/cleaning/audit-report.json')));
const OUT_DIR = path.resolve(arg('--out-dir', path.join(ROOT, 'docs/cleaning/batches')));
const KIND = arg('--kind', 'llm_rewrite');
const SIZE = Number(arg('--size', '20'));
const MAX = Number(arg('--max', '0'));

const report = JSON.parse(fs.readFileSync(AUDIT, 'utf8'));
const PRIORITY = { llm_rewrite: 0, auto_fix: 1, style_normalize: 2, review: 3 };

let pool = report.entries.filter((e) => e.action === KIND);
pool.sort((a, b) => {
  if (PRIORITY[a.action] !== PRIORITY[b.action]) return PRIORITY[a.action] - PRIORITY[b.action];
  if (b.score !== a.score) return b.score - a.score;
  return a.rank - b.rank;
});
if (MAX > 0) pool = pool.slice(0, MAX * SIZE);

fs.mkdirSync(OUT_DIR, { recursive: true });
const manifest = { generatedAt: new Date().toISOString(), kind: KIND, size: SIZE, batches: [] };

for (let i = 0; i < pool.length; i += SIZE) {
  const chunk = pool.slice(i, i + SIZE);
  const id = crypto
    .createHash('sha1')
    .update(`${KIND}|${chunk[0].id}|${chunk.length}`)
    .digest('hex')
    .slice(0, 10);
  const file = path.join(OUT_DIR, `${KIND}-${id}.jsonl`);
  const lines = chunk.map((e) =>
    JSON.stringify({
      id: e.id,
      word: e.word,
      pos: e.pos,
      rank: e.rank,
      meaning: e.meaning,
      translation: e.translation,
      flags: e.flags,
    }),
  );
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  manifest.batches.push({
    id,
    file: path.relative(ROOT, file),
    count: chunk.length,
    sha1: crypto.createHash('sha1').update(lines.join('\n')).digest('hex'),
    firstRank: chunk[0].rank,
    lastRank: chunk[chunk.length - 1].rank,
  });
}

fs.writeFileSync(path.join(OUT_DIR, `manifest-${KIND}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${KIND}: ${pool.length} rows -> ${manifest.batches.length} batches of ${SIZE} in ${path.relative(ROOT, OUT_DIR)}`);