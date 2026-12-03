<template>
  <section class="wf-panel" data-testid="protection-panel">
    <div class="wf-panel-head">
      <div>
        <h3 class="wf-title">植保领用 · 现场执行回执 · 撤回交割</h3>
        <p class="wf-hint">
          领用按病虫害记录实际采用的病情评估依据生成任务并快照依据；点「执行确认」即把执行凭据正式登记到本机，
          回执未到达也不影响凭据。手机休眠重开后可续接凭据、补登历史回执；原评估撤回后，未执行任务退出可办清单，
          已实际执行的处置仍按原评估依据回查。本机设备：<code>{{ deviceId }}</code>
        </p>
      </div>
      <div class="wf-head-actions">
        <button class="btn" type="button" data-testid="simulate-reopen" @click="simulateReopen">
          休眠重开（恢复本机现场）
        </button>
      </div>
    </div>

    <p v-if="message" class="wf-message ok" data-testid="protection-message">{{ message }}</p>
    <p v-if="error" class="wf-message bad" data-testid="protection-error">{{ error }}</p>

    <!-- 1. 选择病情评估依据发起领用 -->
    <section class="wf-subsection" data-testid="requisition-sources">
      <h4 class="wf-subtitle">① 按病情评估依据发起植保领用</h4>
      <div class="table-scroll">
        <table class="data-table wf-table">
          <thead>
            <tr>
              <th>评估登记编号</th>
              <th>病虫种类</th>
              <th>发生程度</th>
              <th>同源建议（按原依据）</th>
              <th>评估状态</th>
              <th>领用</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="source in sources"
              :key="String(source.row.id)"
              :data-testid="`requisition-source-${source.row.id}`"
            >
              <td>{{ source.row['登记编号'] || `虫害#${source.row.id}` }}</td>
              <td>{{ source.basis.pestType || '—' }}</td>
              <td>
                <span v-if="source.basis.valid" class="wf-badge" :class="severityClass(source.basis.severity)">
                  {{ source.basis.severity }}
                </span>
                <span v-else class="wf-badge invalid">无有效程度</span>
              </td>
              <td class="wf-recommendations">{{ source.basis.recommendations.join('、') || '—' }}</td>
              <td>{{ source.row.status }}</td>
              <td>
                <button
                  class="btn primary"
                  type="button"
                  :data-testid="`requisition-${source.row.id}`"
                  :disabled="!source.canRequisition"
                  :title="source.disabledReason"
                  @click="createRequisition(Number(source.row.id))"
                >
                  发起领用
                </button>
                <small v-if="!source.canRequisition" class="wf-muted wf-block">{{ source.disabledReason }}</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 2. 可办清单 -->
    <section class="wf-subsection" data-testid="doable-list">
      <h4 class="wf-subtitle">② 可办清单（未执行的建议任务）</h4>
      <div v-if="doable.length" class="table-scroll">
        <table class="data-table wf-table">
          <thead>
            <tr>
              <th>任务编号</th>
              <th>领用单</th>
              <th>来源评估</th>
              <th>等级</th>
              <th>建议措施</th>
              <th>依据版本</th>
              <th>现场操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="task in doable" :key="task.taskId" :data-testid="`doable-task-${task.taskId}`">
              <td>{{ task.taskId }}</td>
              <td>{{ task.requisitionId }}</td>
              <td>{{ task.pestRegistrationNo || `虫害#${task.pestSourceId}` }}<br /><small class="wf-muted">{{ task.pestType }}</small></td>
              <td><span class="wf-badge" :class="severityClass(task.basis.severity)">{{ task.basis.severity }}</span></td>
              <td>{{ task.measure }}</td>
              <td><small class="wf-muted">{{ task.basis.ruleVersion }}</small></td>
              <td>
                <button
                  class="btn primary"
                  type="button"
                  :data-testid="`confirm-${task.taskId}`"
                  :disabled="busyTask === task.taskId"
                  @click="confirmTask(task)"
                >
                  执行确认
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="wf-empty" data-testid="doable-empty">
        可办清单为空：没有待执行且来源评估有效的建议任务（未执行任务在原评估撤回后已退出）。
      </p>
    </section>

    <!-- 3. 执行登记核对 -->
    <section class="wf-subsection" data-testid="execution-registry">
      <h4 class="wf-subtitle">③ 执行登记核对（哪笔执行已正式登记）</h4>
      <div v-if="registry.length" class="table-scroll">
        <table class="data-table wf-table">
          <thead>
            <tr>
              <th>执行凭据</th>
              <th>措施 / 任务</th>
              <th>来源评估依据</th>
              <th>确认时间 / 人员 / 设备</th>
              <th>登记与回执状态</th>
              <th>回执与续接</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="task in registry" :key="task.taskId" :data-testid="`execution-row-${task.taskId}`">
              <td class="wf-basis-id">
                {{ task.execution!.credentialId }}
                <br /><span class="wf-badge ok">已正式登记</span>
              </td>
              <td>
                {{ task.execution!.appliedMeasure }}
                <br /><small class="wf-muted">{{ task.taskId }} · {{ task.measure }}</small>
                <br /><small v-if="task.execution!.pesticideName" class="wf-muted">
                  {{ task.execution!.pesticideName }}<span v-if="task.execution!.dosage"> · {{ task.execution!.dosage }}</span>
                </small>
              </td>
              <td>
                {{ task.pestRegistrationNo || `虫害#${task.pestSourceId}` }}
                <br /><small class="wf-muted">{{ task.basis.basisId }}</small>
              </td>
              <td>
                {{ task.execution!.confirmedAt }}
                <br /><small class="wf-muted">{{ task.execution!.confirmedBy }} · {{ task.execution!.deviceId }}</small>
                <br /><small v-if="task.execution!.resumedAt" class="wf-muted">重开续接于 {{ task.execution!.resumedAt }}</small>
              </td>
              <td>
                <span class="wf-badge" :class="task.execution!.receiptState === '已回执' ? 'ok' : 'pending'">
                  {{ task.execution!.receiptState === '已回执' ? '回执已登记' : '回执待回传' }}
                </span>
                <div v-if="task.execution!.receiptState === '已回执'" class="wf-receipt-meta">
                  {{ task.execution!.receiptNo }} · {{ task.execution!.receiptSource }}<br />
                  <small class="wf-muted">{{ task.execution!.receiptRegisteredAt }}</small>
                </div>
                <div v-else class="wf-receipt-meta">
                  <button class="link" type="button" :data-testid="`resume-${task.taskId}`" @click="resumeTask(task)">
                    续接执行凭据
                  </button>
                </div>
              </td>
              <td>
                <template v-if="task.execution!.receiptState === '待回执'">
                  <input
                    v-model="receiptInputs[task.taskId]"
                    class="wf-input"
                    type="text"
                    :data-testid="`receipt-no-${task.taskId}`"
                    placeholder="回执编号（可选）"
                  />
                  <div class="wf-row-actions">
                    <button class="btn" type="button" :data-testid="`receipt-${task.taskId}`" @click="registerReceipt(task, false)">
                      登记回执
                    </button>
                    <button class="btn" type="button" :data-testid="`historical-receipt-${task.taskId}`" @click="registerReceipt(task, true)">
                      补登历史回执
                    </button>
                  </div>
                </template>
                <small v-else class="wf-muted">回执齐备，处置可按原评估依据回查</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="wf-empty" data-testid="execution-empty">暂无已确认的执行凭据。</p>
    </section>

    <!-- 4. 撤回冲突与交割 -->
    <section class="wf-subsection" data-testid="withdrawal-cases">
      <h4 class="wf-subtitle">④ 原评估撤回冲突 · 撤回交割</h4>
      <div v-if="cases.length">
        <article
          v-for="c in cases"
          :key="c.caseId"
          class="wf-case-card"
          :data-testid="`case-card-${c.caseId}`"
          :data-status="c.status"
        >
          <div class="wf-case-main">
            <strong>{{ c.pestRegistrationNo || `虫害记录#${c.pestSourceId}` }}（{{ c.pestType }}）</strong>
            <span class="wf-muted">{{ c.caseId }} · 撤回于 {{ c.openedAt }} · {{ c.operator }} · 设备 {{ c.deviceId }}</span>
            <span class="wf-conflict">
              冲突核对：已执行并正式登记 {{ c.conflict.executedTaskIds.length }} 笔
              （回执待回传 {{ c.conflict.pendingReceiptTaskIds.length }}）；未执行 {{ c.conflict.unexecutedTaskIds.length }} 项
            </span>
            <ul v-if="c.settlement" class="wf-outcomes" data-testid="settlement-outcomes">
              <li v-for="outcome in c.settlement.outcomes" :key="outcome.taskId" :data-testid="`outcome-${outcome.taskId}`">
                <span class="wf-badge" :class="outcome.outcome === '执行保留' ? 'ok' : 'exit'">{{ outcome.outcome }}</span>
                {{ outcome.taskId }} · {{ outcome.measure }}
                <template v-if="outcome.credentialId"> · 凭据 {{ outcome.credentialId }}</template>
                <small class="wf-muted"> · 依据 {{ outcome.basisId }}</small>
              </li>
            </ul>
            <span v-if="c.settlement" class="wf-check ok">{{ c.settlement.summary }}</span>
          </div>
          <div class="wf-case-actions">
            <span class="wf-badge" :class="c.status === '已交割' ? 'ok' : 'pending'">{{ c.status }}</span>
            <button
              v-if="c.status === '待交割'"
              class="btn primary"
              type="button"
              :data-testid="`settle-${c.caseId}`"
              @click="settleCase(c.caseId)"
            >
              办理撤回交割
            </button>
          </div>
        </article>
      </div>
      <p v-else class="wf-empty" data-testid="withdrawal-empty">暂无评估撤回案件。</p>
    </section>

    <!-- 5. 领用单与依据回查 -->
    <section class="wf-subsection" data-testid="requisition-list">
      <h4 class="wf-subtitle">⑤ 领用单与病情评估依据回查</h4>
      <div v-if="requisitions.length" class="wf-requisition-grid">
        <article v-for="r in requisitions" :key="r.requisitionId" class="wf-req-card" :data-testid="`requisition-card-${r.requisitionId}`">
          <div class="wf-req-head">
            <strong>{{ r.requisitionId }}</strong>
            <span class="wf-badge ok">已领用</span>
          </div>
          <p class="wf-req-line">来源：{{ r.pestRegistrationNo || `虫害#${r.pestSourceId}` }} · {{ r.pestType }} · 领用时刻状态「{{ r.sourceStatusAtRequisition }}」</p>
          <p class="wf-req-line">依据：<code>{{ r.basis.basisId }}</code>（{{ r.basis.ruleVersion }}）</p>
          <p class="wf-req-line">等级：<span class="wf-badge" :class="severityClass(r.basis.severity)">{{ r.basis.severity ?? '无有效程度' }}</span></p>
          <p class="wf-req-line">同源建议：{{ r.basis.recommendations.join('、') }}</p>
          <p class="wf-muted">领用人 {{ r.operator }} · 设备 {{ r.deviceId }} · {{ r.createdAt }} · 任务 {{ r.taskIds.length }} 项</p>
          <button class="link" type="button" :data-testid="`verify-requisition-${r.requisitionId}`" @click="checkRequisition(r.requisitionId)">
            核对评估依据
          </button>
          <div
            v-if="reqChecks[r.requisitionId]"
            class="wf-check"
            :class="reqChecks[r.requisitionId]!.consistent ? 'ok' : 'bad'"
            :data-testid="`requisition-check-${r.requisitionId}`"
          >
            <template v-if="reqChecks[r.requisitionId]!.consistent">✓ 领用单依据与全部任务快照均可按统一规则原样复算</template>
            <template v-else>{{ reqChecks[r.requisitionId]!.basisCheck.issues.join('；') }}</template>
          </div>
        </article>
      </div>
      <p v-else class="wf-empty">尚未发起植保领用。</p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'

import { listEntries } from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import { resolveAssessmentBasis } from '@/services/assessment-basis'
import type { AssessmentBasis, PestSeverity } from '@/services/assessment-basis'
import { getDeviceId } from '@/data/protection-store'
import {
  PROTECTION_CHANGED_EVENT,
  confirmExecution,
  listDoableTasks,
  listExecutionRegistry,
  listRequisitions,
  listWithdrawalCases,
  registerExecutionReceipt,
  registerHistoricalReceipt,
  reopenProtectionWorkflow,
  requisitionFromPest,
  resumeExecution,
  settleWithdrawal,
  verifyRequisitionBasis,
} from '@/services/protection-service'
import type { RequisitionBasisCheck } from '@/services/protection-service'
import type { ProtectionRequisition, ProtectionTask, WithdrawalCase } from '@/domain/protection'

interface SourceOption {
  row: EntryRow
  basis: AssessmentBasis
  canRequisition: boolean
  disabledReason: string
}

const deviceId = getDeviceId()
const sources = ref<SourceOption[]>([])
const doable = ref<ProtectionTask[]>([])
const registry = ref<ProtectionTask[]>([])
const cases = ref<WithdrawalCase[]>([])
const requisitions = ref<ProtectionRequisition[]>([])
const receiptInputs = reactive<Record<string, string>>({})
const reqChecks = reactive<Record<string, RequisitionBasisCheck>>({})
const message = ref('')
const error = ref('')
const busyTask = ref('')

function severityClass(severity: PestSeverity | null): string {
  if (severity === '重度') return 'sev-high'
  if (severity === '中度') return 'sev-mid'
  return 'sev-low'
}

function load(): void {
  const payload = listEntries('pest')
  sources.value = payload.items.map((row) => {
    const basis = resolveAssessmentBasis(row)
    let canRequisition = true
    let disabledReason = ''
    if (!basis.valid) {
      canRequisition = false
      disabledReason = '无有效发生程度：历史记录保持可读，但不能作为领用依据'
    } else if (String(row.status) === '已撤回') {
      canRequisition = false
      disabledReason = '原评估已撤回，不能以撤回依据发起领用'
    }
    return { row, basis, canRequisition, disabledReason }
  })
  doable.value = listDoableTasks()
  registry.value = listExecutionRegistry()
  cases.value = listWithdrawalCases()
  requisitions.value = listRequisitions()
}

function flash(text: string): void {
  message.value = text
  error.value = ''
}

function fail(text: string): void {
  error.value = text
  message.value = ''
}

function createRequisition(pestId: number): void {
  const result = requisitionFromPest(pestId, { deviceId })
  if (!result.ok) {
    fail(result.message)
    return
  }
  flash(result.message)
  load()
}

function confirmTask(task: ProtectionTask): void {
  busyTask.value = task.taskId
  try {
    const result = confirmExecution(task.taskId, { deviceId, operator: task.operator })
    if (!result.ok) {
      fail(result.message)
      return
    }
    flash(result.message)
    load()
  } finally {
    busyTask.value = ''
  }
}

function registerReceipt(task: ProtectionTask, historical: boolean): void {
  const receiptNo = receiptInputs[task.taskId]?.trim() || undefined
  const result = historical
    ? registerHistoricalReceipt(task.taskId, { receiptNo })
    : registerExecutionReceipt(task.taskId, { receiptNo })
  if (!result.ok) {
    fail(result.message)
    return
  }
  flash(result.message)
  receiptInputs[task.taskId] = ''
  load()
}

function resumeTask(task: ProtectionTask): void {
  const result = resumeExecution(task.taskId)
  if (!result.ok) {
    fail(result.message)
    return
  }
  flash(result.message)
  load()
}

function settleCase(caseId: string): void {
  const result = settleWithdrawal(caseId)
  if (!result.ok) {
    fail(result.message)
    return
  }
  flash(result.message)
  load()
}

function checkRequisition(requisitionId: string): void {
  const check = verifyRequisitionBasis(requisitionId)
  if (check) reqChecks[requisitionId] = check
}

function simulateReopen(): void {
  reopenProtectionWorkflow()
  flash('已模拟手机休眠重开：执行凭据、回执状态与交割记录均从本机存储恢复')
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
