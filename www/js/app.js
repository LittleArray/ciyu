/* ==========================================================================
   CET-4 APK · app controller
   ========================================================================== */
(function () {
  'use strict';

  const db = CET4.db;
  const llm = CET4.llm;
  const prompts = CET4.prompts;
  const diagnosis = CET4.diagnosis;
  const view = document.getElementById('view');
  const bottomNav = document.getElementById('bottom-nav');
  const railNav = document.getElementById('rail-nav');
  const snackbar = document.getElementById('snackbar');
  const snackbarText = document.getElementById('snackbar-text');
  const streakChip = document.getElementById('streak-chip');
  const streakLabel = document.getElementById('streak-label');
  const themeBtn = document.getElementById('theme-btn');
  const topbar = document.getElementById('topbar');
  const dialogRoot = document.getElementById('dialog-root');
  const themeMeta = document.querySelector('meta[name="theme-color"]');

  const ROUTES = ['words', 'wrong', 'search', 'settings', 'diagnosis'];
  const PAGE_LIMIT = 30;
  const PART_LABELS = { prefix: '前缀', root: '词根', suffix: '后缀', word: '单词' };

  let route = 'words';
  let READY = false;
  let WORDS = [];
  let SETTINGS = null;
  let STATS = null;
  let SESSION = null;
  let WEEK = null;
  /* core 的 Summarize 结果。小结页、首页进度卡片都只读它，不再自行推算。 */
  let SUMMARY = null;
  let wordAnim = false;

  const ui = {
    wordId: null,
    stage: 'gate',
    /* 选项按哪种题型生成（en2zh / zh2en），进入选项阶段时写定 */
    choiceReverse: false,
    options: [],
    locked: false,
    selectedIndex: -1,
    outcome: null,
    scrollReveal: false,
    celebrate: false,
    shake: false,
    spokenFor: null,
    wrongFilter: 'all',
    wrongPos: 'all',
    wrongErrors: 'all',
    filtersOpen: false,
    scrollFilters: false,
    wrongSearch: '',
    wrongLimit: PAGE_LIMIT,
    expanded: new Set(),
    generating: new Set(),
    errors: new Map(),
    wrongTouched: false,
    searchTimer: null,
    aiTesting: false,
    chatMessages: [],
    chatInput: '',
    chatSheetOpen: false,
    chatLoading: false,
    chatError: '',
    tplKind: 'semantics',
    tplPreview: false,
    /* 分享面板弹出期间为 true：防止重复触发 chooser */
    sharingBusy: false
  };

  /* --------------------------------------------------------------- helpers -- */
  const esc = (value) =>
    String(value == null ? '' : value).replace(/[&<>"']/g, (char) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });

  const icon = (id, cls) => `<svg class="icon ${cls || ''}" aria-hidden="true"><use href="#${id}"></use></svg>`;

  const MEANING_OVERRIDES = {
    bible: '圣经', fiber: '纤维；光纤', after: '在…之后；在…后面；模仿', theatre: '剧院；戏剧',
    might: '可能；也许；力量', apologise: '道歉', civilisation: '文明', plow: '犁；耕地',
    euro: '欧元', waggon: '货车；车厢', sympathise: '同情；赞同', authorise: '授权；批准',
    memorise: '记住；记忆', realisation: '实现；认识', vitae: '简历；生平', summarise: '总结；概括',
    characterise: '描述…的特征；以…为特征', asl: '美国手语', cigaret: '香烟', utilise: '利用',
    computerise: '计算机化', centralise: '集中；中央集权化', industrialise: '工业化',
    intellectualise: '使知性化；理性化', modernise: '现代化', organisation: '组织；机构；团体',
    transportation: '运输；运送', perception: '理解；感知；感觉', a: '一个；任一', an: '一个；任一',
    the: '这；那；该'
  };

  const POS_OVERRIDES = {
    scattered: 'adjective', stationary: 'adjective', theoretical: 'adjective',
    download: 'verb', internet: 'noun', cosmos: 'noun', excited: 'adjective',
    dna: 'noun', unlucky: 'adjective', dvd: 'noun', website: 'noun', laptop: 'noun',
    relatively: 'adverb', commentator: 'noun', aids: 'noun', hacker: 'noun',
    upload: 'verb', firewall: 'noun', waggon: 'noun', mvp: 'noun', browser: 'noun',
    vitae: 'noun', vcd: 'noun', asl: 'noun', aberdeenshire: 'noun'
  };

  const POS_LABELS = {
    noun: '名词', verb: '动词', adjective: '形容词', adverb: '副词',
    preposition: '介词', pronoun: '代词', conjunction: '连词', numeral: '数词',
    article: '冠词', interjection: '叹词', auxiliary: '助动词',
    abbreviation: '缩写', phrase: '短语', other: '其他'
  };

  function localizedPos(word, pos, label) {
    const fixed = POS_OVERRIDES[String(word || '').toLowerCase()];
    if (fixed) return { pos: fixed, label: POS_LABELS[fixed] || label };
    return { pos, label };
  }

  function localizedMeaning(word, value) {
    return MEANING_OVERRIDES[String(word || '').toLowerCase()] || cleanDisplayText(value);
  }

  function cleanDisplayText(value) {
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

  function shuffle(list) {
    const array = list.slice();
    for (let i = array.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  function relativeTime(ts) {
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

  function vibrate(pattern) {
    if (!SETTINGS || !SETTINGS.haptics) return;
    if (navigator.vibrate) navigator.vibrate(pattern || 18);
  }

  let toastTimer = null;
  function hideToast() {
    snackbar.classList.remove('is-open');
    clearTimeout(toastTimer);
  }

  function toast(message, type) {
    snackbar.classList.remove('is-open', 'is-error');
    snackbarText.textContent = message;
    const use = snackbar.querySelector('use');
    if (type === 'error') {
      snackbar.classList.add('is-error');
      use.setAttribute('href', '#i-alert');
    } else {
      use.setAttribute('href', '#i-info');
    }
    void snackbar.offsetWidth;
    snackbar.classList.add('is-open');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => snackbar.classList.remove('is-open'), 3200);
  }

  /* 朗读。Android WebView 上如果没有安装英文语音数据，speak() 会安静地什么都不做，
     所以要提示用户去系统设置装语音，而不是让按钮看起来「没反应」。 */
  function speak(text) {
    if (!('speechSynthesis' in window)) {
      toast('当前浏览器不支持语音朗读', 'error');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = 0.9;
      utter.pitch = 1;
      utter.onerror = () => toast('系统缺少英语语音包，可在系统设置里安装', 'error');
      window.speechSynthesis.speak(utter);
      /* voices 为空是设备没装 TTS 语音：此时 speak() 不会报错也不会发声 */
      const voices = window.speechSynthesis.getVoices();
      if (voices.length === 0) setTimeout(() => {
        if (!window.speechSynthesis.speaking) toast('系统缺少英语语音包，可在系统设置里安装', 'error');
      }, 1200);
    } catch (error) {
      toast('朗读失败，请检查系统语音服务', 'error');
    }
  }

  function resolveTheme(pref) {
    if (pref === 'system') {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return pref === 'dark' ? 'dark' : 'light';
  }

  /* 安全区只走一条路：原生量好系统栏/刘海后通过 __setSafeArea 发布成 CSS 变量，
     CSS 只读这些变量。不要同时引用 env(safe-area-inset-*)：
     本机 WebView 实测 env() 恒为 0（decorView 消费 insets 后更确定是 0），
     两头都写会出现「一边算、一边不算」的错位。浏览器里没有原生注入时，
     变量保持 0，正好等于「没有刘海」的期望。 */
  /* 原生量的是「系统栏 + 刘海」的并集：真机上状态栏与刘海重叠时，这个值可能
     比 CSS env(safe-area-inset-top) 小（实测原生 48，WebView 里 env 也是 48，
     但在部分机型上原生只报了状态栏那一截，刘海被漏掉）。这里逐边取较大值兜底：
     两个来源任一有值都不会让内容压到状态栏/刘海下面。 */
  function readEnvSafeArea() {
    try {
      const probe = document.createElement('div');
      probe.style.cssText =
        'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
        'padding-top:env(safe-area-inset-top, 0px);padding-bottom:env(safe-area-inset-bottom, 0px);' +
        'padding-left:env(safe-area-inset-left, 0px);padding-right:env(safe-area-inset-right, 0px);';
      document.body.appendChild(probe);
      const cs = getComputedStyle(probe);
      const value = {
        top: parseFloat(cs.paddingTop) || 0,
        bottom: parseFloat(cs.paddingBottom) || 0,
        left: parseFloat(cs.paddingLeft) || 0,
        right: parseFloat(cs.paddingRight) || 0
      };
      probe.remove();
      return value;
    } catch (error) {
      return { top: 0, bottom: 0, left: 0, right: 0 };
    }
  }

  function applySafeArea(top, bottom, left, right) {
    const root = document.documentElement;
    const env = readEnvSafeArea();
    const pick = (a, b) => Math.max(0, Math.round(Math.max(Number(a) || 0, Number(b) || 0)));
    root.style.setProperty('--safe-top', `${pick(top, env.top)}px`);
    root.style.setProperty('--safe-bottom', `${pick(bottom, env.bottom)}px`);
    root.style.setProperty('--safe-left', `${pick(left, env.left)}px`);
    root.style.setProperty('--safe-right', `${pick(right, env.right)}px`);
  }

  /* MainActivity.flushInsets 按 Android Insets 顺序传参：(left, top, right, bottom) */
  window.__setSafeArea = function (left, top, right, bottom) {
    applySafeArea(top, bottom, left, right);
  };

  function readNativeSafeArea() {
    try {
      if (window.AndroidTheme && typeof window.AndroidTheme.getSafeArea === 'function') {
        const raw = window.AndroidTheme.getSafeArea();
        const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (value && typeof value === 'object') {
          applySafeArea(value.top, value.bottom, value.left, value.right);
        }
        if (typeof window.AndroidTheme.getImeHeight === 'function') {
          window.__setImeHeight(Number(window.AndroidTheme.getImeHeight()) || 0);
        }
      }
    } catch (error) {
      /* web preview */
    }
  }

  function applyTheme() {
    const pref = SETTINGS ? SETTINGS.theme : 'system';
    const resolved = resolveTheme(pref);
    document.documentElement.dataset.theme = resolved;
    if (themeMeta) themeMeta.setAttribute('content', resolved === 'dark' ? '#101512' : '#f7fbf6');
    try {
      if (window.AndroidTheme && window.AndroidTheme.setDark) window.AndroidTheme.setDark(resolved === 'dark');
    } catch (error) {
      /* web preview */
    }
    try {
      localStorage.setItem('cet4.theme', pref);
    } catch (error) {
      /* noop */
    }
    updateThemeButton(resolved);
  }

  function updateThemeButton(resolved) {
    if (!themeBtn) return;
    const use = themeBtn.querySelector('use');
    const isDark = (resolved || document.documentElement.dataset.theme) === 'dark';
    use.setAttribute('href', isDark ? '#i-sun' : '#i-moon');
    themeBtn.setAttribute('aria-label', isDark ? '切换到浅色模式' : '切换到深色模式');
  }

  function syncThemeControls() {
    const pref = SETTINGS ? SETTINGS.theme : 'system';
    document.querySelectorAll('[data-theme-value]').forEach((btn) => {
      btn.setAttribute('aria-checked', String(btn.dataset.themeValue === pref));
    });
  }

  function refreshStats() {
    STATS = db.getStats();
    return STATS;
  }

  /* 近 7 天与今日学习量：一次异步拉取，学习后置空重算 */
  function ensureWeek() {
    if (WEEK) return;
    db.getLearningSummary()
      .then((summary) => {
        SUMMARY = summary;
        WEEK = summary.week || [];
        /* 只在卡片该出现时补数据；已经进入答题态就不再插回 */
        if (route !== 'words' || ui.locked || SESSION.index !== 0) return;
        const slot = document.getElementById('day-progress-slot');
        if (slot) slot.innerHTML = dayProgressHTML();
      })
      .catch(() => {
        WEEK = [];
      });
  }

  function invalidateWeek() {
    WEEK = null;
    SUMMARY = null;
  }

  /* 顶栏的品牌名在子页面上是重复信息：页头已经写着「学习诊断 / 设置 / 搜搜」，
     顶栏再显示一次「词屿」只是噪音。首页保留品牌名，其余页面把它收起来，
     给功能腾出一行高度（用户取向：标题小、重心在内容）。 */
  const brandlessRoutes = new Set(['wrong', 'search', 'settings', 'diagnosis']);

  function updateShell() {
    if (!READY) return;
    document.documentElement.classList.toggle('is-subpage', brandlessRoutes.has(route));
    const stats = STATS || refreshStats();
    if (streakLabel) streakLabel.textContent = `${stats.streak} 天`;
    if (streakChip) streakChip.classList.toggle('is-hot', stats.streak > 0);
    renderNav(stats);
    updateThemeButton();
    if (topbar) topbar.classList.toggle('is-scrolled', window.scrollY > 6);
    syncChromeHeight();
  }

  function renderNav(stats) {
    const items = [
      { id: 'words', icon: 'i-book', label: '单词' },
      { id: 'wrong', icon: 'i-bookmark', label: '错词', badge: stats.wrongReview },
      { id: 'search', icon: 'i-search', label: '搜搜' },
      { id: 'settings', icon: 'i-settings', label: '设置' }
    ];
    const build = () =>
      items
        .map(
          (item) => `
          <a class="nav-item" href="#/${item.id}" ${route === item.id ? 'aria-current="page"' : ''}>
            <span class="nav-indicator">
              ${icon(item.icon)}
              ${item.badge > 0 ? `<span class="nav-badge">${item.badge > 99 ? '99+' : item.badge}</span>` : ''}
            </span>
            <span>${item.label}</span>
          </a>`
        )
        .join('');
    bottomNav.innerHTML = build();
    railNav.innerHTML = build();
  }

  /* --------------------------------------------------------------- options -- */
  /* 释义比对时先去掉「的 / 了 / 地 / 得」这类虚字，再看字面对不对得上 */
  const MEANING_STOP_CHARS = /[的了地得]/g;

  function meaningCore(text) {
    return String(text || '').replace(MEANING_STOP_CHARS, '');
  }

  /* 释义的「词根 + 二元组」集合：用来判断两个选项是否近义。
     只用二元组的话「充分的」与「充分的」这类差一个虚字就漏判。 */
  function meaningGrams(text) {
    const set = new Set();
    for (const clause of String(text || '').split('；')) {
      const core = meaningCore(clause);
      if (!core) continue;
      set.add(core);
      for (let i = 0; i < core.length - 1; i += 1) set.add(core.slice(i, i + 2));
    }
    return set;
  }

  function gramOverlap(a, b) {
    if (!a.size || !b.size) return 0;
    let shared = 0;
    for (const gram of a) if (b.has(gram)) shared += 1;
    return shared / (a.size + b.size - shared);
  }

  /* 干扰项不能和正确答案说得一样：
     - 共用完整义项（「丰富的；充足的」vs「充足的；丰富的」）等于两个正确选项；
     - 高度近义（「充分的」vs「充足的」）等于考同义词，不是考这个单词。 */
  function tooCloseMeaning(target, candidate) {
    const a = meaningGrams(target);
    const b = meaningGrams(candidate);
    if (!a.size || !b.size) return false;
    if (gramOverlap(a, b) >= 0.5) return true;
    const coreA = new Set(String(target).split('；').map(meaningCore));
    return [...coreA].some((part) => part && b.has(part));
  }

  function buildOptions(word) {
    const cleanMeaning = (w) =>
      w.meaning && /[\u3400-\u9fff]/.test(w.meaning) && !/[A-Za-z]/.test(w.meaning);
    const eligible = (w) =>
      w.id !== word.id && cleanMeaning(w) && w.meaning !== word.meaning && !tooCloseMeaning(word.meaning, w.meaning);
    const samePos = WORDS.filter((w) => w.pos === word.pos && eligible(w));
    const other = WORDS.filter(eligible);
    const unique = (list) => {
      const used = new Set([word.meaning]);
      const picks = [];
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
      /* 同词性不够时放宽到其它词性，但同样要过近义检查 */
      const extra = unique(other).filter(
        (item) => !picks.some((pick) => pick.meaning === item.meaning)
      );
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

  function currentDirection() {
    return SESSION && SESSION.index % 2 === 1 ? 'zh2en' : 'en2zh';
  }

  function buildWordOptions(word) {
    const lower = word.word.toLowerCase();
    const eligible = (w) => w.id !== word.id && w.word.toLowerCase() !== lower;
    const samePos = WORDS.filter((w) => w.pos === word.pos && eligible(w));
    const other = WORDS.filter(eligible);
    const unique = (list) => {
      const used = new Set([lower]);
      const picks = [];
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

  function wordHeadHTML(word) {
    return `
        <div class="word-head">
          <h2 class="word ${wordClass(word.word)}" lang="en">${esc(word.word)}</h2>
          <div class="phonetic-row">
            <div class="phonetic-pair">
              ${word.phonetic_us ? `<span class="phonetic" lang="en">${esc(word.phonetic_us)}</span>` : ''}
              ${word.phonetic_uk && word.phonetic_uk !== word.phonetic_us ? `<span class="phonetic" lang="en">${esc(word.phonetic_uk)}</span>` : ''}
            </div>
            <button class="mini-sound" type="button" data-action="speak" aria-label="朗读 ${esc(word.word)}">
              ${icon('i-volume')}
            </button>
          </div>
        </div>`;
  }

  function meaningHeadHTML(word) {
    return `
        <div class="word-head meaning-head">
          <span class="prompt-label">中文释义</span>
          <h2 class="prompt-meaning">${esc(word.meaning)}</h2>
          <p class="prompt-sub">根据中文回忆对应的英文单词</p>
        </div>`;
  }

  function resetWordUI(wordId) {
    ui.wordId = wordId;
    ui.stage = 'gate';
    ui.options = [];
    ui.locked = false;
    ui.selectedIndex = -1;
    ui.outcome = null;
    ui.celebrate = false;
    ui.shake = false;
  }

  /* ------------------------------------------------------------ page header -- */
  function progressRingHTML(done, total) {
    const pct = total ? Math.min(1, done / total) : 0;
    const circumference = 2 * Math.PI * 27;
    const offset = circumference * (1 - pct);
    return `
      <div class="progress-ring" role="img" aria-label="本轮进度 ${Math.round(pct * 100)}%">
        <svg class="progress-ring-svg" viewBox="0 0 64 64" aria-hidden="true">
          <circle class="ring-track" cx="32" cy="32" r="27"></circle>
          <circle class="ring-fill" cx="32" cy="32" r="27" style="stroke-dashoffset:${offset.toFixed(2)}"></circle>
        </svg>
        <span>${done}<small> / ${total}</small></span>
      </div>`;
  }

  /* ------------------------------------------------------------- word page -- */
  /* 开发期探针：只在非生产构建里挂出内部函数，供浏览器端回归脚本驱动
     （构造指定轮次、核对选项干扰项、测量渲染结果）。
     Android 上 Capacitor 注入的协议是 https://localhost（与 server.androidScheme 一致）。 */
  if (location.hostname !== 'localhost' || location.protocol === 'http:') {
    window.__cet4Internals = {
      buildOptions,
      buildWordOptions,
      renderWords,
      /* 直接把当前轮次改到指定词，避免脚本只能靠点击走到第 N 个词 */
      jumpTo(wordId, index) {
        const session = db.getSession();
        if (!session) return false;
        session.ids = [wordId];
        session.index = index === undefined ? 0 : index;
        session.done = false;
        db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session', JSON.stringify(session)]);
        db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', ['session_index', String(session.index)]);
        renderWords();
        return true;
      }
    };
  }

  function renderWords() {
    refreshStats();
    SETTINGS = db.getSettings();
    SESSION = db.getSession();
    if (!SESSION) {
      db.buildSession(SETTINGS.dailyGoal).then((session) => {
        SESSION = session;
        renderWords();
      });
      view.innerHTML = `
        <div class="boot-screen">
          <div class="boot-mark">屿</div>
          <h2>正在准备本轮</h2>
          <p>Go core 正在挑选单词</p>
          <div class="boot-bar"><span></span></div>
        </div>`;
      updateShell();
      return;
    }

    if (SESSION.done || SESSION.index >= SESSION.ids.length) {
      /* 小结数字来自 core，异步取；先占位，拿到后原地重绘 */
      if (!SUMMARY) {
        ensureWeek();
        view.innerHTML = `
          <div class="boot-screen">
            <div class="boot-mark">屿</div>
            <h2>正在汇总本轮</h2>
            <div class="boot-bar"><span></span></div>
          </div>`;
        updateShell();
        const waitForSummary = setInterval(() => {
          if (!SUMMARY) return;
          clearInterval(waitForSummary);
          if (route === 'words' && SESSION && (SESSION.done || SESSION.index >= SESSION.ids.length)) {
            renderWords();
            animatePage();
          }
        }, 60);
        return;
      }
      view.innerHTML = summaryHTML();
      updateShell();
      return;
    }

    const word = db.currentWord(SESSION);
    if (!word) {
      view.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">${icon('i-database')}</div>
          <h3>词库为空</h3>
          <p>请重新构建数据库后再试。</p>
        </div>`;
      updateShell();
      return;
    }

    if (ui.wordId !== word.id) {
      resetWordUI(word.id);
      wordAnim = true;
    }

    const direction = currentDirection();
    const reverse = direction === 'zh2en';
    const headHTML = direction === 'en2zh' ? wordHeadHTML(word) : meaningHeadHTML(word);
    const total = SESSION.ids.length;
    const done = Math.min(total, Number(SESSION.index) || 0);
    /* while the answer is revealed the bar should describe the word on screen,
       not the position it was answered from */
    const shownIndex = Math.min(SESSION.index, total - 1);
    const shownDone = ui.locked ? Math.min(total, shownIndex + 1) : done;

    /* 进度只保留一个出口，并随阶段切换：
       本轮起点 → 今日进度卡片（今日/连续/掌握/错词/近7天）
       一开始答题 → 卡片让位，改用卡片下方的逐词指示器，把屏幕还给单词 */
    /* 用户一旦开始操作（点认识/不认识）就算离开起点，卡片立即让位 */
    const isRoundStart = SESSION.index === 0 && !ui.locked && ui.stage === 'gate';
    view.innerHTML = `
      <div class="page-head page-head--session">
        <div class="page-head-copy">
          <div class="eyebrow">${icon('i-target')}标准自测</div>
          <h1>今天的单词</h1>
          <p class="page-sub">${ui.locked ? '答案已给出，确认后进入下一个' : reverse ? '先回忆英文拼写，再选择正确答案' : '先自评是否认识，再选择正确释义'}</p>
        </div>
        <div class="session-counter" aria-label="本轮第 ${shownIndex + 1} 词，共 ${total} 词">
          <b>${shownIndex + 1}</b><span>/ ${total}</span>
        </div>
      </div>

      <div id="day-progress-slot">${isRoundStart ? dayProgressHTML() : ''}</div>

      <article class="study-card" id="study-card">
        <div class="confetti-layer" id="confetti-layer" aria-hidden="true"></div>
        <div class="card-top">
          <span class="chip ${posChipClass(word.pos)}">${esc(word.pos_label)}</span>
          ${reverse ? `<span class="chip chip--outline">中 → 英</span>` : ''}
          ${word.sources ? `<span class="card-meta-tag">${word.sources} 本词书</span>` : ''}
        </div>

        ${headHTML}

        ${ui.stage === 'reveal' ? '' : '<div class="stage-divider"></div>'}
        ${stageHTML(word, direction)}
      </article>

      ${isRoundStart ? homeHubHTML(total) : roundDotsHTML(total, shownDone, shownIndex)}
    `;

    const card = document.getElementById('study-card');
    if (wordAnim) {
      card.classList.add('card-enter');
      wordAnim = false;
    }

    if (SETTINGS.autoSpeak && ui.spokenFor !== word.id && (direction === 'en2zh' || ui.locked)) {
      ui.spokenFor = word.id;
      setTimeout(() => speak(word.word), 340);
    }

    if (ui.celebrate) {
      ui.celebrate = false;
      spawnConfetti();
    }
    if (ui.shake) {
      ui.shake = false;
      card.classList.add('is-shaking');
      setTimeout(() => card.classList.remove('is-shaking'), 440);
    }

    ensureWeek();

    if (ui.locked && ui.scrollReveal) {
      ui.scrollReveal = false;
      requestAnimationFrame(() => {
        const reveal = view.querySelector('.reveal');
        if (!reveal) return;
        const rect = reveal.getBoundingClientRect();
        if (rect.bottom > window.innerHeight - 84) {
          reveal.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }

    updateShell();
  }

  /* 首页进度：把「我今天学到哪了」放在一眼能看到的位置，并给出下一步入口 */
  function dayProgressHTML() {
    const s = STATS || refreshStats();
    const week = WEEK || [];
    const today = week.length ? Number(week[week.length - 1].count) || 0 : 0;
    const goal = Number(SETTINGS.dailyGoal) || 20;
    const pct = Math.min(100, Math.round((today / goal) * 100));
    const mastered = s.mastered.toLocaleString();
    const maxDay = Math.max(1, ...week.map((d) => Number(d.count) || 0));

    return `
      <section class="day-progress" aria-label="学习进度">
        <div class="day-progress-main">
          <div class="day-progress-copy">
            <div class="day-progress-title">
              <b>今日目标</b>
              <span class="day-progress-pct${today >= goal ? ' is-done' : ''}">${today >= goal ? '已达标' : `${pct}%`}</span>
            </div>
            <span class="day-progress-num"><b>${today}</b> / ${goal} 词</span>
          </div>
          <div class="day-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${today}"
               aria-valuetext="${today} / ${goal} 词" aria-label="今日目标进度">
            <i style="width:${pct}%"></i>
          </div>
        </div>

        <div class="day-metrics">
          <div class="day-metric">
            <b>${s.streak}</b>
            <span>连续天数</span>
          </div>
          <div class="day-metric">
            <b>${mastered}</b>
            <span>已掌握</span>
          </div>
          <a href="#/wrong" class="day-metric day-metric--link${s.wrongReview ? ' is-active' : ''}">
            <b>${s.wrongReview}</b>
            <span>${icon('i-bookmark')}待复习</span>
          </a>
        </div>

        ${
          week.length
            ? week.every((day) => !Number(day.count))
              ? `<p class="week-empty">近 7 天还没有学习记录，开始今天的第一个词吧</p>`
              : `<div class="week-strip" aria-label="近 7 天学习量">
                  <span class="week-strip-label">近 7 天</span>
                  ${week
                    .map(
                      (day) => `
                    <span class="week-col ${day.today ? 'is-today' : ''}" title="${esc(day.day)} · ${Number(day.count) || 0} 个">
                      <i style="height:${Math.max(3, Math.round(((Number(day.count) || 0) / maxDay) * 28))}px"></i>
                      <small>${esc(day.label)}</small>
                    </span>`
                    )
                    .join('')}
                </div>`
            : ''
        }
      </section>`;
  }

  /* 首页快捷功能区：仅在本轮起点展示，把「学习诊断」「学习总结」「搜搜精讲」「换一组词」
     等高频/深藏功能直接摆在首屏底部留白处；一旦开始答题即自动让位给逐词进度点。 */
  function homeHubHTML(total) {
    return `
      <section class="home-hub" aria-label="快捷功能">
        <div class="home-hub-head">
          <span>快捷工具</span>
        </div>
        <div class="home-hub-grid">
          <a class="home-hub-tile" href="#/diagnosis">
            <span class="home-hub-icon">${icon('i-layers')}</span>
            <span class="home-hub-copy">
              <b>学习诊断</b>
              <small>分层 · 优先词</small>
            </span>
          </a>
          <button class="home-hub-tile" type="button" data-action="open-stats">
            <span class="home-hub-icon">${icon('i-share')}</span>
            <span class="home-hub-copy">
              <b>学习总结</b>
              <small>7 天报告 · 分享</small>
            </span>
          </button>
          <a class="home-hub-tile" href="#/search">
            <span class="home-hub-icon">${icon('i-sparkles')}</span>
            <span class="home-hub-copy">
              <b>搜搜精讲</b>
              <small>词典 · 6 类精讲</small>
            </span>
          </a>
          <button class="home-hub-tile" type="button" data-action="replay">
            <span class="home-hub-icon">${icon('i-rotate')}</span>
            <span class="home-hub-copy">
              <b>换一组词</b>
              <small>重抽本轮 ${total} 词</small>
            </span>
          </button>
        </div>
      </section>`;
  }

  /* 逐词指示器：一个点代表本轮一个词。
     绿=本轮答对，红=本轮答错，长条=当前词。位置放在卡片下方，不挤占首屏内容。
     必须按「本轮结果」着色：用 db.getWrongEntry() 会查到历史错词记录，
     导致词一旦进过错词本，之后每轮答对也显示红点。 */
  function roundDotsHTML(total, doneCount, currentIndex) {
    const results = db.sessionResults(SESSION);
    return `
      <div class="word-dots" role="progressbar" aria-valuemin="0" aria-valuemax="${total}"
           aria-valuenow="${doneCount}" aria-valuetext="第 ${doneCount} / ${total} 个" aria-label="本轮进度">
        ${SESSION.ids
          .map((id, index) => {
            const doneWord = index < doneCount;
            const outcome = results[id];
            const cls = [
              'word-dot',
              doneWord ? 'is-done' : '',
              index === currentIndex ? 'is-current' : '',
              outcome === 'wrong' ? 'is-wrong' : ''
            ]
              .filter(Boolean)
              .join(' ');
            const w = db.map.get(id);
            const title = w ? w.word : '';
            const state = outcome === 'wrong' ? '答错' : outcome === 'correct' ? '答对' : '未作答';
            return `<span class="${cls}" title="${esc(title)}" aria-label="${esc(title)} ${state}"></span>`;
          })
          .join('')}
      </div>`;
  }

  function posChipClass(pos) {
    return ['noun', 'verb', 'adjective', 'adverb'].includes(pos) ? `chip--${pos}` : 'chip--outline';
  }

  function wordClass(word) {
    if (/\s/.test(word)) return 'word--phrase';
    if (word.length >= 14) return 'word--xlong';
    if (word.length >= 10) return 'word--long';
    return '';
  }

  function stageHTML(word, direction) {
    /* 已生成选项时以当时的题型为准；尚未进入选项阶段才看当前位置的题型 */
    const reverse = ui.stage === 'choice' || ui.stage === 'reveal' ? Boolean(ui.choiceReverse) : direction === 'zh2en';
    if (ui.stage === 'gate') {
      return `
        <div class="gate">
          <div class="gate-actions">
            <button class="btn btn--filled" type="button" data-action="know">
              ${icon('i-check')}${reverse ? '知道' : '认识'}
            </button>
            <button class="btn btn--tonal" type="button" data-action="unknown">
              ${icon('i-x')}${reverse ? '不知道' : '不认识'}
            </button>
          </div>
        </div>`;
    }

    if (ui.stage === 'choice') {
      const letters = ['A', 'B', 'C', 'D'];
      return `
        <h3 class="stage-title">${reverse ? '哪个是它的英文？' : '它是什么意思？'}</h3>
        <div class="options">
          ${ui.options
            .map((option, index) => {
              let cls = 'option';
              let mark = '';
              if (ui.locked) {
                if (option.correct) {
                  cls += ' is-correct';
                  mark = `<span class="option-mark">${icon('i-check')}</span>`;
                } else if (index === ui.selectedIndex) {
                  cls += ' is-wrong';
                  mark = `<span class="option-mark">${icon('i-x')}</span>`;
                } else {
                  cls += ' is-dimmed';
                }
              }
              return `
                <button class="${cls}${reverse ? ' option--word' : ''}" style="--i:${index}" type="button" data-action="choose" data-index="${index}" aria-label="${esc(reverse ? `${option.word || option.text}，${option.meaning || ''}` : option.text)}" ${ui.locked ? 'disabled' : ''}>
                  <span class="option-key" aria-hidden="true">${letters[index] || index + 1}</span>
                  ${ui.locked
                    ? `<span class="option-copy">
                         <b class="option-source" lang="en">${esc(option.word || '')}</b>
                         <span class="option-meaning">${esc(option.meaning || option.text || '')}</span>
                       </span>`
                    : `<span class="option-text" ${reverse ? 'lang="en"' : ''}>${esc(option.text)}</span>`}
                  ${mark}
                </button>`;
            })
            .join('')}
        </div>
        ${ui.locked ? revealHTML(word, direction) : ''}`;
    }

    return revealHTML(word, direction);
  }


  function analysisCardHTML(word) {
    const cached = db.getAnalysis(word.id);
    const entry = {
      ...word,
      analysis: cached ? cached.analysis : null,
      analysisSource: cached ? cached.source : null
    };
    const generating = ui.generating.has(word.id);
    const error = ui.errors.get(word.id);
    return `
      <section class="reveal-analysis" aria-label="构词解析">
        <div class="reveal-analysis-head">
          <span class="analysis-title">${icon('i-layers')}构词解析</span>
          <span class="reveal-analysis-sub">词根 · 前缀 · 后缀 · 例句</span>
        </div>
        ${generating ? loadingHTML() : cached ? analysisHTML(entry) : analysisEmptyHTML(entry)}
        ${error && !generating ? `<div class="answer-note answer-note--error" style="margin-top:12px">${icon('i-alert')}<span>${esc(error)}</span></div>` : ''}
        ${canRegenerate(entry) && cached && !generating ? `
          <button class="btn btn--text btn--icon" type="button" data-action="refresh-analysis" data-id="${esc(word.id)}">
            ${icon('i-refresh')}重新生成
          </button>` : ''}
      </section>`;
  }

  function wrongPickHTML() {
    const picked = ui.options[ui.selectedIndex];
    if (!picked || picked.correct) return '';
    const pickedWord = picked.word || '';
    const pickedMeaning = picked.meaning || picked.text || '';
    return `
      <div class="wrong-pick">
        <span class="wrong-pick-label">${icon('i-x')}你选错的是</span>
        <div class="wrong-pick-line">
          ${pickedWord ? `<b lang="en">${esc(pickedWord)}</b>` : ''}
          <span>${esc(pickedMeaning)}</span>
        </div>
      </div>`;
  }

  /* one result band; the old layout repeated the same message in three places */
  function resultBandHTML() {
    const correct = ui.outcome === 'correct';
    return `
      <div class="result-band ${correct ? 'is-correct' : 'is-wrong'}">
        ${icon(correct ? 'i-check-circle' : 'i-alert')}
        <span>${correct ? '回答正确 · 复习间隔已延后' : '回答错误 · 该词已加入错词本'}</span>
      </div>`;
  }

  function revealHTML(word, direction) {
    const reverse = direction === 'zh2en';
    const isLast = SESSION.index >= SESSION.ids.length - 1;
    const full = word.translation && word.translation !== word.meaning;
    const phoneticPair = `
      <div class="phonetic-pair">
        ${word.phonetic_us ? `<span class="phonetic" lang="en">${esc(word.phonetic_us)}</span>` : ''}
        ${word.phonetic_uk && word.phonetic_uk !== word.phonetic_us ? `<span class="phonetic" lang="en">${esc(word.phonetic_uk)}</span>` : ''}
      </div>`;
    return `
      <div class="reveal">
        ${resultBandHTML()}
        ${reverse
          ? `<p class="meaning meaning--en" lang="en">${esc(word.word)}</p>
             <div class="phonetic-row">${phoneticPair}</div>
             <p class="meaning-zh">${esc(word.meaning)}</p>`
          : ''}
        <div class="meaning-meta">
          <span>${esc(word.pos_label)}</span>
          ${reverse ? '' : `<span class="dot-sep"></span><span>${esc(word.phonetic_us || word.phonetic_uk || '')}</span>`}
          <span class="dot-sep"></span>
          <span>${word.sources} 本词书收录</span>
          <button class="reveal-ask-chip" type="button" data-action="ask-word" data-word="${esc(word.word)}">${icon('i-sparkles')}搜搜精讲</button>
        </div>
        ${full ? `<details class="full-meaning"><summary>查看完整释义</summary><p>${esc(word.translation)}</p></details>` : ''}
        ${ui.outcome !== 'correct' ? wrongPickHTML() : ''}
        ${ui.outcome !== 'correct' ? analysisCardHTML(word) : ''}
        <div class="reveal-actions">
          <button class="icon-btn icon-btn--tonal" type="button" data-action="speak" aria-label="朗读 ${esc(word.word)}">
            ${icon('i-volume')}
          </button>
          <button class="btn btn--filled btn--next" type="button" data-action="next">
            ${isLast ? '完成本轮' : '下一个'}
            ${icon(isLast ? 'i-check' : 'i-arrow-right')}
          </button>
        </div>
      </div>`;
  }


  function spawnConfetti() {
    const layer = document.getElementById('confetti-layer');
    if (!layer) return;
    const colors = ['#2e6a4f', '#96d5b2', '#3b6470', '#bfe9f7', '#e9c46a', '#ba1a1a'];
    const pieces = 24;
    for (let i = 0; i < pieces; i += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      const angle = (Math.PI * 2 * i) / pieces + Math.random() * 0.3;
      const distance = 80 + Math.random() * 150;
      piece.style.setProperty('--x', `${Math.cos(angle) * distance}px`);
      piece.style.setProperty('--y', `${Math.sin(angle) * distance - 40}px`);
      piece.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
      piece.style.setProperty('--c', colors[i % colors.length]);
      piece.style.setProperty('--d', `${Math.random() * 80}ms`);
      layer.appendChild(piece);
      setTimeout(() => piece.remove(), 1400);
    }
  }

  /* 小结页的数字全部来自 core 的 Summarize().round，前端不在这里做任何推算。
     取不到 round 时说明会话状态与 core 不同步，直接给出可操作的提示而不是编数字。 */
  function summaryHTML() {
    refreshStats();
    const round = SUMMARY && SUMMARY.round;

    if (!round) {
      return `
        <div class="page-head">
          <div class="page-head-copy">
            <h1>本轮完成</h1>
          </div>
        </div>
        <div class="summary-card">
          <div class="summary-badge">${icon('i-info')}</div>
          <p class="page-sub">本轮统计数据暂不可用。</p>
          <div class="summary-actions">
            <button class="btn btn--filled btn--lg" type="button" data-action="replay">
              ${icon('i-rotate')}再来一轮
            </button>
          </div>
        </div>`;
    }

    const total = round.total;
    const answered = round.answered;
    const correct = round.correct;
    const wrong = round.wrong;

    /* 环里已有 N/N，标题下方不再重复正确率；文字只在能说明后果时出现 */
    return `
      <div class="page-head">
        <div class="page-head-copy">
          <h1>本轮完成</h1>
          ${wrong > 0 ? `<p class="page-sub">错词已加入错词本，复习后重新评估</p>` : ''}
        </div>
        ${progressRingHTML(total, total)}
      </div>

      <div class="summary-card">
        <div class="summary-badge">${icon('i-check-circle')}</div>
        <div class="summary-stats">
          <div class="summary-stat"><b>${answered}</b><span>完成</span></div>
          <div class="summary-stat"><b>${correct}</b><span>答对</span></div>
          <div class="summary-stat"><b>${wrong}</b><span>错词</span></div>
        </div>
        <div class="summary-actions">
          <button class="btn btn--filled btn--lg" type="button" data-action="replay">
            ${icon('i-rotate')}再来一轮
          </button>
          ${
            STATS.wrongReview > 0
              ? `<a class="btn btn--outlined" href="#/wrong">${icon('i-bookmark')}查看 ${STATS.wrongReview} 个待复习错词</a>`
              : ''
          }
        </div>
      </div>

    `;
  }

  /* ------------------------------------------------------------ wrong page -- */
  function renderWrong() {
    refreshStats();
    const data = db.wrongList(
      ui.wrongFilter,
      ui.wrongLimit,
      0,
      ui.wrongSearch,
      ui.wrongPos,
      ui.wrongErrors
    );
    for (const entry of data.rows) {
      entry.meaning = localizedMeaning(entry.word, entry.meaning);
      entry.translation = localizedMeaning(entry.word, entry.translation);
      const fixedPos = localizedPos(entry.word, entry.pos, entry.pos_label);
      entry.pos = fixedPos.pos;
      entry.pos_label = fixedPos.label;
      if (entry.selected) {
        entry.selected = /[\u3400-\u9fff]/.test(entry.selected)
          ? cleanDisplayText(entry.selected)
          : entry.selected;
      }
    }
    if (!ui.wrongTouched && data.rows.length) {
      ui.expanded.add(data.rows[0].id);
      ui.wrongTouched = true;
    }
    const configured = llm.isConfigured(SETTINGS);

    view.innerHTML = `
      <div class="page-head page-head--compact">
        <div class="page-head-copy">
          <h1>错词本</h1>
        </div>
      </div>

      <div class="stats-row stats-row--tabs" role="tablist" aria-label="错词筛选">
        ${statTab('review', '待复习', STATS.wrongReview)}
        ${statTab('mastered', '已掌握', STATS.wrongMastered)}
        ${statTab('all', '全部错词', STATS.wrongTotal)}
      </div>

      ${
        STATS.wrongTotal === 0
          ? `
          <div class="empty-state" style="margin-top:16px">
            <div class="empty-icon">${icon('i-bookmark')}</div>
            <h3>错词本还是空的</h3>
            <p>在单词页选择“不认识”或选错释义，单词会自动收进这里，并附上构词法解析。</p>
            <a class="btn btn--filled" href="#/words">${icon('i-book')}去背单词</a>
          </div>`
          : `
          <div class="deck-toolbar">
            <label class="search-field">
              ${icon('i-search')}
              <input id="wrong-search" type="search" placeholder="搜索错词 / 释义…" value="${esc(ui.wrongSearch)}" autocomplete="off" />
            </label>
            <button class="filter-toggle ${ui.filtersOpen ? 'is-open' : ''}" type="button" data-action="toggle-filters" aria-expanded="${ui.filtersOpen}" aria-label="高级筛选">
              ${icon('i-filter')}${advancedFilterCount() ? `<span class="filter-count">${advancedFilterCount()}</span>` : ''}
            </button>
          </div>
          ${
            advancedFilterCount()
              ? `<div class="filter-row filter-row--tight">
                  <button class="filter-reset" type="button" data-action="reset-filters">清除高级筛选</button>
                </div>`
              : ''
          }
          ${
            configured
              ? ''
              : `<div class="deck-note">${icon('i-sparkles')}<span>AI 构词解析未启用 · <a href="#/settings">去配置</a></span></div>`
          }
          ${ui.filtersOpen ? `
            <div class="filter-panel">
              <div class="filter-group">
                <span class="filter-label">词性</span>
                <div class="filter-row">
                  ${posFilterChip('all', '全部')}
                  ${posFilterChip('noun', '名词')}
                  ${posFilterChip('verb', '动词')}
                  ${posFilterChip('adjective', '形容词')}
                  ${posFilterChip('adverb', '副词')}
                  ${posFilterChip('other', '其他')}
                </div>
              </div>
              <div class="filter-group">
                <span class="filter-label">错误次数</span>
                <div class="filter-row">
                  ${errorFilterChip('all', '全部')}
                  ${errorFilterChip('1', '1 次')}
                  ${errorFilterChip('2-3', '2–3 次')}
                  ${errorFilterChip('4+', '4 次+')}
                </div>
              </div>
            </div>` : ''}
          ${
            data.rows.length
              ? `<div class="wrong-list">${data.rows.map(wrongCardHTML).join('')}</div>
                 ${
                   ui.wrongLimit < data.total
                     ? `<div class="load-more"><button class="btn btn--outlined" type="button" data-action="wrong-more">加载更多 · 还有 ${data.total - ui.wrongLimit} 个</button></div>`
                     : ''
                 }`
              : `<div class="empty-state">
                  <div class="empty-icon">${icon('i-search')}</div>
                  <h3>没有匹配的错词</h3>
                  <p>换个关键词，或切换到其他筛选条件。</p>
                </div>`
          }`
      }
    `;

    if (ui.wrongSearch) {
      const input = document.getElementById('wrong-search');
      if (input) {
        requestAnimationFrame(() => {
          input.focus({ preventScroll: true });
          input.setSelectionRange(input.value.length, input.value.length);
        });
      }
    }
    if (ui.scrollFilters) {
      ui.scrollFilters = false;
      requestAnimationFrame(() => {
        document.querySelector('.filter-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    updateShell();
  }

  function statTab(value, label, count) {
    return `<button class="stat-card stat-card--tab ${ui.wrongFilter === value ? 'is-active' : ''}" type="button" role="tab"
      aria-selected="${ui.wrongFilter === value}" data-action="wrong-filter" data-filter="${value}">
      <b>${count}</b>
      <span>${label}</span>
    </button>`;
  }

  function advancedFilterCount() {
    return (ui.wrongPos !== 'all' ? 1 : 0) + (ui.wrongErrors !== 'all' ? 1 : 0);
  }

  function posFilterChip(value, label) {
    return `<button class="filter-chip filter-chip--small" type="button" data-action="wrong-pos" data-pos="${value}" aria-pressed="${ui.wrongPos === value}">${label}</button>`;
  }

  function errorFilterChip(value, label) {
    return `<button class="filter-chip filter-chip--small" type="button" data-action="wrong-errors" data-errors="${value}" aria-pressed="${ui.wrongErrors === value}">${label}</button>`;
  }

  function selectedHint(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    const latin = /^[A-Za-z][A-Za-z' .-]*$/.test(value);
    const found = latin
      ? WORDS.find((word) => word.word.toLowerCase() === value.toLowerCase())
      : WORDS.find((word) => word.meaning === value);
    if (!found) return '';
    return latin ? found.meaning : `对应 ${found.word}`;
  }

  function wrongCardHTML(entry) {
    const open = ui.expanded.has(entry.id);
    const generating = ui.generating.has(entry.id);
    const error = ui.errors.get(entry.id);
    const hasAnalysis = Boolean(entry.analysis);

    return `
      <article class="wrong-card ${open ? 'is-open' : ''}" data-id="${esc(entry.id)}">
        <button class="wrong-head" type="button" data-action="toggle-wrong" data-id="${esc(entry.id)}" aria-expanded="${open}">
          <span class="wrong-title">
            <span class="wrong-word-line" lang="en">${esc(entry.word)}</span>
            <span class="wrong-phonetic" lang="en">${esc(entry.phonetic_us || entry.phonetic_uk || '')}</span>
          </span>
          <span class="wrong-side">
            <span class="count-badge ${entry.mastered ? 'is-mastered' : ''}">
              ${entry.mastered ? '已掌握' : `错 ${entry.wrong_count} 次`}
            </span>
            <span class="chevron">${icon('i-chevron-down')}</span>
          </span>
        </button>

        <p class="wrong-summary">
          <strong>${esc(entry.meaning)}</strong>
          ${entry.selected ? `<span class="wrong-selected">上次误选：${esc(entry.selected)}${selectedHint(entry.selected) ? ` · ${esc(selectedHint(entry.selected))}` : ''}</span>` : ''}
        </p>
        <div class="wrong-meta-row">
          <span>${esc(entry.pos_label)}</span>
          <span class="dot-sep"></span>
          <span>最近 ${relativeTime(entry.last_at)}</span>
          ${entry.correct_streak > 0 ? `<span class="dot-sep"></span><span>连对 ${entry.correct_streak} 次</span>` : ''}
        </div>

        ${
          open
            ? `<div class="wrong-detail">
                <div class="word-meta-line">
                  <span>${icon('i-database')}难度 ${entry.difficulty || '—'}</span>
                  <span>${icon('i-database')}词频 ${Number(entry.frequency || 0).toFixed(2)}</span>
                  <span>${icon('i-book')}${entry.sources || 1} 本词书</span>
                  ${entry.phonetic_uk && entry.phonetic_uk !== entry.phonetic_us ? `<span lang="en">${esc(entry.phonetic_uk)}</span>` : ''}
                </div>
                <details class="full-meaning" style="margin-top:10px">
                  <summary>完整释义</summary>
                  <p>${esc(entry.translation)}</p>
                </details>
                ${
                  generating
                    ? loadingHTML()
                    : hasAnalysis
                      ? analysisHTML(entry)
                      : analysisEmptyHTML(entry)
                }
                ${error && !generating ? `<div class="answer-note answer-note--error" style="margin-top:12px">${icon('i-alert')}<span>${esc(error)}</span></div>` : ''}
                <div class="wrong-actions">
                  ${
                    canRegenerate(entry) && !generating
                      ? `<button class="btn btn--text btn--icon" type="button" data-action="refresh-analysis" data-id="${esc(entry.id)}">
                          ${icon('i-refresh')}重新生成
                        </button>`
                      : ''
                  }
                  <button class="btn btn--tonal btn--icon" type="button" data-action="toggle-mastered" data-id="${esc(entry.id)}">
                    ${icon(entry.mastered ? 'i-rotate' : 'i-check')}${entry.mastered ? '取消掌握' : '标记已掌握'}
                  </button>
                  <button class="btn btn--text btn--icon" type="button" data-action="remove-wrong" data-id="${esc(entry.id)}" style="color:var(--md-error)">
                    ${icon('i-trash')}移出
                  </button>
                </div>
              </div>`
            : ''
        }
      </article>`;
  }

  function analysisEmptyHTML(entry) {
    const configured = llm.isConfigured(SETTINGS);
    /* 没配置接口时，唯一的动作应该是「去配置」：给一个点了只会弹错误的生成箭头，
       等于让用户先撞一次墙。 */
    if (!configured) {
      return `
        <div class="analysis-empty">
          <div class="analysis-empty-icon">${icon('i-sparkles')}</div>
          <div class="analysis-empty-text">
            <b>还没有构词解析</b>
            <span>配置 AI 接口后可生成前缀 / 词根 / 后缀、同根词与 2 条例句。</span>
          </div>
          <a class="btn btn--text btn--sm" href="#/settings">去配置</a>
        </div>`;
    }
    return `
      <div class="analysis-empty">
        <div class="analysis-empty-icon">${icon('i-sparkles')}</div>
        <div class="analysis-empty-text">
          <b>还没有构词解析</b>
          <span>调用已配置的接口生成前缀 / 词根 / 后缀、同根词与 2 条例句。</span>
        </div>
        <button class="icon-btn icon-btn--tonal" type="button" data-action="generate-analysis" data-id="${esc(entry.id)}" aria-label="生成构词解析">
          ${icon('i-arrow-right')}
        </button>
      </div>`;
  }

  function loadingHTML() {
    return `
      <div class="analysis-loading">
        <div style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--md-on-surface-variant)">
          ${icon('i-sparkles')}
          <span>大模型正在拆解构词与词根…</span>
        </div>
        <div class="skeleton" style="height:12px;width:86%;margin-top:12px"></div>
        <div class="skeleton" style="height:12px;width:64%"></div>
        <div class="skeleton" style="height:58px;width:100%;margin-top:10px"></div>
        <div class="skeleton" style="height:12px;width:74%"></div>
      </div>`;
  }

  /* 解析里的单词相关文本会拼进 lang="en" 的容器，只显示英文句子的字段一律
     去掉汉字，避免中文字形被当成英文渲染 */
  function englishOnly(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return '';
    if (!/[\u3400-\u9fff]/.test(text)) return text;
    return text
      .split(/[\s、,，;；]+/)
      .filter((part) => part && !/[\u3400-\u9fff]/.test(part))
      .join(' ');
  }

  function analysisParts(analysis) {
    const morphology = (analysis && analysis.morphology) || {};
    const parts = Array.isArray(morphology.parts) ? morphology.parts : [];
    return parts.filter((part) => part && englishOnly(part.text));
  }

  /* 只有外部模型算出来的解析才配「重新生成」；内置示例和用户自己的 JSON 都不该
     用一个会失败的按钮占位 */
  function canRegenerate(entry) {
    return Boolean(entry && entry.analysis && entry.analysisSource === 'api');
  }

  function analysisHTML(entry) {
    const analysis = entry.analysis;
    const sourceLabel = entry.analysisSource === 'api' ? 'AI 生成' : '内置示例';
    const sourceIcon = entry.analysisSource === 'api' ? 'i-sparkles' : 'i-info';
    const parts = analysisParts(analysis);
    const root = analysis.root || {};
    const examples = analysis.examples || [];
    const summary = (analysis.morphology && analysis.morphology.summary) || '';

    return `
      <div class="analysis-head">
        <div class="analysis-title">${icon('i-layers')}构词法</div>
        <span class="source-chip">${icon(sourceIcon)}${sourceLabel}</span>
      </div>
      <div class="morph-parts">
        ${parts
          .map(
            (part, index) => `
            ${index > 0 ? '<span class="part-plus">+</span>' : ''}
            <span class="part-chip">
              <b>${esc(englishOnly(part.text))}</b>
              <span>${esc(PART_LABELS[part.type] || part.type)}</span>
              ${part.meaning ? `<small>${esc(part.meaning)}</small>` : ''}
            </span>`
          )
          .join('')}
      </div>
      ${summary ? `<div class="morph-summary">${icon('i-arrow-right')}<span>${esc(summary)}</span></div>` : ''}

      <div class="analysis-head">
        <div class="analysis-title">${icon('i-graduation')}词根解析</div>
      </div>
      <div class="root-box">
        <div class="root-top">
          <b>${esc(root.root || '—')}</b>
          <span>${esc(root.origin || '')}</span>
        </div>
        <p class="root-meaning">${esc(root.meaning || '')}</p>
        ${
          root.related && root.related.length
            ? `<div class="root-related">
                ${root.related
                  .map((item) => `<span class="chip"><b>${esc(englishOnly(item.word))}</b>${item.meaning ? ` · ${esc(item.meaning)}` : ''}</span>`)
                  .join('')}
              </div>`
            : ''
        }
      </div>

      <div class="analysis-head">
        <div class="analysis-title">${icon('i-book-open')}例句</div>
      </div>
      <div class="examples">
        ${examples.length
          ? examples
              .map(
                (example) => `
                <div class="example-item">
                  <p class="example-en" lang="en">${highlightWord(englishOnly(example.en), entry.word)}</p>
                  ${example.zh ? `<p class="example-zh">${esc(example.zh)}</p>` : ''}
                </div>`
              )
              .join('')
          : `<div class="example-item"><p class="example-zh">暂无例句</p></div>`}
      </div>

      ${analysis.memoryTip ? `<div class="memory-tip">${icon('i-lightbulb')}<span>${esc(analysis.memoryTip)}</span></div>` : ''}
    `;
  }

  function highlightWord(text, word) {
    const safe = esc(text || '');
    const pattern = new RegExp(`\\b(${String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'gi');
    return safe.replace(pattern, '<b>$1</b>');
  }

  function refreshAnalysisView() {
    if (route === 'wrong') renderWrong();
    else if (route === 'words') renderWords();
  }

  function generateFor(id) {
    if (ui.generating.has(id)) return;
    const word = db.map.get(id);
    if (!word) return;
    /* 设置可能刚在设置页保存、或在别处重新渲染后丢失：这里读一次最新的，
       否则会误报「请先配置」 */
    SETTINGS = db.getSettings();
    if (!llm.isConfigured(SETTINGS)) {
      if (route === 'wrong') ui.expanded.add(id);
      toast('请先在设置页配置 AI 接口', 'error');
      refreshAnalysisView();
      return;
    }

    if (route === 'wrong') ui.expanded.add(id);
    ui.generating.add(id);
    ui.errors.delete(id);
    refreshAnalysisView();

    llm
      .generateAnalysis(word, SETTINGS)
      .then(async (result) => {
        await db.setAnalysis(id, result.analysis, result.source);
        toast('AI 解析已生成');
      })
      .catch((error) => {
        const message = error && error.message ? error.message : '生成失败';
        ui.errors.set(id, message);
        toast(message, 'error');
      })
      .finally(() => {
        ui.generating.delete(id);
        refreshAnalysisView();
      });
  }

  async function removeWrong(id) {
    const word = db.map.get(id);
    if (!word) return;
    const ok = await confirmDialog({
      title: '移出错词本？',
      body: `“${word.word}”的错词记录和已生成的解析都会被移除，此操作不可撤销。`,
      confirmText: '移出',
      danger: true
    });
    if (!ok) return;
    ui.expanded.delete(id);
    ui.errors.delete(id);
    await db.removeWrong(id);
    refreshStats();
    renderWrong();
    toast('已移出错词本');
  }

  /* ---------------------------------------------------------- settings page -- */
  /* ------------------------------------------------- 搜搜模板编辑 (设置页) -- */
  function currentOverrides() {
    return (SETTINGS && SETTINGS.promptOverrides) || {};
  }

  function hasOverride(kind) {
    const lines = currentOverrides()[kind];
    return Array.isArray(lines) && lines.length > 0;
  }

  function templateEditorHTML() {
    const kind = ui.tplKind;
    const definition = prompts.definitionFor(kind);
    const overrides = currentOverrides();
    const body = hasOverride(kind) ? overrides[kind] : definition.body;
    const isCustom = hasOverride(kind);

    return `
      <div class="tpl-editor-head">
        <b>${esc(definition.label)}</b>
        <span>${isCustom ? '已自定义' : '使用内置模板'}</span>
      </div>

      <div class="tpl-contract">
        <span class="tpl-contract-label">固定小节</span>
        ${definition.sections
          .map((line) => `<code>${esc(line.replace(/^#+\s*/, ''))}</code>`)
          .join('')}
      </div>

      ${ui.tplPreview
        ? `<pre class="tpl-preview">${esc(prompts.previewSystemPrompt(kind))}</pre>`
        : `
        <label class="field tpl-field">
          <textarea id="tpl-body" rows="9" spellcheck="false" placeholder="每行一条小节说明，例如：「### 义项」：按频率列 1–3 条…">${esc(body.join('\n'))}</textarea>
          <span>模板正文</span>
        </label>
        <p class="field-note">一行对应一个说明条目，顺序即输出顺序。留空并保存等于恢复内置模板。</p>`}

      <div class="tpl-actions">
        <button class="btn btn--text" type="button" data-action="tpl-preview">
          ${icon(ui.tplPreview ? 'i-pencil' : 'i-eye')}${ui.tplPreview ? '编辑' : '预览完整提示词'}
        </button>
        <button class="btn btn--outlined" type="button" data-action="tpl-reset" ${isCustom ? '' : 'disabled'}>恢复默认</button>
        <button class="btn btn--filled" type="button" data-action="tpl-save" data-kind="${esc(kind)}">${icon('i-check')}保存模板</button>
      </div>`;
  }

  function refreshTemplateEditor() {
    const host = document.getElementById('tpl-editor');
    if (host) host.innerHTML = templateEditorHTML();
  }

  function saveTemplateBody(kind, text) {
    const lines = String(text || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const overrides = { ...currentOverrides() };
    if (lines.length) overrides[kind] = lines;
    else delete overrides[kind];
    SETTINGS = db.saveSettings({ promptOverrides: overrides });
    prompts.setOverrides(SETTINGS.promptOverrides);
    return lines.length > 0;
  }

  /* -------------------------------------------------------------- diagnosis -- */
  /* 诊断页：数据全部来自 Go core，这里只负责排版与解释。
     报告里的每个数字都能由导出文件重算，规则见 docs/DIAGNOSIS.md。 */
  let DIAG = null;        // 最近一次诊断结果
  let DIAG_AT = 0;        // 生成时间，用于「刚刚更新」提示
  let DIAG_SIG = '';      // 生成时依据的数据指纹：学习记录变了就要重算
  let DIAG_BUSY = false;

  /* 诊断只在进入页面时重算，所以指纹要覆盖所有会影响结果的学习记录，
     以及决定配额的每日目标。任何一项变了，缓存的报告就不能再用。 */
  function diagSignature() {
    const row = db.queryOne(
      `SELECT (SELECT COUNT(*) FROM progress) AS p,
              (SELECT IFNULL(MAX(last_seen), 0) FROM progress) AS seen,
              (SELECT COUNT(*) FROM wrong_words) AS w,
              (SELECT IFNULL(MAX(last_at), 0) FROM wrong_words) AS at,
              (SELECT IFNULL(SUM(wrong_count), 0) FROM wrong_words) AS events,
              (SELECT COUNT(*) FROM daily_log) AS days`
    );
    const parts = row ? [row.p, row.seen, row.w, row.at, row.events, row.days] : [];
    return `${parts.join(':')}:${Number(SETTINGS.dailyGoal) || 20}`;
  }

  async function loadDiagnosis(force) {
    if (DIAG && !force) return DIAG;
    const words = db.words.map((w) => ({
      id: w.id, word: w.word, pos: w.pos, pos_label: w.pos_label, meaning: w.meaning, rank: w.rank
    }));
    const progress = db.query('SELECT * FROM progress');
    const wrong = db.query('SELECT * FROM wrong_words');
    const signature = diagSignature();
    DIAG = await diagnosis.run({
      words,
      progress,
      wrong,
      goal: Number(SETTINGS.dailyGoal) || 20,
      now: Date.now()
    });
    DIAG_AT = Date.now();
    DIAG_SIG = signature;
    return DIAG;
  }

  function renderDiagnosis() {
    if (!diagnosis.hasCore()) {
      view.innerHTML = `
        <div class="page-head">
          <div class="page-head-copy">
            <h1>学习诊断</h1>
          </div>
        </div>
        <div class="empty-state">
          <div class="empty-icon">${icon('i-alert')}</div>
          <h3>Go core 不可用</h3>
          <p>诊断的计算全部在 Go core 里完成，当前没有加载成功，无法运行。</p>
        </div>`;
      updateShell();
      return;
    }
    /* 与「Go core 不可用」分支保持同一套页面头，不要一处有 eyebrow 一处没有 */
    view.innerHTML = `
      <div class="page-head">
        <div class="page-head-copy">
          <h1>学习诊断</h1>
          <p class="page-sub">${DIAG ? '按当前学习记录生成，可随时重新计算' : '先把学习记录分好层，再决定今天复习哪些'}</p>
        </div>
      </div>
      <div id="diag-body">${DIAG ? diagnosisBodyHTML(DIAG) : ''}</div>
      <div class="diag-actions">
        <button class="btn btn--filled" type="button" data-action="diag-run">
          ${icon('i-refresh')}${DIAG ? '重新诊断' : '开始诊断'}
        </button>
      </div>`;
    updateShell();
    if (!DIAG) runDiagnosis(true);
    else if (!DIAG_BUSY && diagSignature() !== DIAG_SIG) runDiagnosis(false);
  }

  /* force=false 的重算来自「进入页面时发现数据变了」，拿到的数据若与上次相同就不再算
     第二次；手动点按钮走 force=true，总是重新计算。 */
  async function runDiagnosis(force) {
    if (DIAG_BUSY) return;
    const signature = diagSignature();
    if (!force && DIAG && signature === DIAG_SIG) return;
    DIAG_BUSY = true;
    const body = document.getElementById('diag-body');
    if (body) body.innerHTML = `<div class="diag-loading">${icon('i-refresh', 'spin')}正在计算分层与优先级…</div>`;
    try {
      await loadDiagnosis(true);
      /* 只重画报告区域，避免整页重绘把滚动位置和按钮状态一起重置 */
      if (route === 'diagnosis' && body && DIAG) {
        body.innerHTML = diagnosisBodyHTML(DIAG);
        const label = document.querySelector('[data-action="diag-run"]');
        if (label) label.innerHTML = `${icon('i-refresh')}重新诊断`;
        document.querySelector('.diag-actions')?.classList.remove('is-stale');
      }
    } catch (error) {
      if (body) {
        body.innerHTML = `<div class="empty-state"><div class="empty-icon">${icon('i-alert')}</div>
          <h3>诊断失败</h3><p>${esc(error.message || '未知错误')}</p></div>`;
      }
    } finally {
      DIAG_BUSY = false;
    }
  }

  function diagnosisBodyHTML(report) {
    const c = report.counts || {};
    const plan = report.plan || {};
    const layers = report.layers || {};
    const priority = report.priority || [];
    const confusions = report.confusions || [];
    const metrics = report.metrics || {};

    /* 没有学习记录时不能给出一堆 0，那既没信息也像出错 */
    if (!c.learned) {
      return `<div class="empty-state">
        <div class="empty-icon">${icon('i-target')}</div>
        <h3>还没有学习记录</h3>
        <p>先学几个词，这里会按分层、优先词与记混的词给出诊断。</p>
        <a class="btn btn--filled" href="#/words">${icon('i-book')}去背单词</a>
      </div>`;
    }
    return `
      <section class="diag-summary">
        <div class="diag-hero">
          <div class="diag-hero-main">
            <span class="diag-hero-label">今天建议</span>
            <b>复习 ${plan.dailyReview} · 新词 ${plan.dailyNew}</b>
          </div>
          <div class="diag-hero-side">
            ${c.dueNow > 0 ? `<span>${c.dueNow.toLocaleString()} 词已到期</span>` : '<span>暂无到期复习</span>'}
            ${plan.backlogged ? '<span class="diag-flag">积压较多</span>' : ''}
          </div>
        </div>
        <div class="diag-facts">
          <span><b>${c.learned.toLocaleString()}</b> 已学</span>
          <span><b>${Math.round((metrics.acc || 0) * 100)}%</b> 正确率</span>
          <span><b>${Number(metrics.avgSeen || 0).toFixed(1)}</b> 次/词</span>
          <span><b>${c.mastered.toLocaleString()}</b> 已掌握</span>
        </div>
      </section>

      <section class="diag-section">
        <h3 class="diag-section-title">分层</h3>
        <p class="diag-section-note">五层互斥，按「假掌握 → 反复错 → 单次脆记 → 逾期待救 → 已稳固」判定，命中即停。</p>
        <div class="diag-layers">
          ${LAYER_ROWS.map((layer) => diagLayerRowHTML(layer, layers[layer.id])).join('')}
        </div>
      </section>

      ${
        priority.length
          ? `<section class="diag-section">
              <h3 class="diag-section-title">先复习这些</h3>
              <p class="diag-section-note">按错误次数、逾期程度、最近是否答错与词频综合排序，已稳固的词不进入此列。</p>
              <ol class="diag-priority">
                ${priority.map((item) => diagPriorityHTML(item)).join('')}
              </ol>
            </section>`
          : ''
      }

      ${
        confusions.length
          ? `<section class="diag-section">
              <h3 class="diag-section-title">记混的词</h3>
              <p class="diag-section-note">从答错时选择的释义反推：你把这些词认成了另一个词。只收有明确对应词条的记录${
                report.unresolved ? `，另有 ${report.unresolved} 次误选找不到对应词，视为随机点选` : ''
              }。</p>
              <div class="diag-confusions">
                ${confusions.slice(0, 12).map((item) => diagConfusionHTML(item)).join('')}
              </div>
            </section>`
          : ''
      }

      <p class="diag-foot">分层与排序由 Go core 计算，可用同一份导出数据复算。规则见 docs/DIAGNOSIS.md。</p>`;
  }

  const LAYER_ROWS = [
    { id: 'A', tone: 'danger', why: '系统判为已掌握，但至少错过 3 次' },
    { id: 'B', tone: 'warn', why: '错 2 次以上，或错 1 次但已作答 3 次以上' },
    { id: 'C', tone: 'muted', why: '只答对过一次，尚未经过检验' },
    { id: 'D', tone: 'warn', why: '逾期超过自身复习间隔的两倍' },
    { id: 'E', tone: 'ok', why: '间隔 7 天以上且没有错记录' },
    { id: 'F', tone: 'muted', why: '其余词' }
  ];

  function diagLayerRowHTML(layer, data) {
    const info = data || { label: '', count: 0, sample: [] };
    return `
      <div class="diag-layer diag-layer--${layer.tone}">
        <div class="diag-layer-head">
          <b>${esc(info.label || layer.id)}</b>
          <span class="diag-layer-count">${Number(info.count || 0).toLocaleString()}</span>
        </div>
        <p class="diag-layer-why">${esc(layer.why)}</p>
        ${info.sample && info.sample.length ? `<p class="diag-layer-sample">${info.sample.map((w) => `<span lang="en">${esc(w)}</span>`).join('')}</p>` : ''}
      </div>`;
  }

  function diagPriorityHTML(item) {
    return `
      <li class="diag-priority-row">
        <div class="diag-priority-main">
          <b lang="en">${esc(item.word)}</b>
          <span class="diag-priority-pos">${esc(item.pos)}</span>
          <span class="diag-priority-meaning">${esc(item.meaning)}</span>
        </div>
        <div class="diag-priority-meta">
          <span class="diag-badge diag-badge--${item.layer === 'A' ? 'danger' : 'warn'}">${esc(item.layerLabel)}</span>
          <span>错 ${item.wrong} 次</span>
          ${item.overdueRatio > 0 ? `<span>逾期 ${item.overdueRatio.toFixed(1)} 倍间隔</span>` : ''}
        </div>
      </li>`;
  }

  function diagConfusionHTML(item) {
    const top = item.candidates[0];
    return `
      <div class="diag-confusion">
        <div class="diag-confusion-head">
          <b lang="en">${esc(item.word)}</b>
          <span>${esc(item.meaning)}</span>
        </div>
        <p class="diag-confusion-body">
          误选「${esc(item.selectedText)}」→ 对应 <b lang="en">${esc(top.word)}</b>：${esc(top.meaning)}
        </p>
      </div>`;
  }

  function renderSettings() {
    refreshStats();
    SETTINGS = db.getSettings();
    /* 设置页渲染前同步覆盖，保证编辑器与运行时用的是同一份数据 */
    prompts.setOverrides(SETTINGS.promptOverrides);
    const configured = llm.isConfigured(SETTINGS);
    const endpoint = configured ? llm.chatUrl(SETTINGS.baseUrl) : '未配置';

    view.innerHTML = `
      <div class="page-head">
        <div class="page-head-copy">
          <h1>设置</h1>
        </div>
      </div>

      <div class="settings-stack">
        <section class="settings-group">
          <h3 class="settings-group-title">学习节奏</h3>
          <div class="settings-card">
            <div class="setting-row">
              <div class="setting-row-copy">
                <b>每轮词数</b>
              </div>
              <div class="segmented segmented--compact" role="radiogroup" aria-label="每轮词数">
                ${goalButton(10, SETTINGS.dailyGoal)}
                ${goalButton(20, SETTINGS.dailyGoal)}
                ${goalButton(30, SETTINGS.dailyGoal)}
              </div>
            </div>
            <div class="setting-row">
              <div class="setting-row-copy">
                <b>自动发音</b>
              </div>
              ${switchHTML('autoSpeak', SETTINGS.autoSpeak, '自动发音')}
            </div>
            <div class="setting-row">
              <div class="setting-row-copy">
                <b>触感反馈</b>
              </div>
              ${switchHTML('haptics', SETTINGS.haptics, '触感反馈')}
            </div>
          </div>
        </section>

        <section class="settings-group">
          <h3 class="settings-group-title">外观</h3>
          <div class="settings-card">
            <div class="setting-row setting-row--segmented">
              <div class="setting-row-copy">
                <b>主题</b>
              </div>
              <div class="segmented" role="radiogroup" aria-label="主题">
                ${themeButton('system', '跟随系统', SETTINGS.theme)}
                ${themeButton('light', '浅色', SETTINGS.theme)}
                ${themeButton('dark', '深色', SETTINGS.theme)}
              </div>
            </div>
          </div>
        </section>

        <section class="settings-group">
          <h3 class="settings-group-title">AI 构词解析</h3>
          <div class="settings-card">
            <div class="setting-row setting-row--status">
              <div class="setting-row-copy">
                <b><span class="status-dot ${configured ? 'is-on' : 'is-mock'}"></span>${configured ? `已连接 · ${esc(SETTINGS.model)}` : '未配置接口'}</b>
                <span>${configured ? (llm.canUseNativeHttp() ? '走原生 HTTP 通道' : '走浏览器 fetch') : '未配置时无法生成构词解析'}</span>
              </div>
            </div>

            <details class="settings-disclosure" ${configured ? '' : 'open'}>
              <summary>
                <span class="settings-disclosure-label">${icon('i-key')}接口配置</span>
                ${icon('i-chevron-down', 'settings-disclosure-chevron')}
              </summary>
              <div class="settings-disclosure-body">
                <div class="field-grid">
                  <label class="field">
                    <input id="set-base" type="url" placeholder=" " autocomplete="off" spellcheck="false" value="${esc(SETTINGS.baseUrl)}" />
                    <span>Base URL</span>
                  </label>
                  <label class="field">
                    <input id="set-key" type="password" placeholder=" " autocomplete="off" spellcheck="false" value="${esc(SETTINGS.apiKey)}" />
                    <span>API Key</span>
                    <button class="icon-btn icon-btn--sm field-action" type="button" data-action="toggle-key" aria-label="显示或隐藏 API Key">
                      ${icon('i-eye')}
                    </button>
                  </label>
                </div>
                <p class="field-note">兼容 Chat Completions。Key 只保存在本机，不会上传。</p>

                <label class="field field--inline">
                  <input id="set-model" type="text" placeholder=" " autocomplete="off" spellcheck="false" value="${esc(SETTINGS.model)}" />
                  <span>模型</span>
                </label>

                <div class="setting-row setting-row--slider">
                  <div class="setting-row-copy">
                    <b>温度 <span class="range-value" id="temp-value">${Number(SETTINGS.temperature).toFixed(1)}</span></b>
                    <span>越低输出越稳定</span>
                  </div>
                  <input id="set-temp" type="range" min="0" max="1" step="0.1" value="${Number(SETTINGS.temperature)}" aria-label="生成温度" />
                </div>

                <div class="setting-row">
                  <div class="setting-row-copy">
                    <b>JSON 模式</b>
                  </div>
                  ${switchHTML('jsonMode', SETTINGS.jsonMode, 'JSON 模式')}
                </div>

                <details class="prompt-details">
                  <summary>提示词模板</summary>
                  <label class="field">
                    <textarea id="set-prompt" rows="9" placeholder=" " spellcheck="false">${esc(SETTINGS.prompt)}</textarea>
                    <span>模板内容</span>
                  </label>
                  <p class="field-note">
                    留空则使用内置模板。占位符：<code>{word}</code> <code>{phonetic}</code> <code>{pos}</code> <code>{meaning}</code>。
                    模板必须要求模型输出 <code>JSON</code>，否则构词解析无法解析。
                  </p>
                </details>

                <div class="form-actions">
                  <button class="btn btn--outlined" type="button" data-action="test-ai">${icon('i-zap')}测试连接</button>
                  <button class="btn btn--filled" type="button" data-action="save-ai">${icon('i-check')}保存配置</button>
                </div>
              </div>
            </details>
          </div>
        </section>

        <section class="settings-group">
          <h3 class="settings-group-title">搜搜提示词</h3>
          <div class="settings-card">
            <div class="setting-row">
              <div class="setting-row-copy">
                <b>按类别改写模板</b>
                <span>只改本次模板；输出规范与事实边界全局统一，不受影响</span>
              </div>
            </div>
            <div class="tpl-picker" role="tablist" aria-label="模板类别">
              ${prompts.kindList().map((k) => `
                <button class="tpl-chip ${ui.tplKind === k.id ? 'is-active' : ''}" type="button" role="tab"
                  aria-selected="${ui.tplKind === k.id}" data-action="tpl-select" data-kind="${esc(k.id)}">
                  ${esc(k.label)}${hasOverride(k.id) ? '<i class="tpl-dot" aria-hidden="true"></i>' : ''}
                </button>`).join('')}
            </div>
            <div class="tpl-editor" id="tpl-editor">${templateEditorHTML()}</div>
          </div>
        </section>

        <section class="settings-group">
          <h3 class="settings-group-title">学习诊断</h3>
          <div class="settings-card">
            <a class="data-action" href="#/diagnosis">
              ${icon('i-target')}学习诊断<span>分层 · 优先词 · 计划</span>
            </a>
          </div>
        </section>

        <section class="settings-group">
          <h3 class="settings-group-title">离线词库</h3>
          <div class="settings-card">
            <div class="data-actions">
              <button class="data-action" type="button" data-action="export-data">
                ${icon('i-download')}导出学习数据<span>JSON</span>
              </button>
              <button class="data-action" type="button" data-action="import-data">
                ${icon('i-upload')}导入学习数据<span>JSON</span>
              </button>
              <button class="data-action" type="button" data-action="reset-progress">
                ${icon('i-refresh')}重置学习进度<span>保留解析</span>
              </button>
              <button class="data-action data-action--danger" type="button" data-action="clear-wrong">
                ${icon('i-trash')}清空错词本<span>不可撤销</span>
              </button>
            </div>
            <input id="import-file" type="file" accept="application/json,.json" hidden />
          </div>
        </section>
      </div>
    `;

    bindSettingsInputs();
    updateShell();
  }

  function goalButton(value, current) {
    return `<button type="button" role="radio" aria-checked="${Number(current) === value}" data-action="set-goal" data-goal="${value}">${value}</button>`;
  }

  function themeButton(value, label, current) {
    return `<button type="button" role="radio" aria-checked="${current === value}" data-action="set-theme" data-theme-value="${value}">${label}</button>`;
  }

  function switchHTML(key, checked, label) {
    return `
      <span class="switch">
        <input type="checkbox" id="toggle-${key}" ${checked ? 'checked' : ''} data-setting-toggle="${key}" aria-label="${label}" />
        <span class="switch-track"><span class="switch-thumb"></span></span>
      </span>`;
  }

  function bindSettingsInputs() {
    const temp = document.getElementById('set-temp');
    const tempValue = document.getElementById('temp-value');
    if (temp && tempValue) {
      temp.addEventListener('input', () => {
        tempValue.textContent = Number(temp.value).toFixed(1);
      });
    }
    const file = document.getElementById('import-file');
    if (file) {
      file.addEventListener('change', async () => {
        const selected = file.files && file.files[0];
        if (!selected) return;
        try {
          const text = await selected.text();
          await db.importData(text);
          SETTINGS = db.getSettings();
          SESSION = db.getSession();
          refreshStats();
          applyTheme();
          renderSettings();
          toast('学习数据已导入');
        } catch (error) {
          toast(error.message || '导入失败，请检查 JSON', 'error');
        } finally {
          file.value = '';
        }
      });
    }
  }

  function collectAiSettings() {
    const baseUrl = document.getElementById('set-base').value.trim();
    const apiKey = document.getElementById('set-key').value.trim();
    const model = document.getElementById('set-model').value.trim();
    const temperature = Number(document.getElementById('set-temp').value);
    const jsonMode = document.getElementById('toggle-jsonMode').checked;
    const promptEl = document.getElementById('set-prompt');
    const prompt = promptEl ? promptEl.value.trim() : SETTINGS.prompt;

    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
      throw new Error('Base URL 需要以 http:// 或 https:// 开头');
    }
    return {
      ...SETTINGS,
      baseUrl,
      apiKey,
      model: model || SETTINGS.model,
      temperature: Number.isFinite(temperature) ? temperature : 0.4,
      jsonMode,
      /* 留空即清空自定义模板，运行时回落到 llm.js 的 FALLBACK_PROMPT */
      prompt
    };
  }

  function saveAI() {
    let config;
    try {
      config = collectAiSettings();
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    const saved = llm.isConfigured(config);
    SETTINGS = db.saveSettings(config);
    /* 保存后不要整页重绘：输入到一半的模板正文、刚点开的折叠区都会被重置。
       这里只同步受影响的几处显示。 */
    const temp = document.getElementById('temp-value');
    const slider = document.getElementById('set-temp');
    if (temp && slider) temp.textContent = Number(slider.value).toFixed(1);
    applyTheme();
    syncThemeControls();
    toast(saved ? 'AI 配置已保存' : '已保存；填写密钥后即可调用接口');
  }

  async function testAI(button) {
    if (ui.aiTesting) return;
    let config;
    try {
      config = collectAiSettings();
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    if (!llm.isConfigured(config)) {
      toast('请先填写 Base URL 与 API Key', 'error');
      return;
    }
    ui.aiTesting = true;
    const original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `${icon('i-refresh', 'spin')}测试中…`;
    try {
      const result = await llm.testConnection(config);
      toast(`连接成功 · ${result.latency} ms`);
    } catch (error) {
      toast(error.message || '连接失败', 'error');
    } finally {
      ui.aiTesting = false;
      if (button.isConnected) {
        button.disabled = false;
        button.innerHTML = original;
      }
    }
  }

  /* --------------------------------------------------------------- dialogs -- */
  function confirmDialog({ title, body, confirmText, danger }) {
    hideToast();
    return new Promise((resolve) => {
      dialogRoot.innerHTML = `
        <dialog class="md-dialog">
          <div class="dialog-icon">${icon(danger ? 'i-alert' : 'i-info')}</div>
          <h3>${esc(title)}</h3>
          <p>${esc(body)}</p>
          <div class="dialog-actions">
            <button class="btn btn--text" type="button" data-dialog="cancel">取消</button>
            <button class="btn ${danger ? 'btn--danger' : 'btn--filled'}" type="button" data-dialog="confirm">${esc(confirmText || '确定')}</button>
          </div>
        </dialog>`;
      const dialog = dialogRoot.querySelector('dialog');
      let confirmed = false;
      dialog.addEventListener('click', (event) => {
        const target = event.target.closest('[data-dialog]');
        if (target) {
          confirmed = target.dataset.dialog === 'confirm';
          dialog.close();
          return;
        }
        if (event.target === dialog) {
          const rect = dialog.getBoundingClientRect();
          const outside =
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom;
          if (outside) dialog.close();
        }
      });
      dialog.addEventListener('close', () => {
        dialogRoot.innerHTML = '';
        resolve(confirmed);
      });
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      /* 让返回键先关弹窗（见 window.__handleBack） */
      pushOverlay('dialog');
    });
  }

  /* ----------------------------------------------------------- stats card -- */
  async function openStatsDialog() {
    hideToast();
    const summary = await db.getLearningSummary();
    const total = Math.max(1, summary.total);
    const maxDay = Math.max(1, ...summary.week.map((day) => day.count));
    const accuracy = summary.accuracy == null ? '—' : `${summary.accuracy}%`;
    /* 同一页不允许出现语义重复的元素：
       - 「连续天数」先占了 hero，「今日已学」也归 hero（近期/今日同属时间维度）；
       - 「已学」已经用「N / 总数」表达，不再单列一张「已学」卡；
       - 「近 7 天」的副标与顶部「N 天有记录」是同一件事，删掉副标。
       已学进度用「已学 / 总数」，而不是 learned/total：分母是词库总量（6,180），
       两者相除后只要学了几十个词就显示 0%，和「已学 25」并排看像出错了。 */
    const learnedRatio = summary.learned / total;
    const progressText = learnedRatio > 0 && learnedRatio < 0.01
      ? '<1%'
      : `${Math.round(learnedRatio * 100)}%`;
    const conclusion = summary.streak > 0
      ? `已连续 ${summary.streak} 天并有 ${summary.wrongReview} 个错词待复习，复习后掌握情况会更新。`
      : '开始第一轮学习后，连续天数与正确率会显示在这里。';

    dialogRoot.innerHTML = `
      <dialog class="md-dialog stats-dialog" aria-label="学习数据总结">
        <button class="stats-close icon-btn" type="button" data-dialog="close" aria-label="关闭">
          ${icon('i-x')}
        </button>
        <div class="stats-card" id="stats-card">
          <div class="stats-head">
            <span class="eyebrow">${icon('i-target')}学习总结</span>
            <h3>${summary.streak} 天连续学习</h3>
            <p>${summary.activeDays} 天有记录 · 已学 ${summary.learned.toLocaleString()} / ${summary.total.toLocaleString()}</p>
          </div>

          <div class="stats-hero">
            <div class="stats-hero-main">
              <span class="stats-hero-icon">${icon('i-flame')}</span>
              <div><b>${summary.streak}</b><span>连续天数</span></div>
            </div>
            <div class="stats-hero-today">
              <b>${summary.todayCount}</b>
              <span>今日已学</span>
            </div>
          </div>

          <div class="stats-grid">
            <div><b>${progressText}</b><span>已学进度</span></div>
            <div><b>${summary.mastered.toLocaleString()}</b><span>掌握</span></div>
            <div><b>${summary.wrongReview}</b><span>待复习</span></div>
            <div><b>${accuracy}</b><span>正确率</span></div>
          </div>

          <div class="stats-week">
            <div class="stats-week-head"><span>近 7 天</span></div>
            <div class="stats-week-bars">
              ${summary.week
                .map(
                  (day) => `<div class="stats-day ${day.today ? 'is-today' : ''}">
                    <span class="stats-bar" style="height:${Math.max(5, Math.round((day.count / maxDay) * 34))}px"></span>
                    <small>${day.label}</small>
                  </div>`
                )
                .join('')}
            </div>
          </div>

          <p class="stats-conclusion">${esc(conclusion)}</p>

          <div class="stats-actions">
            <button class="btn btn--filled" type="button" data-action="share-stats">
              ${icon('i-share')}分享截图
            </button>
            <button class="btn btn--text" type="button" data-dialog="close">关闭</button>
          </div>
          <div class="stats-foot">CET-4 单词本 · 学习记录仅保存在本机</div>
        </div>
      </dialog>`;

    const dialog = dialogRoot.querySelector('dialog');
    dialog.addEventListener('click', (event) => {
      if (event.target.closest('[data-dialog="close"]')) {
        dialog.close();
        return;
      }
      if (event.target === dialog) {
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
          dialog.close();
        }
      }
    });
    dialog.addEventListener('close', () => {
      dialogRoot.innerHTML = '';
    });
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    pushOverlay('dialog');
  }

  function shareStats() {
    const card = document.getElementById('stats-card');
    const dialog = card?.closest('dialog');
    if (!card || !dialog) return;
    if (!(window.AndroidTheme && typeof window.AndroidTheme.shareSummary === 'function')) {
      toast('截图分享请在 APK 内使用', 'error');
      return;
    }
    /* 已经弹过系统分享面板、还没回来时不要再触发：重复点会起多个 chooser，
       返回键在它们之间来回关，看起来像「按了没反应」。 */
    if (ui.sharingBusy) return;
    ui.sharingBusy = true;
    /* is-sharing 会解除弹窗的高度上限，让卡片完整展开——屏幕矮时卡片会高于视口，
       先把它滚到顶部，否则取图矩形从视口外开始，截出来的 PNG 上半截是空的。 */
    dialog.classList.add('is-sharing');
    dialog.scrollTop = 0;
    setTimeout(() => {
      const rect = card.getBoundingClientRect();
      try {
        window.AndroidTheme.shareSummary(
          Math.round(rect.left),
          Math.round(rect.top),
          Math.round(rect.width),
          Math.round(rect.height),
          `cet4-stats-${Date.now()}.png`
        );
        toast('正在生成分享图片');
      } catch (error) {
        toast('截图生成失败', 'error');
      }
    }, 120);
    setTimeout(() => {
      dialog.classList.remove('is-sharing');
      dialog.scrollTop = 0;
      ui.sharingBusy = false;
    }, 1600);
  }

  /* ---------------------------------------------------------------- router -- */
  function parseRoute() {
    const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0].split('#')[0];
    return ROUTES.includes(hash) ? hash : 'words';
  }

  function animatePage() {
    view.classList.remove('page-enter');
    void view.offsetWidth;
    view.classList.add('page-enter');
  }

  function navigate() {
    const next = parseRoute();
    const changed = next !== route;
    if (changed) hideToast();
    route = next;
    const reopenSheet = next === 'search' && Boolean(ui.openChatSheetOnEnter);
    ui.openChatSheetOnEnter = false;
    setChatSheetOpen(reopenSheet);
    if (changed) window.scrollTo({ top: 0, behavior: 'auto' });
    if (READY) {
      render();
      animatePage();
    }
  }

  function render() {
    if (!READY) return;
    if (route !== 'search') {
      const chatRoot = document.getElementById('chat-root');
      if (chatRoot) chatRoot.innerHTML = '';
    }
    if (route === 'words') renderWords();
    else if (route === 'wrong') renderWrong();
    else if (route === 'search') renderSearch();
    else if (route === 'diagnosis') renderDiagnosis();
    else renderSettings();
    updateShell();
  }


  /* ---------------------------------------------------------------- search -- */
  const CHAT_KIND_ICONS = {
    semantics: 'i-book-open',
    grammar: 'i-layers',
    collocation: 'i-link',
    sentence: 'i-pencil',
    roots: 'i-lightbulb',
    confusable: 'i-zap',
    freeform: 'i-sparkles'
  };

  /* 按当前输入给候选动作。词库命中时只列模板（语义/语法/搭配…）；
     没命中时只保留自由提问——对一句话展示「词根词缀、易混词」没有意义。 */
  function chatSuggestions(query, prefetchedMatches) {
    const q = String(query || '').trim();
    if (!q) return [];
    const hit = Array.isArray(prefetchedMatches)
      ? prefetchedMatches.length > 0
      : db.searchWords(q, 1).length > 0;
    if (hit) {
      return prompts
        .kindList()
        .filter((kind) => kind.id !== 'freeform')
        .map((kind) => ({
          ...kind,
          icon: CHAT_KIND_ICONS[kind.id] || 'i-sparkles'
        }));
    }
    /* 每个词都能查，所以自由提问不会被占掉；这里直接交给 freeform 模板 */
    const freeform = prompts.kindList().find((kind) => kind.id === 'freeform');
    return freeform ? [{ ...freeform, hint: '直接向 AI 提问', icon: CHAT_KIND_ICONS.freeform }] : [];
  }

  function chatContext(query) {
    const matches = db.searchWords(query, 3);
    if (!matches.length) return { text: '词库未匹配到该词条；如输入的是中文，请按 CET-4 通用知识回答。', words: [] };
    return {
      text: matches.map((w, index) => {
        const phonetic = w.phonetic_us || w.phonetic_uk || '';
        const translation = w.translation && w.translation !== w.meaning ? `；完整释义：${w.translation}` : '';
        return `${index + 1}. ${w.word}${phonetic ? ` /${phonetic}/` : ''} · ${w.pos_label || w.pos || ''} · ${w.meaning || ''}${translation}`;
      }).join('\n'),
      words: matches
    };
  }

    /* ------------------------------------------------------------ markdown -- */
    /* 搜搜的模型回复按 Markdown 渲染。安全前提：所有文本先走 esc()，只输出白名单标签。
       链接不做解析：不产生 <a>、不可跳转，[文字](url) 只保留文字。 */


  /* 代码片段：内容已在 parseInline 之前被替换为占位符 */
  /* 反斜杠转义：表格里的 \| 和模型偶尔给出的 \* 都是字面字符。
     先把「反斜杠 + 标点」换成占位符，渲染完再还原，避免被后面的 Markdown 规则吃掉。 */
  const ESCAPE_PATTERN = /\\([\\`*_{}[\]()#+\-.!|])/g;

  function protectEscapes(text) {
    const kept = [];
    const out = String(text).replace(ESCAPE_PATTERN, (_, char) => {
      kept.push(char);
      return `\u0000ESC${kept.length - 1}\u0000`;
    });
    return { out, kept };
  }

  function restoreEscapes(html, kept) {
    return html.replace(/\u0000ESC(\d+)\u0000/g, (_, index) => esc(kept[Number(index)] ?? ''));
  }

  function inline(text) {
    const { out: protectedText, kept } = protectEscapes(text);
    let out = esc(protectedText);

    // 行内代码 `x`
    out = out.replace(/`([^`\n]+)`/g, (_, code) => `<code>${code}</code>`);

    // 粗体 **x** / __x__
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^\w])__([^_\n]+)__(?!\w)/g, '$1<strong>$2</strong>');

    // 斜体 *x* / _x_（不与粗体冲突）
    out = out.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    out = out.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');

    // 删除线 ~~x~~
    out = out.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    /* 链接不做解析：离线词典应用里跳转没有意义，且外链会把用户带离应用。
       [文字](url) 只保留文字，丢掉地址；裸链接保留为普通文本。 */
    out = out.replace(/\[([^\]\n]+)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, '$1');

    return restoreEscapes(out, kept);
  }

  function splitRow(line) {
    const text = String(line).trim();
    /* 行首/行尾的竖线是可选的边界；表格单元格里的转义竖线 \| 是内容，不切分 */
    const body = text.startsWith('|') ? text.slice(1) : text;
    const inner = body.endsWith('|') && !body.endsWith('\\|') ? body.slice(0, -1) : body;
    const cells = [];
    let buffer = '';
    for (let i = 0; i < inner.length; i += 1) {
      const char = inner[i];
      if (char === '\\' && inner[i + 1] === '|') {
        buffer += '|';
        i += 1;
      } else if (char === '|') {
        cells.push(buffer.trim());
        buffer = '';
      } else {
        buffer += char;
      }
    }
    cells.push(buffer.trim());
    return cells;
  }

  function isDelimiterRow(line) {
    return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
  }

  function renderMarkdown(src) {
    const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;

    const flushParagraph = (buf) => {
      if (!buf.length) return;
      out.push(`<p>${buf.map(inline).join('<br>')}</p>`);
      buf.length = 0;
    };
    const para = [];

    while (i < lines.length) {
      const line = lines[i];

      // 围栏代码块
      const fence = line.match(/^\s*```(\w*)\s*$/);
      if (fence) {
        flushParagraph(para);
        const lang = fence[1] || '';
        const body = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          body.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push(
          `<pre class="md-pre"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(body.join('\n'))}</code></pre>`
        );
        continue;
      }

      // 空行
      if (!line.trim()) {
        flushParagraph(para);
        i += 1;
        continue;
      }

      // 标题
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        flushParagraph(para);
        const level = Math.min(6, heading[1].length);
        out.push(`<h${level} class="md-h">${inline(heading[2])}</h${level}>`);
        i += 1;
        continue;
      }

      // 分隔线
      if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
        flushParagraph(para);
        out.push('<hr class="md-hr">');
        i += 1;
        continue;
      }

      // 引用
      if (/^\s*>\s?/.test(line)) {
        flushParagraph(para);
        const inner = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          inner.push(lines[i].replace(/^\s*>\s?/, ''));
          i += 1;
        }
        out.push(`<blockquote class="md-quote">${renderMarkdown(inner.join('\n'))}</blockquote>`);
        continue;
      }

      // 表格
      if (line.includes('|') && i + 1 < lines.length && isDelimiterRow(lines[i + 1])) {
        flushParagraph(para);
        const head = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(splitRow(lines[i]));
          i += 1;
        }
        out.push(
          '<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
            head.map((c) => `<th>${inline(c)}</th>`).join('') +
            '</tr></thead><tbody>' +
            rows
              .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
              .join('') +
            '</tbody></table></div>'
        );
        continue;
      }

      // 列表
      const bullet = line.match(/^(\s*)([-*+])\s+(.*)$/);
      const ordered = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
      if (bullet || ordered) {
        flushParagraph(para);
        const isOrdered = Boolean(ordered);
        const items = [];
        while (i < lines.length) {
          const m = isOrdered
            ? lines[i].match(/^(\s*)(\d+)[.)]\s+(.*)$/)
            : lines[i].match(/^(\s*)([-*+])\s+(.*)$/);
          if (!m) break;
          items.push(m[3]);
          i += 1;
        }
        const tag = isOrdered ? 'ol' : 'ul';
        out.push(
          `<${tag} class="md-list">${items.map((t) => `<li>${inline(t)}</li>`).join('')}</${tag}>`
        );
        continue;
      }

      para.push(line);
      i += 1;
    }

    flushParagraph(para);
    return out.join('');
  }


  function chatBubbleHTML(message, index) {
    const user = message.role === 'user';
    const isNew = index === ui.chatMessages.length - 1;
    /* 用户输入按纯文本（必须先 HTML 转义），模型回复按 Markdown */
    const body = user
      ? `${message.label ? `<span class="chat-mode-tag">${esc(message.label)}</span>` : ''}<span class="chat-user-text">${escapedLines(message.text)}</span>`
      : `${
          message.label
            ? `<div class="chat-card-head"><span class="chat-card-badge">${icon(CHAT_KIND_ICONS[message.kind] || 'i-sparkles')}${esc(message.label)}</span>${message.query ? `<span class="chat-card-query" lang="en">${esc(message.query)}</span>` : ''}</div>`
            : ''
        }<div class="md">${renderMarkdown(message.text)}</div>`;
    let actions = '';
    if (!user && message.action === 'settings') {
      actions = `<div class="chat-bubble-actions"><a class="chat-bubble-action" href="#/settings">${icon('i-settings')}前往设置</a></div>`;
    } else if (!user && message.retry) {
      actions = `<div class="chat-bubble-actions"><button class="chat-bubble-action" type="button" data-chat-retry="${index}" ${ui.chatLoading ? 'disabled' : ''}>${icon('i-rotate')}重试</button></div>`;
    }
    return `
      <div class="chat-bubble ${user ? 'chat-bubble--user' : 'chat-bubble--assistant'}${isNew ? ' is-new' : ''}">
        <div class="chat-bubble-body">${body}${actions}</div>
      </div>`;
  }

  function escapedLines(text) {
    return esc(text).replace(/\n/g, '<br>');
  }

  function setChatSheetOpen(open) {
    const next = Boolean(open);
    if (next === ui.chatSheetOpen) return;
    ui.chatSheetOpen = next;
    if (next) pushOverlay('sheet');
    else popOverlay('sheet');
  }

  function syncChatViewport() {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const layoutHeight = window.innerHeight || root.clientHeight;
    const offsetTop = viewport ? viewport.offsetTop : 0;
    const viewportHeight = viewport ? viewport.height : layoutHeight;
    const nativeIme = parseFloat(getComputedStyle(root).getPropertyValue('--ime-height')) || 0;
    const keyboard = Math.max(nativeIme, Math.max(0, layoutHeight - viewportHeight - offsetTop));
    const visibleHeight = Math.max(0, Math.min(viewportHeight, layoutHeight - keyboard));
    root.style.setProperty('--keyboard-height', `${Math.round(keyboard)}px`);
    root.style.setProperty('--visual-height', `${Math.round(visibleHeight)}px`);
    root.classList.toggle('is-keyboard-open', keyboard > 24);
    /* sheet 的 bottom 要正好落在输入栏上方 8px。
       优先量输入栏（不受 .view 入场动画的层级变换影响）；没有输入栏时才退回视口底部。
       键盘弹出时 visualViewport 会缩放，getBoundingClientRect 给的是视觉坐标，
       而 CSS 的 bottom 按布局坐标算，这里统一用布局像素。 */
    requestAnimationFrame(() => {
      const composer = document.querySelector('.chat-composer');
      const scale = viewport && viewport.scale ? viewport.scale : 1;
      const viewportBottomGap = Math.max(0, Math.floor((layoutHeight - offsetTop - viewportHeight) / scale));
      /* 用 floor：Chromium 严格按「布局视口底 − bottom」约束 max-height，
         bottom 取大 1px 内容就会被截断，取小 1px 只会多空 1px，选后者。 */
      const sheetBottom = composer
        ? Math.max(0, Math.floor((layoutHeight - composer.getBoundingClientRect().top) / scale + 8))
        : viewportBottomGap;
      root.style.setProperty('--chat-sheet-bottom', `${sheetBottom}px`);
    });
  }

  /* 原生上报的是从屏幕底边算起的完整 IME 高度（CSS px）。
     当 keyboard > 24 时，CSS（html.is-keyboard-open）已经隐藏底栏并将输入栏
     bottom 改为 var(--keyboard-height) + 8px（不再叠加 --navbar-h），
     因此这里直接使用原始 IME 高度，不再扣减导航栏高度。 */
  window.__setImeHeight = function (height) {
    const root = document.documentElement;
    const raw = Math.max(0, Math.round(Number(height) || 0));
    root.style.setProperty('--ime-raw', `${raw}px`);
    root.style.setProperty('--ime-height', `${raw}px`);
    syncChatViewport();
  };

  function syncChatComposer() {
    const form = document.getElementById('chat-form');
    if (!form) return;
    const hasText = Boolean(ui.chatInput.trim());
    const clearBtn = form.querySelector('.chat-clear');
    const sendBtn = form.querySelector('.chat-send');
    if (clearBtn) clearBtn.hidden = !hasText;
    if (sendBtn) {
      const disabled = ui.chatLoading || !hasText;
      sendBtn.disabled = disabled;
      sendBtn.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    }
  }

  /* Publish the measured chrome heights: the topbar shrinks on short viewports,
     so a hard-coded value is only correct on one screen size. The navbar is
     hidden while the keyboard is open, hence 0.

     注意别用 getBoundingClientRect()：顶栏滚动后带 sticky 位移、底栏隐藏时
     还可能保留 translate，量到的是屏幕位置而不是高度，会把这两个变量写成整屏
     高度，进而把 suggestion sheet 顶出屏幕。offsetHeight 才是布局高度。 */
  function syncChromeHeight() {
    const root = document.documentElement;
    const navbar = document.getElementById('bottom-nav');
    if (topbar) root.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`);
    const docked = Boolean(navbar) && getComputedStyle(navbar).display !== 'none';
    root.style.setProperty('--navbar-h', `${docked ? navbar.offsetHeight : 0}px`);
  }

  function syncChatSheet() {
    const sheet = document.getElementById('chat-sheet');
    const backdrop = document.getElementById('chat-sheet-backdrop');
    const list = document.getElementById('chat-suggestions');
    const dict = document.getElementById('chat-sheet-dict');
    const headQuery = sheet && sheet.querySelector('.chat-sheet-head span');
    if (!sheet || !backdrop || !list) return;
    const q = ui.chatInput.trim();
    if (headQuery) headQuery.textContent = q || '输入一个词开始';
    const matches = q ? db.searchWords(q, 4) : [];
    const suggestions = chatSuggestions(q, matches);
    const open = ui.chatSheetOpen && suggestions.length > 0;
    if (dict) {
      if (matches.length) {
        const top = matches[0];
        const phonetic = top.phonetic_us || top.phonetic_uk || '';
        const others = matches.slice(1);
        dict.hidden = false;
        dict.innerHTML = `
          <div class="chat-dict-card">
            <div class="chat-dict-main">
              <div class="chat-dict-top">
                <b lang="en">${esc(top.word)}</b>
                ${phonetic ? `<span class="chat-dict-phonetic" lang="en">${esc(phonetic)}</span>` : ''}
                ${top.pos_label || top.pos ? `<span class="chat-dict-pos">${esc(top.pos_label || top.pos)}</span>` : ''}
              </div>
              <p class="chat-dict-meaning">${esc(top.meaning || top.translation || '')}</p>
            </div>
            <button class="icon-btn chat-dict-speak" type="button" data-chat-speak="${esc(top.word)}" aria-label="朗读 ${esc(top.word)}">${icon('i-volume')}</button>
          </div>
          ${
            others.length
              ? `<div class="chat-dict-picks">${others
                  .map(
                    (w) =>
                      `<button class="chat-dict-pick" type="button" data-chat-pick="${esc(w.word)}"><b lang="en">${esc(w.word)}</b><span>${esc((w.meaning || '').split(/[;；,，]/)[0].trim())}</span></button>`
                  )
                  .join('')}</div>`
              : ''
          }`;
      } else {
        dict.hidden = true;
        dict.innerHTML = '';
      }
    }
    list.classList.toggle('is-grid', suggestions.length > 1);
    list.innerHTML = suggestions
      .map(
        (item, index) => `
        <button class="chat-suggestion" type="button" data-chat-suggest="${index}">
          <span class="chat-suggestion-icon">${icon(item.icon || 'i-sparkles')}</span>
          <span class="chat-suggestion-copy">
            <b>${esc(item.label)}</b>
            <small>${esc(item.hint || '')}</small>
          </span>
          ${suggestions.length === 1 ? icon('i-chevron-right', 'chat-suggestion-arrow') : ''}
        </button>`
      )
      .join('');
    sheet.classList.toggle('is-open', open);
    backdrop.classList.toggle('is-open', open);
    sheet.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  /* 只滚对话区，不用 scrollIntoView：后者会滚动所有可滚动祖先，
     suggestion sheet 有 overflow:auto，被带着滚到视口外就点不到了。 */
  function scrollChatToEnd() {
    requestAnimationFrame(() => {
      const thread = document.getElementById('chat-thread');
      if (thread) thread.scrollTop = thread.scrollHeight;
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    });
  }

  /* starter words for the empty search state: recent wrong words first, then common CET-4 words */
  const STARTERS = ['abandon', 'sufficient', 'reluctant', 'consequence'];

  function chatStartersHTML() {
    /* 起手词必须是用户真会问的：优先最近的错词，不足再补常用词 */
    const recentRows = db.wrongList('all', 2, 0, '', 'all', 'all').rows;
    const recentSet = new Set(recentRows.map((entry) => entry.word.toLowerCase()));
    const words = [...new Set([...recentRows.map((entry) => entry.word), ...STARTERS])].slice(0, 4);
    return `
      <section class="chat-hero" aria-label="搜搜引导">
        <div class="chat-hero-eyebrow">${icon('i-sparkles')}离线词典 · AI 精讲</div>
        <h2 class="chat-hero-title">查一个词，按考点讲透</h2>
        <p class="chat-empty-hint">输入英文或中文释义即刻查词发音，并按 6 种固定结构展开精讲</p>
        <div class="chat-cap-pills" aria-hidden="true">
          <span>${icon('i-book-open')}语义考点</span>
          <span>${icon('i-link')}固定搭配</span>
          <span>${icon('i-lightbulb')}词根词缀</span>
          <span>${icon('i-zap')}易混辨析</span>
        </div>
      </section>
      <div class="chat-starters">
        <div class="chat-section-label">
          <span>${recentSet.size ? '优先巩固 & 常用词' : '试试从这些词开始'}</span>
        </div>
        <div class="chat-starter-chips">
          ${words
            .map((word) => {
              const info = starterMeta(word);
              const isWrong = recentSet.has(word.toLowerCase());
              return `
            <button class="chat-starter${isWrong ? ' is-wrong-pick' : ''}" type="button" data-chat-starter="${esc(word)}"
                    aria-label="讲解 ${esc(word)}：${esc(info.meaning)}">
              <div class="chat-starter-top">
                <b lang="en">${esc(word)}</b>
                ${
                  isWrong
                    ? '<span class="chat-starter-tag is-warn">待巩固</span>'
                    : info.pos
                      ? `<span class="chat-starter-tag">${esc(info.pos)}</span>`
                      : ''
                }
              </div>
              ${info.phonetic ? `<span class="chat-starter-phonetic" lang="en">${esc(info.phonetic)}</span>` : ''}
              <small>${esc(info.meaning)}</small>
            </button>`;
            })
            .join('')}
        </div>
        <div class="chat-prompt-row">
          <button class="chat-prompt-pill" type="button" data-chat-starter="affect 和 effect 怎么区分？" data-chat-kind="freeform">
            ${icon('i-zap')}
            <span>affect 和 effect 怎么区分？</span>
            ${icon('i-arrow-right', 'chat-prompt-arrow')}
          </button>
        </div>
      </div>`;
  }

  function starterMeta(word) {
    const found = WORDS.find((entry) => entry.word.toLowerCase() === word.toLowerCase());
    return {
      meaning: found && found.meaning ? found.meaning.split(/[;；,，]/)[0].trim() : '释义 · 搭配',
      pos: found ? found.pos_label || found.pos || '' : '',
      phonetic: found ? found.phonetic_us || found.phonetic_uk || '' : ''
    };
  }

  function renderSearch() {
    const firstRun = !ui.chatMessages.length;
    const hasText = Boolean(ui.chatInput.trim());
    view.innerHTML = `
      <div class="chat-page ${firstRun ? 'is-empty' : ''}">
        <div class="chat-head">
          <div class="chat-head-copy">
            <h1>搜搜</h1>
            ${firstRun ? '' : `<p>${ui.chatMessages.length} 条记录</p>`}
          </div>
          ${
            firstRun
              ? ''
              : `<button class="btn btn--text chat-clear-thread" type="button" data-chat-clear-thread aria-label="清空对话">${icon('i-trash')}清空</button>`
          }
        </div>
        <div class="chat-thread" id="chat-thread">
          ${ui.chatMessages.map(chatBubbleHTML).join('')}
          ${firstRun ? chatStartersHTML() : ''}
          ${
            ui.chatLoading
              ? `<div class="chat-bubble chat-bubble--assistant chat-bubble--typing is-new" role="status" aria-live="polite" aria-label="正在生成回复"><div class="chat-bubble-body"><span class="typing-dots"><i></i><i></i><i></i></span></div></div>`
              : ''
          }
        </div>
      </div>
      <form class="chat-composer" id="chat-form">
        <span class="chat-composer-icon" aria-hidden="true">${icon('i-search')}</span>
        <input id="chat-input" type="text" value="${esc(ui.chatInput)}" placeholder="搜单词、中文释义或直接提问…" autocomplete="off" enterkeyhint="send" />
        <button class="chat-clear" type="button" data-chat-clear-input aria-label="清空输入" ${hasText ? '' : 'hidden'}>${icon('i-x')}</button>
        <button class="chat-send" type="submit" aria-label="发送" ${ui.chatLoading || !hasText ? 'disabled aria-disabled="true"' : ''}>${icon('i-arrow-right')}</button>
      </form>
      <div class="chat-sheet-backdrop" id="chat-sheet-backdrop" data-chat-close></div>
      <section class="chat-sheet" id="chat-sheet" aria-hidden="true">
        <div class="chat-sheet-handle"></div>
        <div class="chat-sheet-head">
          <div>
            <b>想了解什么？</b>
            <span>${esc(ui.chatInput || '输入一个词开始')}</span>
          </div>
          <button class="icon-btn" type="button" data-chat-close aria-label="关闭">${icon('i-x')}</button>
        </div>
        <div class="chat-sheet-dict" id="chat-sheet-dict" hidden></div>
        <div class="chat-suggestions" id="chat-suggestions"></div>
      </section>`;
    const chatRoot = document.getElementById('chat-root');
    if (chatRoot) {
      chatRoot.innerHTML = '';
      view.querySelectorAll('.chat-sheet, .chat-sheet-backdrop').forEach((node) => chatRoot.appendChild(node));
    }
    syncChatComposer();
    syncChatViewport();
    syncChatSheet();
    scrollChatToEnd();
  }

  /* 搜搜请求只在这里组装：模板与系统提示词来自 CET4.prompts。
     kind 为 null 时按自由输入处理（命中词库走语义模板，否则走自由提问模板）。 */
  async function sendChat(queryOverride, kind) {
    const query = String(queryOverride == null ? ui.chatInput : queryOverride).trim();
    if (!query || ui.chatLoading) return;
    /* sendChat 可能由点击触发，而 SETTINGS 只在部分渲染路径里刷新；
       这里读一次最新的，避免设置页刚改完还按旧配置判断（或在别处重新渲染后丢失） */
    SETTINGS = db.getSettings();
    const context = chatContext(query);
    const request = kind
      ? prompts.requestFor(query, kind, { words: context.words, userText: query })
      : prompts.requestForFreeform(query, { words: context.words });
    if (!request) return;

    /* 气泡只显示用户自己的话，模板正文不进入可见历史 */
    ui.chatMessages.push({
      role: 'user',
      text: request.userText,
      label: kind && kind !== 'freeform' ? request.label : ''
    });
    ui.chatInput = '';
    setChatSheetOpen(false);
    ui.chatLoading = true;
    ui.chatError = '';
    renderSearch();

    if (!llm.isConfigured(SETTINGS)) {
      ui.chatMessages.push({
        role: 'assistant',
        text: 'AI 接口尚未配置。请在「设置 → AI 构词解析」中填写 Base URL、API Key 与模型后重试。',
        action: 'settings'
      });
      ui.chatLoading = false;
      if (route === 'search') renderSearch();
      return;
    }

    try {
      const reply = await llm.chat(request.messages, SETTINGS);
      ui.chatMessages.push({
        role: 'assistant',
        text: reply || '模型没有返回内容，请换一种问法。',
        kind: request.kind,
        label: request.label,
        query: request.query
      });
    } catch (error) {
      ui.chatError = error.message || '生成失败';
      ui.chatMessages.push({
        role: 'assistant',
        text: `生成失败：${ui.chatError}`,
        retry: { query, kind: kind || null }
      });
    } finally {
      ui.chatLoading = false;
      if (route === 'search') renderSearch();
    }
  }

  /* ----------------------------------------------------------------- events -- */
  document.addEventListener('click', async (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    switch (action) {
      case 'know': {
        const word = db.currentWord(SESSION);
        if (!word) return;
        /* 方向在校验阶段就定下来：选项按反转题型生成，阶段标记必须与之一致，
           否则渲染时按另一种方向去画，正确答案会被标错 */
        ui.choiceReverse = currentDirection() === 'zh2en';
        ui.options = ui.choiceReverse ? buildWordOptions(word) : buildOptions(word);
        ui.stage = 'choice';
        ui.locked = false;
        ui.outcome = null;
        renderWords();
        break;
      }
      case 'unknown': {
        if (ui.locked) return;
        const word = db.currentWord(SESSION);
        if (!word) return;
        ui.locked = true;
        await db.recordAnswer(word, 'unknown', false, '');
        invalidateWeek();
        SESSION = db.getSession();
        refreshStats();
        ui.stage = 'reveal';
        ui.locked = true;
        ui.outcome = 'unknown';
        ui.scrollReveal = true;
        ui.shake = true;
        vibrate([12, 40, 18]);
        renderWords();
        break;
      }
      case 'choose': {
        if (ui.locked || ui.stage !== 'choice') return;
        const index = Number(actionEl.dataset.index);
        const option = ui.options[index];
        const word = db.currentWord(SESSION);
        if (!option || !word) return;
        ui.locked = true;
        await db.recordAnswer(word, 'know', option.correct, option.correct ? '' : option.text);
        invalidateWeek();
        SESSION = db.getSession();
        refreshStats();
        ui.locked = true;
        ui.selectedIndex = index;
        ui.outcome = option.correct ? 'correct' : 'wrong';
        ui.scrollReveal = true;
        ui.celebrate = option.correct;
        ui.shake = !option.correct;
        if (!option.correct) vibrate(20);
        renderWords();
        break;
      }
      case 'next': {
        SESSION = db.advanceSession();
        refreshStats();
        ui.wordId = null;
        /* 上一词的作答态必须一起清掉：否则本词开局即被当作「已作答」，
           进度、面板显隐与结果提示全部错位 */
        ui.locked = false;
        ui.stage = 'gate';
        ui.outcome = null;
        ui.selectedIndex = -1;
        ui.options = [];
        ui.choiceReverse = false;
        ui.scrollReveal = false;
        renderWords();
        animatePage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        break;
      }
      case 'speak': {
        const word = db.currentWord(SESSION);
        if (word) speak(word.word);
        break;
      }
      case 'ask-word': {
        const targetWord = actionEl.dataset.word || '';
        if (!targetWord) return;
        ui.chatInput = targetWord;
        ui.openChatSheetOnEnter = true;
        window.location.hash = '/search';
        break;
      }
      case 'replay': {
        SESSION = await db.resetSession();
        refreshStats();
        ui.wordId = null;
        ui.spokenFor = null;
        ui.locked = false;
        ui.stage = 'gate';
        ui.outcome = null;
        ui.selectedIndex = -1;
        ui.options = [];
        ui.choiceReverse = false;
        ui.scrollReveal = false;
        renderWords();
        animatePage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        toast('新一轮已开始');
        break;
      }
      case 'open-stats': {
        await openStatsDialog();
        break;
      }
      case 'share-stats': {
        shareStats();
        break;
      }
      case 'toggle-theme': {
        const current = resolveTheme(SETTINGS.theme);
        const next = current === 'dark' ? 'light' : 'dark';
        SETTINGS = db.saveSettings({ theme: next });
        applyTheme();
        syncThemeControls();
        toast(next === 'dark' ? '已切换到深色模式' : '已切换到浅色模式');
        break;
      }
      case 'tpl-select': {
        const kind = actionEl.dataset.kind;
        if (!kind || !prompts.KINDS[kind]) return;
        ui.tplKind = kind;
        ui.tplPreview = false;
        renderSettings();
        const host = document.getElementById('tpl-editor');
        if (host) host.scrollIntoView({ block: 'nearest' });
        break;
      }
      case 'tpl-preview': {
        const text = document.getElementById('tpl-body');
        /* 从编辑切到预览时先把当前输入落到状态里，避免预览与所见不符 */
        if (!ui.tplPreview && text) ui.tplPending = text.value;
        ui.tplPreview = !ui.tplPreview;
        refreshTemplateEditor();
        break;
      }
      case 'tpl-reset': {
        const overrides = { ...currentOverrides() };
        delete overrides[ui.tplKind];
        SETTINGS = db.saveSettings({ promptOverrides: overrides });
        prompts.setOverrides(SETTINGS.promptOverrides);
        ui.tplPreview = false;
        refreshTemplateEditor();
        toast('已恢复内置模板');
        break;
      }
      case 'tpl-save': {
        const kind = actionEl.dataset.kind || ui.tplKind;
        const text = document.getElementById('tpl-body');
        if (!text) return;
        const custom = saveTemplateBody(kind, text.value);
        ui.tplPreview = false;
        refreshTemplateEditor();
        renderSettings();
        toast(custom ? '模板已保存，下一问生效' : '已清空，恢复内置模板');
        break;
      }
      case 'set-theme': {
        const value = actionEl.dataset.themeValue;
        if (!['system', 'light', 'dark'].includes(value)) return;
        SETTINGS = db.saveSettings({ theme: value });
        applyTheme();
        syncThemeControls();
        break;
      }
      case 'set-goal': {
        const goal = Number(actionEl.dataset.goal);
        if (![10, 20, 30].includes(goal)) return;
        SETTINGS = db.saveSettings({ dailyGoal: goal });
        renderSettings();
        toast(`下一轮 ${goal} 个词`);
        break;
      }
      case 'wrong-filter': {
        ui.wrongFilter = actionEl.dataset.filter || 'all';
        ui.wrongLimit = PAGE_LIMIT;
        renderWrong();
        break;
      }
      case 'toggle-filters': {
        ui.filtersOpen = !ui.filtersOpen;
        ui.scrollFilters = ui.filtersOpen;
        renderWrong();
        break;
      }
      case 'wrong-pos': {
        ui.wrongPos = actionEl.dataset.pos || 'all';
        ui.wrongLimit = PAGE_LIMIT;
        renderWrong();
        break;
      }
      case 'wrong-errors': {
        ui.wrongErrors = actionEl.dataset.errors || 'all';
        ui.wrongLimit = PAGE_LIMIT;
        renderWrong();
        break;
      }
      case 'reset-filters': {
        ui.wrongPos = 'all';
        ui.wrongErrors = 'all';
        ui.wrongLimit = PAGE_LIMIT;
        renderWrong();
        break;
      }
      case 'wrong-more': {
        ui.wrongLimit += PAGE_LIMIT;
        renderWrong();
        break;
      }
      case 'diag-run': {
        runDiagnosis(true);
        break;
      }
      case 'toggle-wrong': {
        const id = actionEl.dataset.id;
        if (ui.expanded.has(id)) ui.expanded.delete(id);
        else ui.expanded.add(id);
        renderWrong();
        break;
      }
      case 'generate-analysis':
      case 'refresh-analysis': {
        generateFor(actionEl.dataset.id);
        break;
      }
      case 'toggle-mastered': {
        const id = actionEl.dataset.id;
        const entry = db.getWrongEntry(id);
        if (!entry) return;
        const nextMastered = !entry.mastered;
        await db.setMastered(id, nextMastered);
        refreshStats();
        renderWrong();
        toast(nextMastered ? '已标记为掌握' : '已标记为待复习');
        break;
      }
      case 'remove-wrong': {
        removeWrong(actionEl.dataset.id);
        break;
      }
      case 'toggle-key': {
        const input = document.getElementById('set-key');
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        const use = actionEl.querySelector('use');
        if (use) use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
        actionEl.setAttribute('aria-label', show ? '隐藏 API Key' : '显示 API Key');
        break;
      }
      case 'save-ai': {
        saveAI();
        break;
      }
      case 'test-ai': {
        testAI(actionEl);
        break;
      }
      case 'export-data': {
        const filename = `cet4-vocab-${db.todayKey()}.json`;
        const payload = db.exportData();
        if (window.AndroidTheme && typeof window.AndroidTheme.saveText === 'function') {
          try {
            const savedPath = window.AndroidTheme.saveText(filename, payload);
            toast(savedPath ? `已保存到 ${savedPath}` : '导出失败，请检查存储权限', savedPath ? '' : 'error');
          } catch (error) {
            toast('导出失败：' + error.message, 'error');
          }
          break;
        }
        const blob = new Blob([payload], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('学习数据已导出');
        break;
      }
      case 'import-data': {
        const file = document.getElementById('import-file');
        if (file) file.click();
        break;
      }
      case 'reset-progress': {
        confirmDialog({
          title: '重置学习进度？',
          body: '会清空当前轮次、答题统计、错词与连续天数；词库和已生成的解析会保留。',
          confirmText: '重置进度',
          danger: true
        }).then(async (ok) => {
          if (!ok) return;
          await db.resetProgress();
          SESSION = null;
          ui.wordId = null;
          ui.spokenFor = null;
          refreshStats();
          renderSettings();
          toast('学习进度已重置');
        });
        break;
      }
      case 'clear-wrong': {
        confirmDialog({
          title: '清空错词本？',
          body: '所有错词记录会被删除，此操作不可撤销。',
          confirmText: '清空',
          danger: true
        }).then(async (ok) => {
          if (!ok) return;
          await db.clearWrong();
          ui.expanded.clear();
          ui.errors.clear();
          ui.wrongTouched = false;
          refreshStats();
          renderSettings();
          toast('错词本已清空');
        });
        break;
      }
      default:
        break;
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id !== 'wrong-search') return;
    ui.wrongSearch = event.target.value;
    ui.wrongLimit = PAGE_LIMIT;
    clearTimeout(ui.searchTimer);
    ui.searchTimer = setTimeout(() => {
      if (route === 'wrong') renderWrong();
    }, 220);
  });

  document.addEventListener('input', (event) => {
    const input = event.target.closest('#chat-input');
    if (!input) return;
    ui.chatInput = input.value;
    setChatSheetOpen(Boolean(input.value.trim()));
    syncChatComposer();
    syncChatViewport();
    syncChatSheet();
  });

  /* 关闭候选面板后，再次点击已有内容的输入框可重新唤出候选面板 */
  document.addEventListener('click', (event) => {
    const input = event.target.closest('#chat-input');
    if (input && ui.chatInput.trim() && !ui.chatSheetOpen) {
      setChatSheetOpen(true);
      syncChatViewport();
      syncChatSheet();
      return;
    }
    /* 底栏内边距上的点击不该丢：把焦点交给输入框 */
    const composer = event.target.closest('.chat-composer');
    if (!composer || event.target.closest('input, button')) return;
    const field = composer.querySelector('input');
    if (field) field.focus();
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id !== 'chat-form') return;
    event.preventDefault();
    sendChat(ui.chatInput);
  });

  document.addEventListener('click', (event) => {
    const clearInput = event.target.closest('[data-chat-clear-input]');
    if (clearInput) {
      ui.chatInput = '';
      setChatSheetOpen(false);
      const input = document.getElementById('chat-input');
      if (input) {
        input.value = '';
        input.focus();
      }
      syncChatComposer();
      syncChatSheet();
      return;
    }
    const clearThread = event.target.closest('[data-chat-clear-thread]');
    if (clearThread) {
      if (ui.chatLoading) return;
      ui.chatMessages = [];
      ui.chatError = '';
      setChatSheetOpen(false);
      renderSearch();
      toast('已清空对话');
      return;
    }
    const speakBtn = event.target.closest('[data-chat-speak]');
    if (speakBtn) {
      speak(speakBtn.dataset.chatSpeak);
      return;
    }
    const pickBtn = event.target.closest('[data-chat-pick]');
    if (pickBtn) {
      const picked = pickBtn.dataset.chatPick || '';
      ui.chatInput = picked;
      const input = document.getElementById('chat-input');
      if (input) input.value = picked;
      setChatSheetOpen(Boolean(picked));
      syncChatComposer();
      syncChatViewport();
      syncChatSheet();
      return;
    }
    const retryBtn = event.target.closest('[data-chat-retry]');
    if (retryBtn) {
      const msg = ui.chatMessages[Number(retryBtn.dataset.chatRetry)];
      if (msg && msg.retry) sendChat(msg.retry.query, msg.retry.kind);
      return;
    }
    const starter = event.target.closest('[data-chat-starter]');
    if (starter) {
      const kind = starter.dataset.chatKind || 'semantics';
      sendChat(starter.dataset.chatStarter, kind === 'freeform' ? null : kind);
      return;
    }
    const suggest = event.target.closest('[data-chat-suggest]');
    if (suggest) {
      const items = chatSuggestions(ui.chatInput);
      const item = items[Number(suggest.dataset.chatSuggest)];
      if (item) sendChat(ui.chatInput, item.id);
      return;
    }
    if (event.target.closest('[data-chat-close]')) {
      setChatSheetOpen(false);
      syncChatSheet();
    }
  });

  document.addEventListener('change', (event) => {
    const toggle = event.target.closest('[data-setting-toggle]');
    if (!toggle) return;
    const key = toggle.dataset.settingToggle;
    const value = toggle.checked;
    SETTINGS = db.saveSettings({ [key]: value });
    if (key === 'autoSpeak' && value) {
      const word = db.currentWord(SESSION);
      speak(word ? word.word : 'vocabulary');
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.target.matches('input, textarea, select')) return;
    if (route !== 'words' || !SESSION || SESSION.done) return;
    if (event.key >= '1' && event.key <= '4' && ui.stage === 'choice' && !ui.locked) {
      event.preventDefault();
      const button = view.querySelector(`[data-action="choose"][data-index="${Number(event.key) - 1}"]`);
      if (button) button.click();
      return;
    }
    if (event.key === 'Enter' && ui.locked) {
      event.preventDefault();
      const button = view.querySelector('[data-action="next"]');
      if (button) button.click();
    }
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncChatViewport);
    window.visualViewport.addEventListener('scroll', syncChatViewport);
  }
  window.addEventListener('resize', () => {
    syncChromeHeight();
    syncChatViewport();
  });
  syncChromeHeight();
  syncChatViewport();

  /* Android 返回键（以及浏览器的 back）先关浮层，而不是直接离开应用：
     系统返回在单 Activity 的 WebView 里会直接 finish，用户点开弹窗或候选面板后
     按返回就退出到桌面。原生侧通过 window.__handleBack() 询问页面（见 MainActivity）。

     这里用显式的浮层栈，而不是 history.back()：popstate 是异步派发的，
     一次返回可能同时触发「关浮层」和「浏览历史回退」，两个浮层会被一起关掉；
     弹窗和面板叠在一起时就表现为「关了一个，另一个也跟着消失」。 */
  const overlayStack = [];

  function pushOverlay(kind) {
    if (overlayStack[overlayStack.length - 1] === kind) return;
    overlayStack.push(kind);
    try {
      history.pushState({ overlay: true }, '');
    } catch (error) {
      /* noop */
    }
  }

  function popOverlay(kind) {
    const index = overlayStack.lastIndexOf(kind);
    if (index === -1) return;
    overlayStack.splice(index, 1);
  }

  function hasOpenOverlay() {
    return Boolean(document.querySelector('#dialog-root dialog[open]')) || ui.chatSheetOpen;
  }

  /* 只关一层：弹窗优先（后开的通常在最上面），否则关候选面板 */
  function closeTopOverlay() {
    const dialog = document.querySelector('#dialog-root dialog[open]');
    if (dialog) {
      popOverlay('dialog');
      dialog.close();
      return true;
    }
    if (ui.chatSheetOpen) {
      popOverlay('sheet');
      ui.chatSheetOpen = false;
      syncChatSheet();
      return true;
    }
    return false;
  }

  /* 页面侧的返回入口：原生返回键与浏览器 back 都走这里。
     这里绝不能再调 history.back()：它会异步派发 popstate，而 popstate 又会关一层，
     等于一次返回关两层（弹窗和候选面板叠着时尤其明显）。overlay 记录只在返回时
     自然被消费，不主动回退。 */
  window.__handleBack = function handleBack() {
    return closeTopOverlay();
  };

  /* 浏览器的 popstate 只在「返回键没有被页面拦截」时到达：
     - 原生返回键走 __handleBack，关掉浮层后 history 不再变化，popstate 不会触发；
     - 浏览器 / 手势返回先触发 popstate，此时若还有浮层就关一层并 return。
     为避免和 __handleBack 重复关闭，用一层「同步消费」标记隔开。 */
  let backConsumedRecently = false;
  window.__markBackConsumed = function markBackConsumed() {
    backConsumedRecently = true;
    setTimeout(() => {
      backConsumedRecently = false;
    }, 300);
  };

  window.addEventListener('popstate', () => {
    if (backConsumedRecently) {
      backConsumedRecently = false;
      return;
    }
    if (closeTopOverlay()) return;
    if (!hasOpenOverlay()) overlayStack.length = 0;
  });

  window.addEventListener('hashchange', navigate);
  window.addEventListener('scroll', () => {
    if (topbar) topbar.classList.toggle('is-scrolled', window.scrollY > 6);
  });

  if (window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemTheme = () => {
      if (!SETTINGS || SETTINGS.theme !== 'system') return;
      applyTheme();
      if (route === 'settings') syncThemeControls();
    };
    if (media.addEventListener) media.addEventListener('change', onSystemTheme);
    else if (media.addListener) media.addListener(onSystemTheme);
  }

  /* ------------------------------------------------------------------- boot -- */
  async function boot() {
    try {
      if (window.mygo && typeof window.mygo.call === 'function') {
        window.CiyuCoreClient = {
          selectSession: (req) => window.mygo.call('CoreService.SelectSession', req),
          answer: (req) => window.mygo.call('CoreService.Answer', req),
          summary: (req) => window.mygo.call('CoreService.Summary', req),
          version: () => Promise.resolve({ core: 'ciyu', version: 'native' })
        };
        console.info('[cet4] native core ready');
      } else if (window.loadCiyuCore) {
        try {
          window.CiyuCoreClient = await window.loadCiyuCore();
          console.info('[cet4] wasm core ready');
        } catch (error) {
          /* 没有 JS 兜底：core 不可用时数据层直接抛错，页面显示原因与重试 */
          console.warn('[cet4] wasm core unavailable', error);
        }
      }
      const result = await db.init();
      WORDS = db.words;
      for (const word of WORDS) {
        word.meaning = localizedMeaning(word.word, word.meaning);
        word.translation = localizedMeaning(word.word, word.translation);
        const fixedPos = localizedPos(word.word, word.pos, word.pos_label);
        word.pos = fixedPos.pos;
        word.pos_label = fixedPos.label;
      }
      SETTINGS = db.getSettings();
      /* 启动即把用户自定义模板交给 prompts，避免首轮搜索用到内置模板 */
      prompts.setOverrides(SETTINGS.promptOverrides);
      STATS = db.getStats();
      SESSION = db.getSession();
      if (!SESSION) SESSION = await db.buildSession(SETTINGS.dailyGoal);
      READY = true;
      applyTheme();
      readNativeSafeArea();
      if (!window.location.hash || !ROUTES.includes(window.location.hash.replace(/^#\/?/, ''))) {
        try {
          history.replaceState(null, '', '#/words');
        } catch (error) {
          window.location.hash = '/words';
        }
      }
      route = parseRoute();
      render();
      animatePage();
      console.info(`[cet4] ${result.count} words loaded`);
    } catch (error) {
      console.error(error);
      view.innerHTML = `
        <div class="empty-state" style="margin-top:40px">
          <div class="empty-icon">${icon('i-alert')}</div>
          <h3>词库加载失败</h3>
          <p>${esc(error.message || '未知错误')}</p>
          <button class="btn btn--filled" type="button" onclick="location.reload()">${icon('i-rotate')}重试</button>
        </div>`;
    }
  }

  boot();
})();