/* Build the bundled CET-4 SQLite database from DictionaryData (Node only). */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

function readZipEntryText(zipPath, entryName) {
  const buf = fs.readFileSync(zipPath);
  // Locate End of Central Directory (signature 0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error(`Invalid zip file: ${zipPath}`);

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error(`Invalid zip central directory header in ${zipPath}`);
    }
    const method = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);
    const name = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

    if (name === entryName) {
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return compressed.toString('utf8');
      if (method === 8) return zlib.inflateRawSync(compressed).toString('utf8');
      throw new Error(`Unsupported zip compression method ${method} for ${entryName}`);
    }
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`Entry ${entryName} not found in ${zipPath}`);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const outDir = path.join(root, 'www', 'assets');
const outDb = path.join(outDir, 'cet4.db');
const copyDb = path.join(root, 'database', 'cet4.db');
const defaultPrompt = fs.readFileSync(path.join(root, 'shared', 'default-prompt.txt'), 'utf8').trim();

const read = (name) => fs.readFileSync(path.join(dataDir, name), 'utf8').replace(/^\uFEFF/, '');
const normWord = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

function parseDelimited(text, delimiter) {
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
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.length > 1) rows.push(row);
      row = [];
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function objects(rows) {
  const header = rows.shift();
  return rows.map((row) => Object.fromEntries(header.map((key, i) => [key, row[i] ?? ''])));
}

const POS_LABELS = {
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
  other: '词汇'
};

const POS_OVERRIDES = {
  scattered: 'adjective', stationary: 'adjective', theoretical: 'adjective',
  download: 'verb', internet: 'noun', cosmos: 'noun', excited: 'adjective',
  dna: 'noun', unlucky: 'adjective', dvd: 'noun', website: 'noun', laptop: 'noun',
  relatively: 'adverb', commentator: 'noun', aids: 'noun', hacker: 'noun',
  upload: 'verb', firewall: 'noun', waggon: 'noun', mvp: 'noun', browser: 'noun',
  vitae: 'noun', vcd: 'noun', asl: 'noun', aberdeenshire: 'noun'
};

const POS_CODES = {
  n: 'noun',
  v: 'verb',
  vt: 'verb',
  vi: 'verb',
  vbl: 'verb',
  adj: 'adjective',
  adv: 'adverb',
  prep: 'preposition',
  pron: 'pronoun',
  conj: 'conjunction',
  num: 'numeral',
  art: 'article',
  int: 'interjection',
  aux: 'auxiliary',
  abbr: 'abbreviation'
};

function formatPhonetic(value) {
  let text = String(value || '').trim();
  if (!text) return '';
  text = text.replace(/^\[/, '/').replace(/\]$/, '/');
  if (!text.startsWith('/')) text = `/${text}`;
  if (!text.endsWith('/')) text = `${text}/`;
  return text;
}

const MEANING_OVERRIDES = {
  bible: '圣经',
  fiber: '纤维；光纤',
  after: '在…之后；在…后面；模仿',
  theatre: '剧院；戏剧',
  might: '可能；也许；力量',
  apologise: '道歉',
  civilisation: '文明',
  plow: '犁；耕地',
  euro: '欧元',
  waggon: '货车；车厢',
  sympathise: '同情；赞同',
  authorise: '授权；批准',
  memorise: '记住；记忆',
  realisation: '实现；认识',
  vitae: '简历；生平',
  summarise: '总结；概括',
  characterise: '描述…的特征；以…为特征',
  asl: '美国手语',
  cigaret: '香烟',
  utilise: '利用',
  computerise: '计算机化',
  centralise: '集中；中央集权化',
  industrialise: '工业化',
  intellectualise: '使知性化；理性化',
  modernise: '现代化',
  organisation: '组织；机构；团体',
  transportation: '运输；运送',
  perception: '理解；感知；感觉',
  a: '一个；任一',
  an: '一个；任一',
  the: '这；那；该'
};
function stripEnglishNoise(text) {
  let value = String(text || '').normalize('NFKC');
  value = value.replace(/\b(adj|adv|abbr|aux|art|conj|pron|prep|int|num|vbl|vt|vi|n|v)\.\s*/gi, ' ');
  value = value.replace(/\[[^\]]*\]/g, ' ');
  value = value.replace(/<[^>]*>/g, ' ');
  value = value.replace(/\([^)]*[A-Za-z][^)]*\)/g, ' ');
  value = value.replace(/（[^）]*[A-Za-z][^）]*）/g, ' ');
  value = value.replace(/=[A-Za-z][^;,，；、/]*/g, ' ');
  value = value.replace(/[A-Za-z][A-Za-z'’.-]*/g, ' ');
  value = value.replace(/[~～]/g, ' ');
  value = value.replace(/\b(?:pl|sing)\.?\b/gi, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return value.replace(/^[\s:：;,，；、/.\-]+|[\s:：;,，；、/.\-]+$/g, '');
}

function parseTranslation(raw, isPhrase, word) {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  const override = MEANING_OVERRIDES[String(word || '').toLowerCase()];
  const markerRe = /(^|[^A-Za-z])(adj|adv|abbr|aux|art|conj|pron|prep|int|num|vbl|vt|vi|n|v)\.\s*/gi;
  const markers = [];
  let match;
  while ((match = markerRe.exec(clean))) {
    markers.push({
      start: match.index + match[1].length,
      headEnd: match.index + match[0].length,
      code: match[2].toLowerCase()
    });
    if (match[0].length === 0) markerRe.lastIndex += 1;
  }

  const primary = markers.length
    ? clean.slice(markers[0].headEnd, markers[1] ? markers[1].start : clean.length)
    : clean;

  const cleanSenses = (segment) => {
    const cleaned = stripEnglishNoise(segment);
    const pieces = cleaned
      .split(/[;,，；、/]+/)
      .map((item) => item.trim())
      .filter((item) => item && /[\u3400-\u9fff]/.test(item))
      .filter((item) => !/^的复数$/.test(item));
    return [...new Set(pieces)].slice(0, 3).join('；');
  };

  const full = override || cleanSenses(clean) || '';
  const meaning = override || cleanSenses(primary) || full || '暂无中文释义';
  const overridePos = POS_OVERRIDES[String(word || '').toLowerCase()];
  const pos = isPhrase ? 'phrase' : overridePos || (markers.length ? POS_CODES[markers[0].code] || 'other' : 'other');
  return {
    pos,
    posLabel: POS_LABELS[pos] || '词汇',
    meaning,
    translation: full
  };
}
function parseNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

console.log('Reading CET-4 book tree…');
const books = objects(parseDelimited(read('book.csv'), '>'));
const parent = books.find((book) => book.bk_name === '大学英语四级词汇');
if (!parent) throw new Error('找不到“大学英语四级词汇”词书');
const subBooks = books.filter((book) => book.bk_parent_id === parent.bk_id);
const subBookIds = new Set(subBooks.map((book) => book.bk_id));
const orderBook =
  subBooks.find((book) => /分频/.test(book.bk_name)) ||
  subBooks.find((book) => /乱序/.test(book.bk_name)) ||
  subBooks[0];
console.log(`  ${subBooks.length} sub-books, order source: ${orderBook.bk_name}`);

const relationText = readZipEntryText(
  path.join(dataDir, 'relation_book_word.zip'),
  'relation_book_word.csv'
).replace(/^\uFEFF/, '');
console.log('Parsing relations…');
const relationRows = parseDelimited(relationText, '>');
const relationHeader = relationRows.shift();
const relationMaps = new Map();
for (const row of relationRows) {
  const bookId = row[relationHeader.indexOf('bv_book_id')];
  if (!subBookIds.has(bookId)) continue;
  const id = row[relationHeader.indexOf('bv_voc_id')];
  const order = Number(row[relationHeader.indexOf('bv_order')]);
  const current = relationMaps.get(id) || { books: new Set(), order: null };
  current.books.add(bookId);
  if (bookId === orderBook.bk_id && Number.isFinite(order)) {
    current.order = current.order == null ? order : Math.min(current.order, order);
  }
  relationMaps.set(id, current);
}
console.log(`  ${relationMaps.size} unique word ids in CET-4 books`);

console.log('Parsing words…');
const wordRows = objects(parseDelimited(read('word.csv'), '>'));
const wordById = new Map();
for (const word of wordRows) {
  if (relationMaps.has(word.vc_id)) wordById.set(word.vc_id, word);
}

console.log('Parsing translations…');
const translationRows = objects(parseDelimited(read('word_translation.csv'), ','));
const translationMap = new Map();
for (const row of translationRows) {
  const key = normWord(row.word);
  if (!key) continue;
  const value = String(row.translation || '').trim();
  if (!translationMap.has(key) || value.length < translationMap.get(key).length) {
    translationMap.set(key, value);
  }
}

console.log('Merging and de-duplicating…');
const groups = new Map();
let missingTranslation = 0;
for (const [id, word] of wordById) {
  const key = normWord(word.vc_vocabulary);
  const translation = translationMap.get(key);
  if (!translation) {
    missingTranslation += 1;
    continue;
  }
  const relation = relationMaps.get(id);
  const isPhrase = /\s/.test(word.vc_vocabulary);
  const candidate = {
    id,
    word: word.vc_vocabulary,
    norm: key,
    uk: formatPhonetic(word.vc_phonetic_uk),
    us: formatPhonetic(word.vc_phonetic_us),
    frequency: parseNumber(word.vc_frequency, 0),
    difficulty: parseNumber(word.vc_difficulty, 0),
    ack: parseNumber(word.vc_acknowledge_rate, 0),
    isPhrase,
    sources: relation ? relation.books.size : 1,
    order: relation ? relation.order : null,
    rawTranslation: translation
  };
  candidate.score =
    (candidate.us ? 100 : 0) +
    (candidate.uk ? 20 : 0) +
    (candidate.order != null ? 30 : 0) +
    candidate.frequency * 20 +
    candidate.sources * 2 +
    (/[\u3400-\u9fff]/.test(translation) ? 30 : 0);
  const existing = groups.get(key);
  if (!existing) {
    groups.set(key, candidate);
  } else {
    if (candidate.score > existing.score) {
      candidate.sources = Math.max(candidate.sources, existing.sources);
      candidate.order = candidate.order == null ? existing.order : candidate.order;
      groups.set(key, candidate);
    } else {
      existing.sources = Math.max(existing.sources, candidate.sources);
      if (existing.order == null && candidate.order != null) existing.order = candidate.order;
    }
  }
}

const selected = [...groups.values()].map((candidate, index) => {
  const parsed = parseTranslation(candidate.rawTranslation, candidate.isPhrase, candidate.word);
  return {
    ...candidate,
    ...parsed,
    rank: 0,
    _index: index
  };
});

const cleanedPath = path.join(dataDir, 'cleaned-meanings.json');
if (fs.existsSync(cleanedPath)) {
  const cleaned = JSON.parse(fs.readFileSync(cleanedPath, 'utf8'));
  let cleanedCount = 0;
  for (const word of selected) {
    const patch = cleaned[word.norm];
    if (!patch) continue;
    word.meaning = patch.meaning;
    word.translation = patch.translation || patch.meaning;
    word.pos = patch.pos || word.pos;
    word.posLabel = patch.posLabel || POS_LABELS[word.pos] || word.posLabel;
    cleanedCount += 1;
  }
  console.log(`  applied cleaned meanings: ${cleanedCount}`);
}

selected.sort((a, b) => {
  const aOrder = a.order == null ? Number.POSITIVE_INFINITY : a.order;
  const bOrder = b.order == null ? Number.POSITIVE_INFINITY : b.order;
  if (aOrder !== bOrder) return aOrder - bOrder;
  if (b.frequency !== a.frequency) return b.frequency - a.frequency;
  return a.word.localeCompare(b.word);
});
selected.forEach((word, index) => {
  word.rank = index + 1;
});

const posCounts = {};
let phraseCount = 0;
let emptyMeaning = 0;
for (const word of selected) {
  posCounts[word.pos] = (posCounts[word.pos] || 0) + 1;
  if (word.isPhrase) phraseCount += 1;
  if (!word.meaning) emptyMeaning += 1;
}

console.log(`  ${selected.length} translated unique entries (${phraseCount} phrases)`);
console.log(`  missing translations skipped: ${missingTranslation}`);
console.log('  first 12:', selected.slice(0, 12).map((word) => word.word).join(', '));
console.log('  POS:', posCounts);

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(path.dirname(copyDb), { recursive: true });
if (fs.existsSync(outDb)) fs.rmSync(outDb);

const db = new DatabaseSync(outDb);
db.exec(`
  PRAGMA journal_mode = DELETE;
  PRAGMA synchronous = OFF;
  PRAGMA page_size = 8192;
  PRAGMA user_version = 3;

  CREATE TABLE words (
    id TEXT PRIMARY KEY,
    word TEXT NOT NULL,
    norm TEXT NOT NULL UNIQUE,
    phonetic_uk TEXT NOT NULL DEFAULT '',
    phonetic_us TEXT NOT NULL DEFAULT '',
    pos TEXT NOT NULL,
    pos_label TEXT NOT NULL,
    meaning TEXT NOT NULL,
    translation TEXT NOT NULL,
    frequency REAL NOT NULL DEFAULT 0,
    difficulty INTEGER NOT NULL DEFAULT 0,
    acknowledge_rate REAL NOT NULL DEFAULT 0,
    is_phrase INTEGER NOT NULL DEFAULT 0,
    sources INTEGER NOT NULL DEFAULT 1,
    rank INTEGER NOT NULL
  );
  CREATE INDEX idx_words_rank ON words(rank);
  CREATE INDEX idx_words_pos ON words(pos);

  CREATE TABLE progress (
    word_id TEXT PRIMARY KEY,
    seen_count INTEGER NOT NULL DEFAULT 0,
    correct_count INTEGER NOT NULL DEFAULT 0,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    correct_streak INTEGER NOT NULL DEFAULT 0,
    mastered INTEGER NOT NULL DEFAULT 0,
    last_seen INTEGER,
    last_result TEXT,
    stage INTEGER NOT NULL DEFAULT 0,
    interval_days INTEGER NOT NULL DEFAULT 0,
    due_at INTEGER,
    daily_count INTEGER NOT NULL DEFAULT 0,
    daily_day TEXT,
    FOREIGN KEY (word_id) REFERENCES words(id)
  );
  CREATE INDEX idx_progress_last ON progress(last_seen);
  CREATE INDEX idx_progress_due ON progress(due_at);

  CREATE TABLE wrong_words (
    word_id TEXT PRIMARY KEY,
    wrong_count INTEGER NOT NULL DEFAULT 0,
    correct_streak INTEGER NOT NULL DEFAULT 0,
    mastered INTEGER NOT NULL DEFAULT 0,
    selected TEXT NOT NULL DEFAULT '',
    last_at INTEGER,
    reinforced_day TEXT,
    FOREIGN KEY (word_id) REFERENCES words(id)
  );
  CREATE INDEX idx_wrong_last ON wrong_words(last_at);

  CREATE TABLE analyses (
    word_id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'api',
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (word_id) REFERENCES words(id)
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE daily_log (
    day TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const insertWord = db.prepare(`
  INSERT INTO words
    (id, word, norm, phonetic_uk, phonetic_us, pos, pos_label, meaning,
     translation, frequency, difficulty, acknowledge_rate, is_phrase, sources, rank)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

db.exec('BEGIN');
for (const word of selected) {
  insertWord.run(
    word.id,
    word.word,
    word.norm,
    word.uk,
    word.us,
    word.pos,
    word.posLabel,
    word.meaning,
    word.translation,
    word.frequency,
    word.difficulty,
    word.ack,
    word.isPhrase ? 1 : 0,
    word.sources,
    word.rank
  );
}
db.exec('COMMIT');

const insertSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
const defaultSettings = {
  theme: 'system',
  autoSpeak: '0',
  haptics: '1',
  dailyGoal: '20',
  baseUrl: '',
  apiKey: '',
  model: 'gpt-4o-mini',
  temperature: '0.4',
  jsonMode: '1',
  prompt: defaultPrompt
};
db.exec('BEGIN');
for (const [key, value] of Object.entries(defaultSettings)) insertSetting.run(key, String(value));
db.exec('COMMIT');

const insertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
const now = Date.now();
db.exec('BEGIN');
for (const [key, value] of Object.entries({
  schema_version: '1',
  data_version: '5',
  session: '',
  session_index: '0',
  session_done: '0',
  created_at: String(now)
})) {
  insertMeta.run(key, String(value));
}
db.exec('COMMIT');

const seedPath = path.join(dataDir, 'seed-analyses.json');
if (fs.existsSync(seedPath)) {
  const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  const byNorm = new Map(selected.map((word) => [word.norm, word.id]));
  const insertAnalysis = db.prepare(
    'INSERT OR REPLACE INTO analyses (word_id, json, source, updated_at) VALUES (?, ?, ?, ?)'
  );
  let seeded = 0;
  db.exec('BEGIN');
  for (const [key, analysis] of Object.entries(seed)) {
    const id = byNorm.get(normWord(key));
    if (!id) continue;
    insertAnalysis.run(id, JSON.stringify(analysis), 'seed', now);
    seeded += 1;
  }
  db.exec('COMMIT');
  console.log(`  seeded analyses: ${seeded}`);
}

db.exec('ANALYZE; VACUUM;');
db.close();
fs.copyFileSync(outDb, copyDb);

const size = fs.statSync(outDb).size;
console.log(`Database written: ${outDb}`);
console.log(`  size: ${(size / 1024 / 1024).toFixed(2)} MB`);
console.log(`  empty meanings: ${emptyMeaning}`);
console.log(`  meanings with Latin letters: ${selected.filter((word) => /[A-Za-z]/.test(word.meaning)).length}`);
console.log(`  meanings with Chinese: ${selected.filter((word) => /[\u3400-\u9fff]/.test(word.meaning)).length}`);
console.log(`  entries with POS other: ${selected.filter((word) => word.pos === 'other').length}`);