<script setup lang="ts">
import { computed } from 'vue';
import { llm } from '@/services';
import { useAppStore } from '@/stores/app';
import { PART_LABELS, englishOnly, highlightWord } from '@/utils/format';
import SvgIcon from './SvgIcon.vue';

const props = defineProps<{
  wordId: string;
  word: string;
  analysis: any | null;
  analysisSource?: string | null;
}>();

const app = useAppStore();

const generating = computed(() => Boolean(app.analysisGenerating[props.wordId]));
const error = computed(() => app.analysisErrors[props.wordId] || '');
const configured = computed(() => llm.isConfigured(app.settings));

const parts = computed<any[]>(() => {
  const morphology = props.analysis?.morphology || {};
  const list = Array.isArray(morphology.parts) ? morphology.parts : [];
  return list.filter((p: any) => p && englishOnly(p.text));
});

const root = computed(() => props.analysis?.root || {});
const examples = computed(() => props.analysis?.examples || []);
const summary = computed(() => props.analysis?.morphology?.summary || '');
const canRegenerate = computed(() => Boolean(props.analysis && props.analysisSource === 'api'));
</script>

<template>
  <div v-if="generating" class="analysis-loading">
    <div style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--md-on-surface-variant)">
      <SvgIcon name="i-sparkles" />
      <span>大模型正在拆解构词与词根…</span>
    </div>
    <div class="skeleton" style="height:12px;width:86%;margin-top:12px"></div>
    <div class="skeleton" style="height:12px;width:64%"></div>
    <div class="skeleton" style="height:58px;width:100%;margin-top:10px"></div>
    <div class="skeleton" style="height:12px;width:74%"></div>
  </div>

  <template v-else-if="analysis">
    <div class="analysis-head">
      <div class="analysis-title"><SvgIcon name="i-layers" />构词法</div>
      <span class="source-chip">
        <SvgIcon :name="analysisSource === 'api' ? 'i-sparkles' : 'i-info'" />
        {{ analysisSource === 'api' ? 'AI 生成' : '内置示例' }}
      </span>
    </div>
    <div class="morph-parts">
      <template v-for="(part, index) in parts" :key="index">
        <span v-if="index > 0" class="part-plus">+</span>
        <span class="part-chip">
          <b>{{ englishOnly(part.text) }}</b>
          <span>{{ PART_LABELS[part.type] || part.type }}</span>
          <small v-if="part.meaning">{{ part.meaning }}</small>
        </span>
      </template>
    </div>
    <div v-if="summary" class="morph-summary">
      <SvgIcon name="i-arrow-right" />
      <span>{{ summary }}</span>
    </div>

    <div class="analysis-head">
      <div class="analysis-title"><SvgIcon name="i-graduation" />词根解析</div>
    </div>
    <div class="root-box">
      <div class="root-top">
        <b>{{ root.root || '—' }}</b>
        <span>{{ root.origin || '' }}</span>
      </div>
      <p class="root-meaning">{{ root.meaning || '' }}</p>
      <div v-if="root.related && root.related.length" class="root-related">
        <span v-for="(item, idx) in root.related" :key="idx" class="chip">
          <b>{{ englishOnly(item.word) }}</b>
          <template v-if="item.meaning"> · {{ item.meaning }}</template>
        </span>
      </div>
    </div>

    <div class="analysis-head">
      <div class="analysis-title"><SvgIcon name="i-book-open" />例句</div>
    </div>
    <div class="examples">
      <template v-if="examples.length">
        <div v-for="(example, idx) in examples" :key="idx" class="example-item">
          <p class="example-en" lang="en" v-html="highlightWord(englishOnly(example.en), word)"></p>
          <p v-if="example.zh" class="example-zh">{{ example.zh }}</p>
        </div>
      </template>
      <div v-else class="example-item">
        <p class="example-zh">暂无例句</p>
      </div>
    </div>

    <div v-if="analysis.memoryTip" class="memory-tip">
      <SvgIcon name="i-lightbulb" />
      <span>{{ analysis.memoryTip }}</span>
    </div>
  </template>

  <div v-else class="analysis-empty">
    <div class="analysis-empty-icon"><SvgIcon name="i-sparkles" /></div>
    <div class="analysis-empty-text">
      <b>还没有构词解析</b>
      <span>
        {{
          configured
            ? '调用已配置的接口生成前缀 / 词根 / 后缀、同根词与 2 条例句。'
            : '配置 AI 接口后可生成前缀 / 词根 / 后缀、同根词与 2 条例句。'
        }}
      </span>
    </div>
    <RouterLink v-if="!configured" class="btn btn--text btn--sm" to="/settings">去配置</RouterLink>
    <button
      v-else
      class="icon-btn icon-btn--tonal"
      type="button"
      aria-label="生成构词解析"
      @click="app.generateAnalysis(wordId)"
    >
      <SvgIcon name="i-arrow-right" />
    </button>
  </div>

  <div v-if="error && !generating" class="answer-note answer-note--error" style="margin-top:12px">
    <SvgIcon name="i-alert" />
    <span>{{ error }}</span>
  </div>

  <slot name="regenerate" :can-regenerate="canRegenerate && !generating" :regenerate="() => app.generateAnalysis(wordId)" />
</template>
