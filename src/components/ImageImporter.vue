<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { grantDeepSeekUploadConsent, hasDeepSeekUploadConsent } from '../services/ocrConsent'
import { recognizeEnglishImage } from '../services/ocr'
import type { OcrStage } from '../services/ocr'
import type { OcrImportPayload } from '../types'

const emit = defineEmits<{
  close: []
  recognized: [payload: OcrImportPayload]
}>()

const fileInput = ref<HTMLInputElement | null>(null)
const originalFile = ref<File | null>(null)
const originalUrl = ref('')
const originalSize = ref({ width: 0, height: 0 })
const workingBlob = ref<Blob | null>(null)
const workingUrl = ref('')
const workingSize = ref({ width: 0, height: 0 })
const rotation = ref(0)
const dropActive = ref(false)
const processing = ref(false)
const recognizing = ref(false)
const stage = ref<OcrStage | null>(null)
const consentGranted = ref(hasDeepSeekUploadConsent())
const ocrText = ref('')
const ocrRawText = ref('')
const truncated = ref(false)
const resultReady = ref(false)
const errorMessage = ref('')
const stopNotice = ref('')

const selection = reactive({
  x: 0,
  y: 0,
  width: 0,
  height: 0,
})
const dragging = ref(false)
let dragStart = { x: 0, y: 0 }
let recognitionToken = 0
let activeController: AbortController | null = null
let transferredPreview = false

const hasCrop = computed(() => selection.width >= 0.02 && selection.height >= 0.02)
const stageLabel = computed(() => (
  stage.value === 'recognizing' ? 'DeepSeek 正在识别文字…' : '正在上传图片…'
))
const fileSizeLabel = computed(() => {
  if (!originalFile.value) return ''
  const megabytes = originalFile.value.size / 1024 / 1024
  return megabytes >= 1
    ? `${megabytes.toFixed(1)} MB`
    : `${Math.max(1, Math.round(originalFile.value.size / 1024))} KB`
})

function revoke(url: string): void {
  if (url) URL.revokeObjectURL(url)
}

function resetResult(): void {
  ocrText.value = ''
  ocrRawText.value = ''
  truncated.value = false
  resultReady.value = false
  errorMessage.value = ''
  stopNotice.value = ''
  stage.value = null
}

function clearCrop(): void {
  selection.x = 0
  selection.y = 0
  selection.width = 0
  selection.height = 0
  dragging.value = false
}

function acceptConsent(): void {
  grantDeepSeekUploadConsent()
  consentGranted.value = hasDeepSeekUploadConsent()
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('图片处理失败，请重新选择图片'))
    }, 'image/png')
  })
}

async function renderRotated(file: Blob, degrees: number): Promise<void> {
  processing.value = true
  try {
    const bitmap = await createImageBitmap(file)
    const radians = (degrees * Math.PI) / 180
    const swap = degrees % 180 !== 0
    const canvas = document.createElement('canvas')
    canvas.width = swap ? bitmap.height : bitmap.width
    canvas.height = swap ? bitmap.width : bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前浏览器无法处理图片')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.translate(canvas.width / 2, canvas.height / 2)
    context.rotate(radians)
    context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
    bitmap.close()

    const blob = await canvasToBlob(canvas)
    revoke(workingUrl.value)
    workingBlob.value = blob
    workingUrl.value = URL.createObjectURL(blob)
    workingSize.value = { width: canvas.width, height: canvas.height }
  } finally {
    processing.value = false
  }
}

async function loadFile(file: File): Promise<void> {
  if (!file.type.startsWith('image/')) {
    errorMessage.value = '请选择 PNG、JPG、WebP 等图片文件'
    return
  }
  if (file.size > 30 * 1024 * 1024) {
    errorMessage.value = '图片不能超过 30 MB，请压缩后重试'
    return
  }

  resetResult()
  revoke(originalUrl.value)
  revoke(workingUrl.value)
  originalFile.value = file
  originalUrl.value = URL.createObjectURL(file)
  rotation.value = 0
  clearCrop()

  try {
    const bitmap = await createImageBitmap(file)
    originalSize.value = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    await renderRotated(file, 0)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '图片读取失败'
  }
}

function chooseFile(): void {
  fileInput.value?.click()
}

async function handleInput(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await loadFile(file)
}

async function handleDrop(event: DragEvent): Promise<void> {
  dropActive.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) await loadFile(file)
}

async function rotate(amount: number): Promise<void> {
  if (!originalFile.value || processing.value) return
  rotation.value = (rotation.value + amount + 360) % 360
  clearCrop()
  resetResult()
  await renderRotated(originalFile.value, rotation.value)
}

function relativePoint(event: PointerEvent): { x: number; y: number } {
  const overlay = event.currentTarget as HTMLElement
  const rect = overlay.getBoundingClientRect()
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
  }
}

function startCrop(event: PointerEvent): void {
  if (processing.value || recognizing.value) return
  const point = relativePoint(event)
  dragStart = point
  selection.x = point.x
  selection.y = point.y
  selection.width = 0
  selection.height = 0
  dragging.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function updateCrop(event: PointerEvent): void {
  if (!dragging.value) return
  const point = relativePoint(event)
  const left = Math.min(dragStart.x, point.x)
  const top = Math.min(dragStart.y, point.y)
  selection.x = left
  selection.y = top
  selection.width = Math.abs(point.x - dragStart.x)
  selection.height = Math.abs(point.y - dragStart.y)
}

function endCrop(event: PointerEvent): void {
  if (!dragging.value) return
  dragging.value = false
  const overlay = event.currentTarget as HTMLElement
  if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId)
  if (!hasCrop.value) clearCrop()
}

async function imageForRecognition(): Promise<Blob> {
  if (!workingBlob.value) throw new Error('请先选择图片')
  if (!hasCrop.value) return workingBlob.value

  const bitmap = await createImageBitmap(workingBlob.value)
  const sx = Math.round(selection.x * bitmap.width)
  const sy = Math.round(selection.y * bitmap.height)
  const sw = Math.max(1, Math.round(selection.width * bitmap.width))
  const sh = Math.max(1, Math.round(selection.height * bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('当前浏览器无法处理图片裁剪')
  }
  context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh)
  bitmap.close()
  return canvasToBlob(canvas)
}

async function recognize(): Promise<void> {
  if (!workingBlob.value || recognizing.value) return
  if (!consentGranted.value) {
    errorMessage.value = '请先阅读并同意上传说明，再开始识别'
    return
  }
  recognitionToken += 1
  const token = recognitionToken
  resetResult()
  recognizing.value = true
  const controller = new AbortController()
  activeController = controller

  try {
    const image = await imageForRecognition()
    if (token !== recognitionToken) return
    const result = await recognizeEnglishImage(image, {
      signal: controller.signal,
      onStage: (value) => {
        if (token === recognitionToken) stage.value = value
      },
    })
    if (token !== recognitionToken) return
    ocrText.value = result.text
    ocrRawText.value = result.rawText
    truncated.value = result.truncated
    resultReady.value = true
  } catch (error) {
    if (token !== recognitionToken) return
    if (error instanceof Error && error.name === 'AbortError') {
      stopNotice.value = '已停止等待。DeepSeek 可能仍在处理这张图片，并可能继续计费。'
      return
    }
    errorMessage.value = error instanceof Error ? error.message : '图片识别失败'
  } finally {
    if (token === recognitionToken) {
      recognizing.value = false
      stage.value = null
      activeController = null
    }
  }
}

function stopWaiting(): void {
  recognitionToken += 1
  activeController?.abort()
  activeController = null
  recognizing.value = false
  stage.value = null
  stopNotice.value = '已停止等待。DeepSeek 可能仍在处理这张图片，并可能继续计费。'
}

function close(): void {
  if (recognizing.value) stopWaiting()
  emit('close')
}

function confirm(): void {
  if (!resultReady.value || !ocrText.value.trim() || !originalFile.value) return
  transferredPreview = true
  emit('recognized', {
    text: ocrText.value.trim(),
    rawText: ocrRawText.value,
    imageFile: originalFile.value,
    originalPreview: originalUrl.value,
  })
  emit('close')
}

onBeforeUnmount(() => {
  recognitionToken += 1
  activeController?.abort()
  revoke(workingUrl.value)
  if (!transferredPreview) revoke(originalUrl.value)
})
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @click.self="close">
      <section class="importer-modal" role="dialog" aria-modal="true" aria-labelledby="ocr-title">
        <header class="importer-head">
          <div>
            <span class="eyebrow">DEEPSEEK OCR · 云端识别</span>
            <h2 id="ocr-title">从图片识别英文</h2>
            <p>经本机服务上传到 DeepSeek 识别，需要联网，会产生少量 API 费用。</p>
          </div>
          <button class="modal-close" type="button" aria-label="关闭图片识别" @click="close">×</button>
        </header>

        <div class="importer-body">
          <div class="importer-visual">
            <input
              ref="fileInput"
              class="sr-only"
              type="file"
              accept="image/*"
              @change="handleInput"
            >
            <div
              v-if="!workingUrl"
              class="upload-zone"
              :class="{ dragging: dropActive }"
              @dragover.prevent="dropActive = true"
              @dragleave.prevent="dropActive = false"
              @drop.prevent="handleDrop"
            >
              <div class="upload-glyph">IMG</div>
              <h3>选择一张英文题目图片</h3>
              <p>支持 PNG、JPG、WebP，建议光线均匀、文字清晰。</p>
              <button class="btn btn-primary" type="button" @click="chooseFile">
                选择图片
              </button>
            </div>

            <template v-else>
              <div class="image-toolbar">
                <div class="image-file-meta">
                  <strong>{{ originalFile?.name }}</strong>
                  <span>
                    {{ fileSizeLabel }} · 原始 {{ originalSize.width }} × {{ originalSize.height }}
                    · 当前 {{ workingSize.width }} × {{ workingSize.height }}
                  </span>
                </div>
                <span class="source-badge">DeepSeek</span>
              </div>

              <div class="crop-frame">
                <img
                  :src="workingUrl"
                  alt="待识别图片预览"
                  draggable="false"
                >
                <div
                  class="crop-overlay"
                  @pointerdown="startCrop"
                  @pointermove="updateCrop"
                  @pointerup="endCrop"
                  @pointercancel="endCrop"
                >
                  <div
                    v-if="hasCrop"
                    class="crop-selection"
                    :style="{
                      left: `${selection.x * 100}%`,
                      top: `${selection.y * 100}%`,
                      width: `${selection.width * 100}%`,
                      height: `${selection.height * 100}%`,
                    }"
                  >
                    <span>{{ Math.round(selection.width * workingSize.width) }} × {{
                      Math.round(selection.height * workingSize.height)
                    }}</span>
                  </div>
                </div>
              </div>

              <div class="image-actions">
                <button class="btn btn-secondary btn-small" type="button" :disabled="processing || recognizing" @click="rotate(-90)">
                  向左旋转
                </button>
                <button class="btn btn-secondary btn-small" type="button" :disabled="processing || recognizing" @click="rotate(90)">
                  向右旋转
                </button>
                <button
                  class="btn btn-ghost btn-small"
                  type="button"
                  :disabled="!hasCrop || recognizing"
                  @click="clearCrop"
                >
                  清除裁剪
                </button>
                <button class="btn btn-ghost btn-small" type="button" :disabled="recognizing" @click="chooseFile">
                  更换图片
                </button>
                <span class="rotation-note">旋转 {{ rotation }}°</span>
              </div>

              <p class="crop-hint">
                只会上传框选后的图片。建议框选英文题目区域，避免把姓名、学号等无关信息一起上传。
                不框选时上传整张图片。
              </p>

              <div v-if="!consentGranted && !recognizing" class="ocr-consent">
                <strong>首次使用需要你确认上传</strong>
                <p>
                  识别时，图片会先发送到本机服务，再由它转发到 DeepSeek 云端完成文字识别。
                  请只上传必要的题目内容。
                </p>
                <button class="btn btn-secondary btn-small" type="button" @click="acceptConsent">
                  我已了解并同意上传
                </button>
              </div>

              <div v-if="recognizing" class="ocr-progress">
                <div class="ocr-progress-head">
                  <span>{{ stageLabel }}</span>
                </div>
                <div class="progress-track indeterminate"><span /></div>
                <button class="btn btn-ghost btn-small" type="button" @click="stopWaiting">
                  停止等待
                </button>
              </div>

              <button
                v-else
                class="btn btn-primary btn-block"
                type="button"
                :disabled="processing || !consentGranted"
                @click="recognize"
              >
                {{ resultReady ? '重新识别当前图片' : '开始识别' }}
              </button>

              <p v-if="stopNotice" class="crop-hint">{{ stopNotice }}</p>
            </template>

            <p v-if="errorMessage" class="runner-error ocr-error">{{ errorMessage }}</p>
          </div>

          <div class="importer-result">
            <div class="result-head">
              <div>
                <span class="eyebrow">RECOGNIZED TEXT</span>
                <h3>识别结果校对</h3>
              </div>
            </div>

            <template v-if="resultReady">
              <p v-if="truncated" class="ocr-truncation">
                这张图片的文字较多，DeepSeek 可能没有识别完整。请对照原图检查末尾内容。
              </p>
              <textarea
                v-model="ocrText"
                class="ocr-text"
                rows="15"
                spellcheck="false"
                aria-label="校对识别文本"
              />
              <p class="result-hint">
                每行一道题。请删除页码、标题或识别错误的字符，确认后再填入默写资料。
              </p>
              <details class="ocr-raw">
                <summary>查看原始 OCR 输出</summary>
                <pre>{{ ocrRawText }}</pre>
              </details>
              <div class="form-actions">
                <button
                  class="btn btn-primary"
                  type="button"
                  :disabled="!ocrText.trim()"
                  @click="confirm"
                >
                  确认并填入题目
                </button>
                <button class="btn btn-ghost" type="button" @click="recognize">
                  重新识别
                </button>
              </div>
            </template>
            <div v-else class="result-placeholder">
              <div class="result-glyph">Aa</div>
              <p>
                选择图片后，可先旋转或框选区域，再开始识别。
                识别结果会显示在这里供你校对。
              </p>
              <ul>
                <li>DeepSeek OCR，需要联网</li>
                <li>图片只在同意后上传</li>
                <li>识别文本可编辑</li>
                <li>原图是否保存由你决定</li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>
