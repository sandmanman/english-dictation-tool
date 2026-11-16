<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { DEFAULT_SETTINGS } from '../domain/defaults'
import { useAppStore } from '../stores/appStore'
import type { BackupInfo, DictationSettings } from '../types'
import { formatDateTime } from '../utils/format'

const store = useAppStore()
const form = reactive<DictationSettings>({ ...store.state.settings })
const voices = ref<SpeechSynthesisVoice[]>([])
const justSaved = ref(false)
const saving = ref(false)
const backupBusy = ref(false)
const backupMessage = ref('')

const backupBatches = computed(() => {
  const batches = new Map<string, { key: string; createdAt: string; files: number }>()
  for (const backup of store.state.backups as BackupInfo[]) {
    const match = backup.name.match(/^(?:library|sessions|settings)-(\d{8}-\d{6})\.json$/)
    if (!match) continue
    const key = match[1]
    const current = batches.get(key)
    if (current) current.files += 1
    else batches.set(key, { key, createdAt: backup.createdAt, files: 1 })
  }
  return [...batches.values()]
    .filter((batch) => batch.files === 3)
    .sort((left, right) => right.key.localeCompare(left.key))
    .slice(0, 5)
})

watch(
  () => store.state.settings,
  (settings) => Object.assign(form, settings),
  { deep: true },
)

const englishVoices = computed(() => voices.value.filter((voice) => (
  voice.lang.toLowerCase().startsWith('en')
)))

const selectedVoiceAvailable = computed(() => (
  !form.voiceURI || englishVoices.value.some((voice) => voice.voiceURI === form.voiceURI)
))

function loadVoices(): void {
  if (!('speechSynthesis' in window)) return
  voices.value = window.speechSynthesis.getVoices()
}

function initVoices(): void {
  if (!('speechSynthesis' in window)) return
  loadVoices()
  window.speechSynthesis.addEventListener('voiceschanged', loadVoices)
}

onMounted(() => {
  initVoices()
  void store.refreshBackups()
})
onBeforeUnmount(() => {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.removeEventListener('voiceschanged', loadVoices)
  }
})

async function handleSave(): Promise<void> {
  saving.value = true
  justSaved.value = false
  const saved = await store.saveSettings({
    ...form,
    rate: Number(form.rate),
    repeats: Number(form.repeats),
    repeatGapSeconds: Number(form.repeatGapSeconds),
    writeSeconds: Number(form.writeSeconds),
  })
  saving.value = false
  justSaved.value = saved
}

function resetForm(): void {
  Object.assign(form, DEFAULT_SETTINGS)
  justSaved.value = false
}

async function changeFolder(): Promise<void> {
  const confirmed = window.confirm(
    '更换数据文件夹后，会加载新文件夹中的数据；当前文件夹的数据不会自动迁移。\n确定继续吗？',
  )
  if (confirmed) await store.chooseFolder()
}

async function createBackup(): Promise<void> {
  backupBusy.value = true
  backupMessage.value = ''
  const saved = await store.backupNow()
  backupBusy.value = false
  if (saved) backupMessage.value = `备份完成：${store.state.lastBackupBatch}`
}

async function restoreBackup(): Promise<void> {
  const confirmed = window.confirm(
    '将使用最近一套完整备份覆盖当前数据。\n恢复前，当前数据会先自动备份到 backups 文件夹。确定继续吗？',
  )
  if (!confirmed) return
  backupBusy.value = true
  backupMessage.value = ''
  await store.restoreLatestBackup()
  backupBusy.value = false
}
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div>
        <span class="eyebrow">PREFERENCES</span>
        <h1>数据与朗读设置</h1>
        <p>设置会应用到之后新建的默写；已有记录会保留当时的朗读参数。</p>
      </div>
      <span v-if="justSaved" class="saved-note">设置已保存</span>
    </header>

    <div class="settings-grid">
      <form class="card settings-form" @submit.prevent="handleSave">
        <div class="section-title">
          <div>
            <h2>朗读</h2>
            <p>使用系统自带的英文语音，无需联网。</p>
          </div>
        </div>

        <label class="field">
          <span class="field-label">口音</span>
          <select v-model="form.accent">
            <option value="en-US">美式英语 en-US</option>
            <option value="en-GB">英式英语 en-GB</option>
          </select>
        </label>

        <label class="field">
          <span class="field-label">朗读语音</span>
          <select v-model="form.voiceURI">
            <option value="">跟随口音自动选择</option>
            <option
              v-for="voice in englishVoices"
              :key="voice.voiceURI"
              :value="voice.voiceURI"
            >
              {{ voice.name }} · {{ voice.lang }}
            </option>
          </select>
          <span class="field-hint">
            {{ englishVoices.length === 0
              ? '当前环境尚未提供英文语音，可通过口音设置自动选择。'
              : '优先选择清晰、自然的英文语音。' }}
          </span>
          <span v-if="!selectedVoiceAvailable" class="field-hint warning">
            原先选择的语音已不可用，将自动改用其他英文语音。
          </span>
        </label>

        <label class="field">
          <span class="field-label">
            语速
            <strong class="field-value">{{ Number(form.rate).toFixed(2) }}×</strong>
          </span>
          <input v-model.number="form.rate" type="range" min="0.5" max="1.5" step="0.05">
          <span class="range-scale"><span>0.5× 慢</span><span>1.5× 快</span></span>
        </label>

        <div class="field-row">
          <label class="field">
            <span class="field-label">每题朗读次数</span>
            <select v-model.number="form.repeats">
              <option v-for="count in 5" :key="count" :value="count">{{ count }} 次</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">朗读间隔（秒）</span>
            <input v-model.number="form.repeatGapSeconds" type="number" min="0" max="10" step="0.5">
          </label>
        </div>

        <div class="field-row">
          <label class="field">
            <span class="field-label">每题书写时间（秒）</span>
            <input v-model.number="form.writeSeconds" type="number" min="0" max="120" step="1">
          </label>
          <label class="field">
            <span class="field-label">出题顺序</span>
            <select v-model="form.order">
              <option value="sequential">按资料顺序</option>
              <option value="random">随机打乱</option>
            </select>
          </label>
        </div>

        <div class="form-actions">
          <button class="btn btn-primary" type="submit" :disabled="saving">
            {{ saving ? '保存中…' : '保存设置' }}
          </button>
          <button class="btn btn-ghost" type="button" @click="resetForm">恢复默认值</button>
        </div>
      </form>

      <aside class="settings-side">
        <section class="card folder-card">
          <span class="eyebrow">LOCAL STORAGE</span>
          <h2>数据文件夹</h2>
          <div class="folder-path">{{ store.state.folderName || '尚未连接' }}</div>
          <p>
            业务数据直接写入该文件夹。更换文件夹不会自动迁移旧数据，
            请在原文件夹中保留一份备份。
          </p>
          <button class="btn btn-secondary btn-block" type="button" @click="changeFolder">
            更换数据文件夹
          </button>
        </section>

        <section class="card data-facts">
          <h2>当前数据</h2>
          <dl>
            <div><dt>默写资料</dt><dd>{{ store.state.materials.length }}</dd></div>
            <div><dt>默写记录</dt><dd>{{ store.state.sessions.length }}</dd></div>
            <div><dt>错词</dt><dd>{{ store.wrongWords.value.length }}</dd></div>
          </dl>
        </section>

        <section class="card backup-card">
          <div class="backup-head">
            <div>
              <span class="eyebrow">BACKUP</span>
              <h2>备份与恢复</h2>
            </div>
            <button class="btn btn-ghost btn-small" type="button" @click="store.refreshBackups()">
              刷新
            </button>
          </div>
          <p>
            备份为一套完整的时间戳 JSON 文件。每次保存也会自动保留旧版本，
            每个文件最多保留 10 份。
          </p>

          <div class="backup-actions">
            <button class="btn btn-secondary btn-block" type="button" :disabled="backupBusy" @click="createBackup">
              {{ backupBusy ? '处理中…' : '立即备份当前数据' }}
            </button>
            <button
              class="btn btn-ghost btn-block"
              type="button"
              :disabled="backupBusy || backupBatches.length === 0"
              @click="restoreBackup"
            >
              恢复最近一次完整备份
            </button>
          </div>
          <p v-if="backupMessage" class="backup-message">{{ backupMessage }}</p>

          <div class="backup-list">
            <span v-if="backupBatches.length === 0" class="backup-empty">暂无完整备份</span>
            <div v-for="batch in backupBatches" :key="batch.key" class="backup-row">
              <span>{{ formatDateTime(batch.createdAt) }}</span>
              <code>{{ batch.key }}</code>
            </div>
          </div>
        </section>
      </aside>
    </div>
  </section>
</template>
