<script setup lang="ts">
import { computed, onMounted, watch, nextTick } from 'vue';
import { useRoute } from 'vue-router';
import { useAppStore } from '@/stores/app';
import { useOverlayStore } from '@/stores/overlay';
import { useSearchStore } from '@/stores/search';
import { syncChromeHeight } from '@/platform/host';
import SvgIcon from '@/components/common/SvgIcon.vue';
import AppSnackbar from '@/components/common/AppSnackbar.vue';
import ConfirmDialog from '@/components/common/ConfirmDialog.vue';
import StatsDialog from '@/components/stats/StatsDialog.vue';

const route = useRoute();
const app = useAppStore();
const overlay = useOverlayStore();
const search = useSearchStore();

const navItems = computed(() => [
  { id: 'words', to: '/words', label: '学习', icon: 'i-book', badge: 0 },
  { id: 'wrong', to: '/wrong', label: '错词', icon: 'i-bookmark', badge: app.stats.wrongReview || 0 },
  { id: 'search', to: '/search', label: '搜搜', icon: 'i-search', badge: 0 },
  { id: 'settings', to: '/settings', label: '设置', icon: 'i-settings', badge: 0 }
]);

const activeNav = computed(() => {
  const name = String(route.name || 'words');
  return name === 'diagnosis' || name === 'about' ? 'settings' : name;
});

watch(
  () => route.name,
  async (next) => {
    app.hideToast();
    overlay.setChatHistoryOpen(false);
    if (next === 'search' && search.openSheetOnEnter) {
      search.openSheetOnEnter = false;
      overlay.setChatSheetOpen(true);
    } else {
      overlay.setChatSheetOpen(false);
    }
    await nextTick();
    syncChromeHeight();
  }
);

onMounted(() => {
  syncChromeHeight();
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener?.('change', () => {
      if (app.settings?.theme === 'system') app.applyTheme();
    });
  }
});
</script>

<template>
  <div class="app-shell">
    <aside class="rail" aria-label="主导航">
      <div class="rail-mark" aria-hidden="true">屿</div>
      <div id="rail-nav" class="nav-items">
        <RouterLink
          v-for="item in navItems"
          :key="item.id"
          :to="item.to"
          class="nav-item"
          :class="{ 'is-active': activeNav === item.id }"
          :aria-current="activeNav === item.id ? 'page' : undefined"
        >
          <span class="nav-indicator">
            <SvgIcon :name="item.icon" />
            <span v-if="item.badge > 0" class="nav-badge">{{ item.badge > 99 ? '99+' : item.badge }}</span>
          </span>
          <span>{{ item.label }}</span>
        </RouterLink>
      </div>
      <div class="rail-footer">CIYU · CET-4</div>
    </aside>

    <div class="app-main">
      <header id="topbar" class="topbar">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">屿</div>
          <div class="brand-text">
            <span class="brand-name">词屿</span>
          </div>
        </div>
        <div class="topbar-actions">
          <button
            id="streak-chip"
            class="streak-chip"
            type="button"
            title="查看学习总结"
            aria-label="查看学习总结"
            @click="overlay.openStats()"
          >
            <SvgIcon name="i-flame" />
            <span id="streak-label">{{ app.stats.streak || 0 }} 天</span>
          </button>
          <button
            id="theme-btn"
            class="icon-btn"
            type="button"
            aria-label="切换深浅色主题"
            @click="app.toggleTheme()"
          >
            <SvgIcon :name="app.resolvedTheme === 'dark' ? 'i-sun' : 'i-moon'" />
          </button>
        </div>
      </header>

      <main id="view" class="view" tabindex="-1">
        <div v-if="app.bootError" class="empty-state">
          <div class="empty-icon"><SvgIcon name="i-alert" /></div>
          <h3>初始化失败</h3>
          <p>{{ app.bootError }}</p>
          <button class="btn btn--filled" type="button" @click="app.boot()">
            <SvgIcon name="i-refresh" />重试
          </button>
        </div>

        <div
          v-else-if="!app.ready"
          class="boot-screen"
          role="status"
          aria-live="polite"
          aria-label="正在加载离线词库"
        >
          <div class="page-head">
            <div class="page-head-copy">
              <h2>今天的单词</h2>
              <p class="page-sub">正在加载离线词库…</p>
            </div>
          </div>
          <div class="boot-skeleton">
            <div class="skeleton" style="height:52px;width:64%"></div>
            <div class="skeleton" style="height:14px;width:40%;margin-top:14px"></div>
            <div class="skeleton" style="height:56px;width:100%;margin-top:26px"></div>
            <div class="skeleton" style="height:56px;width:100%;margin-top:12px"></div>
          </div>
          <p class="boot-note">6,180 个 CET-4 词条 · 离线可用</p>
        </div>

        <RouterView v-else />
      </main>
    </div>

    <nav id="bottom-nav" class="navbar" aria-label="主导航">
      <RouterLink
        v-for="item in navItems"
        :key="item.id"
        :to="item.to"
        class="nav-item"
        :class="{ 'is-active': activeNav === item.id }"
        :aria-current="activeNav === item.id ? 'page' : undefined"
      >
        <span class="nav-indicator">
          <SvgIcon :name="item.icon" />
          <span v-if="item.badge > 0" class="nav-badge">{{ item.badge > 99 ? '99+' : item.badge }}</span>
        </span>
        <span>{{ item.label }}</span>
      </RouterLink>
    </nav>
  </div>

  <AppSnackbar />
  <ConfirmDialog />
  <StatsDialog />
</template>
