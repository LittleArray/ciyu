<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { db, llm, prompts, detectPlatform } from '@/services';
import {
  isWebDavConfigured,
  canUseNativeWebDavHttp,
  testWebDavConnection,
  syncWebDav,
  uploadWebDav,
  downloadWebDav
} from '@/services/webdav';
import { relativeTime } from '@/utils/format';
import { useAppStore } from '@/stores/app';
import { useStudyStore } from '@/stores/study';
import { useOverlayStore } from '@/stores/overlay';
import { saveTextFile } from '@/platform/host';
import SvgIcon from '@/components/common/SvgIcon.vue';

const app = useAppStore();
const study = useStudyStore();
const overlay = useOverlayStore();

const platform = detectPlatform();
const appVersion = __CIYU_VERSION__;

const baseUrl = ref('');
const apiKey = ref('');
const model = ref('');
const temperature = ref(0.4);
const reasoningEffort = ref<'off' | 'low' | 'medium' | 'high'>('off');
const jsonMode = ref(true);
const customPrompt = ref('');
const showKey = ref(false);
const aiTesting = ref(false);

const tplKind = ref('semantics');
const tplPreview = ref(false);
const tplText = ref('');

const webdavUrl = ref('');
const webdavUser = ref('');
const webdavPass = ref('');
const webdavFile = ref('ciyu-sync.json');
const webdavAutoSync = ref(true);
const showWebdavPass = ref(false);
const webdavTesting = ref(false);
const webdavBusy = ref<'sync' | 'upload' | 'download' | null>(null);

const importInputRef = ref<HTMLInputElement | null>(null);

const configured = computed(() => llm.isConfigured(app.settings));
const webdavConfigured = computed(() => isWebDavConfigured(app.settings));
const webdavLastSyncLabel = computed(() => {
  const ts = Number(app.settings?.webdavLastSync) || 0;
  const rev = Number(app.settings?.webdavSyncRev) || 0;
  if (!ts) return '尚未同步';
  return rev > 0 ? `上次同步 ${relativeTime(ts)} · v${rev}` : `上次同步 ${relativeTime(ts)}`;
});
const kindList = computed(() => prompts.kindList() || []);
const currentOverrides = computed(() => app.settings?.promptOverrides || {});
const currentDefinition = computed(() => prompts.definitionFor(tplKind.value));

const httpChannelLabel = computed(() => {
  if (!configured.value) return '未配置时无法使用搜搜精讲与 AI 构词解析';
  if (platform === 'desktop') return 'Desktop 原生 HTTP 通道 · 不受 CORS 限制';
  if (platform === 'android' && llm.canUseNativeHttp()) return 'Android 原生 HTTP 通道 · 不受 CORS 限制';
  return '浏览器 fetch 通道';
});

const reasoningOptions = [
  { value: 'off', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' }
] as const;

const reasoningHint = computed(() => {
  if (reasoningEffort.value === 'off') return '不传 reasoning_effort 参数，兼容所有常规模型';
  if (reasoningEffort.value === 'low') return '轻量推理，响应快，适合日常查词与例句';
  if (reasoningEffort.value === 'medium') return '均衡推理深度与速度，适合考点与搭配精讲';
  return '深度推理，适合复杂易混辨析与长难句分析（耗时较长）';
});

function hasOverride(kind: string): boolean {
  const lines = currentOverrides.value[kind];
  return Array.isArray(lines) && lines.length > 0;
}

function syncFormFromSettings() {
  const s = db.getSettings();
  app.settings = s;
  prompts.setOverrides(s.promptOverrides);
  baseUrl.value = s.baseUrl || '';
  apiKey.value = s.apiKey || '';
  model.value = s.model || '';
  temperature.value = Number.isFinite(Number(s.temperature)) ? Number(s.temperature) : 0.4;
  reasoningEffort.value = ['off', 'low', 'medium', 'high'].includes(s.reasoningEffort)
    ? s.reasoningEffort
    : 'off';
  jsonMode.value = Boolean(s.jsonMode);
  customPrompt.value = s.prompt || '';
  webdavUrl.value = s.webdavUrl || '';
  webdavUser.value = s.webdavUser || '';
  webdavPass.value = s.webdavPass || '';
  webdavFile.value = s.webdavFile || 'ciyu-sync.json';
  webdavAutoSync.value = s.webdavAutoSync !== false;
  syncTplText();
}

function syncTplText() {
  const def = prompts.definitionFor(tplKind.value);
  const body = hasOverride(tplKind.value) ? currentOverrides.value[tplKind.value] : def.body;
  tplText.value = (body || []).join('\n');
}

watch(tplKind, () => {
  tplPreview.value = false;
  syncTplText();
});

async function setGoal(goal: number) {
  app.saveSettings({ dailyGoal: goal });
  await study.replay();
  app.toast(`每轮词数已设为 ${goal}`);
}

function setTheme(theme: string) {
  app.saveSettings({ theme });
  app.toast(theme === 'system' ? '已跟随系统主题' : theme === 'dark' ? '已切换到深色主题' : '已切换到浅色主题');
}

function setReasoningEffort(effort: 'off' | 'low' | 'medium' | 'high') {
  reasoningEffort.value = effort;
  app.saveSettings({ reasoningEffort: effort });
  const label = reasoningOptions.find((o) => o.value === effort)?.label || effort;
  app.toast(`思考强度已设为：${label}`);
}

function toggleSetting(key: 'autoSpeak' | 'haptics' | 'jsonMode', checked: boolean) {
  if (key === 'jsonMode') {
    jsonMode.value = checked;
  }
  app.saveSettings({ [key]: checked });
}

function collectAiConfig() {
  const trimmedBase = baseUrl.value.trim();
  if (trimmedBase && !/^https?:\/\//i.test(trimmedBase)) {
    throw new Error('Base URL 需要以 http:// 或 https:// 开头');
  }
  return {
    ...app.settings,
    baseUrl: trimmedBase,
    apiKey: apiKey.value.trim(),
    model: model.value.trim() || app.settings.model,
    temperature: Number.isFinite(Number(temperature.value)) ? Number(temperature.value) : 0.4,
    reasoningEffort: reasoningEffort.value,
    jsonMode: jsonMode.value,
    prompt: customPrompt.value.trim()
  };
}

function saveAI() {
  try {
    const config = collectAiConfig();
    const ok = llm.isConfigured(config);
    app.saveSettings(config);
    app.toast(ok ? 'AI 服务配置已保存' : '已保存；填写 Base URL 与 API Key 后即可启用');
  } catch (err: any) {
    app.toast(err?.message || '保存失败', 'error');
  }
}

async function testAI() {
  if (aiTesting.value) return;
  let config: any;
  try {
    config = collectAiConfig();
  } catch (err: any) {
    app.toast(err?.message || '配置无效', 'error');
    return;
  }
  if (!llm.isConfigured(config)) {
    app.toast('请先填写 Base URL 与 API Key', 'error');
    return;
  }
  aiTesting.value = true;
  try {
    const result = await llm.testConnection(config);
    app.toast(`连接成功 · ${result.latency} ms`);
  } catch (err: any) {
    app.toast(err?.message || '连接失败', 'error');
  } finally {
    aiTesting.value = false;
  }
}

function saveTemplate() {
  const lines = String(tplText.value || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const overrides = { ...currentOverrides.value };
  if (lines.length) overrides[tplKind.value] = lines;
  else delete overrides[tplKind.value];
  app.saveSettings({ promptOverrides: overrides });
  syncTplText();
  app.toast(lines.length ? '模板已保存' : '已恢复内置模板');
}

function resetTemplate() {
  const overrides = { ...currentOverrides.value };
  delete overrides[tplKind.value];
  app.saveSettings({ promptOverrides: overrides });
  tplPreview.value = false;
  syncTplText();
  app.toast('已恢复内置模板');
}

function toggleWebDavAutoSync(checked: boolean) {
  webdavAutoSync.value = checked;
  app.saveSettings({ webdavAutoSync: checked });
  app.toast(checked ? '已开启自动同步（启动 / 答题后静默合并）' : '已关闭自动同步');
}

function collectWebDavConfig() {
  const url = webdavUrl.value.trim();
  if (url && !/^https?:\/\//i.test(url)) {
    throw new Error('WebDAV 地址需要以 http:// 或 https:// 开头');
  }
  return {
    webdavUrl: url,
    webdavUser: webdavUser.value.trim(),
    webdavPass: webdavPass.value,
    webdavFile: webdavFile.value.trim() || 'ciyu-sync.json'
  };
}

function saveWebDav() {
  try {
    const cfg = collectWebDavConfig();
    app.saveSettings(cfg);
    app.toast(cfg.webdavUrl ? 'WebDAV 配置已保存' : '已保存；填写服务器地址后即可云同步');
  } catch (err: any) {
    app.toast(err?.message || '保存失败', 'error');
  }
}

async function testWebDav() {
  if (webdavTesting.value) return;
  let cfg;
  try {
    cfg = collectWebDavConfig();
  } catch (err: any) {
    app.toast(err?.message || '配置无效', 'error');
    return;
  }
  if (!cfg.webdavUrl) {
    app.toast('请先填写 WebDAV 服务器地址', 'error');
    return;
  }
  webdavTesting.value = true;
  try {
    const res = await testWebDavConnection(cfg);
    const statusText = res.remoteExists
      ? '已发现云端同步文件'
      : res.dirExists
        ? '目录可用，尚无同步文件'
        : '连接成功（首次同步将自动创建目录）';
    app.toast(`${statusText} · ${res.latency} ms`);
  } catch (err: any) {
    app.toast(err?.message || 'WebDAV 连接失败', 'error');
  } finally {
    webdavTesting.value = false;
  }
}

async function runWebDavSync() {
  if (webdavBusy.value) return;
  let cfg;
  try {
    cfg = collectWebDavConfig();
  } catch (err: any) {
    app.toast(err?.message || '配置无效', 'error');
    return;
  }
  if (!cfg.webdavUrl) {
    app.toast('请先填写并保存 WebDAV 地址', 'error');
    return;
  }
  app.saveSettings(cfg);
  webdavBusy.value = 'sync';
  try {
    const res = await syncWebDav(cfg);
    app.webdavLastError = '';
    syncFormFromSettings();
    study.syncFromDb();
    app.refreshStats();
    app.invalidateWeek();
    void app.ensureWeek(true);
    const verb = res.action === 'uploaded' ? '首次上传成功' : '双向合并同步完成';
    app.toast(`${verb} · ${res.progressCount} 词进度 / ${res.wrongCount} 错词`);
  } catch (err: any) {
    app.toast(err?.message || '同步失败', 'error');
  } finally {
    webdavBusy.value = null;
  }
}

async function runWebDavUpload() {
  if (webdavBusy.value) return;
  let cfg;
  try {
    cfg = collectWebDavConfig();
  } catch (err: any) {
    app.toast(err?.message || '配置无效', 'error');
    return;
  }
  if (!cfg.webdavUrl) {
    app.toast('请先填写 WebDAV 地址', 'error');
    return;
  }
  const ok = await overlay.confirm({
    title: '覆盖上传到云端？',
    body: '将使用本机当前学习数据直接覆盖云端同步文件。若希望保留多设备进度，建议使用「立即同步」。',
    confirmText: '覆盖上传',
    danger: false
  });
  if (!ok) return;
  app.saveSettings(cfg);
  webdavBusy.value = 'upload';
  try {
    const res = await uploadWebDav(cfg);
    syncFormFromSettings();
    app.toast(`已上传到云端 · ${res.progressCount} 词进度`);
  } catch (err: any) {
    app.toast(err?.message || '上传失败', 'error');
  } finally {
    webdavBusy.value = null;
  }
}

async function runWebDavDownload() {
  if (webdavBusy.value) return;
  let cfg;
  try {
    cfg = collectWebDavConfig();
  } catch (err: any) {
    app.toast(err?.message || '配置无效', 'error');
    return;
  }
  if (!cfg.webdavUrl) {
    app.toast('请先填写 WebDAV 地址', 'error');
    return;
  }
  const ok = await overlay.confirm({
    title: '从云端覆盖本机数据？',
    body: '将使用云端同步文件替换本机学习进度、错词本与解析（本机 API Key 与 WebDAV 配置会保留）。',
    confirmText: '拉取覆盖',
    danger: true
  });
  if (!ok) return;
  app.saveSettings(cfg);
  webdavBusy.value = 'download';
  try {
    const res = await downloadWebDav(cfg);
    syncFormFromSettings();
    study.syncFromDb();
    app.refreshStats();
    app.invalidateWeek();
    void app.ensureWeek(true);
    app.toast(`已从云端恢复 · ${res.progressCount} 词进度`);
  } catch (err: any) {
    app.toast(err?.message || '拉取失败', 'error');
  } finally {
    webdavBusy.value = null;
  }
}

async function exportData() {
  const json = db.exportData();
  const filename = `ciyu-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const res = await saveTextFile(filename, json);
  if (res.ok) {
    app.toast(res.path ? `已导出到 ${res.path}` : '学习数据已导出');
  } else {
    app.toast('导出失败', 'error');
  }
}

function triggerImport() {
  importInputRef.value?.click();
}

async function onImportFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    await db.importData(text);
    syncFormFromSettings();
    study.syncFromDb();
    app.refreshStats();
    app.invalidateWeek();
    void app.ensureWeek(true);
    app.toast('学习数据已导入');
  } catch (err: any) {
    app.toast(err?.message || '导入失败，请检查 JSON', 'error');
  } finally {
    input.value = '';
  }
}

async function resetProgress() {
  const ok = await overlay.confirm({
    title: '重置学习进度？',
    body: '所有已学记录、连续天数与当前会话将被清空，已生成的构词解析会保留。',
    confirmText: '重置',
    danger: true
  });
  if (!ok) return;
  await db.resetProgress();
  await study.replay();
  app.refreshStats();
  app.invalidateWeek();
  void app.ensureWeek(true);
  app.toast('学习进度已重置');
}

async function clearWrong() {
  const ok = await overlay.confirm({
    title: '清空错词本？',
    body: '所有错词记录与对应状态将被清空，此操作不可撤销。',
    confirmText: '清空',
    danger: true
  });
  if (!ok) return;
  await db.clearWrong();
  app.refreshStats();
  app.invalidateWeek();
  void app.ensureWeek(true);
  app.toast('错词本已清空');
}

onMounted(() => {
  app.refreshStats();
  syncFormFromSettings();
});
</script>

<template>
  <div class="page-enter">
    <div class="page-head">
      <div class="page-head-copy">
        <h1>设置</h1>
        <p class="page-sub">学习偏好、AI 模型参数与离线数据管理</p>
      </div>
    </div>

    <div class="settings-stack">
      <section class="settings-group">
        <h3 class="settings-group-title">学习节奏</h3>
        <div class="settings-card">
          <div class="setting-row">
            <div class="setting-row-copy">
              <b>每轮词数</b>
              <span>修改后会立即重抽本轮词单</span>
            </div>
            <div class="segmented segmented--compact" role="radiogroup" aria-label="每轮词数">
              <button
                v-for="val in [10, 20, 30]"
                :key="val"
                type="button"
                role="radio"
                :aria-checked="Number(app.settings?.dailyGoal) === val"
                @click="setGoal(val)"
              >
                {{ val }}
              </button>
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-row-copy">
              <b>自动发音</b>
              <span>展示英文词条或揭示答案时自动朗读</span>
            </div>
            <span class="switch">
              <input
                type="checkbox"
                :checked="Boolean(app.settings?.autoSpeak)"
                aria-label="自动发音"
                @change="toggleSetting('autoSpeak', ($event.target as HTMLInputElement).checked)"
              />
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </span>
          </div>

          <div class="setting-row">
            <div class="setting-row-copy">
              <b>触感反馈</b>
              <span>在支持震动的移动设备上提供答题反馈</span>
            </div>
            <span class="switch">
              <input
                type="checkbox"
                :checked="Boolean(app.settings?.haptics)"
                aria-label="触感反馈"
                @change="toggleSetting('haptics', ($event.target as HTMLInputElement).checked)"
              />
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </span>
          </div>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">外观</h3>
        <div class="settings-card">
          <div class="setting-row setting-row--segmented">
            <div class="setting-row-copy">
              <b>主题</b>
              <span>支持浅色、深色或跟随系统外观</span>
            </div>
            <div class="segmented" role="radiogroup" aria-label="主题">
              <button
                v-for="item in [
                  { value: 'system', label: '跟随系统' },
                  { value: 'light', label: '浅色' },
                  { value: 'dark', label: '深色' }
                ]"
                :key="item.value"
                type="button"
                role="radio"
                :aria-checked="app.settings?.theme === item.value"
                @click="setTheme(item.value)"
              >
                {{ item.label }}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">AI 模型与接口</h3>
        <div class="settings-card">
          <div class="setting-row setting-row--status">
            <div class="setting-row-copy">
              <b>
                <span class="status-dot" :class="configured ? 'is-on' : 'is-mock'"></span>
                {{ configured ? `已配置 · ${app.settings?.model}` : '未配置接口' }}
              </b>
              <span>{{ httpChannelLabel }}</span>
            </div>
          </div>

          <details class="settings-disclosure" :open="!configured">
            <summary>
              <span class="settings-disclosure-label"><SvgIcon name="i-key" />接口与模型参数</span>
              <SvgIcon name="i-chevron-down" extra-class="settings-disclosure-chevron" />
            </summary>
            <div class="settings-disclosure-body">
              <div class="field-grid">
                <label class="field">
                  <input v-model="baseUrl" type="url" placeholder=" " autocomplete="off" spellcheck="false" />
                  <span>Base URL</span>
                </label>
                <label class="field">
                  <input
                    v-model="apiKey"
                    :type="showKey ? 'text' : 'password'"
                    placeholder=" "
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <span>API Key</span>
                  <button
                    class="icon-btn icon-btn--sm field-action"
                    type="button"
                    aria-label="显示或隐藏 API Key"
                    @click="showKey = !showKey"
                  >
                    <SvgIcon :name="showKey ? 'i-eye-off' : 'i-eye'" />
                  </button>
                </label>
              </div>
              <p class="field-note">
                兼容 OpenAPI Chat Completions，同时用于搜搜精讲、多轮追问与错词构词解析。密钥仅保存在本机。
              </p>

              <label class="field field--inline">
                <input v-model="model" type="text" placeholder=" " autocomplete="off" spellcheck="false" />
                <span>模型名称</span>
              </label>

              <div class="setting-row setting-row--segmented">
                <div class="setting-row-copy">
                  <b>思考强度</b>
                  <span>{{ reasoningHint }}</span>
                </div>
                <div class="segmented" role="radiogroup" aria-label="模型思考强度">
                  <button
                    v-for="opt in reasoningOptions"
                    :key="opt.value"
                    type="button"
                    role="radio"
                    :aria-checked="reasoningEffort === opt.value"
                    @click="setReasoningEffort(opt.value)"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>

              <div class="setting-row setting-row--slider">
                <div class="setting-row-copy">
                  <b>温度 <span class="range-value">{{ Number(temperature).toFixed(1) }}</span></b>
                  <span>越低输出越稳定，越高表达越发散</span>
                </div>
                <input
                  v-model.number="temperature"
                  type="range"
                  min="0"
                  max="1"
                  step="0.1"
                  aria-label="生成温度"
                />
              </div>

              <div class="setting-row">
                <div class="setting-row-copy">
                  <b>JSON 模式</b>
                  <span>生成构词解析时附带 response_format: json_object</span>
                </div>
                <span class="switch">
                  <input
                    type="checkbox"
                    :checked="jsonMode"
                    aria-label="JSON 模式"
                    @change="toggleSetting('jsonMode', ($event.target as HTMLInputElement).checked)"
                  />
                  <span class="switch-track"><span class="switch-thumb"></span></span>
                </span>
              </div>

              <details class="prompt-details">
                <summary>构词解析 JSON 模板（高级）</summary>
                <label class="field">
                  <textarea v-model="customPrompt" rows="9" placeholder=" " spellcheck="false"></textarea>
                  <span>模板内容</span>
                </label>
                <p class="field-note">
                  用于错词本与答题反馈的构词拆解；留空使用内置模板。占位符：<code>{word}</code>
                  <code>{phonetic}</code> <code>{pos}</code> <code>{meaning}</code>，且必须要求模型输出合法
                  <code>JSON</code>。
                </p>
              </details>

              <div class="form-actions">
                <button class="btn btn--outlined" type="button" :disabled="aiTesting" @click="testAI">
                  <SvgIcon :name="aiTesting ? 'i-refresh' : 'i-zap'" :extra-class="aiTesting ? 'spin' : ''" />
                  {{ aiTesting ? '测试中…' : '测试连接' }}
                </button>
                <button class="btn btn--filled" type="button" @click="saveAI">
                  <SvgIcon name="i-check" />保存配置
                </button>
              </div>
            </div>
          </details>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">搜搜提示词</h3>
        <div class="settings-card">
          <div class="setting-row">
            <div class="setting-row-copy">
              <b>按类别改写模板</b>
              <span>仅改写各科模板正文；输出规范、事实边界与学习诊断注入由系统统一管理</span>
            </div>
          </div>

          <div class="tpl-picker" role="tablist" aria-label="模板类别">
            <button
              v-for="k in kindList"
              :key="k.id"
              class="tpl-chip"
              :class="{ 'is-active': tplKind === k.id }"
              type="button"
              role="tab"
              :aria-selected="tplKind === k.id"
              @click="tplKind = k.id"
            >
              {{ k.label }}<i v-if="hasOverride(k.id)" class="tpl-dot" aria-hidden="true"></i>
            </button>
          </div>

          <div id="tpl-editor" class="tpl-editor">
            <div class="tpl-editor-head">
              <b>{{ currentDefinition.label }}</b>
              <span>{{ hasOverride(tplKind) ? '已自定义' : '使用内置模板' }}</span>
            </div>

            <div class="tpl-contract">
              <span class="tpl-contract-label">固定小节</span>
              <code v-for="line in currentDefinition.sections" :key="line">
                {{ line.replace(/^#+\s*/, '') }}
              </code>
            </div>

            <pre v-if="tplPreview" class="tpl-preview">{{ prompts.previewSystemPrompt(tplKind) }}</pre>
            <template v-else>
              <label class="field tpl-field">
                <textarea
                  v-model="tplText"
                  rows="9"
                  spellcheck="false"
                  placeholder="每行一条小节说明，例如：「### 义项」：按频率列 1–3 条…"
                ></textarea>
                <span>模板正文</span>
              </label>
              <p class="field-note">一行对应一个说明条目，顺序即输出顺序。留空并保存等于恢复内置模板。</p>
            </template>

            <div class="tpl-actions">
              <button class="btn btn--text" type="button" @click="tplPreview = !tplPreview">
                <SvgIcon :name="tplPreview ? 'i-pencil' : 'i-eye'" />
                {{ tplPreview ? '编辑' : '预览完整提示词' }}
              </button>
              <button
                class="btn btn--outlined"
                type="button"
                :disabled="!hasOverride(tplKind)"
                @click="resetTemplate"
              >
                恢复默认
              </button>
              <button class="btn btn--filled" type="button" @click="saveTemplate">
                <SvgIcon name="i-check" />保存模板
              </button>
            </div>
          </div>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">WebDAV 云同步</h3>
        <div class="settings-card">
          <div class="setting-row setting-row--status">
            <div class="setting-row-copy">
              <b>
                <span class="status-dot" :class="webdavConfigured ? 'is-on' : 'is-mock'"></span>
                {{ webdavConfigured ? `已配置 · ${webdavLastSyncLabel}` : '未配置 WebDAV' }}
              </b>
              <span>
                {{
                  app.webdavLastError
                    ? `上次自动同步异常：${app.webdavLastError}`
                    : webdavConfigured
                      ? canUseNativeWebDavHttp()
                        ? '支持坚果云 / Nextcloud / Alist · 原生通道不受 CORS 限制'
                        : '浏览器 fetch 通道（需服务器允许 CORS）'
                      : '多设备同步学习进度、错词本与构词解析；API Key 与密码不上传'
                }}
              </span>
            </div>
          </div>

          <div v-if="webdavConfigured" class="setting-row">
            <div class="setting-row-copy">
              <b>自动同步</b>
              <span>启动、答题（8 秒防抖）、完成本轮与切回前台时静默双向合并</span>
            </div>
            <span class="switch">
              <input
                type="checkbox"
                :checked="webdavAutoSync"
                aria-label="自动同步"
                @change="toggleWebDavAutoSync(($event.target as HTMLInputElement).checked)"
              />
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </span>
          </div>

          <div v-if="webdavConfigured" class="webdav-sync-bar">
            <button
              class="btn btn--filled"
              type="button"
              :disabled="Boolean(webdavBusy)"
              @click="runWebDavSync"
            >
              <SvgIcon
                name="i-refresh"
                :extra-class="webdavBusy === 'sync' ? 'spin' : ''"
              />
              {{ webdavBusy === 'sync' ? '正在同步…' : '立即同步（双向合并）' }}
            </button>
            <div class="webdav-sync-secondary">
              <button
                class="btn btn--outlined btn--sm"
                type="button"
                :disabled="Boolean(webdavBusy)"
                @click="runWebDavUpload"
              >
                <SvgIcon name="i-upload" />仅上传
              </button>
              <button
                class="btn btn--outlined btn--sm"
                type="button"
                :disabled="Boolean(webdavBusy)"
                @click="runWebDavDownload"
              >
                <SvgIcon name="i-download" />仅拉取
              </button>
            </div>
          </div>

          <details class="settings-disclosure" :open="!webdavConfigured">
            <summary>
              <span class="settings-disclosure-label"><SvgIcon name="i-database" />服务器配置</span>
              <SvgIcon name="i-chevron-down" extra-class="settings-disclosure-chevron" />
            </summary>
            <div class="settings-disclosure-body">
              <div class="field-grid">
                <label class="field">
                  <input
                    v-model="webdavUrl"
                    type="url"
                    placeholder=" "
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <span>WebDAV 地址</span>
                </label>
                <label class="field">
                  <input
                    v-model="webdavFile"
                    type="text"
                    placeholder=" "
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <span>同步路径</span>
                </label>
              </div>

              <div class="field-grid" style="margin-top:12px">
                <label class="field">
                  <input
                    v-model="webdavUser"
                    type="text"
                    placeholder=" "
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <span>用户名</span>
                </label>
                <label class="field">
                  <input
                    v-model="webdavPass"
                    :type="showWebdavPass ? 'text' : 'password'"
                    placeholder=" "
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <span>密码 / 应用密码</span>
                  <button
                    class="icon-btn icon-btn--sm field-action"
                    type="button"
                    aria-label="显示或隐藏 WebDAV 密码"
                    @click="showWebdavPass = !showWebdavPass"
                  >
                    <SvgIcon :name="showWebdavPass ? 'i-eye-off' : 'i-eye'" />
                  </button>
                </label>
              </div>

              <p class="field-note">
                地址如 <code>https://dav.jianguoyun.com/dav/ciyu/</code>，路径默认 <code>ciyu-sync.json</code>（也可填 <code>/Temp</code> 或 <code>/Temp/ciyu-sync.json</code>）。坚果云请在网页端「安全选项」生成应用密码。
              </p>

              <div class="form-actions">
                <button
                  class="btn btn--outlined"
                  type="button"
                  :disabled="webdavTesting"
                  @click="testWebDav"
                >
                  <SvgIcon
                    :name="webdavTesting ? 'i-refresh' : 'i-zap'"
                    :extra-class="webdavTesting ? 'spin' : ''"
                  />
                  {{ webdavTesting ? '测试中…' : '测试连接' }}
                </button>
                <button class="btn btn--filled" type="button" @click="saveWebDav">
                  <SvgIcon name="i-check" />保存配置
                </button>
              </div>
            </div>
          </details>
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">诊断与数据</h3>
        <div class="settings-card">
          <div class="data-actions">
            <RouterLink class="data-action" to="/diagnosis">
              <SvgIcon name="i-target" />学习诊断<span>五层分层 · 优先词</span>
            </RouterLink>
            <button class="data-action" type="button" @click="exportData">
              <SvgIcon name="i-download" />导出学习数据<span>JSON 备份</span>
            </button>
            <button class="data-action" type="button" @click="triggerImport">
              <SvgIcon name="i-upload" />导入学习数据<span>从备份恢复</span>
            </button>
            <button class="data-action" type="button" @click="resetProgress">
              <SvgIcon name="i-refresh" />重置学习进度<span>保留构词解析</span>
            </button>
            <button class="data-action data-action--danger" type="button" @click="clearWrong">
              <SvgIcon name="i-trash" />清空错词本<span>不可撤销</span>
            </button>
          </div>
          <input
            ref="importInputRef"
            type="file"
            accept="application/json,.json"
            hidden
            @change="onImportFileChange"
          />
        </div>
      </section>

      <section class="settings-group">
        <h3 class="settings-group-title">关于</h3>
        <div class="settings-card">
          <RouterLink class="data-action" to="/about">
            <SvgIcon name="i-info" />关于词屿<span>v{{ appVersion }} · 架构与开源许可</span>
          </RouterLink>
        </div>
      </section>
    </div>
  </div>
</template>
