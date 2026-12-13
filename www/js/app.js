/* ==========================================================================
   CET-4 APK · app controller
   ========================================================================== */
(function () {
  'use strict';

  const db = CET4.db;
  const llm = CET4.llm;
  const view = document.getElementById('view');
  const bottomNav = document.getElementById('bottom-nav');
  const railNav = document.getElementById('rail-nav');
  const snackbar = document.getElementById('snackbar');
  const snackbarText = document.getElementById('snackbar-text');
  const brandSub = document.getElementById('brand-sub');
  const streakChip = document.getElementById('streak-chip');
  const streakLabel = document.getElementById('streak-label');
  const themeBtn = document.getElementById('theme-btn');
  const topbar = document.getElementById('topbar');
  const dialogRoot = document.getElementById('dialog-root');
  const themeMeta = document.querySelector('meta[name="theme-color"]');

  const ROUTES = ['words', 'wrong', 'search', 'settings'];
  const PAGE_LIMIT = 30;
  const PART_LABELS = { prefix: '前缀', root: '词根', suffix: '后缀', word: '单词' };

  let route = 'words';
  let READY = false;
  let WORDS = [];
  let SETTINGS = null;
  let STATS = null;
  let SESSION = null;
  let wordAnim = false;

  const ui = {
    wordId: null,
    stage: 'gate',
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
    chatError: ''
  };

  /* --------------------------------------------------------------- helpers -- */
  const esc = (value) =>
    String(value == null ? '' : value).replace(/[&<>"']/g, (char) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });

  const icon = (id, cls) => `<svg class="icon ${cls || ''}" aria-hidden="true"><use href="#${id}"></use></svg>`;
  const pad2 = (n) => String(n).padStart(2, '0');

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
      window.speechSynthesis.speak(utter);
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

  function applySafeArea(top, bottom) {
    const root = document.documentElement;
    root.style.setProperty('--safe-top', `${Math.max(0, Number(top) || 0)}px`);
    root.style.setProperty('--safe-bottom', `${Math.max(0, Number(bottom) || 0)}px`);
  }

  window.__setSafeArea = applySafeArea;

  function readNativeSafeArea() {
    try {
      if (window.AndroidTheme && typeof window.AndroidTheme.getSafeArea === 'function') {
        const value = JSON.parse(window.AndroidTheme.getSafeArea() || '{}');
        applySafeArea(value.top, value.bottom);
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

  function updateShell() {
    if (!READY) return;
    const stats = STATS || refreshStats();
    if (brandSub) {
      brandSub.textContent =
        route === 'words'
          ? `${stats.total.toLocaleString()} 词 · 已学 ${stats.learned.toLocaleString()}`
          : route === 'wrong'
            ? `错词复习 · ${stats.wrongTotal} 个`
            : route === 'search'
              ? '问词 · 语义 · 语法 · 搭配'
              : 'OpenAPI · 学习偏好';
    }
    if (streakLabel) streakLabel.textContent = `${stats.streak} 天`;
    if (streakChip) streakChip.classList.toggle('is-hot', stats.streak > 0);
    renderNav(stats);
    updateThemeButton();
    if (topbar) topbar.classList.toggle('is-scrolled', window.scrollY > 6);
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
  function buildOptions(word) {
    const cleanMeaning = (w) =>
      w.meaning && /[\u3400-\u9fff]/.test(w.meaning) && !/[A-Za-z]/.test(w.meaning);
    const samePos = WORDS.filter(
      (w) => w.id !== word.id && w.pos === word.pos && cleanMeaning(w) && w.meaning !== word.meaning
    );
    const other = WORDS.filter(
      (w) => w.id !== word.id && cleanMeaning(w) && w.meaning !== word.meaning
    );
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
    const samePos = WORDS.filter(
      (w) => w.id !== word.id && w.pos === word.pos && w.word.toLowerCase() !== lower
    );
    const other = WORDS.filter((w) => w.id !== word.id && w.word.toLowerCase() !== lower);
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
              ${word.phonetic_uk && word.phonetic_uk !== word.phonetic_us ? `<span class="phonetic" lang="en">UK ${esc(word.phonetic_uk)}</span>` : ''}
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
          <div class="boot-mark">Aa</div>
          <h2>正在准备本轮</h2>
          <p>Go core 正在挑选单词</p>
          <div class="boot-bar"><span></span></div>
        </div>`;
      updateShell();
      return;
    }

    if (SESSION.done || SESSION.index >= SESSION.ids.length) {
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
    const headHTML = direction === 'en2zh' ? wordHeadHTML(word) : meaningHeadHTML(word);
    const total = SESSION.ids.length;
    const done = Math.min(total, Number(SESSION.index) || 0);
    const overall = STATS;
    const pct = total ? Math.round((done / total) * 100) : 0;

    view.innerHTML = `
      <div class="page-head">
        <div class="page-head-copy">
          <div class="eyebrow">${icon('i-target')}CET-4 · SESSION</div>
          <h2>今天的单词</h2>
          <p class="page-sub">本轮 <b>${Math.min(SESSION.index + 1, total)}</b> / ${total} · 已学 <b>${overall.learned.toLocaleString()}</b> / ${overall.total.toLocaleString()}</p>
        </div>
        ${progressRingHTML(done, total)}
      </div>

      <article class="study-card" id="study-card">
        <div class="confetti-layer" id="confetti-layer" aria-hidden="true"></div>
        <div class="card-top">
          <span class="chip ${posChipClass(word.pos)}">${esc(word.pos_label)}</span>
          <span class="chip chip--outline">${direction === 'en2zh' ? '英 → 中' : '中 → 英'}</span>
          <span class="card-index">${pad2(SESSION.index + 1)} / ${pad2(total)}</span>
        </div>

        ${headHTML}

        ${ui.stage === 'reveal' ? '' : '<div class="stage-divider"></div>'}
        ${stageHTML(word, direction)}
      </article>

      <div class="tip-strip">
        ${icon('i-lightbulb')}
        <span>先回忆，再看答案。答错或不知道会自动进入错词本；错词页可调用 OpenAPI 生成构词法、词根与例句。</span>
      </div>

      <div class="word-dots" aria-hidden="true">
        ${SESSION.ids
          .map((id, index) => {
            const doneWord = index < SESSION.index;
            const wrong = doneWord && db.getWrongEntry(id);
            const cls = [
              'word-dot',
              doneWord ? 'is-done' : '',
              index === SESSION.index ? 'is-current' : '',
              wrong ? 'is-wrong' : ''
            ]
              .filter(Boolean)
              .join(' ');
            const w = db.map.get(id);
            return `<span class="${cls}" title="${esc(w ? w.word : '')}"></span>`;
          })
          .join('')}
      </div>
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
    const reverse = direction === 'zh2en';
    if (ui.stage === 'gate') {
      return `
        <div class="gate">
          <h3 class="gate-q">${reverse ? '知道它的英文吗？' : '认识这个单词吗？'}</h3>
          <p class="gate-hint">${reverse ? '先回忆英文拼写，再查看答案' : '先凭记忆判断，再查看释义'} · 第 ${SESSION.index + 1} 个</p>
          <div class="gate-actions">
            <button class="btn btn--filled" type="button" data-action="know">
              ${icon('i-check')}${reverse ? '知道' : '认识'}
            </button>
            <button class="btn btn--outlined" type="button" data-action="unknown">
              ${icon('i-x')}${reverse ? '不知道' : '不认识'}
            </button>
          </div>
        </div>`;
    }

    if (ui.stage === 'choice') {
      return `
        <div class="stage-eyebrow">${icon('i-sparkles')}${reverse ? '第 2 步 · 拼写回忆' : '第 2 步 · 词义辨析'}</div>
        <h3 class="stage-title">${reverse ? '哪个是它的英文？' : '它是什么意思？'}</h3>
        <p class="gate-hint">${reverse ? '从 4 个单词中选出对应项' : '从 4 个释义中选出最接近的一项'}</p>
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
                <button class="${cls}${reverse ? ' option--word' : ''}" style="--i:${index}" type="button" data-action="choose" data-index="${index}" ${ui.locked ? 'disabled' : ''}>
                  <span class="option-letter">${String.fromCharCode(65 + index)}</span>
                  <span ${reverse ? 'lang="en"' : ''}>${esc(option.text)}</span>
                  ${mark}
                </button>`;
            })
            .join('')}
        </div>
        ${ui.locked && ui.outcome !== 'correct' ? optionGlossaryHTML() : ''}
        ${ui.locked ? answerNoteHTML() : ''}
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
        ${cached && !generating ? `
          <button class="btn btn--text btn--icon" type="button" data-action="refresh-analysis" data-id="${esc(word.id)}">
            ${icon('i-refresh')}重新生成
          </button>` : ''}
      </section>`;
  }

  function optionGlossaryHTML() {
    if (!ui.options.length) return '';
    return `
      <section class="option-glossary" aria-label="全部选项释义">
        <div class="option-glossary-head">${icon('i-layers')}全部选项释义</div>
        ${ui.options
          .map(
            (option, index) => `
            <div class="option-gloss ${option.correct ? 'is-correct' : ''}">
              <span class="option-gloss-index">${String.fromCharCode(65 + index)}</span>
              <b class="option-gloss-word" lang="en">${esc(option.word || '')}</b>
              <span class="option-gloss-meaning">${esc(option.meaning || option.text || '')}</span>
            </div>`
          )
          .join('')}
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

  function answerNoteHTML() {
    if (ui.outcome === 'correct') {
      return `<div class="answer-note answer-note--success">${icon('i-check-circle')}<span>选对了，记忆 +1。保持这个节奏。</span></div>`;
    }
    return `<div class="answer-note answer-note--error">${icon('i-alert')}<span>选错了，正确答案已标出。该词已自动加入错词本。</span></div>`;
  }

  function revealHTML(word, direction) {
    const reverse = direction === 'zh2en';
    const isLast = SESSION.index >= SESSION.ids.length - 1;
    const status =
      ui.outcome === 'correct'
        ? `<span class="chip chip--success correct-chip">${icon('i-check')}回答正确</span>`
        : `<span class="chip chip--error">${icon('i-bookmark')}已记入错词本</span>`;
    const full = word.translation && word.translation !== word.meaning;
    const phoneticPair = `
      <div class="phonetic-pair">
        ${word.phonetic_us ? `<span class="phonetic" lang="en">${esc(word.phonetic_us)}</span>` : ''}
        ${word.phonetic_uk && word.phonetic_uk !== word.phonetic_us ? `<span class="phonetic" lang="en">UK ${esc(word.phonetic_uk)}</span>` : ''}
      </div>`;
    return `
      <div class="reveal">
        <div class="reveal-top">
          <span class="reveal-label">${reverse ? '英文单词' : '中文释义'}</span>
          ${status}
        </div>
        ${reverse
          ? `<p class="meaning meaning--en" lang="en">${esc(word.word)}</p>
             <div class="phonetic-row">${phoneticPair}</div>
             <p class="meaning-zh">${esc(word.meaning)}</p>`
          : `<p class="meaning">${esc(word.meaning)}</p>`}
        <div class="meaning-meta">
          <span>${esc(word.pos_label)}</span>
          ${reverse ? '' : `<span class="dot-sep"></span><span>${esc(word.phonetic_us || word.phonetic_uk || '')}</span>`}
          <span class="dot-sep"></span>
          <span>${word.sources} 本词书收录</span>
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
        <div class="key-hint">
          <span class="kbd">1</span><span class="kbd">4</span> 选择选项
          <span class="kbd">Enter</span> 下一个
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

  function summaryHTML() {
    refreshStats();
    const total = SESSION.ids.length;
    const rawAnswered = Math.max(Number(SESSION.answered) || 0, Number(SESSION.index) || 0);
    const correct = Math.max(0, Number(SESSION.correct) || 0);
    const wrong = Math.max(0, Number(SESSION.wrong) || 0);
    const graded = correct + wrong;
    const answered = Math.min(total, Math.max(rawAnswered, graded));
    const consistent = graded > 0 && graded <= answered;
    const accuracy = consistent ? Math.round((correct / graded) * 100) : null;
    const accuracyText = accuracy == null ? '—' : `${accuracy}%`;
    const message =
      accuracy == null
        ? '这一轮没有留下答题统计，重新来一轮即可。'
        : accuracy >= 80
          ? '状态很稳，继续保持这个节奏。'
          : accuracy >= 50
            ? '已经记下大部分，错词再刷一轮会更牢。'
            : '别急，错词页的 AI 解析会帮你记住它们。';

    return `
      <div class="page-head">
        <div class="page-head-copy">
          <div class="eyebrow">${icon('i-graduation')}Session Complete</div>
          <h2>本轮完成</h2>
          <p class="page-sub">正确率 <b>${accuracyText}</b> · ${message}</p>
        </div>
        ${progressRingHTML(total, total)}
      </div>

      <div class="summary-card">
        <div class="summary-badge">${icon('i-check-circle')}</div>
        <h3>${answered} 个词，走完一轮</h3>
        <p>${esc(message)}</p>
        <div class="summary-stats">
          <div class="summary-stat"><b>${answered}</b><span>完成</span></div>
          <div class="summary-stat"><b>${consistent ? correct : '—'}</b><span>答对</span></div>
          <div class="summary-stat"><b>${consistent ? wrong : '—'}</b><span>错词</span></div>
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

      <div class="tip-strip">
        ${icon('i-sparkles')}
        <span>词库共 ${STATS.total.toLocaleString()} 词，已学 ${STATS.learned.toLocaleString()}，掌握 ${STATS.mastered.toLocaleString()}。每天 ${SETTINGS.dailyGoal} 个，积少成多。</span>
      </div>

      <div class="word-dots" aria-hidden="true">
        ${SESSION.ids.map(() => '<span class="word-dot is-done"></span>').join('')}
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

    view.innerHTML = `
      <div class="page-head">
        <div class="page-head-copy">
          <div class="eyebrow">${icon('i-bookmark')}Review Deck</div>
          <h2>错词本</h2>
          <p class="page-sub">构词法 · 词根 · AI 例句</p>
        </div>
      </div>

      <div class="stats-row">
        <div class="stat-card stat-card--accent">
          <b>${STATS.wrongReview}</b>
          <span>待复习</span>
        </div>
        <div class="stat-card">
          <b>${STATS.wrongMastered}</b>
          <span>已掌握</span>
        </div>
        <div class="stat-card">
          <b>${STATS.wrongEvents}</b>
          <span>累计错误</span>
        </div>
      </div>

      <div class="tip-strip">
        ${icon('i-sparkles')}
        <span>解析由设置页的 OpenAPI 生成；未配置时先看词典信息，配置后可生成构词、词根与例句。<a href="#/settings">去配置</a></span>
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
          <label class="search-field" style="margin-top:14px">
            ${icon('i-search')}
            <input id="wrong-search" type="search" placeholder="搜索错词 / 释义…" value="${esc(ui.wrongSearch)}" autocomplete="off" />
          </label>
          <div class="filter-row">
            ${filterChip('all', '全部', STATS.wrongTotal)}
            ${filterChip('review', '待复习', STATS.wrongReview)}
            ${filterChip('mastered', '已掌握', STATS.wrongMastered)}
          </div>
          <div class="filter-tools">
            <button class="filter-toggle ${ui.filtersOpen ? 'is-open' : ''}" type="button" data-action="toggle-filters" aria-expanded="${ui.filtersOpen}">
              ${icon('i-filter')}高级筛选${advancedFilterCount() ? ` · ${advancedFilterCount()}` : ''}
            </button>
            ${advancedFilterCount() ? `<button class="filter-reset" type="button" data-action="reset-filters">清除</button>` : ''}
          </div>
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

  function filterChip(value, label, count) {
    return `<button class="filter-chip" type="button" data-action="wrong-filter" data-filter="${value}" aria-pressed="${ui.wrongFilter === value}">${label} ${count}</button>`;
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
                  ${entry.phonetic_uk && entry.phonetic_uk !== entry.phonetic_us ? `<span lang="en">UK ${esc(entry.phonetic_uk)}</span>` : ''}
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
                    hasAnalysis && !generating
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
    return `
      <div class="analysis-empty">
        <div class="analysis-empty-icon">${icon('i-sparkles')}</div>
        <div class="analysis-empty-text">
          <b>还没有构词解析</b>
          <span>${configured ? '调用已配置的 OpenAPI 生成前缀 / 词根 / 后缀、同根词与 2 条例句。' : '先在设置页配置 OpenAPI，即可生成构词法、词根与带翻译例句。'}</span>
        </div>
        <button class="icon-btn icon-btn--tonal" type="button" data-action="generate-analysis" data-id="${esc(entry.id)}" aria-label="生成 AI 解析">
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

  function analysisHTML(entry) {
    const analysis = entry.analysis;
    const sourceLabel = entry.analysisSource === 'api' ? 'AI 生成' : '内置示例';
    const sourceIcon = entry.analysisSource === 'api' ? 'i-sparkles' : 'i-info';
    const parts = (analysis.morphology && analysis.morphology.parts) || [];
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
              <b>${esc(part.text)}</b>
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
                  .map((item) => `<span class="chip"><b>${esc(item.word)}</b>${item.meaning ? ` · ${esc(item.meaning)}` : ''}</span>`)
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
                  <p class="example-en" lang="en">${highlightWord(example.en, entry.word)}</p>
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
    if (!llm.isConfigured(SETTINGS)) {
      if (route === 'wrong') ui.expanded.add(id);
      toast('请先在设置页配置 OpenAPI 接口', 'error');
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
  function renderSettings() {
    refreshStats();
    SETTINGS = db.getSettings();
    const configured = llm.isConfigured(SETTINGS);
    const endpoint = configured ? llm.chatUrl(SETTINGS.baseUrl) : '未配置';

    view.innerHTML = `
      <div class="page-head">
        <div class="page-head-copy">
          <div class="eyebrow">${icon('i-settings')}Preferences</div>
          <h2>设置</h2>
          <p class="page-sub">接口、主题与学习数据</p>
        </div>
      </div>

      <div class="settings-stack">
        <section class="settings-card settings-card--ai">
          <div class="settings-head">
            <div class="settings-icon settings-icon--tertiary">${icon('i-sparkles')}</div>
            <div>
              <h3>AI 解析 · OpenAPI</h3>
              <p>错词页的构词法、词根与例句由大模型生成</p>
            </div>
          </div>

          <div class="ai-status">
            <span class="status-dot ${configured ? 'is-on' : 'is-mock'}"></span>
            <span>${configured ? `已配置 <b>${esc(SETTINGS.model)}</b> · ${llm.canUseNativeHttp() ? '原生 HTTP' : '浏览器 fetch'}` : '未配置 · 错词页先展示词典数据'}</span>
          </div>

          <label class="field">
            <input id="set-base" type="url" placeholder=" " autocomplete="off" spellcheck="false" value="${esc(SETTINGS.baseUrl)}" />
            <span>Base URL</span>
          </label>
          <span class="field-hint">例如 <code>https://api.openai.com/v1</code>，需兼容 Chat Completions</span>
          <span class="field-hint">APK 使用原生 HTTP 通道，不受浏览器 CORS 限制；模拟器访问电脑请用 <code>10.0.2.2</code>。</span>

          <label class="field field--action">
            <input id="set-key" type="password" placeholder=" " autocomplete="off" spellcheck="false" value="${esc(SETTINGS.apiKey)}" />
            <span>API Key</span>
            <button class="icon-btn icon-btn--sm field-action" type="button" data-action="toggle-key" aria-label="显示或隐藏 API Key">
              ${icon('i-eye')}
            </button>
          </label>
          <span class="field-hint">仅保存在本机 SQLite 数据库，不会上传到别处</span>

          <div class="form-row">
            <label class="field">
              <input id="set-model" type="text" placeholder=" " autocomplete="off" spellcheck="false" value="${esc(SETTINGS.model)}" />
              <span>模型</span>
            </label>
            <div>
              <div class="setting-row" style="border:0;padding:17px 0 0;margin:0">
                <div class="setting-row-copy"><b>温度</b><span>越低越稳定</span></div>
                <span class="range-value" id="temp-value">${Number(SETTINGS.temperature).toFixed(1)}</span>
              </div>
              <input id="set-temp" type="range" min="0" max="1" step="0.1" value="${Number(SETTINGS.temperature)}" aria-label="生成温度" style="width:100%;margin-top:6px;accent-color:var(--md-primary)" />
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-row-copy">
              <b>JSON 模式</b>
              <span>请求 response_format=json_object，兼容 OpenAI 协议</span>
            </div>
            ${switchHTML('jsonMode', SETTINGS.jsonMode, 'JSON 模式')}
          </div>

          <details class="prompt-details">
            <summary>高级 · 提示词模板</summary>
            <label class="field">
              <textarea id="set-prompt" placeholder=" " spellcheck="false">${esc(SETTINGS.prompt)}</textarea>
              <span>提示词模板</span>
            </label>
            <span class="field-hint">占位符：<code>{word}</code> <code>{phonetic}</code> <code>{pos}</code> <code>{meaning}</code></span>
          </details>

          <div class="form-actions">
            <button class="btn btn--outlined" type="button" data-action="test-ai">${icon('i-zap')}测试连接</button>
            <button class="btn btn--filled" type="button" data-action="save-ai">${icon('i-check')}保存配置</button>
          </div>
          <span class="field-hint">接口地址：<code>${esc(endpoint)}</code></span>
        </section>

        <section class="settings-card">
          <div class="settings-head">
            <div class="settings-icon">${icon('i-target')}</div>
            <div>
              <h3>学习节奏</h3>
              <p>每轮单词数与每日目标</p>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-copy">
              <b>每轮词数</b>
              <span>下一轮生效，当前进度不受影响</span>
            </div>
            <span class="range-value">${SETTINGS.dailyGoal}</span>
          </div>
          <div class="segmented goal-segmented" role="radiogroup" aria-label="每轮词数">
            ${goalButton(10, SETTINGS.dailyGoal)}
            ${goalButton(20, SETTINGS.dailyGoal)}
            ${goalButton(30, SETTINGS.dailyGoal)}
          </div>

          <div class="setting-row">
            <div class="setting-row-copy">
              <b>自动发音</b>
              <span>进入新单词时自动朗读</span>
            </div>
            ${switchHTML('autoSpeak', SETTINGS.autoSpeak, '自动发音')}
          </div>

          <div class="setting-row">
            <div class="setting-row-copy">
              <b>触感反馈</b>
              <span>答错时轻微震动（支持的手机会生效）</span>
            </div>
            ${switchHTML('haptics', SETTINGS.haptics, '触感反馈')}
          </div>
        </section>

        <section class="settings-card">
          <div class="settings-head">
            <div class="settings-icon">${icon('i-sun')}</div>
            <div>
              <h3>外观</h3>
              <p>跟随系统，或固定浅色 / 深色</p>
            </div>
          </div>
          <div class="segmented" role="radiogroup" aria-label="主题" style="margin-top:16px">
            ${themeButton('system', '跟随系统', SETTINGS.theme)}
            ${themeButton('light', '浅色', SETTINGS.theme)}
            ${themeButton('dark', '深色', SETTINGS.theme)}
          </div>
        </section>

        <section class="settings-card">
          <div class="settings-head">
            <div class="settings-icon settings-icon--secondary">${icon('i-database')}</div>
            <div>
              <h3>离线词库</h3>
              <p>${STATS.total.toLocaleString()} 个 CET-4 词条 · SQLite</p>
            </div>
          </div>
          <div class="db-stats-grid">
            <div class="db-stat"><b>${STATS.total.toLocaleString()}</b><span>词条总数</span></div>
            <div class="db-stat"><b>${STATS.learned.toLocaleString()}</b><span>已学</span></div>
            <div class="db-stat"><b>${STATS.mastered.toLocaleString()}</b><span>已掌握</span></div>
            <div class="db-stat"><b>${STATS.streak}</b><span>连续天数</span></div>
          </div>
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
        </section>

        <section class="settings-card settings-card--wide">
          <div class="settings-note">
            ${icon('i-info')}
            <span>CET-4 单词本为离线 APK：词库来自 DictionaryData（Apache-2.0），已去重合并为 6,180 词条并打包为 SQLite。学习进度与 AI 解析缓存在本机 IndexedDB；导出文件不包含 API Key。</span>
          </div>
          <div class="settings-version">CET-4 VOCAB · APK · v1.0</div>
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
    const model = document.getElementById('set-model').value.trim() || 'gpt-4o-mini';
    const temperature = Number(document.getElementById('set-temp').value);
    const jsonMode = document.getElementById('toggle-jsonMode').checked;
    const prompt = document.getElementById('set-prompt').value.trim();

    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
      throw new Error('Base URL 需要以 http:// 或 https:// 开头');
    }
    return {
      ...SETTINGS,
      baseUrl,
      apiKey,
      model,
      temperature: Number.isFinite(temperature) ? temperature : 0.4,
      jsonMode,
      prompt: prompt || SETTINGS.prompt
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
    SETTINGS = db.saveSettings(config);
    applyTheme();
    renderSettings();
    toast(llm.isConfigured(config) ? 'AI 配置已保存' : '已保存；填写密钥后即可调用接口');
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
    });
  }

  /* ----------------------------------------------------------- stats card -- */
  async function openStatsDialog() {
    hideToast();
    const summary = await db.getLearningSummary();
    const total = Math.max(1, summary.total);
    const pct = Math.min(100, Math.round((summary.learned / total) * 100));
    const maxDay = Math.max(1, ...summary.week.map((day) => day.count));
    const accuracy = summary.accuracy == null ? '—' : `${summary.accuracy}%`;
    let conclusion = '今天先认识 10 个词，连续天数会从这里亮起来。';
    if (summary.streak > 0 && summary.wrongReview > 0) {
      conclusion = `已连续 ${summary.streak} 天，还有 ${summary.wrongReview} 个错词待复习。今天再收个尾。`;
    } else if (summary.streak > 0 && summary.mastered > 0) {
      conclusion = `连续 ${summary.streak} 天，已掌握 ${summary.mastered} 个词，保持这个节奏。`;
    } else if (summary.streak > 0) {
      conclusion = `连续 ${summary.streak} 天，今天再认识几个新词。`;
    }

    dialogRoot.innerHTML = `
      <dialog class="md-dialog stats-dialog" aria-label="学习数据总结">
        <button class="stats-close icon-btn" type="button" data-dialog="close" aria-label="关闭">
          ${icon('i-x')}
        </button>
        <div class="stats-card" id="stats-card">
          <div class="stats-head">
            <span class="eyebrow">${icon('i-target')}学习总结</span>
            <h3>${summary.streak} 天连续学习</h3>
            <p>${summary.activeDays} 天有记录 · 共 ${summary.total.toLocaleString()} 词</p>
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
            <div><b>${summary.learned.toLocaleString()}</b><span>已学</span></div>
            <div><b>${summary.mastered.toLocaleString()}</b><span>掌握</span></div>
            <div><b>${summary.wrongReview}</b><span>待复习</span></div>
            <div><b>${accuracy}</b><span>正确率</span></div>
          </div>

          <div class="stats-progress">
            <div class="stats-progress-label"><span>已学进度</span><b>${pct}%</b></div>
            <div class="stats-track"><i style="width:${pct}%"></i></div>
          </div>

          <div class="stats-week">
            <div class="stats-week-head"><span>近 7 天</span><small>${summary.activeDays} 天有学习</small></div>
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
          <div class="stats-foot">CET-4 单词本 · 每天进步一点</div>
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
  }

  function shareStats() {
    const card = document.getElementById('stats-card');
    const dialog = card?.closest('dialog');
    if (!card || !dialog) return;
    if (!(window.AndroidTheme && typeof window.AndroidTheme.shareSummary === 'function')) {
      toast('截图分享请在 APK 内使用', 'error');
      return;
    }
    dialog.classList.add('is-sharing');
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
    setTimeout(() => dialog.classList.remove('is-sharing'), 1600);
  }

  /* ---------------------------------------------------------------- router -- */
  function parseRoute() {
    const hash = window.location.hash.replace(/^#\/?/, '').split('?')[0];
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
    ui.chatSheetOpen = false;
    if (changed) window.scrollTo({ top: 0, behavior: 'auto' });
    if (READY) {
      render();
      animatePage();
    }
  }

  function render() {
    if (!READY) return;
    if (route === 'words') renderWords();
    else if (route === 'wrong') renderWrong();
    else if (route === 'search') renderSearch();
    else {
      const chatRoot = document.getElementById('chat-root');
      if (chatRoot) chatRoot.innerHTML = '';
      renderSettings();
    }
    updateShell();
  }


  /* ---------------------------------------------------------------- search -- */
  function chatSuggestions(query) {
    const q = String(query || '').trim();
    if (!q) return [];
    return [
      { id: 'semantics', label: '语义', hint: '义项 · 考点', prompt: `请解释「${q}」的语义、常见义项和 CET-4 考点。` },
      { id: 'grammar', label: '语法', hint: '词性 · 句型', prompt: `请说明「${q}」的词性、语法结构和常见句型。` },
      { id: 'collocation', label: '搭配', hint: '短语 · 固定搭配', prompt: `请列出「${q}」的常见搭配、固定短语，并给例句。` },
      { id: 'sentence', label: '组合句子', hint: '造句 · 翻译', prompt: `请用「${q}」造 3 个 CET-4 水平的句子，并附中文翻译。` },
      { id: 'roots', label: '词根词缀', hint: '构词 · 记忆', prompt: `请拆解「${q}」的词根词缀，并给出记忆方法。` },
      { id: 'confusable', label: '易混词', hint: '辨析 · 对比', prompt: `请辨析「${q}」的易混词，说明区别和用法。` }
    ];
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

  function chatBubbleHTML(message) {
    const user = message.role === 'user';
    const text = String(message.text || '').replace(/\n/g, '<br>');
    return `
      <div class="chat-bubble ${user ? 'chat-bubble--user' : 'chat-bubble--assistant'}">
        ${user ? '' : `<span class="chat-avatar">${icon('i-sparkles')}</span>`}
        <div class="chat-bubble-body">${text}</div>
      </div>`;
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
    requestAnimationFrame(() => {
      const composer = document.querySelector('.chat-composer');
      if (!composer) return;
      const top = composer.getBoundingClientRect().top;
      const sheetBottom = Math.max(0, Math.round(layoutHeight - top + 8));
      root.style.setProperty('--chat-sheet-bottom', `${sheetBottom}px`);
    });
  }

  window.__setImeHeight = function (height) {
    const value = Math.max(0, Number(height) || 0);
    document.documentElement.style.setProperty('--ime-height', `${Math.round(value)}px`);
    syncChatViewport();
  };

  function syncChatSheet() {
    const sheet = document.getElementById('chat-sheet');
    const backdrop = document.getElementById('chat-sheet-backdrop');
    const list = document.getElementById('chat-suggestions');
    const headQuery = sheet && sheet.querySelector('.chat-sheet-head span');
    if (!sheet || !backdrop || !list) return;
    if (headQuery) headQuery.textContent = ui.chatInput ? ui.chatInput : '输入一个词开始';
    const suggestions = chatSuggestions(ui.chatInput);
    const open = ui.chatSheetOpen && suggestions.length > 0;
    list.innerHTML = suggestions
      .map(
        (item, index) => `
        <button class="chat-suggestion" type="button" data-chat-suggest="${index}">
          <span class="chat-suggestion-icon">${icon('i-sparkles')}</span>
          <span class="chat-suggestion-copy">
            <b>${item.label}</b>
            <small>${item.hint}</small>
          </span>
          ${icon('i-chevron-right', 'chat-suggestion-arrow')}
        </button>`
      )
      .join('');
    sheet.classList.toggle('is-open', open);
    backdrop.classList.toggle('is-open', open);
    sheet.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  function scrollChatToEnd() {
    requestAnimationFrame(() => {
      const thread = document.getElementById('chat-thread');
      if (thread && thread.lastElementChild) {
        thread.lastElementChild.scrollIntoView({ block: 'end', behavior: 'smooth' });
      }
    });
  }

  function renderSearch() {
    if (!ui.chatMessages.length) {
      ui.chatMessages.push({
        role: 'assistant',
        text: '输入一个单词或中文释义，我会结合词库回答。\n也可以直接输入问题，比如“abandon 怎么用？”'
      });
    }
    view.innerHTML = `
      <div class="chat-page">
        <div class="chat-head">
          <div>
            <div class="eyebrow">${icon('i-sparkles')}Ask Word Isle</div>
            <h2>搜搜</h2>
            <p>词库命中后，把释义、词性、搭配带进对话。</p>
          </div>
        </div>
        <div class="chat-thread" id="chat-thread">
          ${ui.chatMessages.map(chatBubbleHTML).join('')}
          ${ui.chatLoading ? `<div class="chat-bubble chat-bubble--assistant chat-bubble--typing"><span class="chat-avatar">${icon('i-sparkles')}</span><span class="typing-dots"><i></i><i></i><i></i></span></div>` : ''}
        </div>
        <form class="chat-composer" id="chat-form">
          <input id="chat-input" type="text" value="${esc(ui.chatInput)}" placeholder="输入单词 / 中文释义 / 问题…" autocomplete="off" enterkeyhint="send" />
          <button class="chat-send" type="submit" aria-label="发送">${icon('i-arrow-right')}</button>
        </form>
      </div>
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
        <div class="chat-suggestions" id="chat-suggestions"></div>
      </section>`;
    const chatRoot = document.getElementById('chat-root');
    if (chatRoot) {
      chatRoot.innerHTML = '';
      view.querySelectorAll('.chat-sheet, .chat-sheet-backdrop').forEach((node) => chatRoot.appendChild(node));
    }
    syncChatViewport();
    syncChatSheet();
    scrollChatToEnd();
  }

  async function sendChat(promptText, queryOverride) {
    const query = String(queryOverride == null ? ui.chatInput : queryOverride).trim();
    if (!query || ui.chatLoading) return;
    const prompt = String(promptText || `请解释「${query}」的语义、常见义项和 CET-4 考点。`).trim();
    ui.chatMessages.push({ role: 'user', text: prompt });
    ui.chatInput = '';
    ui.chatSheetOpen = false;
    ui.chatLoading = true;
    ui.chatError = '';
    renderSearch();

    if (!llm.isConfigured(SETTINGS)) {
      ui.chatMessages.push({
        role: 'assistant',
        text: '还没有配置 OpenAPI。请到「设置 → OpenAPI」填写 Base URL、API Key 和模型后再试。'
      });
      ui.chatLoading = false;
      if (route === 'search') renderSearch();
      return;
    }

    const context = chatContext(query);
    const messages = [
      {
        role: 'system',
        content: '你是“词屿”的 CET-4 英语词汇助教。用简体中文回答，结合给出的词库信息；不确定时明确说明。回答要具体、简洁，优先给可记忆的用法和例句。'
      },
      ...ui.chatMessages.slice(-8).map((message) => ({ role: message.role, content: message.text }))
    ];
    const last = messages[messages.length - 1];
    last.content += `\n\n【词库信息】\n${context.text}`;

    try {
      const reply = await llm.chat(messages, SETTINGS);
      ui.chatMessages.push({ role: 'assistant', text: reply || '模型没有返回内容，请换一种问法。' });
    } catch (error) {
      ui.chatError = error.message || '生成失败';
      ui.chatMessages.push({ role: 'assistant', text: `生成失败：${ui.chatError}` });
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
        ui.options = currentDirection() === 'zh2en' ? buildWordOptions(word) : buildOptions(word);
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
      case 'replay': {
        SESSION = await db.resetSession();
        refreshStats();
        ui.wordId = null;
        ui.spokenFor = null;
        ui.scrollReveal = false;
        renderWords();
        animatePage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        toast('新的一轮开始了');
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
    ui.chatSheetOpen = Boolean(input.value.trim());
    syncChatViewport();
    syncChatSheet();
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id !== 'chat-form') return;
    event.preventDefault();
    sendChat(null, ui.chatInput);
  });

  document.addEventListener('click', (event) => {
    const suggest = event.target.closest('[data-chat-suggest]');
    if (suggest) {
      const items = chatSuggestions(ui.chatInput);
      const item = items[Number(suggest.dataset.chatSuggest)];
      if (item) sendChat(item.prompt, ui.chatInput);
      return;
    }
    if (event.target.closest('[data-chat-close]')) {
      ui.chatSheetOpen = false;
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
  window.addEventListener('resize', syncChatViewport);
  syncChatViewport();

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
          console.warn('[cet4] wasm core unavailable, using JS fallback', error);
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