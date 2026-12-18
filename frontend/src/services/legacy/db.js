/* ==========================================================================
   CET-4 APK · SQLite data layer
   - words.db bundled in assets, loaded by sql.js (WASM)
   - whole DB persisted through the platform Storage adapter
   ========================================================================== */
(function () {
  'use strict';

  const SCHEMA_VERSION = 3;
  /* 数据版本：
       5 —— 旧调度（首次答对即 1 天档，mastered 只看 stage）
       6 —— S1 首次答对排 12 小时确认；S2 间隔按 ease 缩放；S3 错过的词不单次升格
     版本变更时会把已有进度按新规则重算一次，历史计数（seen/correct/wrong）不变。 */
  const DATA_VERSION = 6;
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
  let ready = false;

  function all(sql, params = [], handle = db) {
    const stmt = handle.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }

  function one(sql, params = [], handle = db) {
    return all(sql, params, handle)[0] || null;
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

  /* S1–S3 迁移：用与 core 相同的规则重算每条的 stage / interval / due_at。
     目的不是改写历史，而是让旧数据不再继承「首次答对就给 1 天档」的假设。 */
  function rescheduleForRulesV6() {
    const rows = all('SELECT * FROM progress');
    if (!rows.length) return 0;
    const now = Date.now();
    const DAY = DAY_MS;
    transaction(() => {
      for (const row of rows) {
        const seen = Number(row.seen_count) || 0;
        const correct = Number(row.correct_count) || 0;
        const wrong = Number(row.wrong_count) || 0;
        const mastered = Number(row.mastered) === 1;
        const seenBefore = Math.max(0, seen - 1);
        const acc = seenBefore > 0 ? Math.min(1, Math.max(0, (correct - (Number(row.last_result) === 'correct' ? 1 : 0)) / seenBefore)) : 1;
        // S2：ease 与 core/diagnose.go 的 EaseFor 同口径（seen<3 时中性）
        const ease = seenBefore < 3 ? 1 : Math.min(1.5, Math.max(0.6, 0.5 + acc));
        const stage = Math.min(5, Math.max(0, Number(row.stage) || 0));
        let interval = Number(row.interval_days) || 0;
        if (stage > 0) {
          interval = Math.max(1, Math.round(INTERVALS[stage - 1] * ease));
        }
        const lastSeen = Number(row.last_seen) || now;
        // 只重算「还在未来」的排期；已到期的保持到期，让它们按优先级被排进复习
        const dueAt = interval > 0 ? lastSeen + interval * DAY : lastSeen;
        // S3：错 3 次以上的词，若连对不足 4 次则撤销既有的已掌握标记
        const keepMastered = mastered && !(wrong >= 3 && (Number(row.correct_streak) || 0) < 4);
        run(
          'UPDATE progress SET stage = ?, interval_days = ?, due_at = ?, mastered = ? WHERE word_id = ?',
          [stage, interval, dueAt, keepMastered ? 1 : 0, row.word_id],
          false
        );
      }
    }, false);
    return rows.length;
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

    /* 读出来的字节要先确认「是不是一份能用的库」：不是 SQLite 文件、
       或 words 表读不出来，都按损坏处理——先试分块副本，再走内置库。
       成功之后在这里 loadWords，否则沿用上一轮可能残留的缓存表。 */
    const usableDatabase = (bytes) => {
      if (!bytes || !bytes.byteLength) throw new Error('本地数据库为空');
      const candidate = new SQL.Database(new Uint8Array(bytes));
      try {
        if (!one('SELECT COUNT(*) AS n FROM words', [], candidate)) throw new Error('本地数据库里没有词条');
        return candidate;
      } catch (error) {
        try { candidate.close(); } catch (ignore) { /* noop */ }
        throw error;
      }
    };

    if (storage) {
      try {
        const loaded = await storage.load();
        const saved = loaded && loaded.bytes !== undefined ? loaded : { bytes: loaded, fallback: null };
        try {
          db = usableDatabase(saved.bytes);
        } catch (error) {
          if (!saved.fallback) throw error;
          console.warn('[cet4] 主记录不可用，改用分块副本', error);
          db = usableDatabase(saved.fallback);
        }
        if (db) loadWords();
      } catch (error) {
        console.warn('[cet4] local database unreadable, falling back to bundled database', error);
        db = null;
      }
    }

    if (!db && storage && typeof storage.preserveBroken === 'function') {
      /* 回退到内置库之前，把读不出来的快照留一份：用户的学习记录可能还能救回来，
         静默覆盖等于彻底删掉它。冷启动早期读失败多半是暂时的（分片写入未完成），
         所以先稍等重试一次；仍然读不出来才动快照。 */
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const retried = await storage.load();
        const bytes = retried && retried.bytes !== undefined ? retried.bytes : retried;
        db = usableDatabase(bytes);
        loadWords();
        console.info('[cet4] 本地数据库重试读取成功');
      } catch (error) {
        db = null;
      }
      if (!db) {
        await storage.preserveBroken(`cet4-broken-${Date.now()}`).catch((error) => console.warn('[cet4] 备份损坏快照失败', error));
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
      const storedDataVersion = Number(getMeta('data_version')) || 0;
      if (storedDataVersion !== DATA_VERSION) {
        await refreshWordsFromAsset();
        if (storedDataVersion > 0 && storedDataVersion < 6) {
          const moved = rescheduleForRulesV6();
          if (moved) console.info(`[cet4] 已按新调度规则重算 ${moved} 条进度`);
          await persistNow().catch(() => {});
        }
        setMeta('data_version', String(DATA_VERSION));
      }
      loadWords();
    }

    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }
    ready = true;
    return { count: words.length };
  }

  /* 搜搜模板覆盖：{ kindId: [行, …] }。空数组等同于未覆盖。 */
  function parsePromptOverrides(raw) {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const out = {};
      for (const [key, lines] of Object.entries(parsed)) {
        if (Array.isArray(lines) && lines.some((line) => typeof line === 'string' && line.trim())) {
          out[key] = lines.filter((line) => typeof line === 'string' && line.trim());
        }
      }
      return out;
    } catch (error) {
      return {};
    }
  }

  function serializePromptOverrides(value) {
    const clean = parsePromptOverrides(JSON.stringify(value || {}));
    return Object.keys(clean).length ? JSON.stringify(clean) : '';
  }

  const VALID_REASONING_EFFORTS = ['off', 'low', 'medium', 'high'];

  function normalizeReasoningEffort(value) {
    return VALID_REASONING_EFFORTS.includes(value) ? value : 'off';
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
      reasoningEffort: normalizeReasoningEffort(raw.reasoningEffort),
      jsonMode: raw.jsonMode !== '0',
      prompt: raw.prompt || '',
      promptOverrides: parsePromptOverrides(raw.promptOverrides),
      webdavUrl: raw.webdavUrl || '',
      webdavUser: raw.webdavUser || '',
      webdavPass: raw.webdavPass || '',
      webdavFile: raw.webdavFile || 'ciyu-sync.json',
      webdavLastSync: Number(raw.webdavLastSync) || 0,
      webdavAutoSync: raw.webdavAutoSync !== '0',
      webdavSyncRev: Number(raw.webdavSyncRev) || 0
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
        reasoningEffort: normalizeReasoningEffort(values.reasoningEffort),
        jsonMode: values.jsonMode ? '1' : '0',
        prompt: values.prompt || '',
        promptOverrides: serializePromptOverrides(values.promptOverrides),
        webdavUrl: values.webdavUrl || '',
        webdavUser: values.webdavUser || '',
        webdavPass: values.webdavPass || '',
        webdavFile: values.webdavFile || 'ciyu-sync.json',
        webdavLastSync: String(Number(values.webdavLastSync) || 0),
        webdavAutoSync: values.webdavAutoSync ? '1' : '0',
        webdavSyncRev: String(Number(values.webdavSyncRev) || 0)
      };
      for (const [key, value] of Object.entries(pairs)) {
        run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, String(value)], false);
      }
    });
    persistNow().catch(() => {});
    return getSettings();
  }

  function getDeletedWrong() {
    try {
      const parsed = JSON.parse(getMeta('deleted_wrong') || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function setDeletedWrong(map) {
    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const pruned = {};
    for (const [k, ts] of Object.entries(map || {})) {
      const n = Number(ts) || 0;
      if (n >= cutoff) pruned[k] = n;
    }
    setMeta('deleted_wrong', JSON.stringify(pruned));
  }

  function getDeviceId() {
    let id = getMeta('device_id');
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      setMeta('device_id', id);
    }
    return id;
  }

  function getSessionUpdatedAt() {
    return Number(getMeta('session_updated_at')) || 0;
  }

  function touchSessionUpdatedAt(ts = Date.now()) {
    setMeta('session_updated_at', String(Number(ts) || Date.now()));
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

  /* core 跑在 wasm 里，拿不到设备时区（time.Local 恒为 UTC）。
     凡是要 core 推导「今天」的地方，都把当前偏移一并带过去。 */
  function utcOffsetSeconds(date = new Date()) {
    return -date.getTimezoneOffset() * 60;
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

  /* 本轮逐词作答结果：{ wordId: 'correct' | 'wrong' }。
     口径与 repairSessionStats 一致——只看本轮开始之后的记录，
     因此「这个词以前错过」不会影响本轮标记。 */
  function sessionResults(session) {
    const out = {};
    if (!session || !Array.isArray(session.ids) || !session.ids.length) return out;
    const startedAt = Number(session.startedAt) || 0;
    if (!startedAt) return out;
    const placeholders = session.ids.map(() => '?').join(',');
    const rows = all(
      `SELECT word_id, last_result FROM progress WHERE word_id IN (${placeholders}) AND last_seen >= ?`,
      [...session.ids, startedAt]
    );
    for (const row of rows) {
      if (row.last_result === 'correct' || row.last_result === 'wrong') out[row.word_id] = row.last_result;
    }
    return out;
  }

  function saveSession(session) {
    transaction(() => {
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session', JSON.stringify(session)], false);
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session_index', String(session.index)], false);
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session_done', session.done ? '1' : '0'], false);
    });
  }

  async function schedulerSnapshot() {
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

  /* 每轮取词前先问诊断要配额（S4/S5）。诊断失败不影响取词，回退到 40% 规则。 */
  async function planQuotas(snapshot, goal) {
    if (!window.CET4 || !window.CET4.diagnosis || !window.CET4.diagnosis.hasCore()) return {};
    try {
      const words = snapshot.words || [];
      const report = await window.CET4.diagnosis.run({
        words,
        progress: snapshot.progress || [],
        wrong: snapshot.wrong || [],
        goal,
        now: Date.now()
      });
      const plan = report && report.plan;
      if (!plan) return {};
      return { reviewQuota: Number(plan.dailyReview) || 0, newQuota: Number(plan.dailyNew) || 0 };
    } catch (error) {
      console.warn('[cet4] 诊断配额不可用，回退默认比例', error);
      return {};
    }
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
        /* goal 可能省略：与 core 一致，缺省按每日目标 20 计算 */
        const roundGoal = Number(goal) > 0 ? Number(goal) : Number(getSettings().dailyGoal) || 20;
        const quotas = await planQuotas(snapshot, roundGoal);
        const plan = await window.CiyuCoreClient.selectSession({
          ...snapshot,
          goal: roundGoal,
          now: Date.now(),
          today: todayKey(),
          utcOffset: utcOffsetSeconds(),
          seed: Date.now(),
          ...quotas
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
        throw new Error(`core 选词失败：${error && error.message ? error.message : error}`);
      }
    }

    throw new Error('core 未加载：选词必须由 wasm 完成');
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
          today,
          utcOffset: utcOffsetSeconds()
        });
      } catch (error) {
        throw new Error(`core 判题失败：${error && error.message ? error.message : error}`);
      }
    }
    if (!coreResult || !coreResult.progress) {
      throw new Error('core 未返回调度结果：答题必须由 wasm 完成');
    }

    /* 调度结果完全来自 core，这里只负责落库与会话计数。 */
    const scheduled = coreResult.progress;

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
          scheduled.seenCount,
          scheduled.correctCount,
          scheduled.wrongCount,
          scheduled.correctStreak,
          scheduled.mastered ? 1 : 0,
          now,
          isCorrect ? 'correct' : 'wrong',
          scheduled.stage,
          scheduled.intervalDays,
          scheduled.dueAt,
          scheduled.dailyCount,
          today
        ],
        false
      );

      if (!isCorrect) {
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
          [id, coreResult.wrong ? coreResult.wrong.wrongCount : 1, selected || '', now],
          false
        );
      } else if (wrongExisting && coreResult.wrong) {
        run(
          `UPDATE wrong_words
           SET correct_streak = ?, mastered = ?, reinforced_day = ?
           WHERE word_id = ?`,
          [
            coreResult.wrong.correctStreak,
            coreResult.wrong.mastered ? 1 : 0,
            coreResult.wrong.reinforcedDay || null,
            id
          ],
          false
        );
      }

      run(
        `INSERT INTO daily_log (day, count) VALUES (?, 1)
         ON CONFLICT(day) DO UPDATE SET count = count + 1`,
        [today],
        false
      );

      const session = getSession();
      if (session && !session.done) {
        session.answered = (Number(session.answered) || 0) + 1;
        if (isCorrect) session.correct = (Number(session.correct) || 0) + 1;
        else session.wrong = (Number(session.wrong) || 0) + 1;
        run(
          'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
          ['session', JSON.stringify(session)],
          false
        );
        run(
          'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
          ['session_updated_at', String(now)],
          false
        );
      }
    });
    persistNow().catch(() => {});
    return { mastered: scheduled.mastered ? 1 : 0, correctStreak: scheduled.correctStreak };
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
    touchSessionUpdatedAt();
    persistNow().catch(() => {});
    return session;
  }

  async function resetSession() {
    const settings = getSettings();
    const next = await buildSession(settings.dailyGoal);
    touchSessionUpdatedAt();
    return next;
  }

  function getStats() {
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
    if (window.CiyuCoreClient) {
      try {
        const progressRows = all(
          'SELECT word_id, seen_count, correct_count, wrong_count, correct_streak, mastered FROM progress'
        );
        const wrongRows = all(
          'SELECT word_id, wrong_count, correct_streak, mastered FROM wrong_words'
        );
        const dailyRows = all('SELECT day, count FROM daily_log ORDER BY day DESC LIMIT 60');
        const session = getSession();
        const result = await window.CiyuCoreClient.summary({
          total: stats.total,
          round: session
            ? {
                total: session.ids ? session.ids.length : 0,
                answered: Number(session.answered) || 0,
                correct: Number(session.correct) || 0,
                wrong: Number(session.wrong) || 0
              }
            : null,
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
        throw new Error(`core 汇总失败：${error && error.message ? error.message : error}`);
      }
    }

    throw new Error('core 未加载：学习汇总必须由 wasm 完成');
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

  function wrongList(filter = 'all', limit = 30, offset = 0, search = '', pos = 'all', errors = 'all') {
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
        analysis: parseJson(row.analysis_json),
        analysisSource: row.analysis_source || null
      })),
      total: Number(total ? total.n : 0)
    };
  }

  async function setMastered(id, mastered) {
    const now = Date.now();
    const stage = mastered ? 5 : 0;
    const interval = mastered ? INTERVALS[INTERVALS.length - 1] : 0;
    const dueAt = mastered ? now + interval * DAY_MS : now;
    transaction(() => {
      run(
        'UPDATE wrong_words SET mastered = ?, correct_streak = ?, reinforced_day = ?, last_at = ? WHERE word_id = ?',
        [mastered ? 1 : 0, mastered ? 5 : 0, null, now, id],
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

  /* 确认框明确写了「错词记录和已生成的解析都会被移除」，这里就要真的删解析；
     之前只删了 wrong_words，解析一直留在库里，和提示不一致。 */
  async function removeWrong(id) {
    const deleted = getDeletedWrong();
    deleted[id] = Date.now();
    transaction(() => {
      run('DELETE FROM wrong_words WHERE word_id = ?', [id], false);
      run('DELETE FROM analyses WHERE word_id = ?', [id], false);
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['deleted_wrong', JSON.stringify(deleted)], false);
    });
    await persistNow().catch(() => {});
  }

  async function setAnalysis(id, analysis, source) {
    transaction(() => {
      run(
        'INSERT OR REPLACE INTO analyses (word_id, json, source, updated_at) VALUES (?, ?, ?, ?)',
        [id, JSON.stringify(analysis), source || 'api', Date.now()],
        false
      );
    });
    await persistNow().catch(() => {});
  }

  /* 一条坏记录不能让整页错词本打不开：解析失败当成「没有解析」处理 */
  function parseJson(text) {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      return null;
    }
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
    delete settings.webdavUrl;
    delete settings.webdavUser;
    delete settings.webdavPass;
    delete settings.webdavFile;
    delete settings.webdavLastSync;
    delete settings.webdavAutoSync;
    delete settings.webdavSyncRev;
    return JSON.stringify(
      {
        app: 'cet4-vocab-apk',
        version: 2,
        dataVersion: 6,
        contentWords: Number((one('SELECT COUNT(*) AS n FROM words') || {}).n || 0),
        exportedAt: new Date().toISOString(),
        syncMeta: {
          rev: Number(getSettings().webdavSyncRev) || 0,
          deviceId: getDeviceId(),
          sessionUpdatedAt: getSessionUpdatedAt(),
          deletedWrong: getDeletedWrong()
        },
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
    if (!data || !Array.isArray(data.progress)) throw new Error('备份文件格式不正确');
    if (Number(data.version || 1) > 2) throw new Error('备份文件版本高于当前 App');
    /* 逐条先校验再写：备份来自别的版本或被手工改过时，任何一条坏行都不该
       把整库换掉（现在是在事务里先 DELETE 再插入，坏行会让用户进度全没了）。
       注意不同表的主键字段不同：daily_log 用 day，没有 word_id，
       所以校验哪个字段必须由调用方指定。 */
    const rowsOf = (list, name, key = 'word_id') => {
      if (list == null) return [];
      if (!Array.isArray(list)) throw new Error(`备份文件里的 ${name} 不是数组`);
      return list.filter((row) => {
        if (!row || typeof row !== 'object' || !row[key]) {
          console.warn(`[cet4] 备份文件里有一条无效的 ${name} 记录，已跳过`, row);
          return false;
        }
        return true;
      });
    };
    const progressRows = rowsOf(data.progress, 'progress');
    const wrongRows = rowsOf(data.wrong, 'wrong');
    const analysisRows = rowsOf(data.analyses, 'analyses');
    /* 「今日已学 / 连续天数 / 近 7 天」全都来自这张表：整表被过滤掉，
       导入后首页会显示 0 天、今日 0 个，像是进度丢了。 */
    const dailyRows = rowsOf(data.daily, 'daily', 'day');
    transaction(() => {
      run('DELETE FROM progress', [], false);
      run('DELETE FROM wrong_words', [], false);
      run('DELETE FROM daily_log', [], false);
      run('DELETE FROM analyses', [], false);
      for (const row of progressRows) {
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
      for (const row of wrongRows) {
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
      for (const row of analysisRows) {
        run(
          'INSERT OR REPLACE INTO analyses (word_id, json, source, updated_at) VALUES (?, ?, ?, ?)',
          [row.word_id, row.json, row.source || 'api', row.updated_at || Date.now()],
          false
        );
      }
      for (const row of dailyRows) {
        run('INSERT OR REPLACE INTO daily_log (day, count) VALUES (?, ?)', [row.day, row.count || 0], false);
      }
      cleanupOrphanRows();
      run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [
        'session', data.session && Array.isArray(data.session.ids) && data.session.ids.length ? JSON.stringify(data.session) : ''
      ], false);
      if (data.syncMeta && typeof data.syncMeta === 'object') {
        if (data.syncMeta.sessionUpdatedAt) {
          run(
            'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
            ['session_updated_at', String(Number(data.syncMeta.sessionUpdatedAt) || 0)],
            false
          );
        }
        if (data.syncMeta.deletedWrong && typeof data.syncMeta.deletedWrong === 'object') {
          run(
            'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)',
            ['deleted_wrong', JSON.stringify(data.syncMeta.deletedWrong)],
            false
          );
        }
      }
    });
    normalizeScheduling();
    if (data.settings) {
      const local = getSettings();
      const merged = {
        ...local,
        ...data.settings,
        apiKey: local.apiKey,
        webdavUrl: local.webdavUrl,
        webdavUser: local.webdavUser,
        webdavPass: local.webdavPass,
        webdavFile: local.webdavFile,
        webdavLastSync: local.webdavLastSync,
        webdavAutoSync: local.webdavAutoSync,
        webdavSyncRev: local.webdavSyncRev
      };
      saveSettings(merged);
    }
    await persistNow().catch(() => {});
  }

  async function resetProgress() {
    transaction(() => {
      run('DELETE FROM progress', [], false);
      run('DELETE FROM wrong_words', [], false);
      run('DELETE FROM daily_log', [], false);
      run("UPDATE meta SET value = '' WHERE key = 'session'", [], false);
      run("UPDATE meta SET value = '0' WHERE key = 'session_done'", [], false);
    });
    await persistNow().catch(() => {});
  }

  async function clearWrong() {
    run('DELETE FROM wrong_words');
    await persistNow().catch(() => {});
  }

  function searchWords(query, limit = 20) {
    if (!query || !query.trim()) return [];
    const q = query.trim();
    const lower = q.toLowerCase();
    const like = `%${q}%`;
    const prefix = `${lower}%`;
    return all(
      `SELECT id, word, phonetic_uk, phonetic_us, pos, pos_label, meaning, translation, rank
       FROM words
       WHERE word LIKE ? OR meaning LIKE ?
       ORDER BY
         CASE
           WHEN LOWER(word) = ? THEN 0
           WHEN LOWER(word) LIKE ? THEN 1
           WHEN word LIKE ? THEN 2
           ELSE 3
         END,
         rank
       LIMIT ?`,
      [like, like, lower, prefix, like, limit]
    );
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
    getSession,
    sessionResults,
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
    todayKey,
    query: all,
    queryOne: one
  };
})();