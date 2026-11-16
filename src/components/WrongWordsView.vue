<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAppStore } from '../stores/appStore'
import { formatDateTime } from '../utils/format'

const store = useAppStore()
const selected = ref<Set<string>>(new Set())
const starting = ref(false)

watch(
  () => store.wrongWords.value.map((word) => word.key),
  (keys) => {
    selected.value = new Set(keys)
  },
  { immediate: true },
)

const allSelected = computed(() => (
  store.wrongWords.value.length > 0
  && selected.value.size === store.wrongWords.value.length
))

const selectedWords = computed(() => (
  store.wrongWords.value.filter((word) => selected.value.has(word.key))
))

function toggle(key: string): void {
  const next = new Set(selected.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selected.value = next
}

function toggleAll(): void {
  selected.value = allSelected.value
    ? new Set()
    : new Set(store.wrongWords.value.map((word) => word.key))
}

async function practice(): Promise<void> {
  starting.value = true
  await store.createWrongWordSession(selectedWords.value)
  starting.value = false
}
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div>
        <span class="eyebrow">MISTAKE NOTEBOOK</span>
        <h1>错词本</h1>
        <p>按错误次数汇总所有默写记录。选中的错词可组成一份新资料重新默写。</p>
      </div>
      <button
        class="btn btn-primary"
        type="button"
        :disabled="selectedWords.length === 0 || starting"
        @click="practice"
      >
        {{ starting ? '正在创建…' : `错词复练（${selectedWords.length}）` }}
      </button>
    </header>

    <div v-if="store.wrongWords.value.length" class="card wrong-table">
      <div class="wrong-table-head">
        <label class="check-label">
          <input
            type="checkbox"
            :checked="allSelected"
            aria-label="全选错词"
            @change="toggleAll"
          >
          <span>全选</span>
        </label>
        <span>错词</span>
        <span>错误次数</span>
        <span>出现次数</span>
        <span>最近错误</span>
      </div>
      <label
        v-for="word in store.wrongWords.value"
        :key="word.key"
        class="wrong-row"
        :class="{ selected: selected.has(word.key) }"
      >
        <input
          type="checkbox"
          :checked="selected.has(word.key)"
          :aria-label="`选择 ${word.text}`"
          @change="toggle(word.key)"
        >
        <span class="wrong-word">
          <strong>{{ word.text }}</strong>
          <small>{{ word.materialTitles.join(' · ') }}</small>
        </span>
        <span class="wrong-number">{{ word.wrongCount }}</span>
        <span>{{ word.attempts }}</span>
        <span class="wrong-date">{{ formatDateTime(word.lastWrongAt) }}</span>
      </label>
    </div>

    <div v-else class="card empty-state">
      <div class="empty-glyph">Aa</div>
      <h2>错词本还是空的</h2>
      <p>完成默写并标记错题后，错词会自动汇总到这里。</p>
      <button class="btn btn-secondary" type="button" @click="store.navigate('sessions')">
        查看默写记录
      </button>
    </div>
  </section>
</template>
