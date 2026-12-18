export const PART_LABELS: Record<string, string> = {
  prefix: '前缀',
  root: '词根',
  suffix: '后缀',
  word: '单词'
};

export const MEANING_OVERRIDES: Record<string, string> = {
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

export const POS_OVERRIDES: Record<string, string> = {
  scattered: 'adjective',
  stationary: 'adjective',
  theoretical: 'adjective',
  download: 'verb',
  internet: 'noun',
  cosmos: 'noun',
  excited: 'adjective',
  dna: 'noun',
  unlucky: 'adjective',
  dvd: 'noun',
  website: 'noun',
  laptop: 'noun',
  relatively: 'adverb',
  commentator: 'noun',
  aids: 'noun',
  hacker: 'noun',
  upload: 'verb',
  firewall: 'noun',
  waggon: 'noun',
  mvp: 'noun',
  browser: 'noun',
  vitae: 'noun',
  vcd: 'noun',
  asl: 'noun',
  aberdeenshire: 'noun'
};

export const POS_LABELS: Record<string, string> = {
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
  other: '其他'
};

export function esc(value: unknown): string {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return map[char] || char;
  });
}

export function cleanDisplayText(value: unknown): string {
  let text = String(value || '').normalize('NFC');
  text = text.replace(/\b(adj|adv|abbr|aux|art|conj|pron|prep|int|num|vbl|vt|vi|n|v)\.\s*/gi, ' ');
  text = text.replace(/\[[^\]]*\]/g, ' ');
  text = text.replace(/<[^>]*>/g, ' ');
  text = text.replace(/\([^)]*[A-Za-z][^)]*\)/g, ' ');
  text = text.replace(/（[^）]*[A-Za-z][^）]*）/g, ' ');
  text = text.replace(/=[A-Za-z][^;,，；、/]*/g, ' ');
  text = text.replace(/[A-Za-z][A-Za-z'’.-]*/g, ' ');
  text = text.replace(/[~～]/g, ' ');
  text = text.replace(/\b(?:pl|sing)\.?\b/gi, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  const parts = text
    .split(/[;,，；、/]+/)
    .map((item) => item.trim())
    .filter((item) => item && /[\u3400-\u9fff]/.test(item))
    .filter((item) => !/^的复数$/.test(item));
  return [...new Set(parts)].slice(0, 4).join('；') || '暂无中文释义';
}

export function localizedPos(word: string, pos: string, label: string) {
  const fixed = POS_OVERRIDES[String(word || '').toLowerCase()];
  if (fixed) return { pos: fixed, label: POS_LABELS[fixed] || label };
  return { pos, label };
}

export function localizedMeaning(word: string, value: string): string {
  return MEANING_OVERRIDES[String(word || '').toLowerCase()] || cleanDisplayText(value);
}

export function shuffle<T>(list: T[]): T[] {
  const array = list.slice();
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

export function relativeTime(ts: number): string {
  if (!ts) return '—';
  const diff = Math.max(0, Date.now() - ts);
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 30) return `${day} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

export function englishOnly(value: unknown): string {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  if (!/[\u3400-\u9fff]/.test(text)) return text;
  return text
    .split(/[\s、,，;；]+/)
    .filter((part) => part && !/[\u3400-\u9fff]/.test(part))
    .join(' ');
}

export function highlightWord(text: string, word: string): string {
  const safe = esc(text || '');
  const pattern = new RegExp(`\\b(${String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'gi');
  return safe.replace(pattern, '<b>$1</b>');
}

export function posChipClass(pos: string): string {
  return ['noun', 'verb', 'adjective', 'adverb'].includes(pos) ? `chip--${pos}` : 'chip--outline';
}

export function wordClass(word: string): string {
  if (/\s/.test(word)) return 'word--phrase';
  if (word.length >= 14) return 'word--xlong';
  if (word.length >= 10) return 'word--long';
  return '';
}
