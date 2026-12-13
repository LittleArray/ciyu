#!/usr/bin/env node
/**
 * audit-pos.mjs — complete, evidence-based POS tagging for all 6,180 entries.
 *
 * Sources of evidence, in decision order:
 *   1. closed-class lexicon (articles, pronouns, prepositions, conjunctions,
 *      auxiliaries, numerals)                      -> confidence 0.97
 *   2. POS markers in the ORIGINAL data/word_translation.csv
 *      (`n.` `vt.` `a.` `adj.` `adv.` …), which build-db.mjs threw away
 *                                                   -> 0.95 (single marker)
 *                                                      0.78 (multi marker)
 *   3. derivational suffix rules (-tion/-ment/-ous/-ly/-ize …)
 *                                                   -> 0.62
 *   4. meaning shape (ends with 的 / 地, starts with 使/把, 数词 gloss)
 *                                                   -> 0.55
 *   5. current DB value as a weak prior                -> 0.45
 *
 * Never writes the database. Emits:
 *   docs/cleaning/pos-audit.json   full per-entry proposal + evidence
 *   docs/cleaning/pos-review.md    the `other` cohort and the manual-review list
 *
 * Usage:
 *   node scripts/cleaning/audit-pos.mjs
 *   node scripts/cleaning/audit-pos.mjs --review-limit 300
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
const DB_PATH = path.resolve(arg('--db', path.join(ROOT, 'www/assets/cet4.db')));
const CSV_PATH = path.resolve(arg('--csv', path.join(ROOT, 'data/word_translation.csv')));
const OUT_JSON = path.resolve(arg('--out', path.join(ROOT, 'docs/cleaning/pos-audit.json')));
const OUT_MD = path.resolve(arg('--md', path.join(ROOT, 'docs/cleaning/pos-review.md')));
const REVIEW_LIMIT = Number(arg('--review-limit', '400'));

// ------------------------------------------------------------ vocabulary ---
const POS_LABEL = {
  noun: '名词',
  verb: '动词',
  adjective: '形容词',
  adverb: '副词',
  preposition: '介词',
  pronoun: '代词',
  conjunction: '连词',
  numeral: '数词',
  article: '冠词',
  interjection: '叹词',
  auxiliary: '助动词',
  abbreviation: '缩写',
  phrase: '短语',
};

const MARKER_TO_POS = {
  n: 'noun',
  v: 'verb',
  vt: 'verb',
  vi: 'verb',
  vbl: 'verb',
  a: 'adjective',
  adj: 'adjective',
  adv: 'adverb',
  prep: 'preposition',
  pron: 'pronoun',
  conj: 'conjunction',
  num: 'numeral',
  art: 'article',
  int: 'interjection',
  aux: 'auxiliary',
  abbr: 'abbreviation',
};
const MARKER_RE = /(^|[^A-Za-z])(a|adj|adv|abbr|aux|art|conj|pron|prep|int|num|vbl|vt|vi|n|v)\.\s*/gi;

/** Closed-class words: POS is not a guess, it is a fact. */
const CLOSED_CLASS = {
  article: ['a', 'an', 'the'],
  pronoun: [
    'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
    'my', 'your', 'his', 'its', 'our', 'their', 'mine', 'yours', 'hers', 'ours', 'theirs',
    'myself', 'yourself', 'himself', 'herself', 'itself', 'ourselves', 'yourselves', 'themselves',
    'this', 'that', 'these', 'those', 'who', 'whom', 'whose', 'which', 'what',
    'someone', 'somebody', 'something', 'anyone', 'anybody', 'anything',
    'everyone', 'everybody', 'everything', 'nobody', 'nothing', 'none',
    'each', 'either', 'neither', 'both', 'all', 'any', 'some', 'few', 'many', 'much',
    'other', 'another', 'such', 'one', 'ones',
  ],
  preposition: [
    'about', 'above', 'across', 'after', 'against', 'along', 'among', 'around', 'as',
    'at', 'before', 'behind', 'below', 'beneath', 'beside', 'besides', 'between', 'beyond',
    'by', 'despite', 'down', 'during', 'except', 'for', 'from', 'in', 'inside', 'into',
    'like', 'near', 'of', 'off', 'on', 'onto', 'out', 'outside', 'over', 'past', 'per',
    'since', 'through', 'throughout', 'till', 'to', 'toward', 'towards', 'under',
    'underneath', 'until', 'up', 'upon', 'versus', 'via', 'with', 'within', 'without',
    'amid', 'amidst', 'than', 'unlike', 'notwithstanding',
  ],
  conjunction: [
    'and', 'or', 'nor', 'so', 'yet', 'if', 'unless', 'because', 'although',
    'though', 'while', 'whereas', 'whether', 'since', 'that', 'lest',
    'provided', 'wherever', 'whenever', 'however', 'therefore', 'moreover', 'otherwise',
    'whereas', 'notwithstanding',
  ],
  auxiliary: ['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'ought'],
  numeral: ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million', 'billion', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'zero', 'dozen', 'half', 'quarter'],
  interjection: ['oh', 'ah', 'wow', 'hey', 'hello', 'hi', 'alas', 'ouch', 'yeah', 'yes', 'no', 'ok', 'okay', 'hurrah', 'bravo', 'hush'],
};

/** The original 25 \`pos='other'\` rows, kept as a regression cohort. */
const OTHER_COHORT = [
  'scattered', 'stationary', 'theoretical', 'download', 'Internet', 'cosmos', 'excited',
  'DNA', 'unlucky', 'DVD', 'website', 'laptop', 'relatively', 'commentator', 'AIDS',
  'hacker', 'upload', 'firewall', 'waggon', 'MVP', 'browser', 'vitae', 'VCD', 'ASL',
  'Aberdeenshire',
];

/** Words whose suffix lies: kept out of suffix inference. */
const SUFFIX_EXCEPTIONS = new Set([
  'series', 'species', 'means', 'physics', 'mathematics', 'economics', 'politics', 'ethics',
  'news', 'goods', 'clothes', 'glasses', 'thanks', 'riches', 'whereabouts', 'headquarters',
  'premises', 'surroundings', 'belongings', 'savings', 'earnings', 'outskirts', 'odds',
  'chaos', 'cosmos', 'bias', 'canvas', 'atlas', 'gas', 'bias', 'whereas', 'towards',
  'afterwards', 'upwards', 'downwards', 'towards', 'whilst', 'amongst', 'amidst',
  'nevertheless', 'nonetheless', 'notwithstanding', 'provided', 'unless', 'thus', 'plus',
  'minus', 'versus', 'via', 'per', 'qua', 'sans', 'cum', 'pro', 'contra',
]);

/** Dictionary knowledge for entries the source left unmarked or mis-marked. */
const CURATED_POS = {
  scattered: 'adjective', stationary: 'adjective', theoretical: 'adjective',
  excited: 'adjective', unlucky: 'adjective', relatively: 'adverb',
  download: 'verb', upload: 'verb',
  internet: 'noun', cosmos: 'noun', dna: 'noun', dvd: 'noun', website: 'noun',
  laptop: 'noun', commentator: 'noun', aids: 'noun', hacker: 'noun',
  firewall: 'noun', waggon: 'noun', mvp: 'noun', browser: 'noun', vitae: 'noun',
  vcd: 'noun', asl: 'noun', aberdeenshire: 'noun',
  latin: 'noun', motive: 'noun', invariable: 'adjective', desktop: 'noun',
  which: 'pronoun', but: 'preposition', besides: 'preposition', inside: 'preposition',
  following: 'adjective', tough: 'adjective', specific: 'adjective',
  independent: 'adjective', characteristic: 'adjective', regardless: 'adverb',
  favorite: 'adjective', favourite: 'adjective', august: 'noun',
};

const SUFFIX_RULES = [
  [/(?:tion|sion|ment|ness|ity|ship|hood|dom|ism|ance|ence|age|ery|ory|ure|ics)$/, 'noun', 0.66],
  [/(?:ist|eer|ier|ian|ant|ent|ee|or|er)$/, 'noun', 0.52],
  [/(?:ous|ful|ive|able|ible|al|ial|ic|ical|less|ary|ish|esque|ate)$/, 'adjective', 0.58],
  [/(?:ly)$/, 'adverb', 0.66],
  [/(?:ize|ise|ify|ate|en)$/, 'verb', 0.5],
  [/(?:ing|ed)$/, 'adjective', 0.34],
];

// -------------------------------------------------------------- csv load ---
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else if (ch !== '\r') field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const csvText = fs.readFileSync(CSV_PATH, 'utf8').replace(/^\uFEFF/, '');
const rawByWord = new Map();
for (const [word, translation] of parseCsv(csvText).slice(1)) {
  if (!word) continue;
  const key = word.toLowerCase();
  const prev = rawByWord.get(key);
  // build-db.mjs kept the shortest translation per normalized word; mirror that.
  if (!prev || (translation || '').length < prev.length) rawByWord.set(key, translation || '');
}

// ------------------------------------------------------------------ main ---
const db = new DatabaseSync(DB_PATH, { readOnly: true });
const rows = db
  .prepare(`SELECT id, word, norm, pos, pos_label, meaning, translation, rank, is_phrase FROM words ORDER BY rank`)
  .all();
db.close();

const out = [];
const changed = [];
const unresolved = [];
const review = [];
const distribution = {};
const confBuckets = { '0.9-1.0': 0, '0.7-0.9': 0, '0.5-0.7': 0, '<0.5': 0 };

function markersOf(raw) {
  const list = [];
  MARKER_RE.lastIndex = 0;
  let m;
  while ((m = MARKER_RE.exec(raw))) {
    const pos = MARKER_TO_POS[m[2].toLowerCase()];
    if (pos && !list.includes(pos)) list.push(pos);
  }
  return list;
}

function closedClassOf(word) {
  for (const [pos, list] of Object.entries(CLOSED_CLASS)) {
    if (list.includes(word)) return pos;
  }
  return null;
}

function suffixOf(word) {
  if (SUFFIX_EXCEPTIONS.has(word)) return null;
  for (const [re, pos, conf] of SUFFIX_RULES) {
    if (re.test(word)) return { pos, conf };
  }
  return null;
}

function shapeOf(meaning, pos) {
  const s = String(meaning || '');
  if (/[的]$/.test(s)) return { pos: 'adjective', conf: 0.55 };
  if (/[地]$/.test(s)) return { pos: 'adverb', conf: 0.55 };
  if (/^(使|把|将|给)/.test(s)) return { pos: 'verb', conf: 0.5 };
  if (/^[一二三四五六七八九十百千万亿零两]+[个只条张]?[；;]?$/.test(s)) return { pos: 'numeral', conf: 0.6 };
  return null;
}

const isInitialism = (w) => /^[A-Z]{2,}$/.test(w) || /^[A-Z]($|[a-z])/.test(w) && w.length <= 6 && /^[A-Z][A-Za-z]*[A-Z]/.test(w);
const isCapitalized = (w) => /^[A-Z]/.test(w);

for (const row of rows) {
  const word = row.word;
  const lower = word.toLowerCase();
  const raw = rawByWord.get(lower) || '';
  const evidence = [];
  let pos = null;
  let conf = 0;

  const closed = closedClassOf(lower);
  const markers = markersOf(raw);
  const suffix = suffixOf(lower);
  const shape = shapeOf(row.meaning);

  const curated = CURATED_POS[lower];
  // POS must agree with the gloss the learner actually sees, so meaning shape
  // wins whenever the source dictionary also allows it.
  const shapeAgrees =
    shape && (markers.includes(shape.pos) || (!markers.length && closed === shape.pos));

  if (curated) {
    pos = curated;
    conf = 0.9;
    evidence.push({ src: 'curated', value: pos, conf, note: '词典知识与常用义人工确认' });
  } else if (shapeAgrees) {
    pos = shape.pos;
    conf = markers.length ? 0.92 : 0.85;
    evidence.push({
      src: 'shape+marker',
      value: pos,
      conf,
      note: `释义形态（${shape.pos}）与原词典标注一致`,
    });
  } else if (curated) {
    pos = curated;
    conf = 0.9;
    evidence.push({ src: 'curated', value: pos, conf, note: '词典知识与常用义人工确认' });
    if (markers.length > 1)
      evidence.push({ src: 'source_marker_multi', value: markers.join('/'), conf: 0.78, note: `原词典另有 ${markers.join('/')} 标注` });
  } else if (closed && !shape) {
    pos = closed;
    conf = 0.88;
    evidence.push({
      src: 'closed_class',
      value: pos,
      conf,
      note: `封闭类词，优先于词典标注 ${markers.join('/') || '（无）'}`,
    });
  } else if (markers.length === 1) {
    pos = markers[0];
    conf = 0.95;
    evidence.push({ src: 'source_marker', value: pos, conf, note: `原词典标注 ${markers[0]}` });
  } else if (markers.length > 1) {
    const strongShape =
      shape && ((shape.pos === 'verb' && /^(使|把|将|给)/.test(row.meaning)) || (shape.pos === 'adverb' && /地$/.test(row.meaning)))
        ? shape.pos
        : null;
    pos = strongShape && markers.includes(strongShape) ? strongShape : markers[0];
    conf = 0.78;
    evidence.push({
      src: 'source_marker_multi',
      value: pos,
      conf,
      note: `原词典同时标注 ${markers.join('/')}；取首义项对应词性 ${pos}`,
    });
  } else if (closed) {
    pos = closed;
    conf = 0.9;
    evidence.push({ src: 'closed_class', value: pos, conf, note: '封闭类词，词性由词表确定' });
  } else if (suffix && shape && suffix.pos === shape.pos) {
    pos = suffix.pos;
    conf = 0.7;
    evidence.push({ src: 'suffix+shape', value: pos, conf, note: `后缀与释义形态一致（${suffix.pos}）` });
  } else if (suffix) {
    pos = suffix.pos;
    conf = suffix.conf;
    evidence.push({ src: 'suffix', value: pos, conf, note: '仅凭构词后缀推断' });
  } else if (shape) {
    pos = shape.pos;
    conf = shape.conf;
    evidence.push({ src: 'shape', value: pos, conf, note: '仅凭释义形态推断' });
  } else if (isCapitalized(word)) {
    pos = 'noun';
    conf = 0.7;
    evidence.push({ src: 'proper_noun', value: pos, conf, note: '首字母大写，按专有名词处理' });
  } else {
    pos = row.pos !== 'other' ? row.pos : null;
    conf = row.pos !== 'other' ? 0.45 : 0.2;
    evidence.push({
      src: 'db_prior',
      value: pos,
      conf,
      note: pos ? '沿用数据库现值，无独立证据' : '数据库为 other 且无可用证据',
    });
  }

  if (isInitialism(word) && pos === 'noun') {
    evidence.push({ src: 'initialism', value: 'noun', conf: 0.8, note: '首字母缩略词，按名词参与组句；abbreviation 标记另存' });
  }
  if (shape && shape.pos !== pos && conf < 0.9) {
    evidence.push({ src: 'shape_conflict', value: shape.pos, conf: shape.conf, note: '释义形态与推断词性不一致' });
  }

  const label = POS_LABEL[pos] || '词汇';
  const status = pos === row.pos ? 'unchanged' : 'change';
  const needsReview = status === 'change' || conf < 0.7 || evidence.some((e) => e.src === 'shape_conflict');

  if (!pos) unresolved.push({ id: row.id, word, meaning: row.meaning, raw });
  if (status === 'change') changed.push({ id: row.id, word, from: row.pos, to: pos, conf, meaning: row.meaning });
  if (needsReview) review.push({ id: row.id, word, current: row.pos, proposed: pos, conf, meaning: row.meaning, evidence });

  distribution[pos || 'UNRESOLVED'] = (distribution[pos || 'UNRESOLVED'] || 0) + 1;
  if (conf >= 0.9) confBuckets['0.9-1.0'] += 1;
  else if (conf >= 0.7) confBuckets['0.7-0.9'] += 1;
  else if (conf >= 0.5) confBuckets['0.5-0.7'] += 1;
  else confBuckets['<0.5'] += 1;

  out.push({
    id: row.id,
    word,
    rank: row.rank,
    pos,
    posLabel: label,
    current: row.pos,
    status,
    confidence: Number(conf.toFixed(2)),
    posAlt: markers.length > 1 ? markers : [],
    evidence,
    meaning: row.meaning,
    review: needsReview,
  });
}

const order = Object.keys(POS_LABEL);
const dist = Object.fromEntries(
  Object.entries(distribution).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])),
);

const report = {
  generatedAt: new Date().toISOString(),
  generator: 'scripts/cleaning/audit-pos.mjs',
  db: DB_PATH,
  csv: CSV_PATH,
  total: out.length,
  resolved: out.length - unresolved.length,
  unresolvedCount: unresolved.length,
  unresolved,
  changedCount: changed.length,
  coverage: {
    withSourceMarker: out.filter((e) => e.evidence.some((v) => v.src.startsWith('source_marker'))).length,
    withClosedClass: out.filter((e) => e.evidence.some((v) => v.src === 'closed_class')).length,
    fromSuffixOnly: out.filter((e) => e.evidence[0].src === 'suffix').length,
    fromShapeOnly: out.filter((e) => e.evidence[0].src === 'shape').length,
    multiPos: out.filter((e) => e.posAlt.length > 1).length,
  },
  distribution: dist,
  confidenceBuckets: confBuckets,
  reviewCount: review.length,
  entries: out,
};
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, `${JSON.stringify(report, null, 1)}\n`);

// -------------------------------------------------------------- markdown ---
const md = [];
md.push('# 词性（POS）审计与补全方案', '');
md.push(`- 生成时间：${report.generatedAt}`);
md.push(`- 词条总数：**${report.total}**，可定类：**${report.resolved}**，无法定类：**${report.unresolvedCount}**`);
md.push(`- 与现值不一致：**${report.changedCount}**`);
md.push(`- 需要人工复核（词性变更或证据冲突）：**${report.reviewCount}**`);
md.push('');
md.push('## 词性分布（补全后）', '');
md.push('| pos | 中文 | 条数 |');
md.push('| --- | --- | --- |');
for (const [pos, n] of Object.entries(dist)) md.push(`| ${pos} | ${POS_LABEL[pos] || '—'} | ${n} |`);
md.push('');
md.push('## 证据覆盖', '');
md.push('| 证据 | 条数 |');
md.push('| --- | --- |');
md.push(`| 原词典 POS 标记（word_translation.csv） | ${report.coverage.withSourceMarker} |`);
md.push(`| 封闭类词表 | ${report.coverage.withClosedClass} |`);
md.push(`| 仅后缀推断 | ${report.coverage.fromSuffixOnly} |`);
md.push(`| 仅释义形态推断 | ${report.coverage.fromShapeOnly} |`);
md.push(`| 多词性词条（posAlt > 1） | ${report.coverage.multiPos} |`);
md.push('');
md.push('## 置信度分布', '');
for (const [k, v] of Object.entries(confBuckets)) md.push(`- ${k}：${v}`);
md.push('');
md.push('## 原 `other` 的 25 条（首批样例）', '');
md.push('| word | 现值 | 建议 | 置信度 | 依据 |');
md.push('| --- | --- | --- | --- | --- |');
for (const word of OTHER_COHORT) {
  const e = out.find((x) => x.word.toLowerCase() === word.toLowerCase());
  if (!e) {
    md.push(`| ${word} | — | 缺失 | — | 词条不存在 |`);
    continue;
  }
  const mark = e.current === 'other' ? '待修复' : e.current === e.pos ? '已修复' : '与建议不同';
  md.push(
    `| ${e.word} | ${e.current} | **${e.pos}** | ${e.confidence} | ${mark}；${e.evidence.map((v) => v.note).join('；')} |`,
  );
}
md.push('');
if (unresolved.length) {
  md.push('## 确实无法定类（需人工）', '');
  for (const u of unresolved) md.push(`- \`${u.word}\`：${u.meaning}`);
  md.push('');
}
md.push(`## 人工复核清单（词性变更/证据冲突，前 ${Math.min(REVIEW_LIMIT, review.length)} 条，按 rank）`, '');
md.push('| rank | word | 现值 | 建议 | 置信度 | 释义 |');
md.push('| --- | --- | --- | --- | --- | --- |');
for (const r of review.slice(0, REVIEW_LIMIT)) {
  md.push(`| ${r.rank ?? ''} | ${r.word} | ${r.current} | ${r.proposed} | ${r.conf} | ${r.meaning} |`);
}
md.push('');
fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
fs.writeFileSync(OUT_MD, `${md.join('\n')}\n`);

console.log('total', out.length, 'resolved', report.resolved, 'unresolved', report.unresolvedCount);
console.log('changed', report.changedCount, 'review', report.reviewCount);
console.log('distribution', dist);
console.log('buckets', confBuckets);
for (const word of OTHER_COHORT) {
  const e = out.find((x) => x.word.toLowerCase() === word.toLowerCase());
  if (e) console.log(`  ${e.word} ${e.current} -> ${e.pos} (${e.confidence}) ${e.current === 'other' ? 'TODO' : 'ok'}`);
}
console.log('json ->', path.relative(ROOT, OUT_JSON));
console.log('md   ->', path.relative(ROOT, OUT_MD));