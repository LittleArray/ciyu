<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { db, diagnosis } from '@/services';
import { useAppStore } from '@/stores/app';
import SvgIcon from '@/components/common/SvgIcon.vue';

const app = useAppStore();

const report = ref<any>(null);
const busy = ref(false);
const errorMsg = ref('');
const hasCore = computed(() => diagnosis.hasCore());

const LAYER_ROWS = [
  { id: 'A', tone: 'danger', why: '系统判为已掌握，但至少错过 3 次' },
  { id: 'B', tone: 'warn', why: '错 2 次以上，或错 1 次但已作答 3 次以上' },
  { id: 'C', tone: 'muted', why: '只答对过一次，尚未经过检验' },
  { id: 'D', tone: 'warn', why: '逾期超过自身复习间隔的两倍' },
  { id: 'E', tone: 'ok', why: '间隔 7 天以上且没有错记录' },
  { id: 'F', tone: 'muted', why: '其余词' }
];

async function runDiagnosis() {
  if (busy.value || !hasCore.value) return;
  busy.value = true;
  errorMsg.value = '';
  try {
    const words = db.words.map((w: any) => ({
      id: w.id,
      word: w.word,
      pos: w.pos,
      pos_label: w.pos_label,
      meaning: w.meaning,
      rank: w.rank
    }));
    const progress = db.query('SELECT * FROM progress');
    const wrong = db.query('SELECT * FROM wrong_words');
    report.value = await diagnosis.run({
      words,
      progress,
      wrong,
      goal: Number(app.settings?.dailyGoal) || 20,
      now: Date.now()
    });
  } catch (err: any) {
    errorMsg.value = err?.message || '未知错误';
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  if (hasCore.value) void runDiagnosis();
});
</script>

<template>
  <div class="page-enter">
    <div class="page-head">
      <div class="page-head-copy">
        <h1>学习诊断</h1>
        <p v-if="hasCore" class="page-sub">
          {{ report ? '按当前学习记录生成，可随时重新计算' : '先把学习记录分好层，再决定今天复习哪些' }}
        </p>
      </div>
    </div>

    <div v-if="!hasCore" class="empty-state">
      <div class="empty-icon"><SvgIcon name="i-alert" /></div>
      <h3>Go core 不可用</h3>
      <p>诊断的计算全部在 Go core 里完成，当前没有加载成功，无法运行。</p>
    </div>

    <template v-else>
      <div id="diag-body">
        <div v-if="busy" class="diag-loading">
          <SvgIcon name="i-refresh" extra-class="spin" />正在计算分层与优先级…
        </div>

        <div v-else-if="errorMsg" class="empty-state">
          <div class="empty-icon"><SvgIcon name="i-alert" /></div>
          <h3>诊断失败</h3>
          <p>{{ errorMsg }}</p>
        </div>

        <template v-else-if="report">
          <div v-if="!report.counts?.learned" class="empty-state">
            <div class="empty-icon"><SvgIcon name="i-target" /></div>
            <h3>还没有学习记录</h3>
            <p>先学几个词，这里会按分层、优先词与记混的词给出诊断。</p>
            <RouterLink class="btn btn--filled" to="/words"><SvgIcon name="i-book" />去背单词</RouterLink>
          </div>

          <template v-else>
            <section class="diag-summary">
              <div class="diag-hero">
                <div class="diag-hero-main">
                  <span class="diag-hero-label">今天建议</span>
                  <b>复习 {{ report.plan?.dailyReview || 0 }} · 新词 {{ report.plan?.dailyNew || 0 }}</b>
                </div>
                <div class="diag-hero-side">
                  <span v-if="report.counts?.dueNow > 0">{{ report.counts.dueNow.toLocaleString() }} 词已到期</span>
                  <span v-else>暂无到期复习</span>
                  <span v-if="report.plan?.backlogged" class="diag-flag">积压较多</span>
                </div>
              </div>
              <div class="diag-facts">
                <span><b>{{ (report.counts?.learned || 0).toLocaleString() }}</b> 已学</span>
                <span><b>{{ Math.round((report.metrics?.acc || 0) * 100) }}%</b> 正确率</span>
                <span><b>{{ Number(report.metrics?.avgSeen || 0).toFixed(1) }}</b> 次/词</span>
                <span><b>{{ (report.counts?.mastered || 0).toLocaleString() }}</b> 已掌握</span>
              </div>
            </section>

            <section class="diag-section">
              <h3 class="diag-section-title">分层</h3>
              <p class="diag-section-note">
                五层互斥，按「假掌握 → 反复错 → 单次脆记 → 逾期待救 → 已稳固」判定，命中即停。
              </p>
              <div class="diag-layers">
                <div
                  v-for="layer in LAYER_ROWS"
                  :key="layer.id"
                  class="diag-layer"
                  :class="`diag-layer--${layer.tone}`"
                >
                  <div class="diag-layer-head">
                    <b>{{ report.layers?.[layer.id]?.label || layer.id }}</b>
                    <span class="diag-layer-count">
                      {{ Number(report.layers?.[layer.id]?.count || 0).toLocaleString() }}
                    </span>
                  </div>
                  <p class="diag-layer-why">{{ layer.why }}</p>
                  <p v-if="report.layers?.[layer.id]?.sample?.length" class="diag-layer-sample">
                    <span v-for="w in report.layers[layer.id].sample" :key="w" lang="en">{{ w }}</span>
                  </p>
                </div>
              </div>
            </section>

            <section v-if="report.priority?.length" class="diag-section">
              <h3 class="diag-section-title">先复习这些</h3>
              <p class="diag-section-note">
                按错误次数、逾期程度、最近是否答错与词频综合排序，已稳固的词不进入此列。
              </p>
              <ol class="diag-priority">
                <li v-for="(item, idx) in report.priority" :key="idx" class="diag-priority-row">
                  <div class="diag-priority-main">
                    <b lang="en">{{ item.word }}</b>
                    <span class="diag-priority-pos">{{ item.pos }}</span>
                    <span class="diag-priority-meaning">{{ item.meaning }}</span>
                  </div>
                  <div class="diag-priority-meta">
                    <span
                      class="diag-badge"
                      :class="item.layer === 'A' ? 'diag-badge--danger' : 'diag-badge--warn'"
                    >
                      {{ item.layerLabel }}
                    </span>
                    <span>错 {{ item.wrong }} 次</span>
                    <span v-if="item.overdueRatio > 0">逾期 {{ item.overdueRatio.toFixed(1) }} 倍间隔</span>
                  </div>
                </li>
              </ol>
            </section>

            <section v-if="report.confusions?.length" class="diag-section">
              <h3 class="diag-section-title">记混的词</h3>
              <p class="diag-section-note">
                从答错时选择的释义反推：你把这些词认成了另一个词。只收有明确对应词条的记录{{
                  report.unresolved ? `，另有 ${report.unresolved} 次误选找不到对应词，视为随机点选` : ''
                }}。
              </p>
              <div class="diag-confusions">
                <div
                  v-for="(item, idx) in report.confusions.slice(0, 12)"
                  :key="idx"
                  class="diag-confusion"
                >
                  <div class="diag-confusion-head">
                    <b lang="en">{{ item.word }}</b>
                    <span>{{ item.meaning }}</span>
                  </div>
                  <p v-if="item.candidates?.[0]" class="diag-confusion-body">
                    误选「{{ item.selectedText }}」→ 对应
                    <b lang="en">{{ item.candidates[0].word }}</b>：{{ item.candidates[0].meaning }}
                  </p>
                </div>
              </div>
            </section>

            <p class="diag-foot">分层与排序由 Go core 计算，可用同一份导出数据复算。规则见 docs/DIAGNOSIS.md。</p>
          </template>
        </template>
      </div>

      <div class="diag-actions">
        <button class="btn btn--filled" type="button" :disabled="busy" @click="runDiagnosis">
          <SvgIcon name="i-refresh" />{{ report ? '重新诊断' : '开始诊断' }}
        </button>
      </div>
    </template>
  </div>
</template>
