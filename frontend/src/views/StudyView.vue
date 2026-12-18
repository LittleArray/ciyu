<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import { db } from '@/services';
import { useAppStore } from '@/stores/app';
import { useStudyStore } from '@/stores/study';
import { useSearchStore } from '@/stores/search';
import { posChipClass, wordClass } from '@/utils/format';
import SvgIcon from '@/components/common/SvgIcon.vue';
import AnalysisBlock from '@/components/common/AnalysisBlock.vue';
import DayProgressCard from '@/components/study/DayProgressCard.vue';
import HomeHub from '@/components/study/HomeHub.vue';
import RoundDots from '@/components/study/RoundDots.vue';
import RoundSummary from '@/components/study/RoundSummary.vue';

const router = useRouter();
const app = useAppStore();
const study = useStudyStore();
const search = useSearchStore();

const confettiRef = ref<HTMLElement | null>(null);
const revealRef = ref<HTMLElement | null>(null);
const shaking = ref(false);
const letters = ['A', 'B', 'C', 'D'];

const word = computed(() => study.currentWord);
const reverse = computed(() =>
  study.stage === 'choice' || study.stage === 'reveal'
    ? Boolean(study.choiceReverse)
    : study.direction === 'zh2en'
);
const total = computed(() => study.session?.ids?.length || 0);
const done = computed(() => Math.min(total.value, Number(study.session?.index) || 0));
const shownIndex = computed(() => Math.min(Number(study.session?.index) || 0, Math.max(0, total.value - 1)));
const shownDone = computed(() => (study.locked ? Math.min(total.value, shownIndex.value + 1) : done.value));
const isLast = computed(() => (study.session ? study.session.index >= study.session.ids.length - 1 : false));

const pickedWrong = computed(() => {
  const picked = study.options[study.selectedIndex];
  if (!picked || picked.correct) return null;
  return picked;
});

const cachedAnalysis = computed(() => {
  void app.analysisVersion;
  if (!word.value) return null;
  return db.getAnalysis(word.value.id);
});

function spawnConfetti() {
  const layer = confettiRef.value;
  if (!layer) return;
  const colors = ['#2e6a4f', '#96d5b2', '#3b6470', '#bfe9f7', '#e9c46a', '#ba1a1a'];
  const pieces = 24;
  for (let i = 0; i < pieces; i += 1) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    const angle = (Math.PI * 2 * i) / pieces + Math.random() * 0.3;
    const distance = 80 + Math.random() * 150;
    piece.style.setProperty('--x', `${Math.cos(angle) * distance}px`);
    piece.style.setProperty('--y', `${Math.sin(angle) * distance - 40}px`);
    piece.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
    piece.style.setProperty('--c', colors[i % colors.length]);
    piece.style.setProperty('--d', `${Math.random() * 80}ms`);
    layer.appendChild(piece);
    setTimeout(() => piece.remove(), 1400);
  }
}

watch(
  () => study.celebrateSeq,
  () => {
    spawnConfetti();
  }
);

watch(
  () => study.shakeSeq,
  () => {
    shaking.value = true;
    setTimeout(() => {
      shaking.value = false;
    }, 440);
  }
);

watch(
  () => [word.value?.id, study.locked],
  async ([id]) => {
    if (!id || !word.value) return;
    if (app.settings?.autoSpeak && study.spokenFor !== id && (study.direction === 'en2zh' || study.locked)) {
      study.spokenFor = id as string;
      const text = word.value.word;
      setTimeout(() => app.speak(text), 340);
    }
    if (study.locked) {
      await nextTick();
      const el = revealRef.value;
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom > window.innerHeight - 84) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }
  },
  { immediate: true }
);

function askWord(w: string) {
  search.prepareAskWord(w);
  router.push('/search');
}

function onKeydown(event: KeyboardEvent) {
  const tag = (event.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (!word.value || study.isDone) return;

  if (study.stage === 'gate') {
    if (event.key === '1' || event.key === 'ArrowRight') study.know();
    else if (event.key === '2' || event.key === 'ArrowLeft') void study.unknown();
  } else if (study.stage === 'choice' && !study.locked) {
    const idx = ['1', '2', '3', '4'].indexOf(event.key);
    if (idx >= 0) void study.choose(idx);
  } else if (study.locked && event.key === 'Enter') {
    void study.next();
  }

  if (event.key === ' ' && (study.direction === 'en2zh' || study.locked)) {
    event.preventDefault();
    app.speak(word.value.word);
  }
}

watch(
  () => app.analysisVersion,
  () => {
    if (study.stage === 'gate' && !study.locked) {
      study.syncFromDb();
    }
  }
);

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  await study.ensureSession();
  void app.ensureWeek(false);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="page-enter">
    <div v-if="!study.session || study.building" class="boot-screen">
      <div class="boot-mark">屿</div>
      <h2>正在准备本轮</h2>
      <p>Go core 正在挑选单词</p>
      <div class="boot-bar"><span></span></div>
    </div>

    <template v-else-if="study.isDone">
      <div v-if="!app.summary" class="boot-screen">
        <div class="boot-mark">屿</div>
        <h2>正在汇总本轮</h2>
        <div class="boot-bar"><span></span></div>
      </div>
      <RoundSummary v-else @replay="study.replay()" />
    </template>

    <div v-else-if="!word" class="empty-state">
      <div class="empty-icon"><SvgIcon name="i-database" /></div>
      <h3>词库为空</h3>
      <p>请重新构建数据库后再试。</p>
    </div>

    <template v-else>
      <div class="page-head page-head--session">
        <div class="page-head-copy">
          <div class="eyebrow"><SvgIcon name="i-target" />标准自测</div>
          <h1>今天的单词</h1>
          <p class="page-sub">
            {{
              study.locked
                ? '答案已给出，确认后进入下一个'
                : reverse
                  ? '先回忆英文拼写，再选择正确答案'
                  : '先自评是否认识，再选择正确释义'
            }}
          </p>
        </div>
        <div class="session-counter" :aria-label="`本轮第 ${shownIndex + 1} 词，共 ${total} 词`">
          <b>{{ shownIndex + 1 }}</b><span>/ {{ total }}</span>
        </div>
      </div>

      <div id="day-progress-slot">
        <DayProgressCard v-if="study.isRoundStart" />
      </div>

      <article
        id="study-card"
        :key="word.id"
        class="study-card card-enter"
        :class="{ 'is-shaking': shaking }"
      >
        <div ref="confettiRef" class="confetti-layer" aria-hidden="true"></div>
        <div class="card-top">
          <span class="chip" :class="posChipClass(word.pos)">{{ word.pos_label }}</span>
          <span v-if="reverse" class="chip chip--outline">中 → 英</span>
          <span v-if="word.sources" class="card-meta-tag">{{ word.sources }} 本词书</span>
        </div>

        <div v-if="study.direction === 'en2zh'" class="word-head">
          <h2 class="word" :class="wordClass(word.word)" lang="en">{{ word.word }}</h2>
          <div class="phonetic-row">
            <div class="phonetic-pair">
              <span v-if="word.phonetic_us" class="phonetic" lang="en">{{ word.phonetic_us }}</span>
              <span
                v-if="word.phonetic_uk && word.phonetic_uk !== word.phonetic_us"
                class="phonetic"
                lang="en"
              >
                {{ word.phonetic_uk }}
              </span>
            </div>
            <button
              class="icon-btn icon-btn--tonal"
              type="button"
              :aria-label="`朗读 ${word.word}`"
              @click="app.speak(word.word)"
            >
              <SvgIcon name="i-volume" />
            </button>
          </div>
        </div>
        <div v-else class="word-head word-head--meaning">
          <h2 class="word word--meaning">{{ word.meaning }}</h2>
        </div>

        <div v-if="study.stage !== 'reveal'" class="stage-divider"></div>

        <!-- Gate stage -->
        <div v-if="study.stage === 'gate'" class="gate">
          <div class="gate-actions">
            <button class="btn btn--filled" type="button" @click="study.know()">
              <SvgIcon name="i-check" />{{ reverse ? '知道' : '认识' }}
            </button>
            <button class="btn btn--tonal" type="button" @click="study.unknown()">
              <SvgIcon name="i-x" />{{ reverse ? '不知道' : '不认识' }}
            </button>
          </div>
        </div>

        <!-- Choice stage -->
        <template v-else-if="study.stage === 'choice'">
          <h3 class="stage-title">{{ reverse ? '哪个是它的英文？' : '它是什么意思？' }}</h3>
          <div class="options">
            <button
              v-for="(option, index) in study.options"
              :key="index"
              class="option"
              :class="{
                'option--word': reverse,
                'is-correct': study.locked && option.correct,
                'is-wrong': study.locked && !option.correct && index === study.selectedIndex,
                'is-dimmed': study.locked && !option.correct && index !== study.selectedIndex
              }"
              :style="{ '--i': index }"
              type="button"
              :disabled="study.locked"
              :aria-label="reverse ? `${option.word || option.text}，${option.meaning || ''}` : option.text"
              @click="study.choose(index)"
            >
              <span class="option-key" aria-hidden="true">{{ letters[index] || index + 1 }}</span>
              <span v-if="study.locked" class="option-copy">
                <b class="option-source" lang="en">{{ option.word || '' }}</b>
                <span class="option-meaning">{{ option.meaning || option.text || '' }}</span>
              </span>
              <span v-else class="option-text" :lang="reverse ? 'en' : undefined">{{ option.text }}</span>

              <span v-if="study.locked && option.correct" class="option-mark">
                <SvgIcon name="i-check" />
              </span>
              <span
                v-else-if="study.locked && !option.correct && index === study.selectedIndex"
                class="option-mark"
              >
                <SvgIcon name="i-x" />
              </span>
            </button>
          </div>
        </template>

        <!-- Reveal section (both after choice locked and unknown) -->
        <div v-if="study.locked" ref="revealRef" class="reveal">
          <div class="result-band" :class="study.outcome === 'correct' ? 'is-correct' : 'is-wrong'">
            <SvgIcon :name="study.outcome === 'correct' ? 'i-check-circle' : 'i-alert'" />
            <span>
              {{ study.outcome === 'correct' ? '回答正确 · 复习间隔已延后' : '回答错误 · 该词已加入错词本' }}
            </span>
          </div>

          <template v-if="reverse">
            <p class="meaning meaning--en" lang="en">{{ word.word }}</p>
            <div class="phonetic-row">
              <div class="phonetic-pair">
                <span v-if="word.phonetic_us" class="phonetic" lang="en">{{ word.phonetic_us }}</span>
                <span
                  v-if="word.phonetic_uk && word.phonetic_uk !== word.phonetic_us"
                  class="phonetic"
                  lang="en"
                >
                  {{ word.phonetic_uk }}
                </span>
              </div>
            </div>
            <p class="meaning-zh">{{ word.meaning }}</p>
          </template>

          <div class="meaning-meta">
            <span>{{ word.pos_label }}</span>
            <template v-if="!reverse">
              <span class="dot-sep"></span>
              <span>{{ word.phonetic_us || word.phonetic_uk || '' }}</span>
            </template>
            <span class="dot-sep"></span>
            <span>{{ word.sources }} 本词书收录</span>
            <button class="reveal-ask-chip" type="button" @click="askWord(word.word)">
              <SvgIcon name="i-sparkles" />搜搜精讲
            </button>
          </div>

          <details v-if="word.translation && word.translation !== word.meaning" class="full-meaning">
            <summary>查看完整释义</summary>
            <p>{{ word.translation }}</p>
          </details>

          <div v-if="study.outcome !== 'correct' && pickedWrong" class="wrong-pick">
            <span class="wrong-pick-label"><SvgIcon name="i-x" />你选错的是</span>
            <div class="wrong-pick-line">
              <b v-if="pickedWrong.word" lang="en">{{ pickedWrong.word }}</b>
              <span>{{ pickedWrong.meaning || pickedWrong.text }}</span>
            </div>
          </div>

          <section v-if="study.outcome !== 'correct'" class="reveal-analysis" aria-label="构词解析">
            <div class="reveal-analysis-head">
              <span class="analysis-title"><SvgIcon name="i-layers" />构词解析</span>
              <span class="reveal-analysis-sub">词根 · 前缀 · 后缀 · 例句</span>
            </div>
            <AnalysisBlock
              :word-id="word.id"
              :word="word.word"
              :analysis="cachedAnalysis?.analysis || null"
              :analysis-source="cachedAnalysis?.source || null"
            >
              <template #regenerate="{ canRegenerate, regenerate }">
                <button
                  v-if="canRegenerate"
                  class="btn btn--text btn--icon"
                  type="button"
                  @click="regenerate()"
                >
                  <SvgIcon name="i-refresh" />重新生成
                </button>
              </template>
            </AnalysisBlock>
          </section>

          <div class="reveal-actions">
            <button
              class="icon-btn icon-btn--tonal"
              type="button"
              :aria-label="`朗读 ${word.word}`"
              @click="app.speak(word.word)"
            >
              <SvgIcon name="i-volume" />
            </button>
            <button class="btn btn--filled btn--next" type="button" @click="study.next()">
              {{ isLast ? '完成本轮' : '下一个' }}
              <SvgIcon :name="isLast ? 'i-check' : 'i-arrow-right'" />
            </button>
          </div>
        </div>
      </article>

      <HomeHub v-if="study.isRoundStart" :total="total" @replay="study.replay()" />
      <RoundDots v-else :session="study.session" :done-count="shownDone" :current-index="shownIndex" />
    </template>
  </div>
</template>
