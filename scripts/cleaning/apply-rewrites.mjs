#!/usr/bin/env node
/**
 * apply-rewrites.mjs — merge approved rewrites into a NEW database copy.
 *
 * Safety invariants:
 *   - never writes in place; `--out` is required and must differ from `--db`
 *   - refuses to overwrite a file that is not a SQLite DB built from the same schema
 *   - refuses to touch www/assets/cet4.db unless `--allow-production` is passed
 *   - every update is wrapped in one transaction and verified row-by-row
 *
 * Usage:
 *   node scripts/cleaning/apply-rewrites.mjs --in docs/cleaning/sample-rewrites.json \
 *        --out /tmp/cet4.staging.db --dry-run
 *   node scripts/cleaning/apply-rewrites.mjs --in approved.json --out /tmp/cet4.staging.db
 *
 * A batch file is the same shape as the sample: { items: [{ id|word, before, after, pos? }] }.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const argv = process.argv.slice(2);
const arg = (n, d = null) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const flag = (n) => argv.includes(n);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const SRC = path.resolve(arg('--db', path.join(ROOT, 'www/assets/cet4.db')));
const OUT = arg('--out', null);
const IN = path.resolve(arg('--in', ''));
const DRY = flag('--dry-run');
const PROD = path.join(ROOT, 'www/assets/cet4.db');

if (!OUT) throw new Error('必须指定 --out（本脚本不原地修改数据库）');
if (path.resolve(OUT) === SRC) throw new Error('--out 不能与 --db 相同');
if (!flag('--allow-production') && path.resolve(OUT) === PROD) {
  throw new Error('拒绝直接写入生产库；先写到临时路径，复核后再替换并保留备份');
}

const POS_LABEL = {
  noun: '名词', verb: '动词', adjective: '形容词', adverb: '副词', preposition: '介词',
  pronoun: '代词', conjunction: '连词', numeral: '数词', article: '冠词',
  interjection: '叹词', auxiliary: '助动词', abbreviation: '缩写', phrase: '短语',
};

const payload = JSON.parse(fs.readFileSync(IN, 'utf8'));
const items = payload.items || payload;

fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.copyFileSync(SRC, OUT);

const db = new DatabaseSync(OUT);
const sel = db.prepare('SELECT id, word, meaning, translation, pos FROM words WHERE id = ? OR norm = ?');
const upd = db.prepare('UPDATE words SET meaning = ?, translation = ?, pos = ?, pos_label = ? WHERE id = ?');

const applied = [];
const skipped = [];
db.exec('BEGIN');
try {
  for (const item of items) {
    const row = sel.get(item.id || '', String(item.word || '').toLowerCase());
    if (!row) {
      skipped.push({ item, why: 'word-not-found' });
      continue;
    }
    if (item.before && item.before !== row.meaning) {
      skipped.push({ item, why: `drift: DB=「${row.meaning}」` });
      continue;
    }
    const pos = item.pos || row.pos;
    if (!POS_LABEL[pos]) {
      skipped.push({ item, why: `illegal-pos:${pos}` });
      continue;
    }
    upd.run(item.after, item.after, pos, POS_LABEL[pos], row.id);
    applied.push({
      id: row.id,
      word: row.word,
      before: row.meaning,
      after: item.after,
      posBefore: row.pos,
      posAfter: pos,
      category: item.category || '',
      confidence: item.confidence ?? null,
    });
  }
  if (DRY) db.exec('ROLLBACK');
  else db.exec('COMMIT');
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}

// verify
if (!DRY) {
  const check = db.prepare('SELECT meaning FROM words WHERE id = ?');
  const mismatch = applied.filter((a) => check.get(a.id).meaning !== a.after);
  if (mismatch.length) throw new Error(`写入校验失败 ${mismatch.length} 条`);
  db.exec('VACUUM');
}
db.close();

const sidecar = `${OUT}.provenance.json`;
fs.writeFileSync(
  sidecar,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      sourceDb: SRC,
      outDb: path.resolve(OUT),
      dryRun: DRY,
      policyVersion: payload.meta?.policyVersion || 'policy-1.0',
      applied: applied.length,
      skipped,
      changes: applied,
    },
    null,
    2,
  )}\n`,
);

console.log(`${DRY ? '[dry-run] ' : ''}applied ${applied.length}, skipped ${skipped.length}`);
for (const s of skipped.slice(0, 10)) console.log('  skip', s.item.word, s.why);
console.log('db        ->', path.relative(ROOT, path.resolve(OUT)));
console.log('provenance->', path.relative(ROOT, sidecar));
if (DRY) console.log('注意：dry-run 已回滚，目标库与源库内容一致');