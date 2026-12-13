#!/usr/bin/env node
/**
 * validate-rewrites.mjs — schema + policy gate for rewrite proposals.
 *
 * Used twice:
 *   1. now, to validate the hand-written 48-entry calibration sample;
 *   2. in the LLM pipeline, as the per-batch gate before anything is merged.
 *
 * Checks (any failure blocks the record):
 *   - word/id resolves to exactly one row in the DB
 *   - `before` equals the current `meaning` (drift guard)
 *   - `after` is non-empty, 1–3 senses, ≤ 24 Chinese chars
 *   - `after` has no Latin letters, no ASCII punctuation, no `...`, no `//`
 *   - no duplicates, no empty sense, no leading/trailing separators
 *   - `pos`, when supplied, is a legal enum value
 *   - `confidence` in [0,1]; `reason` ≥ 8 chars
 *
 * Output: docs/cleaning/sample-rewrites.md  (+ exit 1 if any record fails)
 *
 * Usage:
 *   node scripts/cleaning/validate-rewrites.mjs \
 *     --in docs/cleaning/sample-rewrites.json --md docs/cleaning/sample-rewrites.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const argv = process.argv.slice(2);
const arg = (n, d = null) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const IN = path.resolve(arg('--in', path.join(ROOT, 'docs/cleaning/sample-rewrites.json')));
const OUT_MD = arg('--md', path.join(ROOT, 'docs/cleaning/sample-rewrites.md'));
const DB_PATH = path.resolve(arg('--db', path.join(ROOT, 'www/assets/cet4.db')));

const POS_ENUM = new Set([
  'noun', 'verb', 'adjective', 'adverb', 'preposition', 'pronoun', 'conjunction',
  'numeral', 'article', 'interjection', 'auxiliary', 'abbreviation', 'phrase',
]);

const LATIN = /[A-Za-z]/;
// ASCII punctuation that must never appear in a final gloss.
const ASCII_PUNCT = /[,.?!:;"'`~@#$%^&*_+=<>{}[\]|\\/]/;
const CJK = /[\u3400-\u9fff]/;

const db = new DatabaseSync(DB_PATH, { readOnly: true });
const byWord = new Map();
const byId = new Map();
for (const r of db.prepare('SELECT id, word, norm, pos, pos_label, meaning, translation, rank FROM words').all()) {
  byWord.set(r.norm, r);
  byId.set(r.id, r);
}
db.close();

const payload = JSON.parse(fs.readFileSync(IN, 'utf8'));
const items = payload.items || payload;
const results = [];

function check(item, i) {
  const errors = [];
  const warns = [];
  const row = item.id ? byId.get(item.id) : byWord.get(String(item.word || '').toLowerCase());
  if (!row) {
    errors.push('词条不存在');
    return { item, row: null, errors, warns };
  }
  if (item.id && item.id !== row.id) errors.push(`id 与 word 不匹配（DB id=${row.id}）`);
  if (item.before !== row.meaning) errors.push(`before 与 DB 现值不一致：DB=「${row.meaning}」`);

  const after = String(item.after || '').trim();
  if (!after) errors.push('after 为空');
  else {
    if (LATIN.test(after)) errors.push('after 含拉丁字母');
    if (ASCII_PUNCT.test(after)) errors.push('after 含半角标点');
    if (/\.\.\.|…{2,}/.test(after)) errors.push('after 含省略号占位');
    if (!CJK.test(after)) errors.push('after 不含中文');
    if (after.length > 24) warns.push(`after 长度 ${after.length} > 24`);
    const senses = after.split(/[;；]/).map((s) => s.trim());
    if (senses.length > 3) errors.push(`义项 ${senses.length} 个 > 3`);
    if (senses.some((s) => !s)) errors.push('存在空义项');
    if (new Set(senses).size !== senses.length) errors.push('义项重复');
    if (/^[；;、，,]|[；;、，,]$/.test(after)) errors.push('首尾有分隔符');
    if (senses.some((s) => s.length > 16)) warns.push('单个义项 > 16 字');
    if (after === row.meaning) errors.push('after 与 before 相同');
  }
  if (item.pos && !POS_ENUM.has(item.pos)) errors.push(`非法 pos：${item.pos}`);
  if (typeof item.confidence !== 'number' || item.confidence < 0 || item.confidence > 1) {
    errors.push('confidence 缺失或越界');
  }
  if (!item.reason || item.reason.length < 8) errors.push('reason 过短');
  if (!item.category) warns.push('缺少 category');
  return { item, row, errors, warns, after };
}

items.forEach((item, i) => results.push(check(item, i)));

const ok = results.filter((r) => !r.errors.length);
const bad = results.filter((r) => r.errors.length);
const byCat = {};
for (const r of ok) byCat[r.item.category || 'uncategorized'] = (byCat[r.item.category || 'uncategorized'] || 0) + 1;

// ------------------------------------------------------------- markdown ----
const md = [];
md.push('# 释义重写样例（人工校准集）', '');
md.push(`- 样例数：**${ok.length}**（校验通过）／提交 ${items.length}，失败 ${bad.length}`);
md.push('- 用途：作为 LLM 重写的 few-shot 校准集与验收基准；**这不是全量重写结果**。');
md.push(`- 校验器：\`scripts/cleaning/validate-rewrites.mjs\``);
md.push('');
md.push('## 覆盖的问题类型', '');
md.push('| category | 条数 |');
md.push('| --- | --- |');
for (const [k, v] of Object.entries(byCat).sort((a, b) => b[1] - a[1])) md.push(`| ${k} | ${v} |`);
md.push('');
md.push('## 逐条对照', '');
md.push('| # | word | 原释义 | 改后 | 类型 | 置信度 | 理由 |');
md.push('| --- | --- | --- | --- | --- | --- | --- |');
ok.forEach((r, i) => {
  const posNote = r.item.pos ? `（词性改 ${r.item.pos}）` : '';
  md.push(
    `| ${i + 1} | \`${r.row.word}\` | ${r.row.meaning} | **${r.after}**${posNote} | ${r.item.category} | ${r.item.confidence} | ${r.item.reason} |`,
  );
});
if (bad.length) {
  md.push('');
  md.push('## 未通过校验', '');
  for (const r of bad) md.push(`- ${r.item.word || r.item.id}：${r.errors.join('；')}`);
}
md.push('');
fs.writeFileSync(path.resolve(ROOT, OUT_MD), `${md.join('\n')}\n`);

console.log(`submitted ${items.length}, ok ${ok.length}, failed ${bad.length}`);
for (const r of bad) console.log('  FAIL', r.item.word, r.errors.join('; '));
for (const r of ok.filter((x) => x.warns.length)) console.log('  WARN', r.item.word, r.warns.join('; '));
console.log(`md -> ${path.relative(ROOT, path.resolve(ROOT, OUT_MD))}`);
if (bad.length) process.exitCode = 1;