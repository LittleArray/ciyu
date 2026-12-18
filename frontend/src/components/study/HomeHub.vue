<script setup lang="ts">
import { useOverlayStore } from '@/stores/overlay';
import SvgIcon from '@/components/common/SvgIcon.vue';

defineProps<{ total: number }>();
const emit = defineEmits<{ replay: [] }>();
const overlay = useOverlayStore();
</script>

<template>
  <section class="home-hub" aria-label="快捷功能">
    <div class="home-hub-head">
      <span>快捷工具</span>
    </div>
    <div class="home-hub-grid">
      <RouterLink class="home-hub-tile" to="/diagnosis">
        <span class="home-hub-icon"><SvgIcon name="i-layers" /></span>
        <span class="home-hub-copy">
          <b>学习诊断</b>
          <small>分层 · 优先词</small>
        </span>
      </RouterLink>
      <button class="home-hub-tile" type="button" @click="overlay.openStats()">
        <span class="home-hub-icon"><SvgIcon name="i-share" /></span>
        <span class="home-hub-copy">
          <b>学习总结</b>
          <small>7 天报告 · 分享</small>
        </span>
      </button>
      <RouterLink class="home-hub-tile" to="/search">
        <span class="home-hub-icon"><SvgIcon name="i-sparkles" /></span>
        <span class="home-hub-copy">
          <b>搜搜精讲</b>
          <small>词典 · 6 类精讲</small>
        </span>
      </RouterLink>
      <button class="home-hub-tile" type="button" @click="emit('replay')">
        <span class="home-hub-icon"><SvgIcon name="i-rotate" /></span>
        <span class="home-hub-copy">
          <b>换一组词</b>
          <small>重抽本轮 {{ total }} 词</small>
        </span>
      </button>
    </div>
  </section>
</template>
