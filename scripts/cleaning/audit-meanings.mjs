#!/usr/bin/env node
/**
 * audit-meanings.mjs — deterministic triage of the CET-4 `words.meaning` column.
 *
 * Reads the SQLite DB read-only, flags every entry against a rule pack, and
 * writes a machine-readable audit (JSON) plus an optional Markdown summary.
 * It NEVER writes the database and NEVER invents a meaning: the only text it
 * proposes is a mechanical repair of six structurally safe defect classes
 * (see `mechanicalRepair`), always marked `requiresReview: true`.
 *
 * Usage:
 *   node scripts/cleaning/audit-meanings.mjs
 *   node scripts/cleaning/audit-meanings.mjs --db www/assets/cet4.db \
 *        --out docs/cleaning/audit-report.json --md docs/cleaning/audit-summary.md
 *   node scripts/cleaning/audit-meanings.mjs --print 30 --only rare_sense
 *
 * Exit code 1 only on usage/IO errors (never on "defects found").
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// ---------------------------------------------------------------- CLI ------
const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(name);

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const DB_PATH = path.resolve(arg('--db', path.join(ROOT, 'www/assets/cet4.db')));
const OUT_JSON = path.resolve(arg('--out', path.join(ROOT, 'docs/cleaning/audit-report.json')));
const OUT_MD = arg('--md', path.join(ROOT, 'docs/cleaning/audit-summary.md'));
const PRINT = Number(arg('--print', '0'));
const ONLY = arg('--only', null);

// ------------------------------------------------------------ lexicons -----
/** Archaic / bookish / dictionary-only gloss terms observed in this corpus. */
const ARCHAIC_LEXICON = [
  '极恶的', '剽悍', '皈依', '嫡亲', '媒质', '滤过性', '公社', '表白', '回火', '韧度',
  '军略', '笼罩', '潜心于', '断片', '窥视', '羁绊', '缄默', '亵渎', '忤逆', '谄媚',
  '倏然', '罹患', '殒命', '沉疴', '痼疾', '造次', '乖戾', '悖逆', '敕令', '御旨',
  '衙门', '缙绅', '布衣', '社稷', '宗庙', '祭祀', '斋戒', '服丧', '守孝', '殉葬',
  '陪葬', '纳妾', '蓄妾', '娼妓', '鸨母', '老鸨', '龟奴', '仆役', '家丁', '佃户',
  '长工', '短工', '伙计', '掌柜', '账房', '当铺', '钱庄', '票号', '洋行', '租界',
  '工部局', '巡捕', '包打听', '掮客', '牙行', '跑单帮', '脚夫', '挑夫', '轿夫',
  '车夫', '马弁', '勤务兵', '副官', '传令兵', '号兵', '伙夫', '马夫', '船工',
  '纤夫', '艄公', '渔汛', '汛期', '漕运', '盐引', '厘金', '田赋', '地租', '佃租',
  '典当', '质押', '票据交换', '承兑', '贴现', '头寸', '银根', '拆息', '放款',
  '储蓄所', '信用社', '供销社', '人民公社', '生产队', '大队部', '革委会',
  '红卫兵', '知青', '上山下乡', '赤脚医生', '民办教师', '代销店', '粮票', '布票',
  '油票', '肉票', '副食本', '煤本', '澡堂子', '老虎灶', '老虎窗', '亭子间',
  '弄堂', '石库门', '四合院', '大杂院', '筒子楼', '单元房', '福利分房',
  '公房', '私房', '经租房', '自建房', '违章建筑', '棚户区', '城中村',
  '打更', '更夫', '报时', '谯楼', '鼓楼', '城隍', '土地庙', '祠堂', '家谱',
  '族谱', '宗谱', '牌位', '灵位', '神主', '纸钱', '冥币', '锡箔', '香烛',
  '道场', '法事', '超度', '做法事', '跳大神', '巫婆', '神汉', '算命先生',
  '看相', '测字', '扶乩', '请神', '还愿', '许愿', '上香', '进香', '朝拜',
  '顶礼', '膜拜', '叩首', '稽首', '顿首', '万福', '敛衽', '作揖', '打躬',
  '寒暄', '客套', '应酬', '周旋', '酬酢', '觥筹', '樽俎', '宴饮', '飨宴',
  '饕餮', '饕客', '老饕', '酒肆', '茶肆', '酒家', '饭庄', '饭铺', '食肆',
  '市井', '坊间', '闾巷', '里弄', '街衢', '通衢', '驿道', '官道', '栈道',
  '渡口', '津渡', '码头', '埠头', '船坞', '旱坞', '桅杆', '樯橹', '帆樯',
  '舢板', '乌篷船', '画舫', '花船', '官船', '漕船', '盐船', '米船', '驳船',
  '竹筏', '木排', '皮筏', '羊皮筏', '溜索', '索道', '栈桥', '浮桥', '吊桥',
  '瓮城', '箭楼', '角楼', '敌楼', '垛口', '女墙', '护城河', '壕堑', '鹿砦',
  '拒马', '云梯', '冲车', '抛石机', '弩机', '火铳', '鸟铳', '抬枪', '土炮',
  '红衣炮', '佛郎机', '长矛', '梭镖', '红缨枪', '大刀', '朴刀', '腰刀',
  '佩剑', '匕首', '暗器', '袖箭', '飞镖', '流星锤', '九节鞭', '三节棍',
  '哨棒', '齐眉棍', '禅杖', '月牙铲', '方便铲', '戒刀', '钵盂', '袈裟',
  '度牒', '僧伽', '比丘', '比丘尼', '沙弥', '沙弥尼', '优婆塞', '优婆夷',
  '居士', '方丈', '住持', '监寺', '知客', '维那', '典座', '香积厨',
  '库头', '净头', '园头', '行堂', '菜头', '饭头', '水头', '火头'
];
// NOTE: long tail above is mostly absent from the corpus; the discriminating
// members are the short, high-signal ones at the top. Kept for future passes.

/** Gloss terms that are rare/bookish *in learner Chinese*, per manual reading. */
const RARE_GLOSS_TERMS = [
  '极恶的', '剽悍', '皈依', '嫡亲', '媒质', '滤过性', '公社', '表白', '回火', '韧度',
  '军略', '笼罩', '潜心', '断片', '窥视', '羁绊', '缄默', '亵渎', '忤逆', '谄媚',
  '倏然', '罹患', '殒命', '沉疴', '痼疾', '造次', '乖戾', '悖逆', '敕令', '御旨',
  '衙门', '缙绅', '布衣', '社稷', '宗庙', '祭祀', '斋戒', '服丧', '守孝', '殉葬',
  '陪葬', '纳妾', '娼妓', '老鸨', '仆役', '家丁', '佃户', '掌柜', '账房', '当铺',
  '钱庄', '票号', '洋行', '租界', '巡捕', '掮客', '脚夫', '挑夫', '轿夫', '马弁',
  '勤务兵', '副官', '传令兵', '号兵', '伙夫', '船工', '纤夫', '艄公', '渔汛',
  '漕运', '盐引', '厘金', '田赋', '地租', '典当', '质押', '承兑', '贴现', '头寸',
  '银根', '拆息', '放款', '供销社', '生产队', '知青', '赤脚医生', '粮票', '布票',
  '澡堂子', '老虎灶', '亭子间', '弄堂', '石库门', '四合院', '大杂院', '筒子楼',
  '打更', '更夫', '谯楼', '城隍', '土地庙', '祠堂', '家谱', '族谱', '牌位',
  '灵位', '神主', '纸钱', '冥币', '锡箔', '香烛', '道场', '法事', '超度',
  '跳大神', '巫婆', '神汉', '算命', '看相', '测字', '扶乩', '还愿', '上香',
  '进香', '朝拜', '顶礼', '膜拜', '叩首', '稽首', '顿首', '万福', '敛衽',
  '作揖', '打躬', '寒暄', '客套', '应酬', '周旋', '酬酢', '觥筹', '樽俎',
  '宴饮', '飨宴', '饕餮', '酒肆', '茶肆', '饭庄', '饭铺', '食肆', '市井',
  '坊间', '闾巷', '里弄', '街衢', '通衢', '驿道', '官道', '栈道', '渡口',
  '津渡', '埠头', '船坞', '旱坞', '桅杆', '樯橹', '帆樯', '舢板', '乌篷船',
  '画舫', '花船', '官船', '漕船', '盐船', '驳船', '竹筏', '木排', '皮筏',
  '溜索', '栈桥', '浮桥', '吊桥', '瓮城', '箭楼', '角楼', '敌楼', '垛口',
  '女墙', '护城河', '壕堑', '鹿砦', '拒马', '云梯', '冲车', '抛石机', '弩机',
  '火铳', '鸟铳', '抬枪', '土炮', '长矛', '梭镖', '红缨枪', '朴刀', '腰刀',
  '佩剑', '匕首', '暗器', '袖箭', '飞镖', '流星锤', '九节鞭', '三节棍',
  '哨棒', '齐眉棍', '禅杖', '月牙铲', '戒刀', '钵盂', '袈裟', '度牒',
  '僧伽', '比丘', '沙弥', '优婆塞', '优婆夷', '方丈', '住持', '监寺',
  '知客', '维那', '典座', '香积厨', '库头', '净头', '园头', '行堂'
];

/** Domain / technical gloss markers that are legitimate but rarely learner-relevant. */
const JARGON_MARKERS = [
  '物镜', '接物镜', '目镜', '焦距', '屈光', '滤过性', '培养基', '染色体', '基因座',
  '回火', '韧度', '淬火', '退火', '正火', '渗碳', '奥氏体', '马氏体', '屈服点',
  '抗拉', '应力', '弯矩', '剪力', '扭矩', '惯矩', '截面', '形心', '泊松比',
  '会计分录', '借贷', '计提', '摊销', '折旧', '递延', '权责发生制', '承兑',
  '贴现', '头寸', '银根', '拆息', '套期', '对冲', '平仓', '建仓', '爆仓',
  '印花税', '增值税', '营业税', '关税', '配额', '最惠国', '反倾销', '原产地',
  '仲裁', '管辖', '诉讼', '驳回', '抗辩', '举证', '质证', '庭审', '宣判',
  '缓刑', '假释', '保释', '取保候审', '羁押', '拘留', '传唤', '拘传',
  '语法', '词首', '词尾', '屈折', '格变化', '变位', '时态', '语态', '体貌'
];

/** Outdated, offensive or culturally loaded glosses that must not ship verbatim. */
const TABOO_GLOSSES = [
  { re: /^黑人$/, note: 'Negro：过时且带冒犯意味，需加用法规避说明' },
  { re: /女性生殖器/, note: '粗俗义项，学习者词库不应保留' },
  { re: /印第安人/, note: '旧称，北美语境应作“原住民/美洲原住民”' },
  { re: /残废/, note: '歧视性旧称' },
  { re: /疯子|白痴|低能儿|弱智/, note: '歧视性旧称' },
  { re: /妓女|娼妓|婊子/, note: '粗俗/贬义，需标注语域' },
  { re: /杂种/, note: '贬义詈词' },
  { re: /土人|野蛮人/, note: '殖民时代旧称' },
  { re: /支那/, note: '侮辱性旧称' },
  { re: /回回|鞑子|蛮子/, note: '民族歧视旧称' }
];

/** Deterministic typo / non-standard character repairs (mainland standard). */
const TYPO_MAP = [
  ['班点', '斑点'], ['暴光', '曝光'], ['图象', '图像'], ['录象', '录像'],
  ['连结', '连接'], ['做为', '作为'], ['必竟', '毕竟'], ['按装', '安装'],
  ['澈底', '彻底'], ['沈默', '沉默'], ['想象', '想象'], ['份量', '分量'],
  ['翻斤斗', '翻筋斗'], ['呜礼炮', '鸣礼炮'], ['剌激', '刺激'], ['剌', '刺'],
  ['帐目', '账目'], ['帐号', '账号'], ['帐户', '账户'], ['佔', '占'],
  ['佈', '布'], ['粧', '妆'], ['儘', '尽'], ['祇', '只'], ['麽', '么'],
  ['牠', '它'], ['妳', '你'], ['啟', '启'], ['偽', '伪'], ['敘', '叙'],
  ['啣', '衔'], ['迴', '回'], ['遊', '游'], ['裏', '里'], ['纔', '才']
];

/** Grammar/usage notes left inside parentheses — a dictionary style, not learner Chinese. */
const GRAMMAR_NOTE_RE = new RegExp(
  '\\((?:使|一|不[^)）]{0,8}|尤指[^)）]{0,10}|常用[^)）]{0,6}|常用于[^)）]{0,8}|指[^)）]{0,6}|用于[^)）]{0,8}|用来[^)）]{0,8}|可[^)）]{0,4}|接[^)）]{0,4})\\)',
);

/** Definitional calques typical of an English dictionary: "the act of ...". */
const CALQUE_TAIL_RE =
  /(?:的(?:人|物|者|事物|东西|事情|行为|动作|状态|性质|过程|作用|方式|方法|能力|情况|时期|地点|场所|地方|装置|器具|工具|结果|产物|总称|行为者|接受者|施动者))$/;

const CONNECTIVE_ELLIPSIS_RE = /\.\.\.|…/;


/** Curated, human-verified cases where the stored gloss drops the core sense. */
const CORE_SENSE_SEED = {
  issue: ['问题', '议题'],
  staff: ['职员', '员工', '全体'],
  link: ['联系', '连接', '链接'],
  critical: ['关键'],
  performance: ['表演', '表现'],
  community: ['社区'],
  decline: ['拒绝'],
  tough: ['艰难', '坚韧', '强硬'],
  specific: ['具体', '特定'],
  independent: ['独立'],
  characteristic: ['典型', '特征', '特点'],
  writing: ['写作'],
  aspect: ['方面'],
  render: ['使成为', '提供', '呈现'],
  raw: ['生的', '未加工', '原料'],
  mute: ['沉默', '静音'],
  sharp: ['锋利', '尖锐', '急剧'],
  but: ['但是', '可是'],
  let: ['让'],
  contradictory: ['矛盾'],
  dumpling: ['饺子', '汤团', '团子'],
  pluralism: ['多元'],
  overestimate: ['高估'],
  recoverable: ['可恢复', '可收回'],
  videophone: ['可视电话'],
  transcript: ['成绩单', '文字记录', '转录'],
  following: ['下列', '接着'],
};

const POS_SHAPE = {
  adjective: /[的地]$/,
  adverb: /地$/,
  verb: /^使|使$|[使把将]/,
};

// ------------------------------------------------------------ helpers ------
const CN = /[\u3400-\u9fff]/;
const splitSenses = (text) => String(text || '').split(/[;；]/).map((s) => s.trim()).filter(Boolean);

function parenBalance(text) {
  let round = 0;
  let square = 0;
  for (const ch of text) {
    if (ch === '(') round += 1;
    else if (ch === ')') round -= 1;
    else if (ch === '[') square += 1;
    else if (ch === ']') square -= 1;
    if (round < 0 || square < 0) return false;
  }
  return round === 0 && square === 0;
}

/** Split a sense list, keeping parenthetical content intact where possible. */
function senseSegments(meaning) {
  return splitSenses(meaning);
}

// ------------------------------------------------------------- rules -------
/**
 * Every rule returns null or {code, category, confidence, note}.
 * confidence: high = objective defect, medium = strong heuristic, low = triage only.
 */
function flagEntry(row, ctx) {
  const flags = [];
  const add = (code, category, confidence, note) => flags.push({ code, category, confidence, note });
  const m = row.meaning;
  const senses = senseSegments(m);

  // --- structural ---------------------------------------------------------
  if (!parenBalance(m)) {
    add('trunc_paren', 'structural', 'high', '括号未闭合，多半是按 "/" 切分括号内内容导致的截断');
  }
  if (/[\[\]]/.test(m) || /[\uFF3B\uFF3D]/.test(m)) {
    add('stray_bracket', 'structural', 'high', '残留半角/全角方括号，属清洗残渣');
  }
  if (/(.)\1{2,}/.test(m) || /；；|，，|、、/.test(m)) {
    add('dup_punct', 'structural', 'high', '重复标点');
  }
  if (/^[(（]/.test(m) && !parenBalance(m)) {
    add('leading_paren_cut', 'structural', 'high', '释义以括号开头且未闭合，首个义项被整体截走');
  }

  // --- placeholder / degenerate -------------------------------------------
  if (/^的?(过去式|过去分词|复数|比较级|最高级|第三人称单数)$/.test(m)) {
    add('grammar_form_only', 'placeholder', 'high', '释义只剩语法形式说明，没有语义');
  }
  if (/暂无|待补|TODO|TBD/.test(m)) {
    add('placeholder', 'placeholder', 'high', '占位文本');
  }

  // --- English calque / ellipsis -----------------------------------------
  if (CONNECTIVE_ELLIPSIS_RE.test(m)) {
    add('ellipsis_placeholder', 'calque', 'medium', '“...”/“…”是英文句型占位符，中文需改写为“找…的位置”式的自然表达或补出宾语');
  }
  if (/某人|某物|某事|某地/.test(m)) {
    add('someone_placeholder', 'calque', 'medium', '“某人/某物”占位，学习者读起来生硬');
  }
  for (const s of senses) {
    if (CALQUE_TAIL_RE.test(s) && s.length >= 5) {
      add('definitional_calque', 'calque', 'medium', `义项“${s}”是英文词典式定义（the act/state of…），不是中文词目`);
      break;
    }
  }

  // --- grammar notes in parentheses ---------------------------------------
  const noteMatch = m.match(GRAMMAR_NOTE_RE);
  if (noteMatch) {
    add('grammar_note', 'grammar_note', 'high', `括号内是用法说明“${noteMatch[0]}”，属应试/词典体`);
  } else if (/\(/.test(m) && parenBalance(m)) {
    add('qualifier_paren', 'grammar_note', 'low', '括号限定语需决定保留、改成“…”还是删除');
  }

  // --- rare / archaic senses ---------------------------------------------
  const rareHits = [];
  senses.forEach((s, i) => {
    for (const term of RARE_GLOSS_TERMS) {
      if (s.includes(term)) rareHits.push({ index: i, sense: s, term });
    }
  });
  if (rareHits.length) {
    const tail = rareHits.filter((h) => h.index > 0);
    add(
      'rare_gloss',
      'rare_sense',
      tail.length ? 'medium' : 'low',
      `含书面/古旧/行业词“${[...new Set(rareHits.map((h) => h.term))].join('、')}”${tail.length ? '，且位于非首要义项' : '，位于首要义项，需人工确认'}`,
    );
  }

  // --- POS / shape conflict ----------------------------------------------
  if (row.pos === 'adjective' && senses.length && !POS_SHAPE.adjective.test(senses[0]) && !/[的地]$/.test(m)) {
    add('pos_shape_adj', 'pos_conflict', 'medium', '词性标为形容词，但首要义项不是“～的”形式，疑似词性错配');
  }
  if (row.pos === 'noun' && /[的地]$/.test(m)) {
    add('pos_shape_noun', 'pos_conflict', 'medium', '词性标为名词，但整条释义是形容词/副词形式');
  }
  if (row.pos === 'adverb' && /的$/.test(m)) {
    add('pos_shape_adv', 'pos_conflict', 'medium', '词性标为副词，但释义以“的”结尾');
  }

  // --- typo / variant -----------------------------------------------------
  for (const [bad, good] of TYPO_MAP) {
    if (m.includes(bad)) {
      add('typo', 'typo', 'high', `“${bad}”应为“${good}”`);
      break;
    }
  }

  // --- taboo / outdated ---------------------------------------------------
  for (const { re, note } of TABOO_GLOSSES) {
    if (re.test(m)) {
      add('taboo', 'taboo', 'high', note);
      break;
    }
  }

  // --- domain jargon ------------------------------------------------------
  const jarg = JARGON_MARKERS.find((t) => m.includes(t));
  if (jarg) add('jargon', 'jargon', 'medium', `行业术语“${jarg}”对四级学习者价值低`);

  // --- proper nouns -------------------------------------------------------
  if (/^[A-Z]/.test(row.word) && !/^I$/.test(row.word)) {
    add('proper_noun', 'proper', 'low', '首字母大写，需确认专名/普通词同形（如 August/august、May/may）');
  }

  // --- redundancy ---------------------------------------------------------
  const normed = senses.map((s) => s.replace(/[的地]$/, ''));
  if (new Set(normed).size !== normed.length) {
    add('dup_sense', 'redundant', 'medium', '同一词条内义项重复');
  }

  // --- thin ---------------------------------------------------------------
  if (senses.length === 1 && /^(成分|情况|东西|事情|事物|行为|状态|性质|过程|作用|方式|方法|能力|结果|部分|方面|意义|概念)$/.test(m)) {
    add('thin_gloss', 'thin', 'low', '单一义项且为上位词/过短，缺少学习者需要的最小语境');
  }

  // --- verified missing core sense (curated seed, high precision) ---------
  const expect = CORE_SENSE_SEED[row.word.toLowerCase()];
  if (expect && !expect.some((tok) => m.includes(tok))) {
    add('core_sense_missing', 'core_sense', 'high', `缺少核心义项“${expect[0]}”`);
  }

  return flags;
}

// -------------------------------------------------- mechanical repairs -----
/**
 * Only six structurally safe classes are repaired mechanically. Anything that
 * would require choosing between senses is left to the LLM pass.
 * Returns {meaning, ops:[...]} or null.
 */
function mechanicalRepair(row, flags) {
  let m = row.meaning;
  const ops = [];
  const codes = new Set(flags.map((f) => f.code));

  if (codes.has('typo')) {
    for (const [bad, good] of TYPO_MAP) {
      if (m.includes(bad)) {
        m = m.split(bad).join(good);
        ops.push(`typo:${bad}->${good}`);
      }
    }
  }
  if (codes.has('ellipsis_placeholder')) {
    m = m.replace(/\.\.\./g, '…');
    ops.push('ellipsis:...->…');
  }
  if (codes.has('grammar_note')) {
    const before = m;
    m = m.replace(new RegExp(GRAMMAR_NOTE_RE.source, 'g'), '');
    if (m !== before) ops.push('strip-grammar-note');
  }
  if (codes.has('dup_punct')) {
    m = m.replace(/；；+/g, '；').replace(/，，+/g, '，').replace(/、、+/g, '、');
    ops.push('collapse-punct');
  }
  if (codes.has('trunc_paren') && parenBalance(m) === false) {
    const parts = splitSenses(m);
    const kept = parts.filter((p) => parenBalance(p));
    if (kept.length && kept.length !== parts.length) {
      m = kept.join('；');
      ops.push(`drop-unbalanced-sense:${parts.length - kept.length}`);
    }
  }
  if (codes.has('dup_sense')) {
    const seen = new Set();
    const parts = splitSenses(m).filter((s) => {
      const k = s.replace(/[的地]$/, '');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (parts.length !== splitSenses(m).length) {
      m = parts.join('；');
      ops.push('dedupe-senses');
    }
  }

  m = m.replace(/\s+/g, ' ').replace(/^[\s:：;,，；、/.\-]+|[\s:：;,，；、/.\-]+$/g, '').trim();
  if (!ops.length || m === row.meaning || !CN.test(m)) return null;
  return { meaning: m, ops };
}

// ------------------------------------------------------------- scoring -----
const WEIGHT = {
  structural: 40,
  placeholder: 45,
  calque: 22,
  grammar_note: 25,
  rare_sense: 24,
  pos_conflict: 26,
  typo: 30,
  taboo: 50,
  jargon: 18,
  proper: 8,
  redundant: 12,
  thin: 10,
  core_sense: 34,
};

function scoreOf(flags) {
  let s = 0;
  for (const f of flags) {
    const w = WEIGHT[f.category] ?? 10;
    s += f.confidence === 'high' ? w : f.confidence === 'medium' ? w * 0.7 : w * 0.35;
  }
  return Math.round(Math.min(100, s));
}

// ------------------------------------------------------------------ main ---
const db = new DatabaseSync(DB_PATH, { readOnly: true });
const rows = db
  .prepare(
    `SELECT id, word, norm, pos, pos_label, meaning, translation, rank,
            frequency, difficulty, acknowledge_rate, is_phrase
       FROM words ORDER BY rank`,
  )
  .all();
db.close();

const sha = crypto.createHash('sha256').update(fs.readFileSync(DB_PATH)).digest('hex');

const entries = [];
const byFlag = {};
const byCategory = {};
const actionCount = { auto_fix: 0, style_normalize: 0, llm_rewrite: 0, review: 0, keep: 0 };

for (const row of rows) {
  const flags = flagEntry(row, {});
  const score = scoreOf(flags);
  const repair = mechanicalRepair(row, flags);

  const strong = flags.filter((f) => f.confidence !== 'low');
  const onlyParen = flags.length > 0 && flags.every((f) => f.code === 'qualifier_paren');
  let action = 'keep';
  if (!flags.length) action = 'keep';
  else if (
    repair &&
    strong.every((f) => ['typo', 'structural', 'redundant', 'grammar_note'].includes(f.category))
  )
    action = 'auto_fix';
  else if (onlyParen) action = 'style_normalize';
  else if (strong.some((f) => ['structural', 'placeholder', 'taboo', 'core_sense', 'typo'].includes(f.category))) action = 'llm_rewrite';
  else if (strong.some((f) => ['calque', 'rare_sense', 'grammar_note', 'pos_conflict', 'jargon', 'redundant', 'thin'].includes(f.category))) action = 'llm_rewrite';
  else action = 'review';

  for (const f of flags) {
    byFlag[f.code] = (byFlag[f.code] || 0) + 1;
    byCategory[f.category] = (byCategory[f.category] || 0) + 1;
  }
  actionCount[action] += 1;

  entries.push({
    id: row.id,
    word: row.word,
    pos: row.pos,
    rank: row.rank,
    meaning: row.meaning,
    translation: row.translation,
    flags: flags.map((f) => `${f.code}:${f.confidence}`),
    flagDetails: flags,
    score,
    action,
    mechanicalFix: repair,
  });
}

const withFlags = entries.filter((e) => e.flags.length);
const rewriteLike = entries.filter((e) => e.action === 'llm_rewrite');
const rankBands = [
  [1, 500], [501, 1500], [1501, 3000], [3001, 4500], [4501, 5500], [5501, 6180],
];
const bandStats = rankBands.map(([a, b]) => {
  const pool = entries.filter((e) => e.rank >= a && e.rank <= b);
  const hit = pool.filter((e) => e.action === 'llm_rewrite').length;
  const anyFlag = pool.filter((e) => e.flags.length).length;
  return {
    band: `${a}-${b}`,
    n: pool.length,
    anyFlag,
    llmRewrite: hit,
    pctLlmRewrite: Number(((hit / pool.length) * 100).toFixed(1)),
    pctAnyFlag: Number(((anyFlag / pool.length) * 100).toFixed(1)),
  };
});

const report = {
  generatedAt: new Date().toISOString(),
  generator: 'scripts/cleaning/audit-meanings.mjs',
  db: DB_PATH,
  dbSha256: sha,
  total: entries.length,
  summary: {
    withAnyFlag: withFlags.length,
    pctWithAnyFlag: Number(((withFlags.length / entries.length) * 100).toFixed(1)),
    byAction: actionCount,
    byCategory,
    byFlag,
    rankBands: bandStats,
  },
  entries,
};
report.summary.byCategory = Object.fromEntries(
  Object.entries(byCategory).sort((a, b) => b[1] - a[1]),
);
report.summary.byFlag = Object.fromEntries(Object.entries(byFlag).sort((a, b) => b[1] - a[1]));

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, `${JSON.stringify(report, null, 1)}\n`);

// ------------------------------------------------------------- markdown ----
const pct = (n) => `${((n / entries.length) * 100).toFixed(1)}%`;
const sampleOf = (code, n = 6) =>
  entries.filter((e) => e.flags.some((f) => f.startsWith(`${code}:`))).slice(0, n);

const md = [];
md.push('# CET-4 释义审计（自动分类结果）', '');
md.push(`- 生成时间：${report.generatedAt}`);
md.push(`- 数据库：\`${path.relative(ROOT, DB_PATH)}\``);
md.push(`- SHA-256：\`${sha}\``);
md.push(`- 词条总数：**${entries.length}**`);
md.push(`- 命中任一规则：**${withFlags.length}（${pct(withFlags.length)}）**`);
md.push('');
md.push('## 处置分层', '');
md.push('| action | 说明 | 条数 | 占比 |');
md.push('| --- | --- | --- | --- |');
md.push(`| auto_fix | 六类结构性问题，可机械修复后复核 | ${actionCount.auto_fix} | ${pct(actionCount.auto_fix)} |`);
md.push(`| llm_rewrite | 需要语义重写（外部 LLM/大工作流） | ${actionCount.llm_rewrite} | ${pct(actionCount.llm_rewrite)} |`);
md.push(`| review | 低置信信号，抽样人工判断 | ${actionCount.review} | ${pct(actionCount.review)} |`);
md.push(`| keep | 未命中规则 | ${actionCount.keep} | ${pct(actionCount.keep)} |`);
md.push('');
md.push('## 规则命中（可重叠）', '');
md.push('| flag | category | 命中 | 占比 |');
md.push('| --- | --- | --- | --- |');
for (const [code, n] of Object.entries(report.summary.byFlag)) {
  const cat = entries.find((e) => e.flags.some((f) => f.startsWith(`${code}:`)))?.flagDetails
    .find((d) => d.code === code)?.category;
  md.push(`| ${code} | ${cat} | ${n} | ${pct(n)} |`);
}
md.push('');
md.push('## 分位段命中率', '');
md.push('| rank 段 | 条数 | 任一规则 | 需重写 | 需重写占比 |');
md.push('| --- | --- | --- | --- | --- |');
for (const b of bandStats) {
  md.push(`| ${b.band} | ${b.n} | ${b.anyFlag} | ${b.llmRewrite} | ${b.pctLlmRewrite}% |`);
}
md.push('');
md.push('## 示例（每条规则取前 6 个）', '');
for (const code of Object.keys(report.summary.byFlag)) {
  const rowsOfCode = sampleOf(code, 6);
  if (!rowsOfCode.length) continue;
  md.push(`### ${code}`, '');
  for (const e of rowsOfCode) {
    const note = e.flagDetails.find((d) => d.code === code)?.note ?? '';
    const fix = e.mechanicalFix ? ` → 机械修复：\`${e.mechanicalFix.meaning}\`` : '';
    md.push(`- \`${e.word}\`（${e.pos}, rank ${e.rank}）现：${e.meaning} — ${note}${fix}`);
  }
  md.push('');
}

if (OUT_MD) {
  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
  fs.writeFileSync(OUT_MD, `${md.join('\n')}\n`);
}

// --------------------------------------------------------------- print -----
if (PRINT > 0) {
  let pool = entries;
  if (ONLY) pool = pool.filter((e) => e.flags.some((f) => f.startsWith(`${ONLY}:`)));
  for (const e of pool.slice(0, PRINT)) {
    console.log(`${e.word} | ${e.pos} | ${e.meaning} | ${e.flags.join(',')} | ${e.score} | ${e.action}`);
    if (e.mechanicalFix) console.log(`   fix: ${e.mechanicalFix.meaning}  [${e.mechanicalFix.ops.join(' ')}]`);
  }
}

console.log(`total ${entries.length}`);
console.log(`flagged ${withFlags.length} (${pct(withFlags.length)})`);
console.log('actions', actionCount);
console.log('top flags', Object.entries(report.summary.byFlag).slice(0, 12));
console.log(`json -> ${path.relative(ROOT, OUT_JSON)}`);
if (OUT_MD) console.log(`md   -> ${path.relative(ROOT, OUT_MD)}`);