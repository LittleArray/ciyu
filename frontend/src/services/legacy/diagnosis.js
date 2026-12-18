/* ==========================================================================
   CET-4 APK · 学习诊断（调用层）
   ==========================================================================
   算法全部在 Go core（core/diagnose.go），这里只负责：

     1. 把 db 里的记录转成 core 需要的 payload
     2. 调用 CiyuCoreClient.diagnose()
     3. 把结果交回页面

   刻意不在 JS 里保留第二份算法实现：分层阈值、评分权重、配额规则一旦两边
   各写一份，Android 与桌面端迟早给出不同诊断。规则见 docs/DIAGNOSIS.md。

   对外接口（window.CET4.diagnosis）：

     run({ words, progress, wrong, goal, now }) -> report
     summarizeForModel(report) -> 结构化摘要（喂给模型）
     hasCore() -> 当前是否有可用的 Go core
   ========================================================================== */
(function () {
  'use strict';

  /* 桌面端原生 core 与 Android 的 wasm core 走同一套方法名 */
  function hasCore() {
    return Boolean(window.CiyuCoreClient && typeof window.CiyuCoreClient.diagnose === 'function');
  }

  /* progress 行可能来自 SQLite（snake_case）或调度快照（camelCase）。
     core 用 camelCase；lastResult 仅供诊断使用，Answer 不会回写它。 */
  function toCoreProgress(row) {
    /* 已经是 core 形状（快照直传）时原样返回，避免二次映射把字段抹掉 */
    if (row && row.wordId !== undefined) {
      return {
        wordId: row.wordId,
        seenCount: Number(row.seenCount) || 0,
        correctCount: Number(row.correctCount) || 0,
        wrongCount: Number(row.wrongCount) || 0,
        correctStreak: Number(row.correctStreak) || 0,
        mastered: Boolean(row.mastered),
        lastSeen: Number(row.lastSeen) || 0,
        lastResult: row.lastResult || '',
        stage: Number(row.stage) || 0,
        intervalDays: Number(row.intervalDays) || 0,
        dueAt: Number(row.dueAt) || 0,
        dailyCount: Number(row.dailyCount) || 0,
        dailyDay: row.dailyDay || ''
      };
    }
    return {
      wordId: row.word_id,
      seenCount: Number(row.seen_count) || 0,
      correctCount: Number(row.correct_count) || 0,
      wrongCount: Number(row.wrong_count) || 0,
      correctStreak: Number(row.correct_streak) || 0,
      mastered: Boolean(row.mastered),
      lastSeen: Number(row.last_seen) || 0,
      lastResult: row.last_result || '',
      stage: Number(row.stage) || 0,
      intervalDays: Number(row.interval_days) || 0,
      dueAt: Number(row.due_at) || 0,
      dailyCount: Number(row.daily_count) || 0,
      dailyDay: row.daily_day || ''
    };
  }

  function toCoreWrong(row) {
    if (row && row.wordId !== undefined) {
      return {
        wordId: row.wordId,
        wrongCount: Number(row.wrongCount) || 0,
        correctStreak: Number(row.correctStreak) || 0,
        mastered: Boolean(row.mastered),
        selected: row.selected || '',
        lastAt: Number(row.lastAt) || 0,
        reinforcedDay: row.reinforcedDay || ''
      };
    }
    return {
      wordId: row.word_id,
      wrongCount: Number(row.wrong_count) || 0,
      correctStreak: Number(row.correct_streak) || 0,
      mastered: Boolean(row.mastered),
      selected: row.selected || '',
      lastAt: Number(row.last_at) || 0,
      reinforcedDay: row.reinforced_day || ''
    };
  }

  function toCoreWord(word) {
    return {
      id: word.id,
      word: word.word,
      pos: word.pos || '',
      posLabel: word.pos_label || word.posLabel || '',
      meaning: word.meaning || '',
      rank: Number(word.rank) || 0
    };
  }

  async function run(input) {
    if (!hasCore()) throw new Error('诊断需要 Go core，当前不可用');
    const now = Number(input.now) || Date.now();
    const payload = {
      /* 词库只传 core 需要的字段，6180 条也不会撑爆 payload */
      words: (input.words || []).map(toCoreWord),
      progress: (input.progress || []).map(toCoreProgress),
      wrong: (input.wrong || []).map(toCoreWrong),
      goal: Number(input.goal) || 20,
      now,
      /* core 在 wasm 里没有设备时区，逾期天数按调用方的偏移折算 */
      utcOffset: -new Date(now).getTimezoneOffset() * 60
    };
    if (input.weights) payload.weights = input.weights;
    return window.CiyuCoreClient.diagnose(payload);
  }

  /* 交给模型的只有已算好的事实，模型不参与任何计算。 */
  function summarizeForModel(report) {
    if (!report) return null;
    const layers = {};
    for (const [key, value] of Object.entries(report.layers || {})) {
      layers[key] = { label: value.label, count: value.count, sample: value.sample };
    }
    return {
      counts: report.counts,
      layers,
      priority: (report.priority || []).slice(0, 10).map((item) => ({
        word: item.word,
        pos: item.pos,
        meaning: item.meaning,
        layerLabel: item.layerLabel,
        wrong: item.wrong,
        overdueRatio: item.overdueRatio
      })),
      confusions: (report.confusions || []).slice(0, 10).map((c) => ({
        word: c.word,
        selectedText: c.selectedText,
        candidates: (c.candidates || []).map((x) => `${x.word}｜${x.meaning}`)
      })),
      plan: report.plan,
      metrics: {
        acc: Math.round((report.metrics?.acc || 0) * 100) / 100,
        avgSeen: Math.round((report.metrics?.avgSeen || 0) * 100) / 100,
        neverReviewed: report.metrics?.neverReviewed || 0
      }
    };
  }

  window.CET4 = window.CET4 || {};
  window.CET4.diagnosis = { run, summarizeForModel, hasCore, toCoreProgress, toCoreWrong, toCoreWord };
})();
