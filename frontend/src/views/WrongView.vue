<script setup lang="ts">
import { ref, computed, reactive, onMounted } from 'vue';
import { db, llm } from '@/services';
import { useAppStore } from '@/stores/app';
import { useOverlayStore } from '@/stores/overlay';
import { localizedMeaning, localizedPos, cleanDisplayText, relativeTime } from '@/utils/format';
import SvgIcon from '@/components/common/SvgIcon.vue';
import AnalysisBlock from '@/components/common/AnalysisBlock.vue';

const PAGE_LIMIT = 30;
const app = useAppStore();
const overlay = useOverlayStore();

const filter = ref<'all' | 'review' | 'mastered'>('all');
const pos = ref('all');
const errorsFilter = ref('all');
const search = ref('');
const limit = ref(PAGE_LIMIT);
const filtersOpen = ref(false);
const expanded = reactive<Record<string, boolean>>({});
const touched = ref(false);
const refreshTick = ref(0);

const configured = computed(() => llm.isConfigured(app.settings));
const advancedFilterCount = computed(() => (pos.value !== 'all' ? 1 : 0) + (errorsFilter.value !== 'all' ? 1 : 0));

const listData = computed(() => {
  void refreshTick.value;
  void app.analysisVersion;
  const data = db.wrongList(filter.value, limit.value, 0, search.value, pos.value, errorsFilter.value);
  const rows = (data.rows || []).map((entry: any) => {
    const fixedPos = localizedPos(entry.word, entry.pos, entry.pos_label);
    return {
      ...entry,
      meaning: localizedMeaning(entry.word, entry.meaning),
      translation: localizedMeaning(entry.word, entry.translation),
      pos: fixedPos.pos,
      pos_label: fixedPos.label,
      selected:
        entry.selected && /[\u3400-\u9fff]/.test(entry.selected)
          ? cleanDisplayText(entry.selected)
          : entry.selected
    };
  });
  return { rows, total: data.total || 0 };
});

function selectedHint(text: string): string {
  const value = String(text || '').trim();
  if (!value) return '';
  const latin = /^[A-Za-z][A-Za-z' .-]*$/.test(value);
  const found = latin
    ? app.words.find((w) => w.word.toLowerCase() === value.toLowerCase())
    : app.words.find((w) => w.meaning === value);
  if (!found) return '';
  return latin ? found.meaning : `对应 ${found.word}`;
}

function toggleExpand(id: string) {
  touched.value = true;
  expanded[id] = !expanded[id];
}

function setFilter(next: 'all' | 'review' | 'mastered') {
  filter.value = next;
  limit.value = PAGE_LIMIT;
}

function resetFilters() {
  pos.value = 'all';
  errorsFilter.value = 'all';
  limit.value = PAGE_LIMIT;
}

async function toggleMastered(id: string) {
  const entry = db.getWrongEntry(id);
  if (!entry) return;
  const next = !entry.mastered;
  await db.setMastered(id, next);
  app.refreshStats();
  app.invalidateWeek();
  app.triggerAutoSync(false);
  refreshTick.value += 1;
  app.toast(next ? '已标记为掌握' : '已取消掌握');
}

async function removeWrong(id: string) {
  const word = db.map.get(id);
  if (!word) return;
  const ok = await overlay.confirm({
    title: '移出错词本？',
    body: `“${word.word}”的错词记录和已生成的解析都会被移除，此操作不可撤销。`,
    confirmText: '移出',
    danger: true
  });
  if (!ok) return;
  delete expanded[id];
  await db.removeWrong(id);
  app.refreshStats();
  app.invalidateWeek();
  app.triggerAutoSync(false);
  refreshTick.value += 1;
  app.toast('已移出错词本');
}

onMounted(() => {
  app.refreshStats();
  if (!touched.value && listData.value.rows.length) {
    expanded[listData.value.rows[0].id] = true;
    touched.value = true;
  }
});

const posOptions = [
  { value: 'all', label: '全部' },
  { value: 'noun', label: '名词' },
  { value: 'verb', label: '动词' },
  { value: 'adjective', label: '形容词' },
  { value: 'adverb', label: '副词' },
  { value: 'other', label: '其他' }
];

const errorOptions = [
  { value: 'all', label: '全部' },
  { value: '1', label: '1 次' },
  { value: '2-3', label: '2–3 次' },
  { value: '4+', label: '4 次+' }
];
</script>

<template>
  <div class="page-enter">
    <div class="page-head page-head--compact">
      <div class="page-head-copy">
        <h1>错词本</h1>
      </div>
    </div>

    <div class="stats-row stats-row--tabs" role="tablist" aria-label="错词筛选">
      <button
        class="stat-card stat-card--tab"
        :class="{ 'is-active': filter === 'review' }"
        type="button"
        role="tab"
        :aria-selected="filter === 'review'"
        @click="setFilter('review')"
      >
        <b>{{ app.stats.wrongReview }}</b>
        <span>待复习</span>
      </button>
      <button
        class="stat-card stat-card--tab"
        :class="{ 'is-active': filter === 'mastered' }"
        type="button"
        role="tab"
        :aria-selected="filter === 'mastered'"
        @click="setFilter('mastered')"
      >
        <b>{{ app.stats.wrongMastered }}</b>
        <span>已掌握</span>
      </button>
      <button
        class="stat-card stat-card--tab"
        :class="{ 'is-active': filter === 'all' }"
        type="button"
        role="tab"
        :aria-selected="filter === 'all'"
        @click="setFilter('all')"
      >
        <b>{{ app.stats.wrongTotal }}</b>
        <span>全部错词</span>
      </button>
    </div>

    <div v-if="app.stats.wrongTotal === 0" class="empty-state" style="margin-top:16px">
      <div class="empty-icon"><SvgIcon name="i-bookmark" /></div>
      <h3>错词本还是空的</h3>
      <p>在单词页选择“不认识”或选错释义，单词会自动收进这里，并附上构词法解析。</p>
      <RouterLink class="btn btn--filled" to="/words"><SvgIcon name="i-book" />去背单词</RouterLink>
    </div>

    <template v-else>
      <div class="deck-toolbar">
        <label class="search-field">
          <SvgIcon name="i-search" />
          <input
            v-model="search"
            type="search"
            placeholder="搜索错词 / 释义…"
            autocomplete="off"
          />
        </label>
        <button
          class="filter-toggle"
          :class="{ 'is-open': filtersOpen }"
          type="button"
          :aria-expanded="filtersOpen"
          aria-label="高级筛选"
          @click="filtersOpen = !filtersOpen"
        >
          <SvgIcon name="i-filter" />
          <span v-if="advancedFilterCount" class="filter-count">{{ advancedFilterCount }}</span>
        </button>
      </div>

      <div v-if="advancedFilterCount" class="filter-row filter-row--tight">
        <button class="filter-reset" type="button" @click="resetFilters">清除高级筛选</button>
      </div>

      <div v-if="!configured" class="deck-note">
        <SvgIcon name="i-sparkles" />
        <span>AI 构词解析未启用 · <RouterLink to="/settings">去配置</RouterLink></span>
      </div>

      <div v-if="filtersOpen" class="filter-panel">
        <div class="filter-group">
          <span class="filter-label">词性</span>
          <div class="filter-row">
            <button
              v-for="opt in posOptions"
              :key="opt.value"
              class="filter-chip filter-chip--small"
              type="button"
              :aria-pressed="pos === opt.value"
              @click="pos = opt.value; limit = PAGE_LIMIT"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>
        <div class="filter-group">
          <span class="filter-label">错误次数</span>
          <div class="filter-row">
            <button
              v-for="opt in errorOptions"
              :key="opt.value"
              class="filter-chip filter-chip--small"
              type="button"
              :aria-pressed="errorsFilter === opt.value"
              @click="errorsFilter = opt.value; limit = PAGE_LIMIT"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>
      </div>

      <template v-if="listData.rows.length">
        <div class="wrong-list">
          <article
            v-for="entry in listData.rows"
            :key="entry.id"
            class="wrong-card"
            :class="{ 'is-open': expanded[entry.id] }"
          >
            <button
              class="wrong-head"
              type="button"
              :aria-expanded="Boolean(expanded[entry.id])"
              @click="toggleExpand(entry.id)"
            >
              <span class="wrong-title">
                <span class="wrong-word-line" lang="en">{{ entry.word }}</span>
                <span class="wrong-phonetic" lang="en">{{ entry.phonetic_us || entry.phonetic_uk || '' }}</span>
              </span>
              <span class="wrong-side">
                <span class="count-badge" :class="{ 'is-mastered': entry.mastered }">
                  {{ entry.mastered ? '已掌握' : `错 ${entry.wrong_count} 次` }}
                </span>
                <span class="chevron"><SvgIcon name="i-chevron-down" /></span>
              </span>
            </button>

            <p class="wrong-summary">
              <strong>{{ entry.meaning }}</strong>
              <span v-if="entry.selected" class="wrong-selected">
                上次误选：{{ entry.selected }}
                <template v-if="selectedHint(entry.selected)"> · {{ selectedHint(entry.selected) }}</template>
              </span>
            </p>
            <div class="wrong-meta-row">
              <span>{{ entry.pos_label }}</span>
              <span class="dot-sep"></span>
              <span>最近 {{ relativeTime(entry.last_at) }}</span>
              <template v-if="entry.correct_streak > 0">
                <span class="dot-sep"></span>
                <span>连对 {{ entry.correct_streak }} 次</span>
              </template>
            </div>

            <div v-if="expanded[entry.id]" class="wrong-detail">
              <div class="word-meta-line">
                <span><SvgIcon name="i-database" />难度 {{ entry.difficulty || '—' }}</span>
                <span><SvgIcon name="i-database" />词频 {{ Number(entry.frequency || 0).toFixed(2) }}</span>
                <span><SvgIcon name="i-book" />{{ entry.sources || 1 }} 本词书</span>
                <span v-if="entry.phonetic_uk && entry.phonetic_uk !== entry.phonetic_us" lang="en">
                  {{ entry.phonetic_uk }}
                </span>
              </div>

              <details class="full-meaning" style="margin-top:10px">
                <summary>完整释义</summary>
                <p>{{ entry.translation }}</p>
              </details>

              <AnalysisBlock
                :word-id="entry.id"
                :word="entry.word"
                :analysis="entry.analysis"
                :analysis-source="entry.analysisSource"
              >
                <template #regenerate="{ canRegenerate, regenerate }">
                  <div class="wrong-actions">
                    <button
                      v-if="canRegenerate"
                      class="btn btn--text btn--icon"
                      type="button"
                      @click="regenerate()"
                    >
                      <SvgIcon name="i-refresh" />重新生成
                    </button>
                    <button
                      class="btn btn--tonal btn--icon"
                      type="button"
                      @click="toggleMastered(entry.id)"
                    >
                      <SvgIcon :name="entry.mastered ? 'i-rotate' : 'i-check'" />
                      {{ entry.mastered ? '取消掌握' : '标记已掌握' }}
                    </button>
                    <button
                      class="btn btn--text btn--icon"
                      type="button"
                      style="color:var(--md-error)"
                      @click="removeWrong(entry.id)"
                    >
                      <SvgIcon name="i-trash" />移出
                    </button>
                  </div>
                </template>
              </AnalysisBlock>
            </div>
          </article>
        </div>

        <div v-if="limit < listData.total" class="load-more">
          <button class="btn btn--outlined" type="button" @click="limit += PAGE_LIMIT">
            加载更多 · 还有 {{ listData.total - limit }} 个
          </button>
        </div>
      </template>

      <div v-else class="empty-state">
        <div class="empty-icon"><SvgIcon name="i-search" /></div>
        <h3>没有匹配的错词</h3>
        <p>换个关键词，或切换到其他筛选条件。</p>
      </div>
    </template>
  </div>
</template>
