<script setup lang="ts">
import { computed } from 'vue';
import { useAppStore } from '@/stores/app';
import SvgIcon from '@/components/common/SvgIcon.vue';

const emit = defineEmits<{ replay: [] }>();
const app = useAppStore();

const round = computed(() => app.summary?.round || null);
const r = 19;
const circumference = 2 * Math.PI * r;
</script>

<template>
  <template v-if="!round">
    <div class="page-head">
      <div class="page-head-copy">
        <h1>本轮完成</h1>
      </div>
    </div>
    <div class="summary-card">
      <div class="summary-badge"><SvgIcon name="i-info" /></div>
      <p class="page-sub">本轮统计数据暂不可用。</p>
      <div class="summary-actions">
        <button class="btn btn--filled btn--lg" type="button" @click="emit('replay')">
          <SvgIcon name="i-rotate" />再来一轮
        </button>
      </div>
    </div>
  </template>

  <template v-else>
    <div class="page-head">
      <div class="page-head-copy">
        <h1>本轮完成</h1>
        <p v-if="round.wrong > 0" class="page-sub">错词已加入错词本，复习后重新评估</p>
      </div>
      <div class="progress-ring" :aria-label="`已完成 ${round.total} / ${round.total}`">
        <svg class="progress-ring-svg" viewBox="0 0 46 46" aria-hidden="true">
          <circle class="ring-track" cx="23" cy="23" :r="r" />
          <circle
            class="ring-fill"
            cx="23"
            cy="23"
            :r="r"
            :stroke-dasharray="circumference.toFixed(2)"
            stroke-dashoffset="0"
          />
        </svg>
        <span>{{ round.total }}<small>/{{ round.total }}</small></span>
      </div>
    </div>

    <div class="summary-card">
      <div class="summary-badge"><SvgIcon name="i-check-circle" /></div>
      <div class="summary-stats">
        <div class="summary-stat"><b>{{ round.answered }}</b><span>完成</span></div>
        <div class="summary-stat"><b>{{ round.correct }}</b><span>答对</span></div>
        <div class="summary-stat"><b>{{ round.wrong }}</b><span>错词</span></div>
      </div>
      <div class="summary-actions">
        <button class="btn btn--filled btn--lg" type="button" @click="emit('replay')">
          <SvgIcon name="i-rotate" />再来一轮
        </button>
        <RouterLink v-if="app.stats.wrongReview > 0" class="btn btn--outlined" to="/wrong">
          <SvgIcon name="i-bookmark" />查看 {{ app.stats.wrongReview }} 个待复习错词
        </RouterLink>
      </div>
    </div>
  </template>
</template>
