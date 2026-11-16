<script setup lang="ts">
import type { AppView } from '../types'

defineProps<{
  current: AppView
}>()

defineEmits<{
  navigate: [view: AppView]
}>()

const items: Array<{ view: AppView; label: string }> = [
  { view: 'new', label: '新建默写' },
  { view: 'library', label: '识别历史' },
  { view: 'sessions', label: '默写记录' },
  { view: 'wrong-words', label: '错词本' },
  { view: 'settings', label: '数据设置' },
]
</script>

<template>
  <nav class="app-nav" aria-label="主导航">
    <button
      v-for="item in items"
      :key="item.view"
      class="nav-item"
      :class="{ active: current === item.view }"
      type="button"
      @click="$emit('navigate', item.view)"
    >
      {{ item.label }}
    </button>
  </nav>
</template>
