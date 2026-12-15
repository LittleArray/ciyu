/* ==========================================================================
   CET-4 APK · SQLite data layer
   - words.db bundled in assets, loaded by sql.js (WASM)
   - whole DB persisted through the platform Storage adapter
   ========================================================================== */
(function () {
  'use strict';

  const SCHEMA_VERSION = 3;
  const DATA_VERSION = 5;
  const DAY_MS = 24 * 60 * 60 * 1000;
  // Exam-sprint spacing: 1 → 2 → 4 → 7 → 14 days.
  const INTERVALS = [1, 2, 4, 7, 14];
  const MAX_DAILY_EXPOSURES = 2;

  let SQL = null;
  let db = null;
  let words = [];
  let wordMap = new Map();
  let persistTimer = null;
  let writeChain = Promise.resolve();
  let storage = null;
  let nativeSession = null;
  let nativeStats = null;
  let ready = false;

  const clone = (value) => JSON.parse(JSON.stringify(value));

  function all(sql, params = []) {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }

  function one(sql, params = []) {
    return all(sql, params)[0] || null;
  }

  function run(sql, params = [], defer = true) {
    db.run(sql, params);
    if (defer) schedulePersist();
    return db.getRowsModified();
  }

  function transaction(fn, defer = true) {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      if (defer) schedulePersist();
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch (ignore) {
        /* noop */
      }
      throw error;
    }
  }

  function schedulePersist(delay = 900) {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistNow().catch((error) => console.warn('[cet4] 持久化失败', error));
    }, delay);
  }

  function persistNow() {
    if (!db) return Promise.resolve(false);
    if (!storage) return Promise.resolve(false);
    let bytes;
    try {
      bytes = db.export();
    } catch (error) {
      return Promise.reject(error);
    }
    writeChain = writeChain
      .catch(() => {})
      .then(() => storage.save(bytes))
      .then(() => true);
    return writeChain;
  }

  function loadWords() {
    words = all(
      `SELECT id, word, norm, phonetic_uk, phonetic_us, pos, pos_label, meaning,
              translation, frequency, difficulty, acknowledge_rate, is_phrase,
              sources, rank
       FROM words ORDER BY rank`
    );
    wordMap = new Map(words.map((word) => [word.id, word]));
  }

  function upgradeScheduling() {
    const columns = all('PRAGMA table_info(progress)').map((column) => column.name);
    const addColumn = (name, definition) => {
      if (!columns.includes(name)) {
        db.run(`ALTER TABLE progress ADD COLUMN ${name} ${definition}`);
      }
    };
    addColumn('stage', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('interval_days', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('due_at', 'INTEGER');
    addColumn('daily_count', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('daily_day', 'TEXT');

    const now = Date.now();
    transaction(() => {
      const rows = all('SELECT * FROM progress');
      for (const row of rows) {
        const lastSeen = Number(row.last_seen) || now;
        const wasMastered = Number(row.mastered) === 1;
        const stage = wasMastered ? 5 : Math.min(5, Number(row.correct_streak) || 0);
        const interval = stage ? INTERVALS[stage - 1] : 0;
        const dueAt = stage ? lastSeen + interval * DAY_MS : lastSeen;
        run(
          'UPDATE progress SET stage = ?, interval_days = ?, due_at = ?, mastered = ?, daily_count = 0, daily_day = NULL WHERE word_id = ?',
          [stage, interval, dueAt, wasMastered || stage >= 5 ? 1 : 0, row.word_id],
          false
        );
      }
      run('DELETE FROM meta WHERE key = ?', ['scheduling_version'], false);
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['scheduling_version', '2'], false);
    }, false);
    db.exec('PRAGMA user_version = 2');
  }

  function upgradeReinforcement() {
    const columns = all('PRAGMA table_info(wrong_words)').map((column) => column.name);
    if (!columns.includes('reinforced_day')) {
      db.run('ALTER TABLE wrong_words ADD COLUMN reinforced_day TEXT');
    }
    db.exec('PRAGMA user_version = 3');
  }

  function normalizeScheduling() {
    const rows = all('SELECT * FROM progress WHERE due_at IS NULL');
    if (!rows.length) return;
    const now = Date.now();
    transaction(() => {
      for (const row of rows) {
        const lastSeen = Number(row.last_seen) || now;
        const wasMastered = Number(row.mastered) === 1;
        const stage = wasMastered ? 5 : Math.min(5, Number(row.correct_streak) || 0);
        const interval = stage ? INTERVALS[stage - 1] : 0;
        const dueAt = stage ? lastSeen + interval * DAY_MS : lastSeen;
        run(
          'UPDATE progress SET stage = ?, interval_days = ?, due_at = ?, mastered = ?, daily_count = 0, daily_day = NULL WHERE word_id = ?',
          [stage, interval, dueAt, wasMastered || stage >= 5 ? 1 : 0, row.word_id],
          false
        );
      }
    }, false);
  }

  function migrate() {
    const version = one('PRAGMA user_version');
    const currentVersion = version ? Number(version.user_version) || 0 : 0;
    if (currentVersion > SCHEMA_VERSION) {
      throw new Error('数据库版本高于当前应用');
    }
    if (currentVersion < 2) {
      upgradeScheduling();
    }
    if (currentVersion < 3) {
      upgradeReinforcement();
    }
    // settings 缺失时补默认值
    const count = one('SELECT COUNT(*) AS n FROM settings');
    if (!count || Number(count.n) === 0) {
      const defaults = {
        theme: 'system',
        autoSpeak: '0',
        haptics: '1',
        dailyGoal: '20',
        baseUrl: '',
        apiKey: '',
        model: 'gpt-4o-mini',
        temperature: '0.4',
        jsonMode: '1',
        prompt: ''
      };
      transaction(() => {
        for (const [key, value] of Object.entries(defaults)) {
          run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value], false);
        }
      }, false);
    }
  }

  function cleanupOrphanRows() {
    run('DELETE FROM progress WHERE word_id NOT IN (SELECT id FROM words)', [], false);
    run('DELETE FROM wrong_words WHERE word_id NOT IN (SELECT id FROM words)', [], false);
    run('DELETE FROM analyses WHERE word_id NOT IN (SELECT id FROM words)', [], false);
  }

  async function refreshWordsFromAsset() {
    const asset = await fetch('assets/cet4.db').then((res) => {
      if (!res.ok) throw new Error(`词库加载失败: ${res.status}`);
      return res.arrayBuffer();
    });
    const assetDb = new SQL.Database(new Uint8Array(asset));
    const rows = [];
    const stmt = assetDb.prepare(
      `SELECT id, word, norm, phonetic_uk, phonetic_us, pos, pos_label, meaning,
              translation, frequency, difficulty, acknowledge_rate, is_phrase,
              sources, rank FROM words`
    );
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    assetDb.close();
    if (!rows.length) return;
    db.run('PRAGMA foreign_keys = OFF');
    transaction(() => {
      run('DELETE FROM words', [], false);
      const insert = db.prepare(
        `INSERT INTO words
           (id, word, norm, phonetic_uk, phonetic_us, pos, pos_label, meaning,
            translation, frequency, difficulty, acknowledge_rate, is_phrase, sources, rank)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const row of rows) {
        insert.run([
          row.id, row.word, row.norm, row.phonetic_uk, row.phonetic_us,
          row.pos, row.pos_label, row.meaning, row.translation, row.frequency,
          row.difficulty, row.acknowledge_rate, row.is_phrase, row.sources, row.rank
        ]);
      }
      insert.free();
      cleanupOrphanRows();
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['data_version', String(DATA_VERSION)], false);
    }, false);
    db.run('PRAGMA foreign_keys = ON');
  }

  async function init() {
    if (ready) return { count: words.length };
    try {
      storage = window.CiyuStorage ? window.CiyuStorage.create() : null;
    } catch (error) {
      console.warn('[cet4] storage unavailable', error);
    }

    const wasm = await fetch('vendor/sql-wasm.wasm').then((res) => {
      if (!res.ok) throw new Error(`WASM 加载失败: ${res.status}`);
      return res.arrayBuffer();
    });
    SQL = await window.initSqlJs({ wasmBinary: new Uint8Array(wasm) });

    if (storage) {
      try {
        const saved = await storage.load();
        if (saved) {
          db = new SQL.Database(new Uint8Array(saved));
          one('SELECT COUNT(*) AS n FROM words');
        }
      } catch (error) {
        console.warn('[cet4] local database load failed, using bundled database', error);
        db = null;
      }
    }

    if (!db) {
      const asset = await fetch('assets/cet4.db').then((res) => {
        if (!res.ok) throw new Error(`词库加载失败: ${res.status}`);
        return res.arrayBuffer();
      });
      db = new SQL.Database(new Uint8Array(asset));
      migrate();
      loadWords();
      cleanupOrphanRows();
      persistNow().catch(() => {});
    } else {
      migrate();
      if (getMeta('data_version') !== String(DATA_VERSION)) {
        await refreshWordsFromAsset();
      }
      loadWords();
      cleanupOrphanRows();
      await persistNow().catch(() => {});
    }

    if (window.mygo && typeof window.mygo.call === 'function') {
      try {
        const raw = await window.mygo.call('DesktopService.LoadSession');
        if (raw) nativeSession = JSON.parse(raw);
        const summary = await window.mygo.call('DesktopService.Summary');
        nativeStats = {
          total: summary.total, learned: summary.learned, mastered: summary.mastered,
          wrongReview: summary.wrongReview, wrongTotal: summary.wrongTotal,
          wrongEvents: summary.wrongEvents, wrongMastered: summary.wrongTotal - summary.wrongReview, streak: summary.streak
        };
      } catch (error) {
        console.warn('[cet4] native session/summary load failed', error);
      }
    }

    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
    ready = true;
    return { count: words.length };
  }

  function getSettings() {
    const rows = all('SELECT key, value FROM settings');
    const raw = Object.fromEntries(rows.map((row) => [row.key, row.value]));
    return {
      theme: raw.theme || 'system',
      autoSpeak: raw.autoSpeak === '1',
      haptics: raw.haptics === '1',
      dailyGoal: Math.max(5, Math.min(50, Number(raw.dailyGoal) || 20)),
      baseUrl: raw.baseUrl || '',
      apiKey: raw.apiKey || '',
      model: raw.model || 'gpt-4o-mini',
      temperature: Number.isFinite(Number(raw.temperature)) ? Number(raw.temperature) : 0.4,
      jsonMode: raw.jsonMode !== '0',
      prompt: raw.prompt || ''
    };
  }

  function saveSettings(patch) {
    const values = { ...getSettings(), ...patch };
    transaction(() => {
      const pairs = {
        theme: values.theme,
        autoSpeak: values.autoSpeak ? '1' : '0',
        haptics: values.haptics ? '1' : '0',
        dailyGoal: String(values.dailyGoal),
        baseUrl: values.baseUrl || '',
        apiKey: values.apiKey || '',
        model: values.model || 'gpt-4o-mini',
        temperature: String(values.temperature),
        jsonMode: values.jsonMode ? '1' : '0',
        prompt: values.prompt || ''
      };
      for (const [key, value] of Object.entries(pairs)) {
        run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, String(value)], false);
      }
    });
    persistNow().catch(() => {});
    return getSettings();
  }

  function getMeta(key) {
    const row = one('SELECT value FROM meta WHERE key = ?', [key]);
    return row ? row.value : '';
  }

  function setMeta(key, value) {
    run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, String(value)]);
  }

  function todayKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getStreak() {
    const rows = all('SELECT day FROM daily_log ORDER BY day DESC');
    if (!rows.length) return 0;
    const days = new Set(rows.map((row) => row.day));
    const cursor = new Date();
    cursor.setHours(12, 0, 0, 0);
    if (!days.has(todayKey(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
      if (!days.has(todayKey(cursor))) return 0;
    }
    let streak = 0;
    while (days.has(todayKey(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function shuffle(list) {
    const array = list.slice();
    for (let i = array.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  function repairSessionStats(session) {
    if (!session || !Array.isArray(session.ids) || !session.ids.length) return session;
    if ((Number(session.answered) || 0) > 0 || (Number(session.index) || 0) <= 0) return session;
    const ids = session.ids;
    const startedAt = Number(session.startedAt) || 0;
    if (!startedAt) {
      session.answered = Math.max(Number(session.index) || 0, 0);
      return session;
    }
    const placeholders = ids.map(() => '?').join(',');
    const rows = all(
      `SELECT last_result FROM progress WHERE word_id IN (${placeholders}) AND last_seen >= ? ORDER BY last_seen ASC`,
      [...ids, startedAt]
    );
    if (!rows.length) return session;
    const index = Number(session.index) || 0;
    const answered = session.done
      ? Math.min(ids.length, Math.max(index, rows.length))
      : Math.min(ids.length, index);
    const gradedRows = rows.slice(0, answered);
    session.answered = answered;
    session.correct = gradedRows.filter((row) => row.last_result === 'correct').length;
    session.wrong = gradedRows.filter((row) => row.last_result === 'wrong').length;
    return session;
  }

  function getSession() {
    if (window.mygo && nativeSession) {
      const native = clone(nativeSession);
      native.ids = native.ids.filter((id) => wordMap.has(id));
      return native.ids.length ? repairSessionStats(native) : null;
    }
    const raw = getMeta('session');
    if (!raw) return null;
    try {
      const session = JSON.parse(raw);
      if (!session || !Array.isArray(session.ids) || !session.ids.length) return null;
      session.ids = session.ids.filter((id) => wordMap.has(id));
      if (!session.ids.length) return null;
      return repairSessionStats(session);
    } catch (error) {
      return null;
    }
  }

  function saveSession(session) {
    nativeSession = clone(session);
    if (window.mygo && typeof window.mygo.call === 'function') {
      window.mygo.call('DesktopService.SaveSession', JSON.stringify(session)).catch((error) => {
        console.warn('[cet4] native session save failed', error);
      });
    }
    transaction(() => {
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session', JSON.stringify(session)], false);
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session_index', String(session.index)], false);
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session_done', session.done ? '1' : '0'], false);
    });
  }

  async function schedulerSnapshot() {
    if (window.mygo && typeof window.mygo.call === 'function') {
      try {
        return await window.mygo.call('DesktopService.Snapshot');
      } catch (error) {
        console.warn('[cet4] native snapshot failed, using sql.js', error);
      }
    }
    const wordRows = all('SELECT id, word, pos, meaning, rank FROM words');
    const progressRows = all(
      `SELECT word_id, seen_count, correct_count, wrong_count, correct_streak, mastered,
              last_seen, stage, interval_days, due_at, daily_count, daily_day
       FROM progress`
    );
    const wrongRows = all(
      `SELECT word_id, wrong_count, correct_streak, mastered, selected, last_at, reinforced_day
       FROM wrong_words`
    );
    return {
      words: wordRows.map((row) => ({
        id: row.id,
        word: row.word,
        pos: row.pos,
        meaning: row.meaning,
        rank: Number(row.rank) || 0
      })),
      progress: progressRows.map((row) => ({
        wordId: row.word_id,
        seenCount: Number(row.seen_count) || 0,
        correctCount: Number(row.correct_count) || 0,
        wrongCount: Number(row.wrong_count) || 0,
        correctStreak: Number(row.correct_streak) || 0,
        mastered: Boolean(row.mastered),
        lastSeen: Number(row.last_seen) || 0,
        stage: Number(row.stage) || 0,
        intervalDays: Number(row.interval_days) || 0,
        dueAt: Number(row.due_at) || 0,
        dailyCount: Number(row.daily_count) || 0,
        dailyDay: row.daily_day || ''
      })),
      wrong: wrongRows.map((row) => ({
        wordId: row.word_id,
        wrongCount: Number(row.wrong_count) || 0,
        correctStreak: Number(row.correct_streak) || 0,
        mastered: Boolean(row.mastered),
        selected: row.selected || '',
        lastAt: Number(row.last_at) || 0,
        reinforcedDay: row.reinforced_day || ''
      }))
    };
  }

  async function buildSession(goal) {
    /*
     * Memory scheduling (exam-sprint policy):
     * - 60% new / 40% review; wrong words are prioritized inside the review slot.
     * - Wrong words: 10-minute cooldown, then they can reappear. They are exempt
     *   from the 2-per-day cap and stay in reinforcement until the user answers
     *   them correctly twice in a row on the same day.
     * - New / ordinary review words: hard cap of 2 exposures per calendar day.
     * - Correct answers advance 1 → 2 → 4 → 7 → 14 days. Five corrects mark a
     *   word mastered and schedule it 14 days out.
     * - Mastered words only enter when due and pass a 10% sampling gate.
     * Selection is weighted by wrong_count/overdue time, with rank jitter for
     * new words; it is intentionally not pure random.
     */
    if (window.CiyuCoreClient) {
      try {
        const snapshot = await schedulerSnapshot();
        const plan = await window.CiyuCoreClient.selectSession({
          ...snapshot,
          goal,
          now: Date.now(),
          today: todayKey(),
          seed: Date.now()
        });
        if (plan && plan.ids && plan.ids.length) {
          const session = {
            ids: plan.ids,
            index: 0,
            startedAt: Date.now(),
            done: false,
            answered: 0,
            correct: 0,
            wrong: 0
          };
          saveSession(session);
          persistNow().catch(() => {});
          return session;
        }
      } catch (error) {
        console.warn('[cet4] wasm select failed, using JS fallback', error);
      }
    }

    const today = todayKey();
    const now = Date.now();
    const reviewQuota = Math.round(goal * 0.4);
    const newQuota = goal - reviewQuota;
    const masteredQuota = Math.max(0, Math.round(goal * 0.1));
    const dailyCap = '(p.daily_day IS NULL OR p.daily_day <> ? OR p.daily_count < ?)';

    const ids = [];
    const seen = new Set();
    const add = (id) => {
      if (!id || seen.has(id) || !wordMap.has(id)) return;
      seen.add(id);
      ids.push(id);
    };

    // Wrong-word reinforcement ignores the daily cap, but needs a 10-minute cooldown.
    const dueWrong = all(
      `SELECT w.id
       FROM wrong_words ww
       JOIN words w ON w.id = ww.word_id
       JOIN progress p ON p.word_id = ww.word_id
       WHERE ww.mastered = 0
         AND (ww.reinforced_day IS NULL OR ww.reinforced_day <> ?)
         AND p.due_at IS NOT NULL
         AND p.due_at <= ?
       ORDER BY ww.wrong_count DESC, p.due_at ASC
       LIMIT ?`,
      [today, now, reviewQuota]
    );
    for (const row of dueWrong) {
      if (ids.length >= reviewQuota) break;
      add(row.id);
    }

    // Ordinary due review excludes wrong words and enforces the 2/day cap.
    const remainingReview = Math.max(0, reviewQuota - ids.length);
    if (remainingReview > 0) {
      const dueReview = all(
        `SELECT w.id
         FROM words w
         JOIN progress p ON p.word_id = w.id
         LEFT JOIN wrong_words ww ON ww.word_id = w.id
         WHERE p.mastered = 0
           AND COALESCE(ww.wrong_count, 0) = 0
           AND p.due_at IS NOT NULL
           AND p.due_at <= ?
           AND ${dailyCap}
         ORDER BY p.due_at ASC
         LIMIT ?`,
        [now, today, MAX_DAILY_EXPOSURES, remainingReview]
      );
      for (const row of dueReview) {
        if (ids.length >= reviewQuota) break;
        add(row.id);
      }
    }

    const reviewAdded = ids.length;
    const newTarget = Math.min(
      goal - reviewAdded,
      newQuota + Math.max(0, reviewQuota - reviewAdded)
    );
    const fresh = all(
      `SELECT w.id
       FROM words w
       LEFT JOIN progress p ON p.word_id = w.id
       WHERE p.word_id IS NULL
       ORDER BY (w.rank + (ABS(RANDOM()) % 80))
       LIMIT ?`,
      [Math.max(1, newTarget * 3)]
    );
    let newAdded = 0;
    for (const row of shuffle(fresh)) {
      if (newAdded >= newTarget || ids.length >= goal) break;
      const before = ids.length;
      add(row.id);
      if (ids.length > before) newAdded += 1;
    }

    // Mastered refresher: only when due, and only about 10% of the time.
    const masteredDue = all(
      `SELECT w.id
       FROM words w
       JOIN progress p ON p.word_id = w.id
       WHERE p.mastered = 1
         AND p.due_at IS NOT NULL
         AND p.due_at <= ?
         AND ${dailyCap}
       ORDER BY p.due_at ASC
       LIMIT 100`,
      [now, today, MAX_DAILY_EXPOSURES]
    );
    const masteredPicks = shuffle(masteredDue)
      .filter(() => Math.random() < 0.1)
      .slice(0, masteredQuota);
    for (const row of masteredPicks) {
      if (seen.has(row.id)) continue;
      if (ids.length >= goal) {
        const removed = ids.pop();
        seen.delete(removed);
      }
      add(row.id);
    }

    if (ids.length < goal) {
      const fill = all(
        `SELECT w.id
         FROM words w
         JOIN progress p ON p.word_id = w.id
         LEFT JOIN wrong_words ww ON ww.word_id = w.id
         WHERE p.mastered = 0
           AND ww.word_id IS NULL
           AND ${dailyCap}
         ORDER BY COALESCE(p.last_seen, 0) ASC
         LIMIT ?`,
        [today, MAX_DAILY_EXPOSURES, goal * 3]
      );
      for (const row of shuffle(fill)) {
        if (ids.length >= goal) break;
        add(row.id);
      }
    }

    if (ids.length < goal) {
      const random = all(
        `SELECT w.id
         FROM words w
         LEFT JOIN progress p ON p.word_id = w.id
         WHERE (p.word_id IS NULL OR p.mastered = 0)
           AND NOT EXISTS (SELECT 1 FROM wrong_words ww WHERE ww.word_id = w.id)
           AND (p.daily_day IS NULL OR p.daily_day <> ? OR p.daily_count < ?)
         ORDER BY RANDOM()
         LIMIT ?`,
        [today, MAX_DAILY_EXPOSURES, goal * 3]
      );
      for (const row of random) {
        if (ids.length >= goal) break;
        add(row.id);
      }
    }

    const session = {
      ids: shuffle(ids).slice(0, Math.min(goal, ids.length)),
      index: 0,
      startedAt: Date.now(),
      done: false,
      answered: 0,
      correct: 0,
      wrong: 0
    };
    saveSession(session);
    persistNow().catch(() => {});
    return session;
  }

  function currentWord(session) {
    if (!session || session.done) return null;
    return wordMap.get(session.ids[session.index]) || null;
  }

  async function recordAnswer(word, mode, correct, selected) {
    const id = word.id;
    const now = Date.now();
    const today = todayKey();
    const existing = one('SELECT * FROM progress WHERE word_id = ?', [id]);
    const wrongExisting = one('SELECT * FROM wrong_words WHERE word_id = ?', [id]);
    const previous = existing || {
      seen_count: 0,
      correct_count: 0,
      wrong_count: 0,
      correct_streak: 0,
      mastered: 0,
      stage: 0,
      interval_days: 0,
      due_at: null,
      daily_count: 0,
      daily_day: null
    };
    const isCorrect = mode === 'know' && correct;
    let coreResult = null;
    if (window.CiyuCoreClient) {
      try {
        coreResult = await window.CiyuCoreClient.answer({
          wordId: id,
          progress: existing
            ? [{
                wordId: id,
                seenCount: Number(existing.seen_count) || 0,
                correctCount: Number(existing.correct_count) || 0,
                wrongCount: Number(existing.wrong_count) || 0,
                correctStreak: Number(existing.correct_streak) || 0,
                mastered: Boolean(existing.mastered),
                lastSeen: Number(existing.last_seen) || 0,
                stage: Number(existing.stage) || 0,
                intervalDays: Number(existing.interval_days) || 0,
                dueAt: Number(existing.due_at) || 0,
                dailyCount: Number(existing.daily_count) || 0,
                dailyDay: existing.daily_day || ''
              }]
            : [],
          wrong: wrongExisting
            ? [{
                wordId: id,
                wrongCount: Number(wrongExisting.wrong_count) || 0,
                correctStreak: Number(wrongExisting.correct_streak) || 0,
                mastered: Boolean(wrongExisting.mastered),
                selected: wrongExisting.selected || '',
                lastAt: Number(wrongExisting.last_at) || 0,
                reinforcedDay: wrongExisting.reinforced_day || ''
              }]
            : [],
          correct: isCorrect,
          now,
          today
        });
      } catch (error) {
        console.warn('[cet4] wasm answer failed, using JS fallback', error);
      }
    }
    const scheduled = coreResult && coreResult.progress ? coreResult.progress : null;
    const sameDay = previous.daily_day === today;
    const dailyCount = (sameDay ? Number(previous.daily_count) || 0 : 0) + 1;
    const nextStreak = isCorrect ? Number(previous.correct_streak || 0) + 1 : 0;
    const previousWrongStreak = wrongExisting ? Number(wrongExisting.correct_streak || 0) : 0;
    const nextWrongStreak = isCorrect && wrongExisting ? previousWrongStreak + 1 : 0;
    const inReinforcement = Boolean(wrongExisting) && previousWrongStreak < 2;

    let stage = Number(previous.stage) || 0;
    let interval = Number(previous.interval_days) || 0;
    let mastered = Number(previous.mastered) === 1;
    let dueAt = previous.due_at;

    if (isCorrect) {
      stage = Math.min(5, stage + 1);
      interval = INTERVALS[Math.max(0, stage - 1)];
      dueAt = now + interval * DAY_MS;
      mastered = mastered || stage >= 5;
      // Wrong-word reinforcement: first correct only earns a 10-minute
      // cooldown; the second consecutive correct ends today's reinforcement.
      if (inReinforcement && nextWrongStreak < 2) {
        dueAt = now + 10 * 60 * 1000;
      }
    } else {
      stage = 0;
      interval = 0;
      dueAt = now + 10 * 60 * 1000;
      mastered = false;
    }

    const sessionBefore = getSession();
    let sessionToSave = null;
    transaction(() => {
      run(
        `INSERT INTO progress
           (word_id, seen_count, correct_count, wrong_count, correct_streak, mastered,
            last_seen, last_result, stage, interval_days, due_at, daily_count, daily_day)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(word_id) DO UPDATE SET
           seen_count = excluded.seen_count,
           correct_count = excluded.correct_count,
           wrong_count = excluded.wrong_count,
           correct_streak = excluded.correct_streak,
           mastered = excluded.mastered,
           last_seen = excluded.last_seen,
           last_result = excluded.last_result,
           stage = excluded.stage,
           interval_days = excluded.interval_days,
           due_at = excluded.due_at,
           daily_count = excluded.daily_count,
           daily_day = excluded.daily_day`,
        [
          id,
          scheduled ? scheduled.seenCount : Number(previous.seen_count || 0) + 1,
          scheduled ? scheduled.correctCount : Number(previous.correct_count || 0) + (isCorrect ? 1 : 0),
          scheduled ? scheduled.wrongCount : Number(previous.wrong_count || 0) + (isCorrect ? 0 : 1),
          scheduled ? scheduled.correctStreak : nextStreak,
          scheduled ? (scheduled.mastered ? 1 : 0) : (mastered ? 1 : 0),
          now,
          isCorrect ? 'correct' : 'wrong',
          scheduled ? scheduled.stage : stage,
          scheduled ? scheduled.intervalDays : interval,
          scheduled ? scheduled.dueAt : dueAt,
          scheduled ? scheduled.dailyCount : dailyCount,
          today
        ],
        false
      );

      if (!isCorrect) {
        const wrongCount = coreResult && coreResult.wrong
          ? coreResult.wrong.wrongCount
          : Number(wrongExisting ? wrongExisting.wrong_count : 0) + 1;
        run(
          `INSERT INTO wrong_words
             (word_id, wrong_count, correct_streak, mastered, selected, last_at, reinforced_day)
           VALUES (?, ?, 0, 0, ?, ?, NULL)
           ON CONFLICT(word_id) DO UPDATE SET
             wrong_count = excluded.wrong_count,
             correct_streak = 0,
             mastered = 0,
             selected = excluded.selected,
             last_at = excluded.last_at,
             reinforced_day = NULL`,
          [id, wrongCount, selected || '', now],
          false
        );
      } else if (wrongExisting) {
        run(
          `UPDATE wrong_words
           SET correct_streak = ?, mastered = ?, reinforced_day = ?
           WHERE word_id = ?`,
          coreResult && coreResult.wrong
            ? [coreResult.wrong.correctStreak, coreResult.wrong.mastered ? 1 : 0, coreResult.wrong.reinforcedDay || null, id]
            : [nextWrongStreak, mastered ? 1 : 0, nextWrongStreak >= 2 ? today : null, id],
          false
        );
      }

      run(
        `INSERT INTO daily_log (day, count) VALUES (?, 1)
         ON CONFLICT(day) DO UPDATE SET count = count + 1`,
        [today],
        false
      );

      if (sessionBefore && !sessionBefore.done) {
        sessionBefore.answered = (Number(sessionBefore.answered) || 0) + 1;
        if (isCorrect) sessionBefore.correct = (Number(sessionBefore.correct) || 0) + 1;
        else sessionBefore.wrong = (Number(sessionBefore.wrong) || 0) + 1;
        sessionToSave = sessionBefore;
      }
    });
    if (sessionToSave) saveSession(sessionToSave);
    if (window.mygo && typeof window.mygo.call === 'function') {
      const finalProgress = scheduled || {
        wordId: id,
        seenCount: Number(previous.seen_count || 0) + 1,
        correctCount: Number(previous.correct_count || 0) + (isCorrect ? 1 : 0),
        wrongCount: Number(previous.wrong_count || 0) + (isCorrect ? 0 : 1),
        correctStreak: nextStreak,
        mastered: Boolean(mastered),
        lastSeen: now,
        stage,
        intervalDays: interval,
        dueAt,
        dailyCount,
        dailyDay: today
      };
      let wrongPayload = null;
      if (!isCorrect) {
        wrongPayload = coreResult && coreResult.wrong ? coreResult.wrong : {
          wordId: id,
          wrongCount: Number(wrongExisting ? wrongExisting.wrong_count : 0) + 1,
          correctStreak: 0,
          mastered: false,
          selected: selected || '',
          lastAt: now,
          reinforcedDay: ''
        };
      } else if (wrongExisting) {
        wrongPayload = coreResult && coreResult.wrong ? coreResult.wrong : {
          wordId: id,
          wrongCount: Number(wrongExisting.wrong_count) || 0,
          correctStreak: nextWrongStreak,
          mastered: Boolean(mastered),
          selected: wrongExisting.selected || '',
          lastAt: Number(wrongExisting.last_at) || 0,
          reinforcedDay: nextWrongStreak >= 2 ? today : ''
        };
      }
      try {
        await window.mygo.call('DesktopService.SaveAnswer', {
          wordId: id, correct: isCorrect, progress: finalProgress,
          wrong: wrongPayload, selected: selected || '', today
        });
        const summary = await window.mygo.call('DesktopService.Summary');
        nativeStats = {
          total: summary.total, learned: summary.learned, mastered: summary.mastered,
          wrongReview: summary.wrongReview, wrongTotal: summary.wrongTotal,
          wrongEvents: summary.wrongEvents, wrongMastered: summary.wrongTotal - summary.wrongReview, streak: summary.streak
        };
      } catch (error) {
        console.warn('[cet4] native answer write failed', error);
      }
    }
    persistNow().catch(() => {});
    return {
      mastered: scheduled ? (scheduled.mastered ? 1 : 0) : (mastered ? 1 : 0),
      correctStreak: scheduled ? scheduled.correctStreak : nextStreak
    };
  }

  function advanceSession() {
    const session = getSession();
    if (!session) return null;
    session.index += 1;
    if (session.index >= session.ids.length) {
      session.index = session.ids.length;
      session.done = true;
    }
    saveSession(session);
    persistNow().catch(() => {});
    return session;
  }

  async function resetSession() {
    const settings = getSettings();
    return await buildSession(settings.dailyGoal);
  }

  function getStats() {
    if (window.mygo && nativeStats) return clone(nativeStats);
    const total = one('SELECT COUNT(*) AS n FROM words');
    const learned = one('SELECT COUNT(*) AS n FROM progress WHERE seen_count > 0');
    const mastered = one('SELECT COUNT(*) AS n FROM progress WHERE mastered = 1');
    const wrongReview = one('SELECT COUNT(*) AS n FROM wrong_words WHERE mastered = 0');
    const wrongTotal = one('SELECT COUNT(*) AS n FROM wrong_words');
    const wrongEvents = one('SELECT COALESCE(SUM(wrong_count), 0) AS n FROM wrong_words');
    const wrongMastered = one('SELECT COUNT(*) AS n FROM wrong_words WHERE mastered = 1');
    return {
      total: Number(total ? total.n : 0),
      learned: Number(learned ? learned.n : 0),
      mastered: Number(mastered ? mastered.n : 0),
      wrongReview: Number(wrongReview ? wrongReview.n : 0),
      wrongTotal: Number(wrongTotal ? wrongTotal.n : 0),
      wrongEvents: Number(wrongEvents ? wrongEvents.n : 0),
      wrongMastered: Number(wrongMastered ? wrongMastered.n : 0),
      streak: getStreak()
    };
  }

  async function getLearningSummary() {
    const stats = getStats();
    if (window.mygo && typeof window.mygo.call === 'function') {
      try {
        return await window.mygo.call('DesktopService.Summary');
      } catch (error) {
        console.warn('[cet4] native summary failed, using sql.js', error);
      }
    }
    if (window.CiyuCoreClient) {
      try {
        const progressRows = all(
          'SELECT word_id, seen_count, correct_count, wrong_count, correct_streak, mastered FROM progress'
        );
        const wrongRows = all(
          'SELECT word_id, wrong_count, correct_streak, mastered FROM wrong_words'
        );
        const dailyRows = all('SELECT day, count FROM daily_log ORDER BY day DESC LIMIT 60');
        const result = await window.CiyuCoreClient.summary({
          total: stats.total,
          progress: progressRows.map((row) => ({
            wordId: row.word_id,
            seenCount: Number(row.seen_count) || 0,
            correctCount: Number(row.correct_count) || 0,
            wrongCount: Number(row.wrong_count) || 0,
            correctStreak: Number(row.correct_streak) || 0,
            mastered: Boolean(row.mastered)
          })),
          wrong: wrongRows.map((row) => ({
            wordId: row.word_id,
            wrongCount: Number(row.wrong_count) || 0,
            correctStreak: Number(row.correct_streak) || 0,
            mastered: Boolean(row.mastered)
          })),
          daily: dailyRows.map((row) => ({ day: row.day, count: Number(row.count) || 0 })),
          today: todayKey()
        });
        return { ...stats, ...result, wrongTotal: stats.wrongTotal };
      } catch (error) {
        console.warn('[cet4] wasm summary failed, using JS fallback', error);
      }
    }
    const today = todayKey();
    const todayRow = one('SELECT count FROM daily_log WHERE day = ?', [today]);
    const active = one('SELECT COUNT(*) AS n FROM daily_log WHERE count > 0');
    const totals = one(
      'SELECT COALESCE(SUM(correct_count), 0) AS correct, COALESCE(SUM(wrong_count), 0) AS wrong FROM progress'
    );
    const rows = all('SELECT day, count FROM daily_log ORDER BY day DESC LIMIT 7');
    const byDay = new Map(rows.map((row) => [row.day, Number(row.count) || 0]));
    const week = [];
    const labels = ['日', '一', '二', '三', '四', '五', '六'];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const date = new Date();
      date.setHours(12, 0, 0, 0);
      date.setDate(date.getDate() - offset);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      week.push({ day: key, label: labels[date.getDay()], count: byDay.get(key) || 0, today: offset === 0 });
    }
    const correct = Number(totals ? totals.correct : 0);
    const wrong = Number(totals ? totals.wrong : 0);
    return {
      ...stats,
      todayCount: Number(todayRow ? todayRow.count : 0) || 0,
      activeDays: Number(active ? active.n : 0) || 0,
      correct,
      wrong,
      accuracy: correct + wrong ? Math.round((correct / (correct + wrong)) * 100) : null,
      week
    };
  }

  function getWrongEntry(id) {
    return one(
      `SELECT ww.*, a.json AS analysis_json, a.source AS analysis_source, a.updated_at AS analysis_updated_at
       FROM wrong_words ww
       LEFT JOIN analyses a ON a.word_id = ww.word_id
       WHERE ww.word_id = ?`,
      [id]
    );
  }

  async function wrongList(filter = 'all', limit = 30, offset = 0, search = '', pos = 'all', errors = 'all') {
    if (window.mygo && typeof window.mygo.call === 'function') {
      try {
        const page = await window.mygo.call('DesktopService.WrongList', { filter, pos, errors, search, limit, offset });
        return {
          rows: page.rows.map((row) => {
            let analysis = null;
            if (row.analysis_json) {
              try { analysis = JSON.parse(row.analysis_json); } catch (error) { analysis = null; }
            }
            return {
              ...row,
              mastered: Boolean(row.mastered),
              analysis,
              analysisSource: row.analysis_source || null
            };
          }),
          total: Number(page.total) || 0
        };
      } catch (error) {
        console.warn('[cet4] native wrong list failed, using sql.js', error);
      }
    }
    const clauses = [];
    const params = [];
    if (filter === 'review') clauses.push('ww.mastered = 0');
    if (filter === 'mastered') clauses.push('ww.mastered = 1');
    if (pos && pos !== 'all') {
      if (pos === 'other') clauses.push("w.pos NOT IN ('noun','verb','adjective','adverb')");
      else { clauses.push('w.pos = ?'); params.push(pos); }
    }
    if (errors === '1') clauses.push('ww.wrong_count = 1');
    if (errors === '2-3') clauses.push('ww.wrong_count BETWEEN 2 AND 3');
    if (errors === '4+') clauses.push('ww.wrong_count >= 4');
    if (search.trim()) {
      clauses.push('(w.word LIKE ? OR w.meaning LIKE ? OR w.translation LIKE ?)');
      const query = `%${search.trim()}%`;
      params.push(query, query, query);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = all(
      `SELECT w.id, w.word, w.phonetic_uk, w.phonetic_us, w.pos, w.pos_label, w.meaning,
              w.translation, w.is_phrase, w.rank, w.sources, w.difficulty, w.frequency,
              ww.wrong_count, ww.correct_streak, ww.mastered, ww.selected, ww.last_at,
              a.json AS analysis_json, a.source AS analysis_source
       FROM wrong_words ww
       JOIN words w ON w.id = ww.word_id
       LEFT JOIN analyses a ON a.word_id = ww.word_id
       ${where}
       ORDER BY ww.last_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const total = one(
      `SELECT COUNT(*) AS n FROM wrong_words ww JOIN words w ON w.id = ww.word_id ${where}`,
      params
    );
    return {
      rows: rows.map((row) => ({
        ...row,
        mastered: Boolean(row.mastered),
        analysis: row.analysis_json ? JSON.parse(row.analysis_json) : null,
        analysisSource: row.analysis_source || null
      })),
      total: Number(total ? total.n : 0)
    };
  }

  async function setMastered(id, mastered) {
    nativeStats = null;
    if (window.mygo && typeof window.mygo.call === 'function') {
      try { await window.mygo.call('DesktopService.SetMastered', id, Boolean(mastered)); } catch (error) { console.warn('[cet4] native mastered failed, using local write', error); }
    }
    const now = Date.now();
    const stage = mastered ? 5 : 0;
    const interval = mastered ? INTERVALS[INTERVALS.length - 1] : 0;
    const dueAt = mastered ? now + interval * DAY_MS : now;
    transaction(() => {
      run(
        'UPDATE wrong_words SET mastered = ?, correct_streak = ?, reinforced_day = ? WHERE word_id = ?',
        [mastered ? 1 : 0, mastered ? 5 : 0, null, id],
        false
      );
      run(
        `INSERT INTO progress
           (word_id, mastered, stage, interval_days, due_at, daily_count, daily_day)
         VALUES (?, ?, ?, ?, ?, 0, NULL)
         ON CONFLICT(word_id) DO UPDATE SET
           mastered = excluded.mastered,
           stage = excluded.stage,
           interval_days = excluded.interval_days,
           due_at = excluded.due_at`,
        [id, mastered ? 1 : 0, stage, interval, dueAt],
        false
      );
    });
    await persistNow().catch(() => {});
  }

  async function removeWrong(id) {
    nativeStats = null;
    if (window.mygo && typeof window.mygo.call === 'function') {
      try { await window.mygo.call('DesktopService.RemoveWrong', id); } catch (error) { console.warn('[cet4] native remove failed, using local write', error); }
    }
    run('DELETE FROM wrong_words WHERE word_id = ?', [id]);
    await persistNow().catch(() => {});
  }

  async function setAnalysis(id, analysis, source) {
    if (window.mygo && typeof window.mygo.call === 'function') {
      try { await window.mygo.call('DesktopService.SetAnalysis', id, JSON.stringify(analysis), source || 'api'); } catch (error) { console.warn('[cet4] native analysis failed, using local write', error); }
    }
    transaction(() => {
      run(
        'INSERT OR REPLACE INTO analyses (word_id, json, source, updated_at) VALUES (?, ?, ?, ?)',
        [id, JSON.stringify(analysis), source || 'api', Date.now()],
        false
      );
    });
    await persistNow().catch(() => {});
  }

  function getAnalysis(id) {
    const row = one('SELECT json, source FROM analyses WHERE word_id = ?', [id]);
    if (!row) return null;
    try {
      return { analysis: JSON.parse(row.json), source: row.source };
    } catch (error) {
      return null;
    }
  }

  function exportData() {
    const settings = getSettings();
    delete settings.apiKey;
    return JSON.stringify(
      {
        app: 'cet4-vocab-apk',
        version: 2,
        dataVersion: 5,
        contentWords: Number((one('SELECT COUNT(*) AS n FROM words') || {}).n || 0),
        exportedAt: new Date().toISOString(),
        settings,
        session: getSession(),
        progress: all('SELECT * FROM progress'),
        wrong: all('SELECT * FROM wrong_words'),
        analyses: all('SELECT * FROM analyses'),
        daily: all('SELECT * FROM daily_log')
      },
      null,
      2
    );
  }

  async function importData(raw) {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const data = parsed && (parsed.app === 'cet4-vocab-apk' || parsed.app === 'ciyu') ? parsed : parsed && parsed.data ? parsed.data : null;
    if (window.mygo) { nativeStats = null; nativeSession = null; }
    if (!data || !Array.isArray(data.progress)) throw new Error('备份文件格式不正确');
    if (Number(data.version || 1) > 2) throw new Error('备份文件版本高于当前 App');
    transaction(() => {
      run('DELETE FROM progress', [], false);
      run('DELETE FROM wrong_words', [], false);
      run('DELETE FROM daily_log', [], false);
      run('DELETE FROM analyses', [], false);
      for (const row of data.progress) {
        run(
          `INSERT OR REPLACE INTO progress
             (word_id, seen_count, correct_count, wrong_count, correct_streak, mastered, last_seen, last_result,
              stage, interval_days, due_at, daily_count, daily_day)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            row.word_id,
            row.seen_count || 0,
            row.correct_count || 0,
            row.wrong_count || 0,
            row.correct_streak || 0,
            row.mastered || 0,
            row.last_seen || null,
            row.last_result || '',
            row.stage || 0,
            row.interval_days || 0,
            row.due_at || null,
            row.daily_count || 0,
            row.daily_day || null
          ],
          false
        );
      }
      for (const row of data.wrong || []) {
        run(
          `INSERT OR REPLACE INTO wrong_words
             (word_id, wrong_count, correct_streak, mastered, selected, last_at, reinforced_day)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            row.word_id,
            row.wrong_count || 0,
            row.correct_streak || 0,
            row.mastered || 0,
            row.selected || '',
            row.last_at || null,
            row.reinforced_day || null
          ],
          false
        );
      }
      for (const row of data.analyses || []) {
        run(
          'INSERT OR REPLACE INTO analyses (word_id, json, source, updated_at) VALUES (?, ?, ?, ?)',
          [row.word_id, row.json, row.source || 'api', row.updated_at || Date.now()],
          false
        );
      }
      for (const row of data.daily || []) {
        run('INSERT OR REPLACE INTO daily_log (day, count) VALUES (?, ?)', [row.day, row.count || 0], false);
      }
      cleanupOrphanRows();
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [
        'session', data.session && Array.isArray(data.session.ids) && data.session.ids.length ? JSON.stringify(data.session) : ''
      ], false);
    });
    normalizeScheduling();
    if (data.settings) {
      const merged = { ...getSettings(), ...data.settings, apiKey: getSettings().apiKey };
      saveSettings(merged);
    }
    await persistNow().catch(() => {});
    if (window.mygo && typeof window.mygo.call === 'function') {
      const importedSession = data.session && Array.isArray(data.session.ids) && data.session.ids.length
        ? data.session
        : null;
      nativeSession = importedSession;
      await window.mygo.call('DesktopService.SaveSession', importedSession ? JSON.stringify(importedSession) : '');
    }
  }

  async function resetProgress() {
    if (window.mygo) { nativeStats = null; nativeSession = null; }
    transaction(() => {
      run('DELETE FROM progress', [], false);
      run('DELETE FROM wrong_words', [], false);
      run('DELETE FROM daily_log', [], false);
      run("UPDATE meta SET value = '' WHERE key = 'session'", [], false);
      run("UPDATE meta SET value = '0' WHERE key = 'session_done'", [], false);
    });
    if (window.mygo && typeof window.mygo.call === 'function') {
      await window.mygo.call('DesktopService.SaveSession', '');
    }
    await persistNow().catch(() => {});
  }

  async function clearWrong() {
    if (window.mygo) nativeStats = null;
    run('DELETE FROM wrong_words');
    await persistNow().catch(() => {});
  }

  function searchWords(query, limit = 20) {
    if (!query || !query.trim()) return [];
    const like = `%${query.trim()}%`;
    return all(
      `SELECT id, word, phonetic_uk, phonetic_us, pos, pos_label, meaning, translation, rank
       FROM words WHERE word LIKE ? OR meaning LIKE ? ORDER BY rank LIMIT ?`,
      [like, like, limit]
    );
  }

  function allWrongIds() {
    return all('SELECT word_id FROM wrong_words WHERE mastered = 0 ORDER BY last_at ASC').map((row) => row.word_id);
  }

  window.addEventListener('pagehide', () => {
    persistNow().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistNow().catch(() => {});
  });

  window.CET4 = window.CET4 || {};
  window.CET4.db = {
    init,
    get ready() {
      return ready;
    },
    get words() {
      return words;
    },
    get map() {
      return wordMap;
    },
    getSettings,
    saveSettings,
    getStats,
    getLearningSummary,
    getStreak,
    getSession,
    buildSession,
    resetSession,
    currentWord,
    recordAnswer,
    advanceSession,
    getWrongEntry,
    wrongList,
    setMastered,
    removeWrong,
    setAnalysis,
    getAnalysis,
    exportData,
    importData,
    resetProgress,
    clearWrong,
    searchWords,
    allWrongIds,
    todayKey,
    persistNow,
    query: all,
    queryOne: one
  };
})();