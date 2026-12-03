<template>
  <section class="wf-panel" data-testid="pest-basis-panel">
    <div class="wf-panel-head">
      <div>
        <h3 class="wf-title">病情评估依据核对</h3>
        <p class="wf-hint">
          发生程度的解释与「等级 → 植保建议」已收拢到同一套规则（{{ ruleVersion }}），
          病虫害记录与植保领用核对的是同一份依据。无有效程度的历史记录保持可读，
          不会被当作一笔重新确认的轻度评估，也不能发起植保领用。
        </p>
      </div>
      <button class="btn" type="button" data-testid="pest-basis-reload" @click="load">刷新依据</button>
    </div>

    <div class="table-scroll">
      <table class="data-table wf-table">
        <thead>
          <tr>
            <th>登记编号</th>
            <th>病虫种类</th>
            <th>原始发生程度</th>
            <th>评估等级</th>
            <th>威胁</th>
            <th>同源建议</th>
            <th>依据编号 / 规则版本</th>
            <th>依据核对</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in assessments"
            :key="String(item.row.id)"
            :data-testid="`basis-row-${item.row.id}`"
            :data-valid="String(item.basis.valid)"
          >
            <td>{{ item.row['登记编号'] || '—' }}</td>
            <td>{{ item.basis.pestType || '—' }}</td>
            <td>
              <span v-if="item.basis.degreeRaw.trim()">{{ item.basis.degreeRaw }}</span>
              <span v-else class="wf-badge invalid">程度为空</span>
            </td>
            <td>
              <span v-if="item.basis.valid && item.basis.severity" class="wf-badge" :class="severityClass(item.basis.severity)">
                {{ item.basis.severity }}
              </span>
              <span v-else class="wf-badge invalid">无有效程度</span>
            </td>
            <td>{{ item.basis.threat ?? '—' }}</td>
            <td class="wf-recommendations">{{ item.basis.recommendations.join('、') || '—' }}</td>
            <td class="wf-basis-id">
              {{ item.basis.basisId }}
              <br /><small class="wf-muted">{{ item.basis.ruleVersion }}</small>
            </td>
            <td class="wf-verify-cell">
              <button class="link" type="button" :data-testid="`verify-basis-${item.row.id}`" @click="verifyRow(item)">
                核对评估依据
              </button>
              <div
                v-if="checks[Number(item.row.id)]"
                class="wf-check"
                :class="checks[Number(item.row.id)]!.consistent ? 'ok' : 'bad'"
                :data-testid="`basis-check-${item.row.id}`"
              >
                {{ checks[Number(item.row.id)]!.consistent ? '✓ 与统一规则复算一致' : checks[Number(item.row.id)]!.issues.join('；') }}
              </div>
            </td>
          </tr>
          <tr v-if="!assessments.length">
            <td colspan="8" class="empty-state">暂无病虫害记录</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="cases.length" class="wf-subsection" data-testid="pest-withdrawal-cases">
      <h4 class="wf-subtitle">本页评估的撤回交割</h4>
      <article
        v-for="c in cases"
        :key="c.caseId"
        class="wf-case-card"
        :data-testid="`pest-case-${c.caseId}`"
        :data-status="c.status"
      >
        <div class="wf-case-main">
          <strong>{{ c.pestRegistrationNo || `虫害记录#${c.pestSourceId}` }}</strong>
          <span class="wf-muted">{{ c.caseId }} · 撤回于 {{ c.openedAt }} · {{ c.operator }}（{{ c.deviceId }}）</span>
          <span class="wf-conflict">
            在途执行凭据 {{ c.conflict.executedTaskIds.length }} 笔（回执待回传 {{ c.conflict.pendingReceiptTaskIds.length }}）
            · 未执行任务 {{ c.conflict.unexecutedTaskIds.length }} 项
          </span>
          <span v-if="c.settlement" class="wf-check ok">{{ c.settlement.summary }}</span>
        </div>
        <div class="wf-case-actions">
          <span class="wf-badge" :class="c.status === '已交割' ? 'ok' : 'pending'">{{ c.status }}</span>
          <button
            v-if="c.status === '待交割'"
            class="btn primary"
            type="button"
            :data-testid="`pest-settle-${c.caseId}`"
            @click="settleCase(c.caseId)"
          >
            办理撤回交割
          </button>
        </div>
      </article>
      <p v-if="message" class="wf-message ok" data-testid="pest-panel-message">{{ message }}</p>
      <p v-if="error" class="wf-message bad" data-testid="pest-panel-error">{{ error }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'

import { listEntries } from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import {
  ASSESSMENT_RULE_VERSION,
  resolveAssessmentBasis,
  verifyAssessmentBasis,
} from '@/services/assessment-basis'
import type { AssessmentBasis, BasisVerification, PestSeverity } from '@/services/assessment-basis'
import {
  PROTECTION_CHANGED_EVENT,
  listWithdrawalCases,
  settleWithdrawal,
} from '@/services/protection-service'
import type { WithdrawalCase } from '@/domain/protection'

interface AssessmentItem {
  row: EntryRow
  basis: AssessmentBasis
}

const ruleVersion = ASSESSMENT_RULE_VERSION
const assessments = ref<AssessmentItem[]>([])
const checks = reactive<Record<number, BasisVerification>>({})
const cases = ref<WithdrawalCase[]>([])
const message = ref('')
const error = ref('')

function severityClass(severity: PestSeverity | null): string {
  if (severity === '重度') return 'sev-high'
  if (severity === '中度') return 'sev-mid'
  return 'sev-low'
}

function load(): void {
  const payload = listEntries('pest')
  assessments.value = payload.items.map((row) => ({ row, basis: resolveAssessmentBasis(row) }))
  cases.value = listWithdrawalCases()
}

function verifyRow(item: AssessmentItem): void {
  checks[Number(item.row.id)] = verifyAssessmentBasis(item.basis)
}

function settleCase(caseId: string): void {
  error.value = ''
  message.value = ''
  const result = settleWithdrawal(caseId)
  if (!result.ok) {
    error.value = result.message
    return
  }
  message.value = result.message
  load()
}

function onWorkflowChanged(): void {
  load()
}

onMounted(() => {
  load()
  window.addEventListener(PROTECTION_CHANGED_EVENT, onWorkflowChanged)
})

onBeforeUnmount(() => {
  window.removeEventListener(PROTECTION_CHANGED_EVENT, onWorkflowChanged)
})
</script>
