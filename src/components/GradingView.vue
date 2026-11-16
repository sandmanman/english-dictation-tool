<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { scoreSession, setItemStatus } from '../domain/sessions'
import { useAppStore } from '../stores/appStore'
import type { DictationSession, GradeStatus } from '../types'
import { formatAccuracy, formatDateTime } from '../utils/format'

const store = useAppStore()
const working = ref<DictationSession | null>(null)
const activeIndex = ref(0)
const finishing = ref(false)

watch(
  () => store.activeSession.value,
  (session) => {
    working.value = session ? JSON.parse(JSON.stringify(session)) as DictationSession : null
    if (working.value && activeIndex.value >= working.value.items.length) {
      activeIndex.value = Math.max(0, working.value.items.length - 1)
    }
  },
  { immediate: true },
)

const score = computed(() => (working.value ? scoreSession(working.value) : null))
const accuracyText = computed(() => (
  score.value ? formatAccuracy(score.value.accuracy) : '尚未批改'
))
const unmarkedCount = computed(() => score.value?.unmarked ?? 0)

function plain(session: DictationSession): DictationSession {
  return JSON.parse(JSON.stringify(session)) as DictationSession
}

async function mark(itemId: string, status: GradeStatus): Promise<void> {
  if (!working.value) return
  working.value = setItemStatus(working.value, itemId, status)
  await store.saveSession(plain(working.value))
}

async function markRestCorrect(): Promise<void> {
  if (!working.value) return
  let next = working.value
  for (const item of next.items) {
    if (item.status === 'unmarked') next = setItemStatus(next, item.itemId, 'correct')
  }
  working.value = next
  await store.saveSession(plain(next))
}

async function finish(): Promise<void> {
  if (!working.value) return
  if (unmarkedCount.value > 0) {
    const confirmed = window.confirm(
      `还有 ${unmarkedCount.value} 题未批改，未批改题目不计入正确率。\n仍要完成批改吗？`,
    )
    if (!confirmed) return
  }
  finishing.value = true
  await store.finishGrading(plain(working.value))
  finishing.value = false
  store.navigate('sessions')
}

async function saveAndLeave(): Promise<void> {
  if (working.value) await store.saveSession(plain(working.value))
  store.navigate('sessions')
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function handleKeydown(event: KeyboardEvent): void {
  if (isTypingTarget(event.target) || !working.value) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeIndex.value = Math.min(working.value.items.length - 1, activeIndex.value + 1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = Math.max(0, activeIndex.value - 1)
    return
  }
  const statusByKey: Record<string, GradeStatus> = {
    '1': 'correct',
    '2': 'wrong',
    '3': 'unmarked',
  }
  const status = statusByKey[event.key]
  const item = working.value.items[activeIndex.value]
  if (status && item) {
    event.preventDefault()
    void mark(item.itemId, status)
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown))
</script>

<template>
  <section v-if="working && score" class="focus-page grading-page">
    <header class="focus-header">
      <div class="focus-heading">
        <span class="eyebrow">GRADING</span>
        <h1>{{ working.materialTitle }}</h1>
        <p>
          {{ formatDateTime(working.startedAt) }} · 共 {{ score.total }} 题
          <span v-if="working.state === 'completed'"> · 已完成</span>
        </p>
      </div>
      <button class="btn btn-ghost" type="button" @click="saveAndLeave">返回记录</button>
    </header>

    <div class="grading-layout">
      <div class="grade-sheet card">
        <div class="grade-sheet-head">
          <h2>逐题批改</h2>
          <button
            class="btn btn-ghost btn-small"
            type="button"
            :disabled="score.unmarked === 0"
            @click="markRestCorrect"
          >
            其余全部标为正确
          </button>
        </div>

        <div class="grade-list">
          <div
            v-for="(item, index) in working.items"
            :key="item.itemId"
            class="grade-row"
            :class="[item.status, { focused: activeIndex === index }]"
            tabindex="0"
            @click="activeIndex = index"
            @focus="activeIndex = index"
          >
            <span class="grade-number">{{ String(index + 1).padStart(2, '0') }}</span>
            <div class="grade-answer">
              <strong>{{ item.text }}</strong>
              <span class="grade-status-label">
                {{ item.status === 'correct' ? '答对' : item.status === 'wrong' ? '答错' : '未批改' }}
              </span>
            </div>
            <div class="grade-buttons" role="group" :aria-label="`第 ${index + 1} 题批改`">
              <button
                class="grade-btn correct"
                :class="{ active: item.status === 'correct' }"
                type="button"
                :aria-pressed="item.status === 'correct'"
                @click.stop="mark(item.itemId, 'correct')"
              >
                1 对
              </button>
              <button
                class="grade-btn wrong"
                :class="{ active: item.status === 'wrong' }"
                type="button"
                :aria-pressed="item.status === 'wrong'"
                @click.stop="mark(item.itemId, 'wrong')"
              >
                2 错
              </button>
              <button
                class="grade-btn unmarked"
                :class="{ active: item.status === 'unmarked' }"
                type="button"
                :aria-pressed="item.status === 'unmarked'"
                @click.stop="mark(item.itemId, 'unmarked')"
              >
                3 未批
              </button>
            </div>
          </div>
        </div>

        <p class="keyboard-hint">
          键盘：<kbd>1</kbd> 正确 · <kbd>2</kbd> 错误 · <kbd>3</kbd> 未批改 ·
          <kbd>↑</kbd><kbd>↓</kbd> 切换题目
        </p>
      </div>

      <aside class="grade-side">
        <section class="card score-card">
          <span class="eyebrow">ACCURACY</span>
          <strong class="score-big">{{ accuracyText }}</strong>
          <p>正确率按已批改题目计算，未批改题目不计入分母。</p>
          <dl class="score-grid">
            <div><dt>正确</dt><dd class="correct">{{ score.correct }}</dd></div>
            <div><dt>错误</dt><dd class="wrong">{{ score.wrong }}</dd></div>
            <div><dt>未批改</dt><dd>{{ score.unmarked }}</dd></div>
            <div><dt>总计</dt><dd>{{ score.total }}</dd></div>
          </dl>
        </section>

        <section class="card finish-card">
          <h2>完成批改</h2>
          <p>每次标记都会立即保存。完成后可在默写记录中查看成绩。</p>
          <button class="btn btn-primary btn-block" type="button" :disabled="finishing" @click="finish">
            {{ finishing ? '保存中…' : '完成批改' }}
          </button>
        </section>
      </aside>
    </div>
  </section>

  <section v-else class="page">
    <div class="card empty-state">
      <h2>没有可批改的默写记录</h2>
      <p>请先完成一次默写。</p>
      <button class="btn btn-primary" type="button" @click="store.navigate('new')">新建默写</button>
    </div>
  </section>
</template>
