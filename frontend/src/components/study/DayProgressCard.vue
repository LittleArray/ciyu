<script setup lang="ts">
import { computed } from 'vue';
import { useAppStore } from '@/stores/app';
import SvgIcon from '@/components/common/SvgIcon.vue';

const app = useAppStore();

const week = computed(() => app.week || []);
const today = computed(() => (week.value.length ? Number(week.value[week.value.length - 1].count) || 0 : 0));
const goal = computed(() => Number(app.settings?.dailyGoal) || 20);
const pct = computed(() => Math.min(100, Math.round((today.value / goal.value) * 100)));
const maxDay = computed(() => Math.max(1, ...week.value.map((d: any) => Number(d.count) || 0)));
const allWeekEmpty = computed(() => week.value.length > 0 && week.value.every((d: any) => !Number(d.count)));
</script>

<template>
  <section class="day-progress" aria-label="学习进度">
    <div class="day-progress-main">
      <div class="day-progress-copy">
        <div class="day-progress-title">
          <b>今日目标</b>
          <span class="day-progress-pct" :class="{ 'is-done': today >= goal }">
            {{ today >= goal ? '已达标' : `${pct}%` }}
          </span>
        </div>
        <span class="day-progress-num"><b>{{ today }}</b> / {{ goal }} 词</span>
      </div>
      <div
        class="day-progress-bar"
        role="progressbar"
        :aria-valuemin="0"
        :aria-valuemax="goal"
        :aria-valuenow="today"
        :aria-valuetext="`${today} / ${goal} 词`"
        aria-label="今日目标进度"
      >
        <i :style="{ width: `${pct}%` }"></i>
      </div>
    </div>

    <div class="day-metrics">
      <div class="day-metric">
        <b>{{ app.stats.streak }}</b>
        <span>连续天数</span>
      </div>
      <div class="day-metric">
        <b>{{ (app.stats.mastered || 0).toLocaleString() }}</b>
        <span>已掌握</span>
      </div>
      <RouterLink
        to="/wrong"
        class="day-metric day-metric--link"
        :class="{ 'is-active': Boolean(app.stats.wrongReview) }"
      >
        <b>{{ app.stats.wrongReview }}</b>
        <span><SvgIcon name="i-bookmark" />待复习</span>
      </RouterLink>
    </div>

    <template v-if="week.length">
      <p v-if="allWeekEmpty" class="week-empty">近 7 天还没有学习记录，开始今天的第一个词吧</p>
      <div v-else class="week-strip" aria-label="近 7 天学习量">
        <span class="week-strip-label">近 7 天</span>
        <span
          v-for="day in week"
          :key="day.day"
          class="week-col"
          :class="{ 'is-today': day.today }"
          :title="`${day.day} · ${Number(day.count) || 0} 个`"
        >
          <i :style="{ height: `${Math.max(3, Math.round(((Number(day.count) || 0) / maxDay) * 28))}px` }"></i>
          <small>{{ day.label }}</small>
        </span>
      </div>
    </template>
  </section>
</template>
