import { shuffle } from './format';

export interface StudyOption {
  text: string;
  correct: boolean;
  word: string;
  meaning: string;
}

const MEANING_STOP_CHARS = /[的了地得]/g;

export function meaningCore(text: string): string {
  return String(text || '').replace(MEANING_STOP_CHARS, '');
}

export function meaningGrams(text: string): Set<string> {
  const set = new Set<string>();
  for (const clause of String(text || '').split('；')) {
    const core = meaningCore(clause);
    if (!core) continue;
    set.add(core);
    for (let i = 0; i < core.length - 1; i += 1) set.add(core.slice(i, i + 2));
  }
  return set;
}

function gramOverlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export function tooCloseMeaning(target: string, candidate: string): boolean {
  const a = meaningGrams(target);
  const b = meaningGrams(candidate);
  if (!a.size || !b.size) return false;
  if (gramOverlap(a, b) >= 0.5) return true;
  const coreA = new Set(String(target).split('；').map(meaningCore));
  return [...coreA].some((part) => part && b.has(part));
}

export function buildOptions(word: any, allWords: any[]): StudyOption[] {
  const cleanMeaning = (w: any) =>
    w.meaning && /[\u3400-\u9fff]/.test(w.meaning) && !/[A-Za-z]/.test(w.meaning);
  const eligible = (w: any) =>
    w.id !== word.id && cleanMeaning(w) && w.meaning !== word.meaning && !tooCloseMeaning(word.meaning, w.meaning);
  const samePos = allWords.filter((w) => w.pos === word.pos && eligible(w));
  const other = allWords.filter(eligible);
  const unique = (list: any[]) => {
    const used = new Set([word.meaning]);
    const picks: any[] = [];
    for (const item of shuffle(list)) {
      if (used.has(item.meaning)) continue;
      used.add(item.meaning);
      picks.push(item);
      if (picks.length === 3) break;
    }
    return picks;
  };
  let picks = unique(samePos);
  if (picks.length < 3) {
    const extra = unique(other).filter((item) => !picks.some((pick) => pick.meaning === item.meaning));
    picks = picks.concat(extra.slice(0, 3 - picks.length));
  }
  return shuffle([
    { text: word.meaning, correct: true, word: word.word, meaning: word.meaning },
    ...picks.map((item) => ({
      text: item.meaning,
      correct: false,
      word: item.word,
      meaning: item.meaning
    }))
  ]);
}

export function buildWordOptions(word: any, allWords: any[]): StudyOption[] {
  const lower = word.word.toLowerCase();
  const eligible = (w: any) => w.id !== word.id && w.word.toLowerCase() !== lower;
  const samePos = allWords.filter((w) => w.pos === word.pos && eligible(w));
  const other = allWords.filter(eligible);
  const unique = (list: any[]) => {
    const used = new Set([lower]);
    const picks: any[] = [];
    for (const item of shuffle(list)) {
      const key = item.word.toLowerCase();
      if (used.has(key)) continue;
      used.add(key);
      picks.push(item);
      if (picks.length === 3) break;
    }
    return picks;
  };
  let picks = unique(samePos);
  if (picks.length < 3) {
    const extra = unique(other).filter(
      (item) => !picks.some((pick) => pick.word.toLowerCase() === item.word.toLowerCase())
    );
    picks = picks.concat(extra.slice(0, 3 - picks.length));
  }
  return shuffle([
    { text: word.word, correct: true, word: word.word, meaning: word.meaning },
    ...picks.map((item) => ({
      text: item.word,
      correct: false,
      word: item.word,
      meaning: item.meaning
    }))
  ]);
}
