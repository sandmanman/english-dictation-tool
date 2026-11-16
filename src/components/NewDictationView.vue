<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { parseTextToItems } from '../domain/text'
import { useAppStore } from '../stores/appStore'
import type { OcrImportPayload } from '../types'
import ImageImporter from './ImageImporter.vue'

const store = useAppStore()
const title = ref('')
const text = ref('')
const saving = ref(false)
const importerOpen = ref(false)
const imageFile = ref<File | null>(null)
const imagePreviewUrl = ref('')
const imageName = ref('')
const ocrText = ref('')
const ocrRawText = ref('')
const saveImage = ref(false)

const items = computed(() => parseTextToItems(text.value))

function applyRecognized(payload: OcrImportPayload): void {
  if (text.value.trim() && text.value.trim() !== payload.text) {
    const replace = window.confirm('是否用识别结果替换当前已输入的英文内容？')
    if (!replace) {
      URL.revokeObjectURL(payload.originalPreview)
      return
    }
  }
  if (imagePreviewUrl.value) URL.revokeObjectURL(imagePreviewUrl.value)
  imageFile.value = payload.imageFile
  imagePreviewUrl.value = payload.originalPreview
  imageName.value = payload.imageFile.name
  ocrText.value = payload.text
  ocrRawText.value = payload.rawText
  saveImage.value = false
  text.value = payload.text
  if (!title.value.trim()) {
    title.value = payload.imageFile.name.replace(/\.[^.]+$/, '') || '图片识别资料'
  }
  importerOpen.value = false
}

function removeImage(): void {
  if (imagePreviewUrl.value) URL.revokeObjectURL(imagePreviewUrl.value)
  imagePreviewUrl.value = ''
  imageFile.value = null
  imageName.value = ''
  ocrText.value = ''
  ocrRawText.value = ''
  saveImage.value = false
}

async function save(startAfter: boolean): Promise<void> {
  if (items.value.length === 0) {
    store.state.errorMessage = '请至少输入一道有效题目'
    return
  }
  saving.value = true
  const material = await store.createMaterial({
    title: title.value,
    text: text.value,
    source: imageFile.value ? 'deepseek-ocr' : 'manual',
    ocrText: ocrText.value,
    ocrRawText: ocrRawText.value,
    image: imageFile.value ?? undefined,
    saveImage: saveImage.value,
  })
  if (material && startAfter) {
    await store.startSession(material.id)
  } else if (material) {
    store.navigate('library')
  }
  saving.value = false
}

onBeforeUnmount(() => {
  if (imagePreviewUrl.value) URL.revokeObjectURL(imagePreviewUrl.value)
})
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div>
        <span class="eyebrow">NEW DICTATION</span>
        <h1>新建默写</h1>
        <p>手动录入，或从图片识别英文。每行保存为一道题。</p>
      </div>
      <span class="count-badge">{{ items.length }} 道题</span>
    </header>

    <div class="ocr-entry card">
      <div class="ocr-entry-mark">IMG</div>
      <div class="ocr-entry-copy">
        <strong>拍照或截图识别英文</strong>
        <p>使用 DeepSeek OCR 识别，需要联网；图片只在你同意后上传，可先旋转和框选题目区域。</p>
      </div>
      <button class="btn btn-secondary" type="button" @click="importerOpen = true">
        从图片识别
      </button>
    </div>

    <div v-if="imageFile" class="attached-image card">
      <img :src="imagePreviewUrl" alt="已导入的题目原图">
      <div class="attached-copy">
        <span class="tag ocr">图片识别</span>
        <strong>{{ imageName }}</strong>
        <p>识别结果已填入下方英文内容，可以继续手动修正。</p>
        <label class="check-label inline">
          <input v-model="saveImage" type="checkbox">
          <span>保存原图到数据文件夹（默认不保存）</span>
        </label>
      </div>
      <button class="btn btn-ghost btn-small" type="button" @click="removeImage">
        移除图片
      </button>
    </div>

    <div class="composer-grid">
      <form class="card composer" @submit.prevent="save(false)">
        <label class="field">
          <span class="field-label">资料名称</span>
          <input v-model="title" type="text" maxlength="80" placeholder="例如：Unit 3 单词表">
        </label>

        <label class="field">
          <span class="field-label">英文内容</span>
          <textarea
            v-model="text"
            class="text-area"
            rows="14"
            spellcheck="false"
            placeholder="apple&#10;banana&#10;How are you today?"
          />
          <span class="field-hint">空行会自动忽略；重复的单词会作为独立题目保留。</span>
        </label>

        <div class="form-actions">
          <button class="btn btn-primary" type="submit" :disabled="saving || items.length === 0">
            {{ saving ? '保存中…' : '保存资料' }}
          </button>
          <button
            class="btn btn-secondary"
            type="button"
            :disabled="saving || items.length === 0"
            @click="save(true)"
          >
            保存并开始默写
          </button>
        </div>
      </form>

      <aside class="card preview-card">
        <div class="section-title">
          <div>
            <h2>题目预览</h2>
            <p>按当前顺序朗读，实际顺序以设置为准。</p>
          </div>
        </div>
        <ol v-if="items.length" class="preview-list">
          <li v-for="(item, index) in items.slice(0, 12)" :key="item.id">
            <span>{{ String(index + 1).padStart(2, '0') }}</span>
            <p>{{ item.text }}</p>
          </li>
        </ol>
        <div v-else class="empty-compact">
          <div class="empty-glyph">Aa</div>
          <p>输入英文或导入图片，这里会实时预览题目。</p>
        </div>
        <p v-if="items.length > 12" class="preview-more">
          另有 {{ items.length - 12 }} 道题未展开
        </p>
      </aside>
    </div>

    <ImageImporter
      v-if="importerOpen"
      @close="importerOpen = false"
      @recognized="applyRecognized"
    />
  </section>
</template>
