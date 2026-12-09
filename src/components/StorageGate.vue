<script setup lang="ts">
import { isDesktopApp } from '../desktop/bridge'

defineProps<{
  folderName: string
  needsPermission: boolean
  busy: boolean
}>()

defineEmits<{
  choose: []
  reconnect: []
}>()

const desktop = isDesktopApp()
</script>

<template>
  <section class="storage-gate">
    <div class="gate-copy">
      <span class="eyebrow">LOCAL FIRST · 学习数据只在本机</span>
      <h1>选一个文件夹，<br>开始今天的默写。</h1>
      <p class="gate-lead">
        题目、识别结果、默写记录和错词都会直接保存在你选择的电脑文件夹里，
        不经服务器，也不依赖账号。图片识别是唯一需要联网的功能，且只在你同意后上传。
      </p>

      <div class="gate-steps">
        <div class="gate-step">
          <span>01</span>
          <div>
            <strong>选定数据文件夹</strong>
            <p>建议新建一个专用文件夹，例如「英文默写」。</p>
          </div>
        </div>
        <div class="gate-step">
          <span>02</span>
          <div>
            <strong>{{ desktop ? '在系统窗口里选定文件夹' : '浏览器授权读写' }}</strong>
            <p v-if="desktop">桌面版会弹出系统的文件夹选择窗口，选定后即可读写。</p>
            <p v-else>Edge 或 Chrome 会询问一次文件夹访问权限。</p>
          </div>
        </div>
        <div class="gate-step">
          <span>03</span>
          <div>
            <strong>之后自动保存</strong>
            <p v-if="desktop">下次打开应用会自动恢复到该文件夹，不再重复授权。</p>
            <p v-else>下一次打开时，只需重新确认文件夹权限。</p>
          </div>
        </div>
      </div>
    </div>

    <div class="gate-panel">
      <div class="paper-tag">DATA FOLDER</div>
      <template v-if="needsPermission">
        <h2>重新连接数据文件夹</h2>
        <p>
          已找到上次使用的文件夹
          <strong class="folder-name">{{ folderName || '数据文件夹' }}</strong>。
          浏览器需要再次确认访问权限。
        </p>
        <button class="btn btn-primary btn-block" :disabled="busy" @click="$emit('reconnect')">
          {{ busy ? '正在连接…' : '重新授权原文件夹' }}
        </button>
        <button class="btn btn-ghost btn-block" :disabled="busy" @click="$emit('choose')">
          改选其他文件夹
        </button>
      </template>
      <template v-else>
        <h2>选择数据文件夹</h2>
        <p>
          所有学习数据将以可读的 JSON 文件保存在文件夹中，图片则存放在
          <code>images/</code> 子目录。
        </p>
        <button class="btn btn-primary btn-block" :disabled="busy" @click="$emit('choose')">
          {{ busy ? '正在准备…' : '选择数据文件夹' }}
        </button>
      </template>

      <div class="gate-note">
        <strong>隐私说明</strong>
        <p>
          学习数据只保存在本机文件夹。使用图片识别时，图片会在你确认后经本机服务
          上传到 DeepSeek 完成文字识别；其余时间不会上传任何内容。
        </p>
      </div>
    </div>
  </section>
</template>
