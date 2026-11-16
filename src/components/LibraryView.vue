<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { parseTextToItems } from '../domain/text'
import { useAppStore } from '../stores/appStore'
import type { DictationMaterial, MaterialSource } from '../types'
import { formatDateTime } from '../utils/format'

const store = useAppStore()
const keyword = ref('')
const sourceFilter = ref<'all' | 'manual' | 'ocr'>('all')
const editingId = ref<string | null>(null)
const editForm = reactive({ title: '', text: '' })
const savingEdit = ref(false)

const filteredMaterials = computed(() => {
  const search = keyword.value.trim().toLowerCase()
  return store.state.materials.filter((material) => {
    if (sourceFilter.value === 'manual' && material.source !== 'manual') return false
    if (sourceFilter.value === 'ocr' && material.source === 'manual') return false
    if (!search) return true
    return material.title.toLowerCase().includes(search)
      || material.text.toLowerCase().includes(search)
  })
})

function beginEdit(material: DictationMaterial): void {
  editingId.value = material.id
  editForm.title = material.title
  editForm.text = material.text
}

function cancelEdit(): void {
  editingId.value = null
  editForm.title = ''
  editForm.text = ''
}

async function saveEdit(material: DictationMaterial): Promise<void> {
  const items = parseTextToItems(editForm.text)
  if (items.length === 0) {
    store.state.errorMessage = '请至少保留一道有效题目'
    return
  }
  savingEdit.value = true
  const saved = await store.saveMaterial({
    ...material,
    title: editForm.title.trim() || material.title,
    text: editForm.text,
    items,
  })
  savingEdit.value = false
  if (saved) cancelEdit()
}

async function removeMaterial(material: DictationMaterial): Promise<void> {
  const confirmed = window.confirm(
    `确定删除资料「${material.title}」吗？\n已有默写记录不会被删除。`,
  )
  if (confirmed) await store.deleteMaterial(material.id)
}

async function start(materialId: string): Promise<void> {
  await store.startSession(materialId)
}

function sourceLabel(source: MaterialSource): string {
  if (source === 'manual') return '手动录入'
  return source === 'deepseek-ocr' ? 'DeepSeek 识别' : '图片识别（旧记录）'
}
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div>
        <span class="eyebrow">MATERIAL LIBRARY</span>
        <h1>识别历史</h1>
        <p>手动录入和图片识别产生的资料都保存在这里，可再次默写或继续修改。</p>
      </div>
      <button class="btn btn-primary" type="button" @click="store.navigate('new')">
        新建默写
      </button>
    </header>

    <div class="toolbar card">
      <label class="search-field">
        <span class="sr-only">搜索资料</span>
        <input v-model="keyword" type="search" placeholder="搜索资料名称或内容">
      </label>
      <div class="segmented" role="group" aria-label="资料类型筛选">
        <button
          v-for="option in [
            { value: 'all', label: '全部' },
            { value: 'manual', label: '手动录入' },
            { value: 'ocr', label: '图片识别' },
          ]"
          :key="option.value"
          type="button"
          :class="{ active: sourceFilter === option.value }"
          @click="sourceFilter = option.value as 'all' | 'manual' | 'ocr'"
        >
          {{ option.label }}
        </button>
      </div>
      <span class="toolbar-count">{{ filteredMaterials.length }} 份资料</span>
    </div>

    <div v-if="filteredMaterials.length" class="material-list">
      <article v-for="material in filteredMaterials" :key="material.id" class="card material-card">
        <template v-if="editingId === material.id">
          <form class="material-edit" @submit.prevent="saveEdit(material)">
            <input v-model="editForm.title" type="text" maxlength="80" aria-label="资料名称">
            <textarea v-model="editForm.text" rows="8" spellcheck="false" aria-label="题目内容" />
            <div class="form-actions">
              <button class="btn btn-primary btn-small" type="submit" :disabled="savingEdit">
                {{ savingEdit ? '保存中…' : '保存修改' }}
              </button>
              <button class="btn btn-ghost btn-small" type="button" @click="cancelEdit">
                取消
              </button>
            </div>
          </form>
        </template>
        <template v-else>
          <div class="material-main">
            <div class="material-heading">
              <div>
                <span class="tag" :class="{ ocr: material.source !== 'manual' }">
                  {{ sourceLabel(material.source) }}
                </span>
                <h2>{{ material.title }}</h2>
              </div>
              <span class="item-count">{{ material.items.length }} 题</span>
            </div>
            <p class="material-excerpt">
              {{ material.items.slice(0, 3).map((item) => item.text).join(' · ') }}
              <span v-if="material.items.length > 3"> …</span>
            </p>
            <div class="material-meta">
              <span>更新于 {{ formatDateTime(material.updatedAt) }}</span>
              <span>默写 {{ material.useCount }} 次</span>
              <span v-if="material.imagePath">已保留原图</span>
            </div>
          </div>
          <div class="material-actions">
            <button class="btn btn-primary btn-small" type="button" @click="start(material.id)">
              开始默写
            </button>
            <button class="btn btn-secondary btn-small" type="button" @click="beginEdit(material)">
              编辑
            </button>
            <button class="btn btn-ghost btn-small" type="button" @click="store.duplicateMaterial(material.id)">
              复制
            </button>
            <button class="btn btn-danger-text btn-small" type="button" @click="removeMaterial(material)">
              删除
            </button>
          </div>
        </template>
      </article>
    </div>

    <div v-else class="card empty-state">
      <div class="empty-glyph">Aa</div>
      <h2>{{ store.state.materials.length ? '没有符合条件的资料' : '还没有默写资料' }}</h2>
      <p>
        {{ store.state.materials.length
          ? '换一个关键词或筛选条件试试。'
          : '手动录入一份单词表，或从图片识别开始。' }}
      </p>
      <button class="btn btn-primary" type="button" @click="store.navigate('new')">
        新建第一份资料
      </button>
    </div>
  </section>
</template>
