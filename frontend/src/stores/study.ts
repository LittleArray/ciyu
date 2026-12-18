import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { db } from '@/services';
import { useAppStore } from './app';
import { buildOptions, buildWordOptions, type StudyOption } from '@/utils/options';

export const useStudyStore = defineStore('study', () => {
  const app = useAppStore();

  const session = ref<any>(null);
  const building = ref(false);
  const wordId = ref<string | null>(null);
  const stage = ref<'gate' | 'choice' | 'reveal'>('gate');
  const choiceReverse = ref(false);
  const options = ref<StudyOption[]>([]);
  const locked = ref(false);
  const selectedIndex = ref(-1);
  const outcome = ref<'correct' | 'wrong' | null>(null);
  const celebrateSeq = ref(0);
  const shakeSeq = ref(0);
  const spokenFor = ref<string | null>(null);

  const isDone = computed(() => {
    if (!session.value) return false;
    return Boolean(session.value.done || session.value.index >= session.value.ids.length);
  });

  const currentWord = computed(() => {
    if (!session.value || isDone.value) return null;
    return db.currentWord(session.value);
  });

  const direction = computed<'en2zh' | 'zh2en'>(() => {
    return session.value && session.value.index % 2 === 1 ? 'zh2en' : 'en2zh';
  });

  const isRoundStart = computed(() => {
    return Boolean(session.value && session.value.index === 0 && !locked.value && stage.value === 'gate');
  });

  function resetWordUI(nextWordId: string | null) {
    wordId.value = nextWordId;
    stage.value = 'gate';
    choiceReverse.value = false;
    options.value = [];
    locked.value = false;
    selectedIndex.value = -1;
    outcome.value = null;
    spokenFor.value = null;
  }

  async function ensureSession() {
    const existing = db.getSession();
    if (existing) {
      session.value = existing;
      const w = currentWord.value;
      if (w && wordId.value !== w.id) resetWordUI(w.id);
      if (isDone.value) await app.ensureWeek(false);
      return;
    }
    if (building.value) return;
    building.value = true;
    try {
      const goal = Number(app.settings?.dailyGoal) || 20;
      session.value = await db.buildSession(goal);
      const w = currentWord.value;
      resetWordUI(w ? w.id : null);
    } finally {
      building.value = false;
    }
  }

  function know() {
    const w = currentWord.value;
    if (!w || locked.value) return;
    const rev = direction.value === 'zh2en';
    choiceReverse.value = rev;
    options.value = rev ? buildWordOptions(w, app.words) : buildOptions(w, app.words);
    stage.value = 'choice';
    app.haptic(12);
  }

  async function unknown() {
    const w = currentWord.value;
    if (!w || locked.value) return;
    choiceReverse.value = direction.value === 'zh2en';
    locked.value = true;
    stage.value = 'reveal';
    outcome.value = 'wrong';
    shakeSeq.value += 1;
    app.haptic([24, 40, 24]);
    await db.recordAnswer(w, 'unknown', false, '');
    app.refreshStats();
    app.invalidateWeek();
    app.triggerAutoSync(false);
    if (app.settings?.autoSpeak && direction.value === 'zh2en') {
      spokenFor.value = w.id;
      setTimeout(() => app.speak(w.word), 240);
    }
  }

  async function choose(index: number) {
    const w = currentWord.value;
    if (!w || locked.value) return;
    const picked = options.value[index];
    if (!picked) return;
    locked.value = true;
    selectedIndex.value = index;
    outcome.value = picked.correct ? 'correct' : 'wrong';
    if (picked.correct) {
      celebrateSeq.value += 1;
      app.haptic(18);
    } else {
      shakeSeq.value += 1;
      app.haptic([24, 40, 24]);
    }
    await db.recordAnswer(w, 'know', Boolean(picked.correct), picked.correct ? '' : picked.text);
    app.refreshStats();
    app.invalidateWeek();
    app.triggerAutoSync(false);
    if (app.settings?.autoSpeak && choiceReverse.value) {
      spokenFor.value = w.id;
      setTimeout(() => app.speak(w.word), 240);
    }
  }

  async function next() {
    if (!session.value || !locked.value) return;
    session.value = db.advanceSession();
    const w = currentWord.value;
    resetWordUI(w ? w.id : null);
    app.refreshStats();
    if (isDone.value) {
      await app.ensureWeek(true);
      app.triggerAutoSync(true);
    }
  }

  async function replay() {
    building.value = true;
    try {
      session.value = await db.resetSession();
      const w = currentWord.value;
      resetWordUI(w ? w.id : null);
      app.refreshStats();
      app.invalidateWeek();
      void app.ensureWeek(true);
    } finally {
      building.value = false;
    }
  }

  function syncFromDb() {
    session.value = db.getSession();
    const w = currentWord.value;
    if (w && wordId.value !== w.id) resetWordUI(w.id);
  }

  return {
    session,
    building,
    wordId,
    stage,
    choiceReverse,
    options,
    locked,
    selectedIndex,
    outcome,
    celebrateSeq,
    shakeSeq,
    spokenFor,
    isDone,
    currentWord,
    direction,
    isRoundStart,
    ensureSession,
    know,
    unknown,
    choose,
    next,
    replay,
    syncFromDb
  };
});
