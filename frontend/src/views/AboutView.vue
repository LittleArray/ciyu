<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { detectPlatform } from '@/services';
import { useAppStore } from '@/stores/app';
import SvgIcon from '@/components/common/SvgIcon.vue';

const app = useAppStore();

const APP_VERSION = __CIYU_VERSION__;
const GIT_SHA = __CIYU_GIT_SHA__;
const BUILD_TIME = __CIYU_BUILD_TIME__;
const REPO_URL = 'https://github.com/LittleArray/ciyu';

const buildVersionLabel = computed(() =>
  GIT_SHA ? `v${APP_VERSION} (${GIT_SHA})` : `v${APP_VERSION}`
);

const coreVersion = ref('—');
const platform = detectPlatform();

const platformLabel = computed(() => {
  if (platform === 'android') return 'Android（Capacitor + Go WASM）';
  if (platform === 'desktop') return 'Desktop（MyGo + Go 原生核心）';
  return 'Web 浏览器（Go WASM）';
});

const storageLabel = computed(() => {
  if (platform === 'desktop') return '本机 SQLite（ciyu.db）';
  return '本机 IndexedDB（SQLite 离线副本）';
});

async function copyRepo() {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(REPO_URL);
      app.toast('仓库地址已复制');
      return;
    }
  } catch {
    /* fallback below */
  }
  app.toast(REPO_URL);
}

onMounted(async () => {
  try {
    const client = (window as any).CiyuCoreClient;
    if (client && typeof client.version === 'function') {
      const v = await client.version();
      if (typeof v === 'string' && v.trim()) coreVersion.value = v.trim();
      else if (v && typeof v === 'object' && v.version) coreVersion.value = String(v.version);
    }
  } catch {
    coreVersion.value = '可用';
  }
});
</script>

<template>
  <div class="page-enter">
    <div class="page-head page-head--back">
      <RouterLink class="icon-btn icon-btn--tonal" to="/settings" aria-label="返回设置">
        <SvgIcon name="i-chevron-left" />
      </RouterLink>
      <div class="page-head-copy">
        <h1>关于词屿</h1>
      </div>
    </div>

    <div class="about-stack">
      <section class="about-hero">
        <div class="about-mark" aria-hidden="true">屿</div>
        <div class="about-hero-copy">
          <h2>词屿 · Word Isle</h2>
          <p>离线 CET-4 高频词汇记忆与 AI 精讲应用</p>
          <div class="about-badges">
            <span class="chip chip--noun">v{{ APP_VERSION }}</span>
            <span class="chip chip--outline">Apache-2.0</span>
            <span class="chip chip--outline">{{ (app.stats.total || 6180).toLocaleString() }} 词离线可用</span>
          </div>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">运行环境</h3>
        <div class="settings-card">
          <div class="about-kv">
            <span>构建版本</span>
            <b>{{ buildVersionLabel }}</b>
          </div>
          <div class="about-kv">
            <span>构建时间</span>
            <b>{{ BUILD_TIME }}</b>
          </div>
          <div class="about-kv">
            <span>运行平台</span>
            <b>{{ platformLabel }}</b>
          </div>
          <div class="about-kv">
            <span>决策核心</span>
            <b>Go Core {{ coreVersion }}</b>
          </div>
          <div class="about-kv">
            <span>数据存储</span>
            <b>{{ storageLabel }}</b>
          </div>
          <div class="about-kv">
            <span>隐私说明</span>
            <b>学习记录与 API Key 仅保存在本机</b>
          </div>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">核心架构</h3>
        <div class="settings-card">
          <div class="about-feature-list">
            <div class="about-feature">
              <SvgIcon name="i-target" />
              <div>
                <b>Go 统一决策核心</b>
                <p>选词、间隔复习、本轮统计与五层学习诊断全部由纯 Go 核心计算，Android 与桌面端行为完全一致。</p>
              </div>
            </div>
            <div class="about-feature">
              <SvgIcon name="i-sparkles" />
              <div>
                <b>离线词典 + OpenAPI 精讲</b>
                <p>无网可背词、查词与复习；接入任意兼容 OpenAPI 的模型后，支持 6 类结构化精讲、多轮追问与构词拆解。</p>
              </div>
            </div>
            <div class="about-feature">
              <SvgIcon name="i-layers" />
              <div>
                <b>学习诊断闭环</b>
                <p>自动识别假掌握、反复错、脆记与记混词，并可在搜搜新对话前注入诊断结论，辅助针对性讲解。</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">开源与致谢</h3>
        <div class="settings-card">
          <div class="about-kv">
            <span>项目仓库</span>
            <button class="about-copy-btn" type="button" @click="copyRepo">
              <span>LittleArray/ciyu</span>
              <SvgIcon name="i-link" />
            </button>
          </div>
          <div class="about-kv">
            <span>应用代码</span>
            <b>Apache License 2.0</b>
          </div>
          <div class="about-kv">
            <span>词库来源</span>
            <b>DictionaryData（Apache-2.0 · 人工清洗）</b>
          </div>
          <div class="about-kv">
            <span>等宽字体</span>
            <b>Noto Sans Mono（SIL OFL）</b>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
