<script setup lang="ts">
import { onErrorCaptured, ref } from 'vue'

const errorMessage = ref('')

onErrorCaptured((error) => {
  errorMessage.value = error instanceof Error ? error.message : String(error)
  console.error('页面渲染失败', error)
  return false
})

function reload(): void {
  window.location.reload()
}
</script>

<template>
  <section v-if="errorMessage" class="card error-boundary">
    <span class="eyebrow">RENDER ERROR</span>
    <h2>页面遇到异常，已停止渲染这一部分</h2>
    <p>本地文件不会被删除。可以先重新加载页面；若问题持续，请保留数据文件夹并检查文件内容。</p>
    <code>{{ errorMessage }}</code>
    <button class="btn btn-primary" type="button" @click="reload">重新加载页面</button>
  </section>
  <slot v-else />
</template>
