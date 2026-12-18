<script setup lang="ts">
import { ref, computed, watch, onMounted, nextTick } from 'vue';
import { db } from '@/services';
import { useAppStore } from '@/stores/app';
import { useOverlayStore } from '@/stores/overlay';
import { useSearchStore, CHAT_KIND_ICONS } from '@/stores/search';
import { renderMarkdown } from '@/utils/markdown';
import { syncChatViewport } from '@/platform/host';
import SvgIcon from '@/components/common/SvgIcon.vue';

const app = useAppStore();
const overlay = useOverlayStore();
const search = useSearchStore();

const threadRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const composing = ref(false);

const STARTERS = ['abandon', 'sufficient', 'reluctant', 'consequence'];

const firstRun = computed(() => search.messages.length === 0);
const hasText = computed(() => Boolean(search.input.trim()));
const trimmedQuery = computed(() => search.input.trim());

const dictMatches = computed(() => {
  if (!trimmedQuery.value) return [];
  return db.searchWords(trimmedQuery.value, 4) || [];
});

const suggestions = computed(() => search.getSuggestions(trimmedQuery.value, dictMatches.value));
const sheetVisible = computed(() => overlay.chatSheetOpen && suggestions.value.length > 0);

const starterItems = computed(() => {
  const recentRows = db.wrongList('all', 2, 0, '', 'all', 'all').rows || [];
  const recentSet = new Set(recentRows.map((entry: any) => entry.word.toLowerCase()));
  const words = [...new Set([...recentRows.map((entry: any) => entry.word), ...STARTERS])].slice(0, 4);
  return {
    hasWrong: recentSet.size > 0,
    list: words.map((word) => {
      const found = app.words.find((entry) => entry.word.toLowerCase() === word.toLowerCase());
      return {
        word,
        isWrong: recentSet.has(word.toLowerCase()),
        meaning: found && found.meaning ? found.meaning.split(/[;；,，]/)[0].trim() : '释义 · 搭配',
        pos: found ? found.pos_label || found.pos || '' : '',
        phonetic: found ? found.phonetic_us || found.phonetic_uk || '' : ''
      };
    })
  };
});

function scrollToEnd() {
  requestAnimationFrame(() => {
    if (threadRef.value) threadRef.value.scrollTop = threadRef.value.scrollHeight;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  });
}

function onInput() {
  if (composing.value) return;
  overlay.setChatSheetOpen(Boolean(search.input.trim()));
  syncChatViewport();
}

function onCompositionEnd() {
  composing.value = false;
  overlay.setChatSheetOpen(Boolean(search.input.trim()));
  syncChatViewport();
}

function onFocus() {
  if (search.input.trim()) overlay.setChatSheetOpen(true);
  syncChatViewport();
}

function clearInput() {
  search.input = '';
  overlay.setChatSheetOpen(false);
  inputRef.value?.focus();
}

function pickWord(word: string) {
  search.input = word;
  overlay.setChatSheetOpen(true);
  syncChatViewport();
}

function pickStarter(word: string, kind?: string) {
  if (kind === 'freeform') {
    void search.send(word, 'freeform');
    return;
  }
  search.input = word;
  overlay.setChatSheetOpen(true);
  syncChatViewport();
}

function onSubmit() {
  if (composing.value || !hasText.value || search.loading) return;
  void search.send();
}

function onSuggestionClick(kindId: string) {
  if (!trimmedQuery.value || search.loading) return;
  void search.send(trimmedQuery.value, kindId);
}

watch(
  () => [search.messages.length, search.loading],
  async () => {
    await nextTick();
    scrollToEnd();
    syncChatViewport();
  }
);

onMounted(() => {
  syncChatViewport();
  scrollToEnd();
});
</script>

<template>
  <div class="page-enter">
    <div class="chat-page" :class="{ 'is-empty': firstRun }">
      <div class="chat-head">
        <div class="chat-head-copy">
          <h1>搜搜</h1>
          <p v-if="!firstRun">{{ search.messages.length }} 条记录</p>
        </div>
        <button
          v-if="!firstRun"
          class="btn btn--text chat-clear-thread"
          type="button"
          aria-label="清空对话"
          @click="search.clearThread()"
        >
          <SvgIcon name="i-trash" />清空
        </button>
      </div>

      <div id="chat-thread" ref="threadRef" class="chat-thread">
        <div
          v-for="(message, index) in search.messages"
          :key="index"
          class="chat-bubble"
          :class="[
            message.role === 'user' ? 'chat-bubble--user' : 'chat-bubble--assistant',
            { 'is-new': index === search.messages.length - 1 }
          ]"
        >
          <div class="chat-bubble-body">
            <template v-if="message.role === 'user'">
              <span v-if="message.label" class="chat-mode-tag">{{ message.label }}</span>
              <span class="chat-user-text" style="white-space:pre-wrap">{{ message.text }}</span>
            </template>
            <template v-else>
              <div v-if="message.label" class="chat-card-head">
                <span class="chat-card-badge">
                  <SvgIcon :name="CHAT_KIND_ICONS[message.kind || ''] || 'i-sparkles'" />
                  {{ message.label }}
                </span>
                <span v-if="message.query" class="chat-card-query" lang="en">{{ message.query }}</span>
              </div>
              <div class="md" v-html="renderMarkdown(message.text)"></div>
              <div v-if="message.action === 'settings'" class="chat-bubble-actions">
                <RouterLink class="chat-bubble-action" to="/settings">
                  <SvgIcon name="i-settings" />前往设置
                </RouterLink>
              </div>
              <div v-else-if="message.retry" class="chat-bubble-actions">
                <button
                  class="chat-bubble-action"
                  type="button"
                  :disabled="search.loading"
                  @click="search.send(message.retry.query, message.retry.kind)"
                >
                  <SvgIcon name="i-rotate" />重试
                </button>
              </div>
            </template>
          </div>
        </div>

        <template v-if="firstRun">
          <section class="chat-hero" aria-label="搜搜引导">
            <div class="chat-hero-eyebrow"><SvgIcon name="i-sparkles" />离线词典 · AI 精讲</div>
            <h2 class="chat-hero-title">查一个词，按考点讲透</h2>
            <p class="chat-empty-hint">输入英文或中文释义即刻查词发音，并按 6 种固定结构展开精讲</p>
            <div class="chat-cap-pills" aria-hidden="true">
              <span><SvgIcon name="i-book-open" />语义考点</span>
              <span><SvgIcon name="i-link" />固定搭配</span>
              <span><SvgIcon name="i-lightbulb" />词根词缀</span>
              <span><SvgIcon name="i-zap" />易混辨析</span>
            </div>
          </section>

          <div class="chat-starters">
            <div class="chat-section-label">
              <span>{{ starterItems.hasWrong ? '优先巩固 & 常用词' : '试试从这些词开始' }}</span>
            </div>
            <div class="chat-starter-chips">
              <button
                v-for="item in starterItems.list"
                :key="item.word"
                class="chat-starter"
                :class="{ 'is-wrong-pick': item.isWrong }"
                type="button"
                :aria-label="`讲解 ${item.word}：${item.meaning}`"
                @click="pickStarter(item.word)"
              >
                <div class="chat-starter-top">
                  <b lang="en">{{ item.word }}</b>
                  <span v-if="item.isWrong" class="chat-starter-tag is-warn">待巩固</span>
                  <span v-else-if="item.pos" class="chat-starter-tag">{{ item.pos }}</span>
                </div>
                <span v-if="item.phonetic" class="chat-starter-phonetic" lang="en">{{ item.phonetic }}</span>
                <small>{{ item.meaning }}</small>
              </button>
            </div>
            <div class="chat-prompt-row">
              <button
                class="chat-prompt-pill"
                type="button"
                @click="pickStarter('affect 和 effect 怎么区分？', 'freeform')"
              >
                <SvgIcon name="i-zap" />
                <span>affect 和 effect 怎么区分？</span>
                <SvgIcon name="i-arrow-right" extra-class="chat-prompt-arrow" />
              </button>
            </div>
          </div>
        </template>

        <div
          v-if="search.loading"
          class="chat-bubble chat-bubble--assistant chat-bubble--typing is-new"
          role="status"
          aria-live="polite"
          aria-label="正在生成回复"
        >
          <div class="chat-bubble-body">
            <span class="typing-dots"><i></i><i></i><i></i></span>
          </div>
        </div>
      </div>
    </div>

    <form id="chat-form" class="chat-composer" @submit.prevent="onSubmit">
      <span class="chat-composer-icon" aria-hidden="true"><SvgIcon name="i-search" /></span>
      <input
        id="chat-input"
        ref="inputRef"
        v-model="search.input"
        type="text"
        placeholder="搜单词、中文释义或直接提问…"
        autocomplete="off"
        enterkeyhint="send"
        @compositionstart="composing = true"
        @compositionend="onCompositionEnd"
        @input="onInput"
        @focus="onFocus"
      />
      <button
        class="chat-clear"
        type="button"
        aria-label="清空输入"
        :hidden="!hasText"
        @click="clearInput"
      >
        <SvgIcon name="i-x" />
      </button>
      <button
        class="chat-send"
        type="submit"
        aria-label="发送"
        :disabled="search.loading || !hasText"
        :aria-disabled="search.loading || !hasText ? 'true' : 'false'"
      >
        <SvgIcon name="i-arrow-right" />
      </button>
    </form>

    <Teleport to="body">
      <div
        id="chat-sheet-backdrop"
        class="chat-sheet-backdrop"
        :class="{ 'is-open': sheetVisible }"
        @click="overlay.setChatSheetOpen(false)"
      ></div>
      <section
        id="chat-sheet"
        class="chat-sheet"
        :class="{ 'is-open': sheetVisible }"
        :aria-hidden="sheetVisible ? 'false' : 'true'"
      >
        <div class="chat-sheet-handle"></div>
        <div class="chat-sheet-head">
          <div>
            <b>想了解什么？</b>
            <span>{{ trimmedQuery || '输入一个词开始' }}</span>
          </div>
          <button
            class="icon-btn"
            type="button"
            aria-label="关闭"
            @click="overlay.setChatSheetOpen(false)"
          >
            <SvgIcon name="i-x" />
          </button>
        </div>

        <div v-if="dictMatches.length" id="chat-sheet-dict" class="chat-sheet-dict">
          <div class="chat-dict-card">
            <div class="chat-dict-main">
              <div class="chat-dict-top">
                <b lang="en">{{ dictMatches[0].word }}</b>
                <span
                  v-if="dictMatches[0].phonetic_us || dictMatches[0].phonetic_uk"
                  class="chat-dict-phonetic"
                  lang="en"
                >
                  {{ dictMatches[0].phonetic_us || dictMatches[0].phonetic_uk }}
                </span>
                <span v-if="dictMatches[0].pos_label || dictMatches[0].pos" class="chat-dict-pos">
                  {{ dictMatches[0].pos_label || dictMatches[0].pos }}
                </span>
              </div>
              <p class="chat-dict-meaning">{{ dictMatches[0].meaning || dictMatches[0].translation || '' }}</p>
            </div>
            <button
              class="icon-btn chat-dict-speak"
              type="button"
              :aria-label="`朗读 ${dictMatches[0].word}`"
              @click="app.speak(dictMatches[0].word)"
            >
              <SvgIcon name="i-volume" />
            </button>
          </div>
          <div v-if="dictMatches.length > 1" class="chat-dict-picks">
            <button
              v-for="w in dictMatches.slice(1)"
              :key="w.id || w.word"
              class="chat-dict-pick"
              type="button"
              @click="pickWord(w.word)"
            >
              <b lang="en">{{ w.word }}</b>
              <span>{{ (w.meaning || '').split(/[;；,，]/)[0].trim() }}</span>
            </button>
          </div>
        </div>

        <div id="chat-suggestions" class="chat-suggestions" :class="{ 'is-grid': suggestions.length > 1 }">
          <button
            v-for="item in suggestions"
            :key="item.id"
            class="chat-suggestion"
            type="button"
            @click="onSuggestionClick(item.id)"
          >
            <span class="chat-suggestion-icon"><SvgIcon :name="item.icon || 'i-sparkles'" /></span>
            <span class="chat-suggestion-copy">
              <b>{{ item.label }}</b>
              <small>{{ item.hint || '' }}</small>
            </span>
            <SvgIcon v-if="suggestions.length === 1" name="i-chevron-right" extra-class="chat-suggestion-arrow" />
          </button>
        </div>
      </section>
    </Teleport>
  </div>
</template>
