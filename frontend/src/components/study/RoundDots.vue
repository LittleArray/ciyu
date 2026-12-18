<script setup lang="ts">
import { computed } from 'vue';
import { db } from '@/services';

const props = defineProps<{
  session: any;
  doneCount: number;
  currentIndex: number;
}>();

const dots = computed(() => {
  const results = db.sessionResults(props.session) || {};
  return (props.session?.ids || []).map((id: string, index: number) => {
    const outcome = results[id];
    const w = db.map.get(id);
    const title = w ? w.word : '';
    const state = outcome === 'wrong' ? '答错' : outcome === 'correct' ? '答对' : '未作答';
    return {
      id,
      title,
      label: `${title} ${state}`,
      isDone: index < props.doneCount,
      isCurrent: index === props.currentIndex,
      isWrong: outcome === 'wrong'
    };
  });
});

const total = computed(() => props.session?.ids?.length || 0);
</script>

<template>
  <div
    class="word-dots"
    role="progressbar"
    :aria-valuemin="0"
    :aria-valuemax="total"
    :aria-valuenow="doneCount"
    :aria-valuetext="`第 ${doneCount} / ${total} 个`"
    aria-label="本轮进度"
  >
    <span
      v-for="dot in dots"
      :key="dot.id"
      class="word-dot"
      :class="{
        'is-done': dot.isDone,
        'is-current': dot.isCurrent,
        'is-wrong': dot.isWrong
      }"
      :title="dot.title"
      :aria-label="dot.label"
    ></span>
  </div>
</template>
