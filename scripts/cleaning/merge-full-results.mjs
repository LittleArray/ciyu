#!/usr/bin/env node
/**
 * Validate all subagent rewrite results and build a merge payload.
 * Read-only w.r.t. the production DB; writes only docs/cleaning/full-approved.json.
 *
 * Usage:
 *   node scripts/cleaning/merge-full-results.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const MANIFEST = path.join(ROOT, 'docs/cleaning/full-batches/manifest.json');
const RESULTS = path.join(ROOT, 'docs/cleaning/full-results');
const OUT = path.join(ROOT, 'docs/cleaning/full-approved.json');
const REJECTS = path.join(ROOT, 'docs/cleaning/full-rejected.json');
const DB = path.join(ROOT, 'www/assets/cet4.db');

const POS = new Set(['noun','verb','adjective','adverb','preposition','pronoun','conjunction','numeral','article','interjection','auxiliary','abbreviation','phrase']);
const LATIN = /[A-Za-z]/;
const ASCII_PUNCT = /[,.?!:;"'`~@#$%^&*_+=<>{}[\]|\\/]/;
const CJK = /[\u3400-\u9fff]/;

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const db = new DatabaseSync(DB, { readOnly: true });
const current = new Map(db.prepare('SELECT id,word,meaning,pos FROM words').all().map((r) => [r.id, r]));
db.close();

const approved = [];
const rejected = [];
const missing = [];
let total = 0;
let keeps = 0;
let rewrites = 0;

function reject(batch, item, why) {
  rejected.push({ batch, id: item?.id || null, word: item?.word || null, why, after: item?.after ?? null });
}

for (const batch of manifest) {
  if (!fs.existsSync(batch.out)) { missing.push(batch.name); continue; }
  let payload;
  try { payload = JSON.parse(fs.readFileSync(batch.out, 'utf8')); }
  catch (error) { reject(batch.name, null, `invalid-json:${error.message}`); continue; }
  const items = Array.isArray(payload) ? payload : payload.items;
  if (!Array.isArray(items)) { reject(batch.name, null, 'missing-items'); continue; }
  const input = fs.readFileSync(path.join(ROOT, batch.path), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const byId = new Map(input.map((row) => [row.id, row]));
  if (items.length !== input.length) reject(batch.name, null, `count:${items.length}/${input.length}`);
  const seen = new Set();
  for (const item of items) {
    total += 1;
    const source = byId.get(item.id);
    if (!source) { reject(batch.name, item, 'id-not-in-batch'); continue; }
    if (seen.has(item.id)) { reject(batch.name, item, 'duplicate-id'); continue; }
    seen.add(item.id);
    const row = current.get(item.id);
    if (!row) { reject(batch.name, item, 'id-not-in-db'); continue; }
    if (item.before !== source.meaning || item.before !== row.meaning) {
      reject(batch.name, item, 'before-drift'); continue;
    }
    if (item.word !== source.word || item.word !== row.word) {
      reject(batch.name, item, 'word-mismatch'); continue;
    }
    if (typeof item.after !== 'string' || !item.after.trim()) { reject(batch.name, item, 'empty-after'); continue; }
    const after = item.after.trim();
    if (after.length > 24) { reject(batch.name, item, `too-long:${after.length}`); continue; }
    if (LATIN.test(after)) { reject(batch.name, item, 'latin'); continue; }
    if (ASCII_PUNCT.test(after)) { reject(batch.name, item, 'ascii-punct'); continue; }
    if (!CJK.test(after)) { reject(batch.name, item, 'no-cjk'); continue; }
    const senses = after.split('；');
    if (senses.length > 3) { reject(batch.name, item, `too-many-senses:${senses.length}`); continue; }
    if (senses.some((s) => !s.trim() || s.trim().length > 16)) { reject(batch.name, item, 'sense-length'); continue; }
    if (new Set(senses).size !== senses.length) { reject(batch.name, item, 'duplicate-sense'); continue; }
    if (/^[；;]|[；;]$/.test(after)) { reject(batch.name, item, 'separator-edge'); continue; }
    if (item.pos && !POS.has(item.pos)) { reject(batch.name, item, `pos:${item.pos}`); continue; }
    const decision = item.decision === 'keep' ? 'keep' : 'rewrite';
    const posChanged = item.pos && item.pos !== row.pos;
    if (after === row.meaning && !posChanged) { keeps += 1; continue; }
    // A model may label a changed gloss as keep; if the gloss is valid, accept it.
    rewrites += 1;
    approved.push({
      id: row.id,
      word: row.word,
      before: row.meaning,
      after,
      pos: item.pos || row.pos,
      confidence: item.confidence,
      reason: item.reason,
      category: (item.flags_addressed || []).join(',')
    });
  }
}

fs.writeFileSync(OUT, JSON.stringify({
  meta: { policyVersion: 'policy-1.0', source: 'subagent-rewrite', generatedAt: new Date().toISOString(), batches: manifest.length },
  items: approved
}, null, 2) + '\n');
fs.writeFileSync(REJECTS, JSON.stringify(rejected, null, 2) + '\n');
console.log(JSON.stringify({ batches: manifest.length, missing: missing.length, total, rewrites, keeps, rejected: rejected.length, output: path.relative(ROOT, OUT) }, null, 2));
if (missing.length) console.log('missing first:', missing.slice(0, 12));
if (rejected.length) console.log('rejected first:', rejected.slice(0, 12));
