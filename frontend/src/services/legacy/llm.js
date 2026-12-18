/* ==========================================================================
   CET-4 APK · OpenAPI client
   ========================================================================== */
(function () {
  'use strict';

  const VALID_PART_TYPES = ['prefix', 'root', 'suffix', 'word'];
  const TIMEOUT = 45000;
  const FALLBACK_PROMPT = [
    '你是 CET-4 英语词汇老师。请为单词 {word}（音标 {phonetic}，词性 {pos}，释义 {meaning}）生成结构化解析。',
    '只输出一个 JSON 对象，不要输出 Markdown 或代码块。',
    '结构：{"word":"","phonetic":"","meaning":"","morphology":{"parts":[{"text":"","type":"prefix|root|suffix|word","meaning":""}],"summary":""},"root":{"root":"","origin":"","meaning":"","related":[{"word":"","meaning":""}]},"examples":[{"en":"","zh":""}],"memoryTip":""}',
    '要求：构词拆解准确；例句 2 条，自然、贴近 CET-4 语境并附中文翻译。'
  ].join('\n');

  function isConfigured(settings) {
    return Boolean(settings && settings.baseUrl && settings.apiKey);
  }

  /* 接口地址有两种常见填法：
     1. 只有主机，包含版本段（https://api.example.com/v1）→ 补 /chat/completions
     2. 已经填了完整资源地址（…/v1/chat/completions、Azure 的 …/chat/completions?api-version=…）
        → 原样使用；再补一次就会变成 /chat/completions/chat/completions。
     判断依据是路径里是否已经出现过 chat/completions，而不是只看结尾。 */
  function chatUrl(baseUrl) {
    const base = String(baseUrl || '').trim();
    if (!base) return '';
    const withoutSlash = base.replace(/\/+$/, '');
    const path = base.replace(/^[a-z]+:\/\/[^/]+/i, '').split('?')[0];
    if (/chat\/completions/i.test(path)) return withoutSlash;
    return `${withoutSlash}/chat/completions`;
  }

  function authHeader(apiKey) {
    const key = String(apiKey || '').trim();
    return /^bearer\s/i.test(key) ? key : `Bearer ${key}`;
  }

  function fillPrompt(template, word) {
    const phonetic = word.phonetic_us || word.phonetic_uk || '';
    const pos = word.pos_label || word.pos || '';
    return String(template || FALLBACK_PROMPT)
      .replaceAll('{word}', word.word)
      .replaceAll('{phonetic}', phonetic)
      .replaceAll('{pos}', pos)
      .replaceAll('{posLabel}', pos)
      .replaceAll('{meaning}', word.meaning || '');
  }

  function extractJson(content) {
    let text = String(content || '').trim();
    if (!text) throw new Error('模型返回了空内容');
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    try {
      return JSON.parse(text);
    } catch (error) {
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(text.slice(start, end + 1));
        } catch (inner) {
          /* fallthrough */
        }
      }
      throw new Error('模型返回的不是合法 JSON');
    }
  }

  function asText(value, fallback = '') {
    return typeof value === 'string' && value.trim() ? value.trim() : fallback;
  }

  function normalizeRelated(value) {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => {
        if (!item) return null;
        if (typeof item === 'string') return { word: item, meaning: '' };
        return {
          word: asText(item.word || item.text),
          meaning: asText(item.meaning || item.zh || item.translation)
        };
      })
      .filter((item) => item && item.word)
      .slice(0, 5);
  }

  function normalizeExamples(value) {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => {
        if (!item) return null;
        if (typeof item === 'string') return { en: item, zh: '' };
        return {
          en: asText(item.en || item.english || item.sentence),
          zh: asText(item.zh || item.chinese || item.translation)
        };
      })
      .filter((item) => item && item.en)
      .slice(0, 3);
  }

  function normalizeAnalysis(raw, word) {
    if (!raw || typeof raw !== 'object') throw new Error('解析结果格式不正确');
    const source = raw.data && typeof raw.data === 'object' ? raw.data : raw;

    const parts = Array.isArray(source.morphology && source.morphology.parts)
      ? source.morphology.parts
          .map((part) => {
            if (!part) return null;
            if (typeof part === 'string') return { text: part, type: 'root', meaning: '' };
            return {
              text: asText(part.text || part.part),
              type: VALID_PART_TYPES.includes(part.type) ? part.type : 'root',
              meaning: asText(part.meaning || part.zh)
            };
          })
          .filter((part) => part && part.text)
          .slice(0, 6)
      : [];

    const rawRoot = source.root && typeof source.root === 'object' ? source.root : {};
    const root = {
      root: asText(rawRoot.root || rawRoot.text, ''),
      origin: asText(rawRoot.origin || rawRoot.etymology, ''),
      meaning: asText(rawRoot.meaning || rawRoot.zh, ''),
      related: normalizeRelated(rawRoot.related)
    };

    return {
      word: asText(source.word, word.word),
      phonetic: asText(source.phonetic, word.phonetic_us || word.phonetic_uk || ''),
      meaning: asText(source.meaning, word.meaning || ''),
      morphology: {
        parts,
        summary: asText(source.morphology && source.morphology.summary, '')
      },
      root,
      examples: normalizeExamples(source.examples),
      memoryTip: asText(source.memoryTip || source.tip, '')
    };
  }

  function canUseCapacitorHttp() {
    try {
      return Boolean(
        window.Capacitor &&
          window.Capacitor.isNativePlatform &&
          window.Capacitor.isNativePlatform() &&
          typeof window.Capacitor.nativePromise === 'function'
      );
    } catch (error) {
      return false;
    }
  }

  function canUseDesktopHttp() {
    try {
      return Boolean(window.mygo && typeof window.mygo.call === 'function');
    } catch (error) {
      return false;
    }
  }

  function canUseNativeHttp() {
    return canUseCapacitorHttp() || canUseDesktopHttp();
  }

  function parseResponseData(value) {
    if (typeof value !== 'string') return value;
    const text = value.trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      return text;
    }
  }

  /* HTTP 失败里最常见的三种是配置问题，而不是网络问题：
     直接把该改哪儿写在提示里，比「请检查网络」有用。 */
  function nameHttpError(status, detail) {
    const tail = detail ? `：${detail}` : '';
    if (status === 401 || status === 403) return `HTTP ${status} · API Key 无效或无权限${tail}`;
    if (status === 404) return `HTTP 404 · 接口地址不存在${tail}`;
    if (status === 429) return `HTTP 429 · 请求过于频繁或额度用尽${tail}`;
    return `HTTP ${status}${detail ? ` · ${detail}` : ''}`;
  }

  function nativeError(error) {
    const message = String((error && (error.message || error.error)) || error || '接口不可达');
    if (/timeout|timed out|time out/i.test(message)) {
      return new Error('原生请求超时，请检查接口地址、网络或证书');
    }
    return new Error(`原生请求失败：${message}。请检查 Base URL、网络与证书`);
  }

  async function nativeRequest(settings, body, timeout) {
    try {
      const response = await window.Capacitor.nativePromise('CapacitorHttp', 'request', {
        url: chatUrl(settings.baseUrl),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader(settings.apiKey)
        },
        data: JSON.stringify(body),
        connectTimeout: timeout || TIMEOUT,
        readTimeout: timeout || TIMEOUT,
        responseType: 'json'
      });
      const status = Number(response && response.status);
      const data = parseResponseData(response && response.data);
      if (!status || status < 200 || status >= 300) {
        const apiError = data && data.error && (data.error.message || data.error);
        const detail =
          (typeof apiError === 'string' && apiError.trim() ? apiError.trim() : '') ||
          (!data && status ? '服务器没有返回内容' : '') ||
          (typeof data === 'string' && data.trim() ? data.slice(0, 180) : '');
        throw new Error(nameHttpError(status, detail));
      }
      if (!data) throw new Error('响应为空');
      return data;
    } catch (error) {
      /* 已经拆成可读文案的失败（HTTP 状态、空响应）直接抛：
         再包一层会变成「原生请求失败：HTTP 401 · …，请检查网络与证书」，
         把真正的成因藏在后面。 */
      if (error && /^(HTTP \d|响应为空)/.test(error.message || '')) throw error;
      throw nativeError(error);
    }
  }

  async function browserRequest(settings, body, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout || TIMEOUT);
    try {
      const response = await fetch(chatUrl(settings.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader(settings.apiKey)
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (error) {
        /* non-JSON body */
      }
      if (!response.ok) {
        const apiError = data && data.error && (data.error.message || data.error);
        const detail =
          (typeof apiError === 'string' && apiError.trim() ? apiError.trim() : '') ||
          (text ? text.slice(0, 160) : '') ||
          response.statusText;
        throw new Error(nameHttpError(response.status, detail));
      }
      if (!data) throw new Error('响应不是合法 JSON');
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('请求超时，请检查网络或接口地址');
      if (error instanceof TypeError) {
        throw new Error('浏览器请求失败：CORS 或地址不可达。APK 会自动使用原生通道，不受 CORS 限制');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function desktopRequest(settings, body, timeout) {
    try {
      const response = await window.mygo.call('DesktopService.HttpPost', {
        url: chatUrl(settings.baseUrl),
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader(settings.apiKey)
        },
        body: JSON.stringify(body),
        timeoutMs: timeout || TIMEOUT
      });
      const status = Number(response && response.status);
      const data = parseResponseData(response && response.body);
      if (!status || status < 200 || status >= 300) {
        const apiError = data && data.error && (data.error.message || data.error);
        const detail =
          (typeof apiError === 'string' && apiError.trim() ? apiError.trim() : '') ||
          (!data && status ? '服务器没有返回内容' : '') ||
          (typeof data === 'string' && data.trim() ? data.slice(0, 180) : '');
        throw new Error(nameHttpError(status, detail));
      }
      if (!data) throw new Error('响应为空');
      return data;
    } catch (error) {
      if (error && /^(HTTP \d|响应为空)/.test(error.message || '')) throw error;
      throw nativeError(error);
    }
  }

  async function request(settings, body, timeout) {
    if (canUseDesktopHttp()) return desktopRequest(settings, body, timeout);
    if (canUseCapacitorHttp()) return nativeRequest(settings, body, timeout);
    return browserRequest(settings, body, timeout);
  }

  function applyReasoningEffort(body, settings) {
    const effort = settings && settings.reasoningEffort;
    if (effort === 'low' || effort === 'medium' || effort === 'high') {
      body.reasoning_effort = effort;
    }
  }

  async function generateAnalysis(word, settings) {
    if (!isConfigured(settings)) throw new Error('请先在设置页配置 OpenAPI 接口');
    const prompt = fillPrompt(settings.prompt || FALLBACK_PROMPT, word);
    const body = {
      model: settings.model || 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: '你是一名严谨的 CET-4 英语词汇老师，只输出符合要求的 JSON，不添加 Markdown 代码块。'
        },
        { role: 'user', content: prompt }
      ],
      temperature: Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : 0.4
    };
    if (settings.jsonMode) body.response_format = { type: 'json_object' };
    applyReasoningEffort(body, settings);

    const data = await request(settings, body);
    const content =
      data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
      const detail =
        data && data.error && (data.error.message || data.error) ? `：${data.error.message || data.error}` : '';
      throw new Error(`响应中没有 choices[0].message.content${detail}`);
    }
    return { analysis: normalizeAnalysis(extractJson(content), word), source: 'api' };
  }

  async function chat(messages, settings) {
    if (!isConfigured(settings)) throw new Error('请先在设置页配置 OpenAPI 接口');
    const body = {
      model: settings.model || 'gpt-4o-mini',
      messages,
      temperature: Number.isFinite(Number(settings.temperature)) ? Number(settings.temperature) : 0.5,
      max_tokens: 900
    };
    applyReasoningEffort(body, settings);
    const data = await request(settings, body);
    const content =
      data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
      const detail =
        data && data.error && (data.error.message || data.error) ? `：${data.error.message || data.error}` : '';
      throw new Error(`响应中没有 choices[0].message.content${detail}`);
    }
    return String(content).trim();
  }

  async function testConnection(settings) {
    if (!isConfigured(settings)) throw new Error('请先填写 Base URL 与 API Key');
    const started = performance.now();
    const data = await request(
      settings,
      {
        model: settings.model || 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        max_tokens: 8,
        temperature: 0
      },
      20000
    );
    const content =
      data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : '';
    return {
      ok: true,
      message: content ? String(content).trim().slice(0, 24) : 'OK',
      latency: Math.round(performance.now() - started)
    };
  }

  window.CET4 = window.CET4 || {};
  window.CET4.llm = {
    isConfigured,
    canUseNativeHttp,
    chatUrl,
    fillPrompt,
    extractJson,
    normalizeAnalysis,
    generateAnalysis,
    chat,
    testConnection
  };
})();