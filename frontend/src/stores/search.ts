import { defineStore } from 'pinia';
import { ref } from 'vue';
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

export const CHAT_KIND_ICONS: Record<string, string> = {
  semantics: 'i-book-open',
  grammar: 'i-layers',
  collocation: 'i-link',
  sentence: 'i-pencil',
  roots: 'i-lightbulb',
  confusable: 'i-zap',
  freeform: 'i-sparkles'
};

export const useSearchStore = defineStore('search', () => {
  const app = useAppStore();
  const overlay = useOverlayStore();

  const messages = ref<ChatMessage[]>([]);
  const input = ref('');
  const loading = ref(false);
  const error = ref('');
  const openSheetOnEnter = ref(false);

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

  async function send(queryOverride?: string, kind?: string | null) {
    const query = String(queryOverride == null ? input.value : queryOverride).trim();
    if (!query || loading.value) return;

    const currentSettings = db.getSettings();
    const context = buildContext(query);
    const request = kind
      ? prompts.requestFor(query, kind, { words: context.words, userText: query })
      : prompts.requestForFreeform(query, { words: context.words });
    if (!request) return;

    messages.value.push({
      role: 'user',
      text: request.userText,
      label: kind && kind !== 'freeform' ? request.label : ''
    });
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
      loading.value = false;
      return;
    }

    try {
      const reply = await llm.chat(request.messages, currentSettings);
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
      loading.value = false;
      app.refreshStats();
    }
  }

  function clearThread() {
    messages.value = [];
    error.value = '';
  }

  function prepareAskWord(word: string) {
    input.value = word;
    openSheetOnEnter.value = true;
  }

  return {
    messages,
    input,
    loading,
    error,
    openSheetOnEnter,
    getSuggestions,
    send,
    clearThread,
    prepareAskWord
  };
});
