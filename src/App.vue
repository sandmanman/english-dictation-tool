<script setup lang="ts">
import { computed, onMounted, type Component } from 'vue'
import AppNav from './components/AppNav.vue'
import DictationRunner from './components/DictationRunner.vue'
import ErrorBoundary from './components/ErrorBoundary.vue'
import GradingView from './components/GradingView.vue'
import LibraryView from './components/LibraryView.vue'
import NewDictationView from './components/NewDictationView.vue'
import SessionsView from './components/SessionsView.vue'
import SettingsView from './components/SettingsView.vue'
import StorageGate from './components/StorageGate.vue'
import WrongWordsView from './components/WrongWordsView.vue'
import { supportsFolderStorage } from './services/fsStorage'
import { useAppStore } from './stores/appStore'
import type { AppView } from './types'
import { formatTime } from './utils/format'

const store = useAppStore()
const { state } = store
const folderSupported = supportsFolderStorage()

const views: Record<AppView, Component> = {
  new: NewDictationView,
  library: LibraryView,
  sessions: SessionsView,
  'wrong-words': WrongWordsView,
  settings: SettingsView,
  dictation: DictationRunner,
  grading: GradingView,
}

const currentViewComponent = computed(() => views[state.currentView])
const isFocusView = computed(() => state.currentView === 'dictation' || state.currentView === 'grading')
const gateBusy = computed(() => state.saveState === 'saving')
const saveLabel = computed(() => {
  if (state.saveState === 'saving') return '正在保存'
  if (state.saveState === 'error') return '保存失败'
  if (state.saveState === 'saved') {
    return `已保存 ${formatTime(state.lastSavedAt)}`
  }
  return '本地自动保存'
})

async function chooseFolder(): Promise<void> {
  await store.chooseFolder()
}

async function reconnect(): Promise<void> {
  await store.reconnect()
}

onMounted(() => {
  void store.initialize()
})
</script>

<template>
  <div class="app-shell" :class="{ 'focus-shell': isFocusView && state.folderReady }">
    <header class="app-header">
      <button
        class="brand"
        type="button"
        :disabled="!state.folderReady"
        @click="store.navigate('new')"
      >
        <span class="brand-mark">Aa</span>
        <span class="brand-copy">
          <strong>英文默写</strong>
          <small>English Dictation</small>
        </span>
      </button>

      <div v-if="state.folderReady" class="header-meta">
        <span class="folder-chip" :title="state.folderName">
          <span class="folder-dot" />
          本地文件夹 · {{ state.folderName }}
        </span>
        <span class="save-chip" :class="state.saveState">
          <span class="save-dot" />
          {{ saveLabel }}
        </span>
      </div>
    </header>

    <div v-if="state.errorMessage" class="error-banner" role="alert">
      <div>
        <strong>操作未完成</strong>
        <span>{{ state.errorMessage }}</span>
      </div>
      <div class="error-actions">
        <button
          v-if="state.needsPermission"
          type="button"
          class="error-action-primary"
          @click="reconnect"
        >
          重新授权文件夹
        </button>
        <button type="button" aria-label="关闭错误提示" @click="store.clearError()">关闭</button>
      </div>
    </div>

    <main class="app-main">
      <div v-if="state.initializing" class="boot-screen">
        <div class="boot-mark">Aa</div>
        <p>正在恢复本地数据…</p>
      </div>

      <section v-else-if="!folderSupported" class="unsupported card">
        <span class="eyebrow">BROWSER REQUIRED</span>
        <h1>请使用最新版 Edge 或 Chrome</h1>
        <p>
          本工具使用 File System Access API 将数据直接写入你选择的电脑文件夹。
          当前浏览器不支持该能力，因此不会提供无法真正保存的替代入口。
        </p>
        <div class="browser-options">
          <span>Microsoft Edge</span>
          <span>Google Chrome</span>
        </div>
      </section>

      <StorageGate
        v-else-if="!state.folderReady"
        :folder-name="state.folderName"
        :needs-permission="state.needsPermission"
        :busy="gateBusy"
        @choose="chooseFolder"
        @reconnect="reconnect"
      />

      <template v-else>
        <AppNav
          v-if="!isFocusView"
          :current="state.currentView"
          @navigate="store.navigate"
        />
        <ErrorBoundary>
          <component :is="currentViewComponent" />
        </ErrorBoundary>
      </template>
    </main>

    <footer v-if="!isFocusView" class="app-footer">
      <span>学习数据保存在本机文件夹；图片识别需你同意后上传</span>
      <span v-if="!state.folderReady">当前版本：DeepSeek OCR · 系统英文语音</span>
      <span v-else>本地自动保存 · 最近 {{ state.backups.length }} 份历史备份</span>
    </footer>
  </div>
</template>
