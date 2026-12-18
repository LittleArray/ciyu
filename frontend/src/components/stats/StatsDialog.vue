<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import { db } from '@/services';
import { useAppStore } from '@/stores/app';
import { useOverlayStore } from '@/stores/overlay';
import { shareStatsCard } from '@/platform/host';
import SvgIcon from '@/components/common/SvgIcon.vue';

const app = useAppStore();
const overlay = useOverlayStore();

const dialogRef = ref<HTMLDialogElement | null>(null);
const cardRef = ref<HTMLElement | null>(null);
const summary = ref<any>(null);
const sharingBusy = ref(false);
const isSharing = ref(false);

const maxDay = computed(() => {
  const week = summary.value?.week || [];
  return Math.max(1, ...week.map((d: any) => Number(d.count) || 0));
});

const accuracyText = computed(() => {
  if (!summary.value || summary.value.accuracy == null) return '—';
  return `${summary.value.accuracy}%`;
});

const progressText = computed(() => {
  if (!summary.value) return '0%';
  const total = Math.max(1, summary.value.total || 1);
  const ratio = (summary.value.learned || 0) / total;
  if (ratio > 0 && ratio < 0.01) return '<1%';
  return `${Math.round(ratio * 100)}%`;
});

const conclusion = computed(() => {
  if (!summary.value) return '';
  if (summary.value.streak > 0) {
    return `已连续 ${summary.value.streak} 天并有 ${summary.value.wrongReview} 个错词待复习，复习后掌握情况会更新。`;
  }
  return '开始第一轮学习后，连续天数与正确率会显示在这里。';
});

watch(
  () => overlay.statsOpen,
  async (open) => {
    if (open) {
      app.hideToast();
      summary.value = await db.getLearningSummary();
      await nextTick();
      const el = dialogRef.value;
      if (el) {
        if (typeof el.showModal === 'function' && !el.open) el.showModal();
        else el.setAttribute('open', '');
      }
    } else {
      const el = dialogRef.value;
      if (el && el.open) el.close();
    }
  }
);

function onBackdropClick(event: MouseEvent) {
  const el = dialogRef.value;
  if (!el || event.target !== el) return;
  const rect = el.getBoundingClientRect();
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  ) {
    overlay.closeStats();
  }
}

function onCancel(event: Event) {
  event.preventDefault();
  overlay.closeStats();
}

async function onShare() {
  const card = cardRef.value;
  const dialog = dialogRef.value;
  if (!card || !dialog || sharingBusy.value) return;
  sharingBusy.value = true;
  isSharing.value = true;
  dialog.scrollTop = 0;

  setTimeout(async () => {
    try {
      const res = await shareStatsCard(card, dialog);
      app.toast(res.message, res.ok ? 'info' : 'error');
    } catch {
      app.toast('截图生成失败', 'error');
    }
  }, 120);

  setTimeout(() => {
    isSharing.value = false;
    if (dialog) dialog.scrollTop = 0;
    sharingBusy.value = false;
  }, 1600);
}
</script>

<template>
  <dialog
    v-if="overlay.statsOpen && summary"
    ref="dialogRef"
    class="md-dialog stats-dialog"
    :class="{ 'is-sharing': isSharing }"
    aria-label="学习数据总结"
    @click="onBackdropClick"
    @cancel="onCancel"
  >
    <button class="stats-close icon-btn" type="button" aria-label="关闭" @click="overlay.closeStats()">
      <SvgIcon name="i-x" />
    </button>

    <div id="stats-card" ref="cardRef" class="stats-card">
      <div class="stats-head">
        <span class="eyebrow"><SvgIcon name="i-target" />学习总结</span>
        <h3>{{ summary.streak }} 天连续学习</h3>
        <p>{{ summary.activeDays }} 天有记录 · 已学 {{ summary.learned.toLocaleString() }} / {{ summary.total.toLocaleString() }}</p>
      </div>

      <div class="stats-hero">
        <div class="stats-hero-main">
          <span class="stats-hero-icon"><SvgIcon name="i-flame" /></span>
          <div><b>{{ summary.streak }}</b><span>连续天数</span></div>
        </div>
        <div class="stats-hero-today">
          <b>{{ summary.todayCount }}</b>
          <span>今日已学</span>
        </div>
      </div>

      <div class="stats-grid">
        <div><b>{{ progressText }}</b><span>已学进度</span></div>
        <div><b>{{ summary.mastered.toLocaleString() }}</b><span>掌握</span></div>
        <div><b>{{ summary.wrongReview }}</b><span>待复习</span></div>
        <div><b>{{ accuracyText }}</b><span>正确率</span></div>
      </div>

      <div class="stats-week">
        <div class="stats-week-head"><span>近 7 天</span></div>
        <div class="stats-week-bars">
          <div
            v-for="day in summary.week"
            :key="day.day"
            class="stats-day"
            :class="{ 'is-today': day.today }"
          >
            <span
              class="stats-bar"
              :style="{ height: `${Math.max(5, Math.round((day.count / maxDay) * 34))}px` }"
            ></span>
            <small>{{ day.label }}</small>
          </div>
        </div>
      </div>

      <p class="stats-conclusion">{{ conclusion }}</p>

      <div class="stats-actions">
        <button class="btn btn--filled" type="button" :disabled="sharingBusy" @click="onShare">
          <SvgIcon name="i-share" />分享截图
        </button>
        <button class="btn btn--text" type="button" @click="overlay.closeStats()">关闭</button>
      </div>
      <div class="stats-foot">CET-4 单词本 · 学习记录仅保存在本机</div>
    </div>
  </dialog>
</template>
