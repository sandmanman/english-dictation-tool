<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { cancelSpeech, loadEnglishVoices, selectEnglishVoice, speak } from '../services/tts'
import { useAppStore } from '../stores/appStore'

type Phase = 'ready' | 'reading' | 'gap' | 'writing' | 'paused' | 'completed'

const emit = defineEmits<{
  complete: []
  exit: []
  progress: [index: number]
}>()

const store = useAppStore()
const session = computed(() => store.activeSession.value)
const activeIndex = ref(0)
const phase = ref<Phase>('ready')
const readingRound = ref(1)
const writeRemaining = ref(0)
const showAnswer = ref(false)
const voice = ref<SpeechSynthesisVoice | null>(null)
const voiceLoading = ref(true)
const errorMessage = ref('')

let runToken = 0
let waitTimer = 0
let waitResolve: ((completed: boolean) => void) | null = null

const currentItem = computed(() => (
  session.value ? session.value.items[activeIndex.value] ?? null : null
))
const settings = computed(() => session.value?.settings)
const isLast = computed(() => (
  session.value ? activeIndex.value >= session.value.items.length - 1 : true
))

const phaseLabel = computed(() => {
  switch (phase.value) {
    case 'reading': return `第 ${readingRound.value} 遍朗读`
    case 'gap': return '准备下一遍'
    case 'writing': return '书写时间'
    case 'paused': return '已暂停'
    case 'completed': return '已完成'
    default: return '准备开始'
  }
})

const startDisabled = computed(() => voiceLoading.value || !voice.value || !session.value)

function clearWait(): void {
  if (waitTimer) window.clearTimeout(waitTimer)
  waitTimer = 0
  const resolve = waitResolve
  waitResolve = null
  resolve?.(false)
}

function wait(milliseconds: number, token: number): Promise<boolean> {
  return new Promise((resolve) => {
    waitResolve = (completed) => resolve(completed)
    waitTimer = window.setTimeout(() => {
      waitTimer = 0
      waitResolve = null
      resolve(token === runToken)
    }, milliseconds)
  })
}

function interrupt(): void {
  runToken += 1
  clearWait()
  cancelSpeech()
}

function clampIndex(index: number): number {
  if (!session.value) return 0
  return Math.min(Math.max(0, index), Math.max(0, session.value.items.length - 1))
}

async function persistProgress(): Promise<void> {
  const current = store.activeSession.value
  if (!current || current.currentIndex === activeIndex.value) return
  await store.saveSession({ ...current, currentIndex: activeIndex.value })
  emit('progress', activeIndex.value)
}

async function completeSession(): Promise<void> {
  interrupt()
  phase.value = 'completed'
  const current = store.activeSession.value
  if (current) {
    await store.finishDictation({ ...current, currentIndex: activeIndex.value })
  }
  emit('complete')
}

async function advance(token: number): Promise<void> {
  if (token !== runToken || !session.value) return
  if (isLast.value) {
    await completeSession()
    return
  }
  activeIndex.value = clampIndex(activeIndex.value + 1)
  showAnswer.value = false
  await persistProgress()
  if (token !== runToken) return
  await beginCurrent()
}

async function writingStage(token: number): Promise<void> {
  if (!settings.value || token !== runToken) return
  phase.value = 'writing'
  writeRemaining.value = Math.max(0, Math.round(settings.value.writeSeconds))
  if (writeRemaining.value === 0) {
    await advance(token)
    return
  }

  while (writeRemaining.value > 0 && token === runToken) {
    const completed = await wait(1000, token)
    if (!completed || token !== runToken) return
    writeRemaining.value -= 1
  }

  if (token !== runToken) return
  await advance(token)
}

async function beginCurrent(): Promise<void> {
  if (!session.value || !currentItem.value || !voice.value || !settings.value) return
  interrupt()
  const token = runToken
  phase.value = 'reading'
  readingRound.value = 1
  errorMessage.value = ''

  await persistProgress()
  if (token !== runToken) return

  for (let round = 1; round <= settings.value.repeats; round += 1) {
    readingRound.value = round
    try {
      await speak(currentItem.value.text, {
        voiceURI: voice.value.voiceURI,
        rate: settings.value.rate,
      })
    } catch (error) {
      if (token !== runToken) return
      errorMessage.value = error instanceof Error ? error.message : '朗读失败'
      phase.value = 'paused'
      return
    }
    if (token !== runToken) return

    if (round < settings.value.repeats) {
      phase.value = 'gap'
      const completed = await wait(settings.value.repeatGapSeconds * 1000, token)
      if (!completed || token !== runToken) return
    }
  }

  await writingStage(token)
}

async function start(): Promise<void> {
  if (!voice.value) {
    errorMessage.value = '未找到可用的英文语音，请检查系统语音设置'
    return
  }
  await beginCurrent()
}

async function togglePause(): Promise<void> {
  if (phase.value === 'paused') {
    await beginCurrent()
    return
  }
  interrupt()
  phase.value = 'paused'
}

async function reread(): Promise<void> {
  await beginCurrent()
}

async function previous(): Promise<void> {
  if (activeIndex.value === 0) return
  interrupt()
  activeIndex.value = clampIndex(activeIndex.value - 1)
  showAnswer.value = false
  await persistProgress()
  await beginCurrent()
}

async function next(): Promise<void> {
  if (isLast.value) {
    await completeSession()
    return
  }
  interrupt()
  activeIndex.value = clampIndex(activeIndex.value + 1)
  showAnswer.value = false
  await persistProgress()
  await beginCurrent()
}

async function exit(): Promise<void> {
  if (!window.confirm('退出本次默写？当前进度会保存，可稍后继续。')) return
  interrupt()
  await persistProgress()
  store.navigate('sessions')
  emit('exit')
}

function goTo(index: number): void {
  void (async () => {
    interrupt()
    activeIndex.value = clampIndex(index)
    showAnswer.value = false
    await persistProgress()
    if (phase.value !== 'ready') await beginCurrent()
  })()
}

onMounted(async () => {
  if (!session.value) {
    voiceLoading.value = false
    return
  }
  activeIndex.value = clampIndex(session.value.currentIndex)
  try {
    const voices = await loadEnglishVoices()
    voice.value = selectEnglishVoice(
      voices,
      session.value.settings.voiceURI,
      session.value.settings.accent,
    )
    if (!voice.value) {
      errorMessage.value = '当前浏览器没有可用的英文语音，请先在系统设置中安装英文语音。'
    }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '英文语音加载失败'
  } finally {
    voiceLoading.value = false
  }
})

onBeforeUnmount(interrupt)
</script>

<template>
  <section v-if="session && currentItem && settings" class="focus-page dictation-page">
    <header class="focus-header">
      <div class="focus-heading">
        <span class="eyebrow">DICTATION IN PROGRESS</span>
        <h1>{{ session.materialTitle }}</h1>
      </div>
      <div class="dictation-meta">
        <span>{{ settings.rate.toFixed(2) }}× 语速</span>
        <span>{{ settings.repeats }} 遍</span>
        <span>{{ settings.writeSeconds }} 秒书写</span>
        <button class="btn btn-ghost btn-small" type="button" @click="exit">退出默写</button>
      </div>
    </header>

    <div class="runner-progress">
      <span
        v-for="(_, index) in session.items"
        :key="index"
        class="progress-dot"
        :class="{ active: index === activeIndex, done: index < activeIndex }"
      />
    </div>

    <div class="dictation-stage">
      <div class="dictation-card card">
        <span class="question-index">
          第 <strong>{{ activeIndex + 1 }}</strong> / {{ session.items.length }} 题
        </span>

        <div class="runner-status" :class="phase">
          <span class="pulse-dot" />
          {{ phaseLabel }}
        </div>

        <div v-if="phase === 'writing'" class="writing-clock">
          <strong>{{ writeRemaining }}</strong>
          <span>秒</span>
        </div>
        <div v-else class="reading-visual" :class="{ active: phase === 'reading' || phase === 'gap' }">
          <span v-for="bar in 5" :key="bar" :style="{ animationDelay: `${bar * 0.1}s` }" />
        </div>

        <p v-if="errorMessage" class="runner-error">{{ errorMessage }}</p>

        <div class="answer-area" :class="{ revealed: showAnswer }">
          <span class="answer-label">标准答案</span>
          <strong v-if="showAnswer">{{ currentItem.text }}</strong>
          <strong v-else class="answer-hidden">••••••••</strong>
        </div>

        <button
          v-if="phase === 'ready'"
          class="btn btn-primary btn-large"
          type="button"
          :disabled="startDisabled"
          @click="start"
        >
          {{ voiceLoading ? '正在准备英文语音…' : '开始朗读' }}
        </button>

        <div v-else class="runner-controls">
          <button class="btn btn-secondary" type="button" @click="previous" :disabled="activeIndex === 0">
            上一题
          </button>
          <button class="btn btn-primary" type="button" @click="togglePause">
            {{ phase === 'paused' ? '继续（重读本题）' : '暂停' }}
          </button>
          <button class="btn btn-secondary" type="button" @click="reread">
            重读本题
          </button>
          <button class="btn btn-secondary" type="button" @click="next">
            {{ isLast ? '完成默写' : '下一题' }}
          </button>
        </div>

        <button class="answer-toggle" type="button" @click="showAnswer = !showAnswer">
          {{ showAnswer ? '隐藏答案' : '查看答案' }}
        </button>
      </div>

      <aside class="dictation-side">
        <section class="card runner-info">
          <h2>本次设置</h2>
          <dl>
            <div><dt>语音</dt><dd>{{ voice ? voice.name : '未找到英文语音' }}</dd></div>
            <div><dt>口音</dt><dd>{{ settings.accent }}</dd></div>
            <div><dt>语速</dt><dd>{{ settings.rate.toFixed(2) }}×</dd></div>
            <div><dt>朗读</dt><dd>每词 {{ settings.repeats }} 遍，间隔 {{ settings.repeatGapSeconds }} 秒</dd></div>
            <div><dt>书写</dt><dd>{{ settings.writeSeconds }} 秒后自动下一题</dd></div>
          </dl>
        </section>

        <section v-if="session.items.length > 1" class="card jump-card">
          <h2>快速跳题</h2>
          <div class="jump-grid">
            <button
              v-for="(_, index) in session.items"
              :key="index"
              class="jump-button"
              :class="{ active: index === activeIndex }"
              type="button"
              @click="goTo(index)"
            >
              {{ index + 1 }}
            </button>
          </div>
          <p>跳题后，新题目会从第一遍重新朗读。</p>
        </section>

        <p class="shortcut-note">
          答案默认隐藏。建议在纸上书写，全部完成后进入逐题批改。
        </p>
      </aside>
    </div>
  </section>

  <section v-else class="page">
    <div class="card empty-state">
      <h2>没有正在进行的默写</h2>
      <p>请从资料库选择一份资料开始默写。</p>
      <button class="btn btn-primary" type="button" @click="store.navigate('library')">
        打开资料库
      </button>
    </div>
  </section>
</template>
