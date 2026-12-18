import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { db, llm, prompts } from '@/services';
import { useAppStore } from './app';
import { useOverlayStore } from './overlay';

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  kind?: string;
  label?: string;
  query?: string;
  action?: 'settings';
  retry?: { query: string; kind: string | null };
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
}

export const CHAT_KIND_ICONS: Record<string, string> = {
  semantics: 'i-book-open',
  grammar: 'i-layers',
  collocation: 'i-link',
  sentence: 'i-pencil',
  roots: 'i-lightbulb',
  confusable: 'i-zap',
  freeform: 'i-sparkles'
};

const STORAGE_KEY = 'ciyu.search.history.v1';
const MAX_SESSIONS = 30;
const MAX_MESSAGES_PER_SESSION = 40;
const MAX_CONTEXT_MESSAGES = 8;

function genId() {
  return `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function loadHistory(): { sessions: ChatSession[]; activeId: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { sessions: [], activeId: null };
    const parsed = JSON.parse(raw);
    const sessions: ChatSession[] = Array.isArray(parsed?.sessions)
      ? parsed.sessions
          .filter((s: any) => s && typeof s.id === 'string' && Array.isArray(s.messages) && s.messages.length > 0)
          .slice(0, MAX_SESSIONS)
      : [];
    const activeId =
      typeof parsed?.activeId === 'string' && sessions.some((s) => s.id === parsed.activeId)
        ? parsed.activeId
        : sessions[0]?.id || null;
    return { sessions, activeId };
  } catch {
    return { sessions: [], activeId: null };
  }
}

function persistHistory(sessions: ChatSession[], activeId: string | null) {
  try {
    const compact = sessions
      .filter((s) => s.messages.length > 0)
      .slice(0, MAX_SESSIONS)
      .map((s) => ({
        ...s,
        messages: s.messages.slice(-MAX_MESSAGES_PER_SESSION)
      }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ sessions: compact, activeId }));
  } catch {
    /* ignore storage quota errors */
  }
}

export const useSearchStore = defineStore('search', () => {
  const app = useAppStore();
  const overlay = useOverlayStore();

  const initial = loadHistory();
  const sessions = ref<ChatSession[]>(initial.sessions);
  const activeSessionId = ref<string | null>(initial.activeId);
  const messages = ref<ChatMessage[]>(
    initial.activeId
      ? (initial.sessions.find((s) => s.id === initial.activeId)?.messages || []).map((m) => ({ ...m }))
      : []
  );

  const input = ref('');
  const loading = ref(false);
  const error = ref('');
  const openSheetOnEnter = ref(false);

  const activeSession = computed(
    () => sessions.value.find((s) => s.id === activeSessionId.value) || null
  );

  function syncActiveSessionToList(titleHint?: string) {
    if (!messages.value.length) return;
    const now = Date.now();
    if (!activeSessionId.value) {
      const id = genId();
      const firstUser = messages.value.find((m) => m.role === 'user');
      const title = (titleHint || firstUser?.text || '新对话').slice(0, 36);
      activeSessionId.value = id;
      sessions.value = [
        { id, title, updatedAt: now, messages: messages.value.map((m) => ({ ...m })) },
        ...sessions.value
      ].slice(0, MAX_SESSIONS);
    } else {
      const idx = sessions.value.findIndex((s) => s.id === activeSessionId.value);
      const snapshot = messages.value.map((m) => ({ ...m }));
      if (idx >= 0) {
        const current = sessions.value[idx];
        const updated: ChatSession = {
          ...current,
          updatedAt: now,
          messages: snapshot
        };
        const rest = sessions.value.filter((_, i) => i !== idx);
        sessions.value = [updated, ...rest];
      } else {
        const firstUser = messages.value.find((m) => m.role === 'user');
        sessions.value = [
          {
            id: activeSessionId.value,
            title: (titleHint || firstUser?.text || '新对话').slice(0, 36),
            updatedAt: now,
            messages: snapshot
          },
          ...sessions.value
        ].slice(0, MAX_SESSIONS);
      }
    }
    persistHistory(sessions.value, activeSessionId.value);
  }

  function startNewChat() {
    if (loading.value) return;
    activeSessionId.value = null;
    messages.value = [];
    error.value = '';
    overlay.setChatHistoryOpen(false);
    persistHistory(sessions.value, null);
  }

  function selectSession(id: string) {
    if (loading.value) return;
    const found = sessions.value.find((s) => s.id === id);
    if (!found) return;
    activeSessionId.value = found.id;
    messages.value = found.messages.map((m) => ({ ...m }));
    error.value = '';
    overlay.setChatHistoryOpen(false);
    persistHistory(sessions.value, activeSessionId.value);
  }

  function deleteSession(id: string) {
    sessions.value = sessions.value.filter((s) => s.id !== id);
    if (activeSessionId.value === id) {
      activeSessionId.value = null;
      messages.value = [];
      error.value = '';
    }
    persistHistory(sessions.value, activeSessionId.value);
  }

  function clearAllHistory() {
    if (loading.value) return;
    sessions.value = [];
    activeSessionId.value = null;
    messages.value = [];
    error.value = '';
    overlay.setChatHistoryOpen(false);
    persistHistory([], null);
  }

  function getSuggestions(query: string, prefetchedMatches?: any[]) {
    const q = String(query || '').trim();
    if (!q) return [];
    const hit = Array.isArray(prefetchedMatches)
      ? prefetchedMatches.length > 0
      : db.searchWords(q, 1).length > 0;
    if (hit) {
      return prompts
        .kindList()
        .filter((kind: any) => kind.id !== 'freeform')
        .map((kind: any) => ({
          ...kind,
          icon: CHAT_KIND_ICONS[kind.id] || 'i-sparkles'
        }));
    }
    const freeform = prompts.kindList().find((kind: any) => kind.id === 'freeform');
    return freeform ? [{ ...freeform, hint: '直接向 AI 提问', icon: CHAT_KIND_ICONS.freeform }] : [];
  }

  function buildContext(query: string) {
    const matches = db.searchWords(query, 3);
    if (!matches.length) {
      return { text: '词库未匹配到该词条；如输入的是中文，请按 CET-4 通用知识回答。', words: [] };
    }
    return {
      text: matches
        .map((w: any, index: number) => {
          const phonetic = w.phonetic_us || w.phonetic_uk || '';
          const translation = w.translation && w.translation !== w.meaning ? `；完整释义：${w.translation}` : '';
          return `${index + 1}. ${w.word}${phonetic ? ` /${phonetic}/` : ''} · ${w.pos_label || w.pos || ''} · ${w.meaning || ''}${translation}`;
        })
        .join('\n'),
      words: matches
    };
  }

  /**
   * 构造多轮上下文：只回灌纯净的 user / assistant 对话文本，
   * 不回灌旧模板指令、报错气泡或配置引导气泡。
   */
  function buildHistoryContext() {
    return messages.value
      .filter((m) => !m.retry && m.action !== 'settings' && m.text)
      .slice(-MAX_CONTEXT_MESSAGES)
      .map((m) => ({
        role: m.role,
        content: m.text
      }));
  }

  async function send(queryOverride?: string, kind?: string | null) {
    const query = String(queryOverride == null ? input.value : queryOverride).trim();
    if (!query || loading.value) return;

    const currentSettings = db.getSettings();
    const context = buildContext(query);
    const request = kind
      ? prompts.requestFor(query, kind, { words: context.words, userText: query })
      : prompts.requestForFreeform(query, { words: context.words });
    if (!request) return;

    const priorTurns = buildHistoryContext();

    messages.value.push({
      role: 'user',
      text: request.userText,
      label: kind && kind !== 'freeform' ? request.label : ''
    });
    syncActiveSessionToList(request.query || request.userText);
    input.value = '';
    overlay.setChatSheetOpen(false);
    loading.value = true;
    error.value = '';

    if (!llm.isConfigured(currentSettings)) {
      messages.value.push({
        role: 'assistant',
        text: 'AI 接口尚未配置。请在「设置 → AI 构词解析」中填写 Base URL、API Key 与模型后重试。',
        action: 'settings'
      });
      syncActiveSessionToList();
      loading.value = false;
      return;
    }

    try {
      const [systemMsg, ...currentTurnMsgs] = request.messages;
      const payloadMessages = priorTurns.length
        ? [systemMsg, ...priorTurns, ...currentTurnMsgs]
        : request.messages;

      const reply = await llm.chat(payloadMessages, currentSettings);
      messages.value.push({
        role: 'assistant',
        text: reply || '模型没有返回内容，请换一种问法。',
        kind: request.kind,
        label: request.label,
        query: request.query
      });
    } catch (err: any) {
      error.value = err?.message || '生成失败';
      messages.value.push({
        role: 'assistant',
        text: `生成失败：${error.value}`,
        retry: { query, kind: kind || null }
      });
    } finally {
      syncActiveSessionToList();
      loading.value = false;
      app.refreshStats();
    }
  }

  function clearThread() {
    startNewChat();
  }

  function prepareAskWord(word: string) {
    startNewChat();
    input.value = word;
    openSheetOnEnter.value = true;
  }

  return {
    sessions,
    activeSessionId,
    activeSession,
    messages,
    input,
    loading,
    error,
    openSheetOnEnter,
    getSuggestions,
    send,
    startNewChat,
    selectSession,
    deleteSession,
    clearAllHistory,
    clearThread,
    prepareAskWord
  };
});
