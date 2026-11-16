<script setup lang="ts">
import { computed } from 'vue'
import { scoreSession } from '../domain/sessions'
import { useAppStore } from '../stores/appStore'
import type { DictationSession } from '../types'
import { formatAccuracy, formatDateTime } from '../utils/format'

const store = useAppStore()

const rows = computed(() => store.state.sessions.map((session) => ({
  session,
  score: scoreSession(session),
})))

function stateLabel(session: DictationSession): string {
  if (session.state === 'in-progress') return '默写中'
  if (session.state === 'grading') return '待批改'
  return '已完成'
}

function actionLabel(session: DictationSession): string {
  if (session.state === 'in-progress') return '继续默写'
  if (session.state === 'grading') return '去批改'
  return '查看成绩'
}

async function removeSession(session: DictationSession): Promise<void> {
  const confirmed = window.confirm(
    `确定删除「${session.materialTitle}」的这条默写记录吗？\n成绩和错词统计会同步更新。`,
  )
  if (confirmed) await store.deleteSession(session.id)
}
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div>
        <span class="eyebrow">DICTATION HISTORY</span>
        <h1>默写记录</h1>
        <p>每次默写保存独立的题目快照，之后修改资料不会改变历史成绩。</p>
      </div>
      <button class="btn btn-primary" type="button" @click="store.navigate('new')">
        开始新默写
      </button>
    </header>

    <div v-if="rows.length" class="session-list">
      <article v-for="{ session, score } in rows" :key="session.id" class="card session-card">
        <div class="session-summary">
          <span class="state-tag" :class="session.state">{{ stateLabel(session) }}</span>
          <h2>{{ session.materialTitle }}</h2>
          <p>{{ formatDateTime(session.startedAt) }} · 共 {{ score.total }} 题</p>
        </div>

        <div class="score-block">
          <strong>{{ formatAccuracy(score.accuracy) }}</strong>
          <span v-if="score.graded" class="score-detail">
            对 {{ score.correct }} · 错 {{ score.wrong }}
            <template v-if="score.unmarked"> · 未批 {{ score.unmarked }}</template>
          </span>
          <span v-else class="score-detail">尚未标记对错</span>
        </div>

        <div class="session-actions">
          <button class="btn btn-secondary btn-small" type="button" @click="store.openSession(session.id)">
            {{ actionLabel(session) }}
          </button>
          <button class="btn btn-danger-text btn-small" type="button" @click="removeSession(session)">
            删除
          </button>
        </div>
      </article>
    </div>

    <div v-else class="card empty-state">
      <div class="empty-glyph">01</div>
      <h2>还没有默写记录</h2>
      <p>从资料库选择一份资料开始，完成默写后可以逐题标记对错。</p>
      <button class="btn btn-primary" type="button" @click="store.navigate('library')">
        去资料库
      </button>
    </div>
  </section>
</template>
