/* ==========================================================================
   CET-4 APK · 搜搜提示词模板
   ==========================================================================
   把「搜搜请求拼装」（消息数组、系统提示词、词库上下文、模板、模型参数）整个收到
   这里，前端只负责展示与交互。

   对外接口（挂载在 window.CET4.prompts）：

     requestFor(query, kind, options) -> request | null
       查词按钮/快捷提问走这里。kind 见 KINDS；query 为空返回 null。

     requestForFreeform(text, options) -> request | null
       用户在输入框自由输入时走这里。命中词库 → 按语义模板；否则 → freeform。

   request 结构（前端只需要消费这一个对象）：

     {
       kind,                       // 命中的模板 id
       label,                      // 模板中文名，用于气泡标题等
       messages,                   // 直接喂给 llm.chat() 的消息数组
       query,                      // 用户输入原样
       word,                       // 命中的词条（未命中为 null）
       userText,                   // 用户气泡展示文本（只放用户自己的话）
       contract: { sections, minItems, maxItems, maxChars }
                                    // 输出契约的机器可读版本
     }

   注意：userText 不含模板正文。模板是给模型的指令，不该出现在用户气泡里，
   也不该被当成上一轮对话内容回灌给模型。
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------ 全局契约 -- */
  /* 所有模板共用一段输出规范，保证六种选择的排版、语气、长度一致。
     改这里等于同时改六类输出。 */
  const OUTPUT_CONTRACT = [
    '【输出规范】',
    '- 简体中文作答；英文单词、短语、例句原样保留英文。',
    '- 只用 Markdown，不要输出 HTML，不要用一级/二级标题。',
    '- 第一个小节必须是「### 结论」，只写一句话，不加列表符号、不加标签。',
    '- 除「### 结论」外，小节按模板给定的顺序和标题输出，不增不减、不改名；模板写「无」的小节就写「无」，不要省略。',
    '- 除「### 结论」、模板指定输出表格的小节、以及模板要求「只放一行」的小节外，一律用无序列表 `- ` 列条目；每条一句话，冒号前是标签、冒号后是内容。',
    '- 英文单词与短语用 `反引号` 标注；需要强调的结论用 **加粗**，一条内最多一处。',
    '- 例句格式固定为：`英文句子` —— 中文翻译。',
    '- 不要输出「希望这些内容对你有帮助」之类的话，不要复述问题，不要写总结段。',
    '- 总长度控制在 350 字以内；信息多时优先压缩解释，保留结构。'
  ].join('\n');

  /* 每一类共同的强调：词库信息只是参考，不许编造 */
  const GROUNDING = [
    '【事实边界】',
    '- 优先采用【词库信息】里给出的词形、音标、词性、释义。',
    '- 词库信息不足或缺失时，按 CET-4 通用知识回答，但不要编造词频、考频、年份、书证等无法核实的具体数字。',
    '- 对你没有把握的内容，用一句话说明不确定，不要猜。'
  ].join('\n');

  /* ------------------------------------------------------------- 模板定义 -- */
  /* sections：小节标题，顺序即输出顺序，最后一个必须是「易错点」。
     focus：这一类的核心问题，写进任务句。
     改文案只改这里，不需要动 sendChat。 */
  const KINDS = {
    semantics: {
      label: '语义',
      hint: '义项 · 考点',
      task: '解释该词在当前 CET-4 语境下的语义与常见义项',
      sections: ['### 结论', '### 义项', '### CET-4 考点', '### 易错点'],
      maxItems: 6,
      body: [
        '「### 义项」：按使用频率从高到低列 1–3 条，每条格式为 `词性` 中文释义 —— 一句典型的搭配或使用场景。',
        '「### CET-4 考点」：列 1–3 条，只写该词在 CET-4 阅读、翻译、写作里真的会考到的点（如熟词僻义、常考搭配、书面语倾向）。',
        '「### 易错点」：列 1–2 条，写中国学习者最容易错的地方。'
      ]
    },
    grammar: {
      label: '语法',
      hint: '词性 · 句型',
      task: '说明该词的词性、可数性/及物性等语法属性与常见句型',
      sections: ['### 结论', '### 语法属性', '### 常见句型', '### 易错点'],
      maxItems: 6,
      body: [
        '「### 语法属性」：列 2–4 条，覆盖词性、可数与不可数、及物与不及物、是否可分级、常用于肯定或否定等。',
        '「### 常见句型」：列 1–3 条，每条给出句式骨架（如 `There is no point in doing sth.`）并附一句例句，格式为 `英文句子` —— 中文翻译。',
        '「### 易错点」：列 1–2 条，写搭配、语态或位置上的常见错误。'
      ]
    },
    collocation: {
      label: '搭配',
      hint: '短语 · 固定搭配',
      task: '列出该词的常见搭配与固定短语',
      sections: ['### 结论', '### 动宾搭配', '### 介词搭配', '### 固定短语', '### 易错点'],
      maxItems: 6,
      body: [
        '「### 动宾搭配」：列 2–3 条，格式为 `动词 + 该词`，每条后接一句例句（`英文句子` —— 中文翻译）。',
        '「### 介词搭配」：列 1–2 条，格式为 `该词 + 介词 + 宾语`；该词没有固定介词搭配时写「无」。',
        '「### 固定短语」：列 1–3 条，只收词典里确有其词的搭配；不确定就不要写。',
        '「### 易错点」：列 1–2 条，写中式英语或近义搭配混用的地方。'
      ]
    },
    sentence: {
      label: '组合句子',
      hint: '造句 · 翻译',
      task: '用该词造 3 个 CET-4 水平的句子并附中文翻译',
      sections: ['### 结论', '### 例句 1', '### 例句 2', '### 例句 3', '### 易错点'],
      maxItems: 3,
      body: [
        '「### 例句 1」「### 例句 2」「### 例句 3」：每个小节只放一行，格式固定为 `英文句子` —— 中文翻译。',
        '三个句子的难度递进：第一句最简单、只考基本义；第二句带一个常见搭配；第三句是 CET-4 写作里能直接用的长句。',
        '每个句子长度控制在 8–20 词，不加编号、不加解析。',
        '「### 易错点」：列 1–2 条，写这三个句式里最容易出错的地方。'
      ]
    },
    roots: {
      label: '词根词缀',
      hint: '构词 · 记忆',
      task: '拆解该词的词根词缀并给出记忆方法',
      sections: ['### 结论', '### 构词拆解', '### 同根词', '### 记忆方法', '### 易错点'],
      maxItems: 6,
      body: [
        '「### 构词拆解」：按构成顺序列出前缀/词根/后缀，每条格式为 `片段` ：含义。',
        '「### 同根词」：列 1–3 条，格式为 `单词` —— 中文释义，只列与该词共享同一词根的词。',
        '「### 记忆方法」：列 1–2 条，用能直接复用的联想或构词推理，不要写空泛的鼓励。',
        '「### 易错点」：列 1–2 条，写容易误认的形近词或错误拆解。'
      ]
    },
    confusable: {
      label: '易混词',
      hint: '辨析 · 对比',
      task: '辨析该词与最易混词的区别',
      sections: ['### 结论', '### 对比表格', '### 选择建议', '### 易错点'],
      maxItems: 4,
      body: [
        '「### 对比表格」：输出一个 Markdown 表格，表头固定为 `词 | 核心含义 | 典型搭配 | 典型误用`，第一行必须是该词本身，再列 2–3 个易混词。',
        '「### 选择建议」：列 2–3 条，写成「想表达 X 时用 A，因为……」的判断句，而不是罗列区别。',
        '「### 易错点」：列 1–2 条，写中国学习者最常混的那一对。'
      ]
    },
    freeform: {
      label: '自由提问',
      hint: '',
      task: '回答用户关于 CET-4 词汇的问题',
      sections: ['### 结论', '### 说明', '### 易错点'],
      maxItems: 6,
      body: [
        '「### 说明」：2–4 条要点，直接回答用户的问题；问题涉及多个词时逐词说明。',
        '「### 易错点」：列 1–2 条，与该问题直接相关的常见错误；与问题无关时写「无」。'
      ]
    }
  };

  const DEFAULT_KIND = 'semantics';

  /* ------------------------------------------------------------ 用户覆盖 -- */
  /* 用户可以在设置页改写每类模板的正文（body）。覆盖只影响【本次模板】那一段，
     OUTPUT_CONTRACT 与 GROUNDING 保持全局一致，否则输出结构会失控。
     overrides 形如 { semantics: ['「### 义项」：…', …], grammar: [...] } */
  let OVERRIDES = {};

  function setOverrides(map) {
    OVERRIDES = map && typeof map === 'object' && !Array.isArray(map) ? { ...map } : {};
  }

  /* 取某一类当前生效的正文：用户覆盖优先，否则用内置 body */
  function bodyFor(id) {
    const definition = KINDS[resolveKind(id)];
    if (!definition) return [];
    const custom = OVERRIDES[definition === KINDS[id] ? id : DEFAULT_KIND];
    if (Array.isArray(custom) && custom.length) {
      return custom.filter((line) => typeof line === 'string' && line.trim()).map((line) => line.trim());
    }
    return definition.body;
  }

  /* 取某一类当前生效的完整定义（含覆盖后的 body），供预览与拼装共用 */
  function definitionFor(id) {
    const resolved = resolveKind(id);
    return { ...KINDS[resolved], id: resolved, body: bodyFor(resolved) };
  }

  /* -------------------------------------------------------------- 工具函数 -- */
  function kindList() {
    return Object.keys(KINDS).map((id) => ({ id, label: KINDS[id].label, hint: KINDS[id].hint }));
  }

  function resolveKind(kind) {
    return Object.prototype.hasOwnProperty.call(KINDS, kind) ? kind : DEFAULT_KIND;
  }

  /* 把一段模板正文拼成系统提示词。深色/浅色、视口都不影响，纯字符串。 */
  function systemPromptHTML(definition) {
    return [
      '你是“词屿”的 CET-4 英语词汇助教，负责生成结构固定的词汇讲解卡片。',
      '严格遵守下面的输出规范与模板，不要自行增减小节。',
      '',
      OUTPUT_CONTRACT,
      '',
      '【本次模板】',
      `任务：${definition.task}。`,
      `小节顺序：${definition.sections.map((s) => s.replace(/^#+\s*/, '')).join(' → ')}。`,
      ...definition.body.map((line) => `- ${line}`),
      '',
      GROUNDING
    ].join('\n');
  }

  /* 【词库信息】由调用方传入 db 查询结果，这里只负责格式化，不直接读数据库。 */
  function contextBlock(words) {
    if (!words || !words.length) {
      return '【词库信息】\n词库未匹配到该词条。若输入的是中文，请按 CET-4 通用知识回答。';
    }
    const lines = words.map((w, index) => {
      /* 词库里的音标本就带 [ ]，这里不再额外包斜杠 */
      const phonetic = String(w.phonetic_us || w.phonetic_uk || '').trim();
      const translation = w.translation && w.translation !== w.meaning ? `；完整释义：${w.translation}` : '';
      return `${index + 1}. ${w.word}${phonetic ? ` ${phonetic}` : ''} · ${w.pos_label || w.pos || ''} · ${w.meaning || ''}${translation}`;
    });
    return `【词库信息】\n${lines.join('\n')}`;
  }

  function userInstruction(definition, query) {
    return `请按模板讲解「${query}」，输出小节必须与模板一致。`;
  }

  function contractFor(definition) {
    return {
      sections: definition.sections.map((s) => s.replace(/^#+\s*/, '')),
      minItems: 1,
      maxItems: definition.maxItems,
      maxChars: 350
    };
  }

  /* 组一个 request。messages 只带本轮一条 user 消息：
     模板正文放在这一条里，且不进入 ui.chatMessages，避免被当成历史回灌。 */
  function buildRequest(kind, query, options) {
    const opts = options || {};
    const id = resolveKind(kind);
    const definition = definitionFor(id);
    const words = Array.isArray(opts.words) ? opts.words : [];
    const messages = [
      { role: 'system', content: systemPromptHTML(definition) },
      {
        role: 'user',
        content: `${userInstruction(definition, query)}\n\n${contextBlock(words)}`
      }
    ];
    return {
      kind: id,
      label: definition.label,
      query,
      word: words[0] || null,
      userText: String(opts.userText || query).trim(),
      messages,
      contract: contractFor(definition)
    };
  }

  function requestFor(query, kind, options) {
    const q = String(query == null ? '' : query).trim();
    if (!q) return null;
    return buildRequest(kind, q, options);
  }

  function requestForFreeform(text, options) {
    const q = String(text == null ? '' : text).trim();
    if (!q) return null;
    const opts = options || {};
    const words = Array.isArray(opts.words) ? opts.words : [];
    return buildRequest(words.length ? DEFAULT_KIND : 'freeform', q, { ...opts, userText: q });
  }

  window.CET4 = window.CET4 || {};
  window.CET4.prompts = {
    KINDS,
    kindList,
    systemPromptHTML,
    contextBlock,
    requestFor,
    requestForFreeform,
    /* 设置页用：读取/写入用户覆盖，并预览最终系统提示词 */
    setOverrides,
    getOverrides: () => ({ ...OVERRIDES }),
    definitionFor,
    bodyFor,
    defaultBodyFor: (id) => KINDS[resolveKind(id)].body.slice(),
    previewSystemPrompt: (id) => systemPromptHTML(definitionFor(id))
  };
})();
