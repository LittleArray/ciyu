import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { bootCore, db, llm, prompts } from '@/services';
import {
  scheduleAutoSync,
  flushPendingAutoSync,
  syncIfStale,
  type AutoSyncOutcome
} from '@/services/webdav';
import {
  resolveTheme,
  syncSystemTheme,
  speakText,
  vibrate as hostVibrate
} from '@/platform/host';
import { localizedMeaning, localizedPos } from '@/utils/format';

export interface ToastState {
  open: boolean;
  message: string;
  type: 'info' | 'error';
  seq: number;
}

export const useAppStore = defineStore('app', () => {
  const ready = ref(false);
  const bootError = ref('');
  const words = ref<any[]>([]);
  const settings = ref<any>(null);
  const stats = ref<any>({
    total: 0,
    learned: 0,
    mastered: 0,
    streak: 0,
    wrongTotal: 0,
    wrongReview: 0,
    wrongMastered: 0
  });
  const week = ref<any[] | null>(null);
  const summary = ref<any>(null);
  const weekFetching = ref(false);

  const toastState = ref<ToastState>({
    open: false,
    message: '',
    type: 'info',
    seq: 0
  });
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const analysisGenerating = ref<Record<string, boolean>>({});
  const analysisErrors = ref<Record<string, string>>({});
  const analysisVersion = ref(0);
  const webdavLastError = ref('');
  let visibilityBound = false;

  const resolvedTheme = computed(() => resolveTheme(settings.value?.theme || 'system'));

  function toast(message: string, type: 'info' | 'error' = 'info') {
    if (toastTimer) clearTimeout(toastTimer);
    toastState.value = {
      open: true,
      message,
      type,
      seq: toastState.value.seq + 1
    };
    toastTimer = setTimeout(() => {
      toastState.value.open = false;
    }, 3200);
  }

  function hideToast() {
    if (toastTimer) clearTimeout(toastTimer);
    toastState.value.open = false;
  }

  function applyTheme() {
    const pref = settings.value?.theme || 'system';
    const resolved = resolveTheme(pref);
    syncSystemTheme(resolved, pref);
  }

  function toggleTheme() {
    const current = resolveTheme(settings.value?.theme || 'system');
    const next = current === 'dark' ? 'light' : 'dark';
    saveSettings({ theme: next });
    toast(next === 'dark' ? '已切换到深色主题' : '已切换到浅色主题');
  }

  function saveSettings(patch: Record<string, unknown>) {
    settings.value = db.saveSettings(patch);
    prompts.setOverrides(settings.value.promptOverrides);
    applyTheme();
    return settings.value;
  }

  function refreshStats() {
    stats.value = db.getStats();
    return stats.value;
  }

  function invalidateWeek() {
    week.value = null;
    summary.value = null;
  }

  async function ensureWeek(force = false) {
    if (weekFetching.value) return summary.value;
    if (!force && week.value && summary.value) return summary.value;
    weekFetching.value = true;
    try {
      const res = await db.getLearningSummary();
      summary.value = res;
      week.value = res.week || [];
      return res;
    } catch {
      return null;
    } finally {
      weekFetching.value = false;
    }
  }

  function speak(text: string) {
    speakText(text, (msg) => toast(msg, 'error'));
  }

  function haptic(pattern: number | number[] = 18) {
    hostVibrate(Boolean(settings.value?.haptics), pattern);
  }

  function normalizeWords() {
    for (const w of db.words) {
      w.meaning = localizedMeaning(w.word, w.meaning);
      w.translation = localizedMeaning(w.word, w.translation);
      const fixed = localizedPos(w.word, w.pos, w.pos_label);
      w.pos = fixed.pos;
      w.pos_label = fixed.label;
    }
    words.value = db.words;
  }

  function handleAutoSyncOutcome(outcome: AutoSyncOutcome) {
    if (outcome.ok) {
      webdavLastError.value = '';
      settings.value = db.getSettings();
      refreshStats();
      invalidateWeek();
      void ensureWeek(false);
      // 同步拉回更新的 session 时通知学习页刷新
      analysisVersion.value += 1;
    } else {
      webdavLastError.value = outcome.error || '自动同步失败';
    }
  }

  function triggerAutoSync(immediate = false) {
    scheduleAutoSync(handleAutoSyncOutcome, { immediate });
  }

  function bindAutoSyncLifecycle() {
    if (visibilityBound || typeof document === 'undefined') return;
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (!ready.value) return;
      if (document.visibilityState === 'hidden') {
        flushPendingAutoSync(handleAutoSyncOutcome);
      } else if (document.visibilityState === 'visible') {
        syncIfStale(handleAutoSyncOutcome, 60000);
      }
    });
  }

  async function boot() {
    ready.value = false;
    bootError.value = '';
    try {
      await Promise.all([bootCore(), db.init()]);
      normalizeWords();
      settings.value = db.getSettings();
      prompts.setOverrides(settings.value.promptOverrides);
      applyTheme();
      refreshStats();
      ready.value = true;
      void ensureWeek(true);
      bindAutoSyncLifecycle();
      setTimeout(() => {
        if (ready.value) syncIfStale(handleAutoSyncOutcome, 0);
      }, 1500);
    } catch (error: any) {
      bootError.value = error?.message || '初始化失败，请重试';
    }
  }

  async function generateAnalysis(id: string) {
    if (analysisGenerating.value[id]) return;
    const word = db.map.get(id);
    if (!word) return;
    settings.value = db.getSettings();
    if (!llm.isConfigured(settings.value)) {
      toast('请先在设置页配置 AI 接口', 'error');
      return;
    }
    analysisGenerating.value = { ...analysisGenerating.value, [id]: true };
    const nextErrors = { ...analysisErrors.value };
    delete nextErrors[id];
    analysisErrors.value = nextErrors;

    try {
      const result = await llm.generateAnalysis(word, settings.value);
      await db.setAnalysis(id, result.analysis, result.source);
      analysisVersion.value += 1;
      toast('AI 解析已生成');
    } catch (error: any) {
      const message = error?.message || '生成失败';
      analysisErrors.value = { ...analysisErrors.value, [id]: message };
      toast(message, 'error');
    } finally {
      const nextGen = { ...analysisGenerating.value };
      delete nextGen[id];
      analysisGenerating.value = nextGen;
      analysisVersion.value += 1;
    }
  }

  return {
    ready,
    bootError,
    words,
    settings,
    stats,
    week,
    summary,
    toastState,
    resolvedTheme,
    analysisGenerating,
    analysisErrors,
    analysisVersion,
    webdavLastError,
    boot,
    triggerAutoSync,
    toast,
    hideToast,
    applyTheme,
    toggleTheme,
    saveSettings,
    refreshStats,
    invalidateWeek,
    ensureWeek,
    speak,
    haptic,
    generateAnalysis
  };
});
