/**
 * 植保领用执行工作流的应用服务：把 `domain/protection` 的纯规则
 * 与 `data/protection-store` 的本机持久化、`api/local-service` 的病虫害状态流转接起来。
 *
 * 所有动作都是同步落盘的（localStorage），因此「执行确认」点击后凭据立即正式登记；
 * 手机休眠重开（页面重载 / `reopenProtectionWorkflow()` 清缓存重读）后状态完整可查。
 */
import { runAction } from '@/api/local-service'
import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  loadProtectionState,
  saveProtectionState,
  resetProtectionState,
  reopenProtectionState,
  getDeviceId,
} from '@/data/protection-store'
import { resolveAssessmentBasis, verifyAssessmentBasis } from '@/services/assessment-basis'
import type { AssessmentBasis, BasisVerification } from '@/services/assessment-basis'
import {
  buildRequisition,
  confirmTaskExecution,
  registerTaskReceipt,
  resumeTaskCredential,
  openWithdrawalCase,
  settleWithdrawalCase,
  selectDoableTasks,
  selectExecutionRegistry,
  getExecutionStatus as getExecutionStatusPure,
} from '@/domain/protection'
import type {
  ProtectionWorkflowState,
  ProtectionTask,
  ProtectionRequisition,
  WithdrawalCase,
  WithdrawalSettlement,
  ExecutionCredential,
  ReceiptSource,
} from '@/domain/protection'

/** 工作流任意变更后在 window 上广播，页面面板据此刷新 */
export const PROTECTION_CHANGED_EVENT = 'field-patrol:protection-workflow-changed'

export interface WorkflowResult<T = Record<string, unknown>> {
  ok: boolean
  message: string
  data?: T
}

export function formatTimestamp(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function emitProtectionChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(PROTECTION_CHANGED_EVENT))
  }
}

export function getProtectionState(): ProtectionWorkflowState {
  return loadProtectionState()
}

/** 测试/重置：清空工作流持久化状态并广播 */
export function resetProtectionWorkflow(): ProtectionWorkflowState {
  const state = resetProtectionState()
  emitProtectionChanged()
  return state
}

/** 模拟手机休眠重开：丢弃缓存、从 localStorage 恢复现场 */
export function reopenProtectionWorkflow(): ProtectionWorkflowState {
  const state = reopenProtectionState()
  emitProtectionChanged()
  return state
}

function currentPestRow(pestId: number): EntryRow | undefined {
  return listRows('pest').find((row) => Number(row.id) === Number(pestId))
}

function defaultOperator(pest?: EntryRow): string {
  const owner = pest ? String(pest['负责人'] ?? '').trim() : ''
  return owner || '植保人员'
}

export interface RequisitionOptions {
  operator?: string
  deviceId?: string
  now?: string
  measures?: string[]
  /** 领用时刻的依据快照时间（默认当前时间） */
  capturedAt?: string
}

export interface RequisitionData {
  requisition: ProtectionRequisition
  tasks: ProtectionTask[]
  basis: AssessmentBasis
}

/** 用指定病虫害评估记录发起植保领用，并记下对应的病情评估依据快照 */
export function requisitionFromPest(
  pestId: number,
  options: RequisitionOptions = {},
): WorkflowResult<RequisitionData> {
  const pest = currentPestRow(pestId)
  if (!pest) {
    return { ok: false, message: `没有找到编号为 ${pestId} 的病虫害记录` }
  }
  const now = options.now ?? formatTimestamp()
  const basis = resolveAssessmentBasis(pest, { capturedAt: options.capturedAt ?? now })
  const result = buildRequisition(loadProtectionState(), {
    pest,
    basis,
    operator: options.operator?.trim() || defaultOperator(pest),
    deviceId: options.deviceId?.trim() || getDeviceId(),
    now,
    measures: options.measures,
  })
  if (!result.ok || !result.data) {
    return { ok: false, message: result.message }
  }
  saveProtectionState(result.data.state)
  emitProtectionChanged()
  return {
    ok: true,
    message: result.message,
    data: { requisition: result.data.requisition, tasks: result.data.tasks, basis },
  }
}

export interface ConfirmExecutionOptions {
  operator?: string
  deviceId?: string
  now?: string
  appliedMeasure?: string
  pesticideName?: string
  dosage?: string
  applicationDate?: string
}

export interface ConfirmExecutionData {
  task: ProtectionTask
  credential: ExecutionCredential
  duplicated: boolean
}

/** 现场执行确认：正式登记执行凭据（回执可尚未到达），落盘后休眠重开可查 */
export function confirmExecution(
  taskId: string,
  options: ConfirmExecutionOptions = {},
): WorkflowResult<ConfirmExecutionData> {
  const state = loadProtectionState()
  const task = state.tasks.find((item) => item.taskId === taskId)
  if (!task) return { ok: false, message: `没有找到任务 ${taskId}` }
  const pest = currentPestRow(task.pestSourceId)
  const now = options.now ?? formatTimestamp()
  const result = confirmTaskExecution(state, taskId, {
    operator: options.operator?.trim() || task.operator || defaultOperator(pest),
    deviceId: options.deviceId?.trim() || getDeviceId(),
    now,
    appliedMeasure: options.appliedMeasure,
    pesticideName: options.pesticideName,
    dosage: options.dosage,
    applicationDate: options.applicationDate,
  })
  if (!result.ok || !result.data) return { ok: false, message: result.message }
  if (!result.data.duplicated) {
    saveProtectionState(result.data.state)
  }
  emitProtectionChanged()
  return {
    ok: true,
    message: result.message,
    data: { task: result.data.task, credential: result.data.credential, duplicated: result.data.duplicated },
  }
}

export interface ReceiptOptions {
  receiptNo?: string
  now?: string
  source?: ReceiptSource
  operator?: string
}

/** 登记在线执行回执 */
export function registerExecutionReceipt(
  taskId: string,
  options: ReceiptOptions = {},
): WorkflowResult<{ task: ProtectionTask; credential: ExecutionCredential }> {
  return applyReceipt(taskId, { ...options, source: options.source ?? '在线回执' })
}

/** 手机重开后为已实际完成、但回执此前未显示的处置补登历史回执 */
export function registerHistoricalReceipt(
  taskId: string,
  options: Omit<ReceiptOptions, 'source'> = {},
): WorkflowResult<{ task: ProtectionTask; credential: ExecutionCredential }> {
  return applyReceipt(taskId, { ...options, source: '历史回执补登记' })
}

function applyReceipt(
  taskId: string,
  options: ReceiptOptions,
): WorkflowResult<{ task: ProtectionTask; credential: ExecutionCredential }> {
  const result = registerTaskReceipt(loadProtectionState(), taskId, {
    now: options.now ?? formatTimestamp(),
    receiptNo: options.receiptNo,
    source: options.source,
  })
  if (!result.ok || !result.data) return { ok: false, message: result.message }
  saveProtectionState(result.data.state)
  emitProtectionChanged()
  return { ok: true, message: result.message, data: { task: result.data.task, credential: result.data.credential } }
}

/** 休眠重开后续接合法执行凭据 */
export function resumeExecution(taskId: string, now?: string): WorkflowResult<{ task: ProtectionTask; credential: ExecutionCredential }> {
  const result = resumeTaskCredential(loadProtectionState(), taskId, now ?? formatTimestamp())
  if (!result.ok || !result.data) return { ok: false, message: result.message }
  saveProtectionState(result.data.state)
  emitProtectionChanged()
  return { ok: true, message: result.message, data: { task: result.data.task, credential: result.data.credential } }
}

export interface WithdrawOptions {
  reason?: string
  operator?: string
  deviceId?: string
  now?: string
}

export interface WithdrawPestData {
  pestAction: { ok: boolean; message: string }
  withdrawalCase: WithdrawalCase
}

/**
 * 从病虫害评估页面撤回原评估：先走统一动作流转把 pest 记录置为「已撤回」，
 * 再登记在途执行/未执行冲突案（待交割）。
 */
export function withdrawPestAssessment(pestId: number, options: WithdrawOptions = {}): WorkflowResult<WithdrawPestData> {
  const pestBefore = currentPestRow(pestId)
  if (!pestBefore) return { ok: false, message: `没有找到编号为 ${pestId} 的病虫害记录` }

  const pestAction = runAction('pest', pestId, '撤回记录')
  if (!pestAction.ok) {
    return { ok: false, message: pestAction.message }
  }
  const pestAfter = currentPestRow(pestId) ?? pestBefore
  const now = options.now ?? formatTimestamp()
  const result = openWithdrawalCase(loadProtectionState(), pestAfter, {
    reason: options.reason?.trim() || '评估页面提交原评估撤回',
    operator: options.operator?.trim() || defaultOperator(pestAfter),
    deviceId: options.deviceId?.trim() || getDeviceId(),
    now,
  })
  if (!result.ok || !result.data) return { ok: false, message: result.message }
  if (!result.data.duplicated) {
    saveProtectionState(result.data.state)
  }
  emitProtectionChanged()
  return {
    ok: true,
    message: `${pestAction.message}；${result.message}`,
    data: { pestAction: { ok: pestAction.ok, message: pestAction.message }, withdrawalCase: result.data.case },
  }
}

/** 仅为已被通用动作撤回的评估补登冲突案（例如直接调用 local-service 撤回后） */
export function recordWithdrawalCase(pestId: number, options: WithdrawOptions = {}): WorkflowResult<{ withdrawalCase: WithdrawalCase }> {
  const pest = currentPestRow(pestId)
  if (!pest) return { ok: false, message: `没有找到编号为 ${pestId} 的病虫害记录` }
  const now = options.now ?? formatTimestamp()
  const result = openWithdrawalCase(loadProtectionState(), pest, {
    reason: options.reason?.trim() || '原病情评估被撤回',
    operator: options.operator?.trim() || defaultOperator(pest),
    deviceId: options.deviceId?.trim() || getDeviceId(),
    now,
  })
  if (!result.ok || !result.data) return { ok: false, message: result.message }
  if (!result.data.duplicated) saveProtectionState(result.data.state)
  emitProtectionChanged()
  return { ok: true, message: result.message, data: { withdrawalCase: result.data.case } }
}

export interface SettleOptions {
  operator?: string
  now?: string
}

/** 单独办理撤回交割：已执行保留凭据，未执行退出可办清单 */
export function settleWithdrawal(
  caseIdOrPestId: string | number,
  options: SettleOptions = {},
): WorkflowResult<{ withdrawalCase: WithdrawalCase; settlement: WithdrawalSettlement }> {
  const result = settleWithdrawalCase(loadProtectionState(), caseIdOrPestId, {
    operator: options.operator?.trim() || '植保人员',
    now: options.now ?? formatTimestamp(),
  })
  if (!result.ok || !result.data) return { ok: false, message: result.message }
  saveProtectionState(result.data.state)
  emitProtectionChanged()
  return {
    ok: true,
    message: result.message,
    data: { withdrawalCase: result.data.case, settlement: result.data.settlement },
  }
}

/** 撤回并立即交割的组合动作（需要一次性完成时使用） */
export function withdrawAndSettlePestAssessment(
  pestId: number,
  options: WithdrawOptions & SettleOptions = {},
): WorkflowResult<WithdrawPestData & { settlement?: WithdrawalSettlement }> {
  const withdrawn = withdrawPestAssessment(pestId, options)
  if (!withdrawn.ok || !withdrawn.data) return { ok: false, message: withdrawn.message }
  const settled = settleWithdrawal(withdrawn.data.withdrawalCase.caseId, {
    operator: options.operator,
    now: options.now ? options.now : undefined,
  })
  if (!settled.ok || !settled.data) {
    return { ok: false, message: `撤回已登记，但交割失败：${settled.message}`, data: withdrawn.data }
  }
  return {
    ok: true,
    message: `${withdrawn.message}；${settled.message}`,
    data: { ...withdrawn.data, settlement: settled.data.settlement },
  }
}

// ---------- 查询/核对 ----------

/** 可办清单：待执行且来源评估未撤回的任务 */
export function listDoableTasks(): ProtectionTask[] {
  return selectDoableTasks(loadProtectionState(), listRows('pest'))
}

/** 执行登记核对表：所有已正式登记的执行凭据对应任务 */
export function listExecutionRegistry(): ProtectionTask[] {
  return selectExecutionRegistry(loadProtectionState())
}

/** 扁平化的执行凭据清单（便于按凭据号核对/回执） */
export function listExecutionCredentials(): ExecutionCredential[] {
  return listExecutionRegistry()
    .map((task) => task.execution)
    .filter((credential): credential is ExecutionCredential => Boolean(credential?.formallyRegistered))
}

/** 按凭据编号查找执行凭据及其任务 */
export function findExecutionCredential(credentialId: string): { task: ProtectionTask; credential: ExecutionCredential } | null {
  for (const task of loadProtectionState().tasks) {
    if (task.execution?.credentialId === credentialId) {
      return { task, credential: task.execution }
    }
  }
  return null
}

export function listProtectionTasks(): ProtectionTask[] {
  return [...loadProtectionState().tasks]
}

export function listRequisitions(): ProtectionRequisition[] {
  return [...loadProtectionState().requisitions].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
}

export function listWithdrawalCases(): WithdrawalCase[] {
  return [...loadProtectionState().cases].sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1))
}

export function getProtectionTask(taskId: string): ProtectionTask | undefined {
  return loadProtectionState().tasks.find((task) => task.taskId === taskId)
}

export function getExecutionStatus(taskId: string) {
  return getExecutionStatusPure(loadProtectionState(), taskId)
}

/** 核对单个任务快照依据能否按统一规则原样复算（已执行处置回查入口） */
export function verifyTaskBasis(taskId: string): BasisVerification | null {
  const task = getProtectionTask(taskId)
  return task ? verifyAssessmentBasis(task.basis) : null
}

export interface RequisitionBasisCheck {
  requisitionId: string
  consistent: boolean
  basisCheck: BasisVerification
  taskChecks: Array<{ taskId: string; measure: string; consistent: boolean; issues: string[] }>
}

/** 核对领用单依据及其全部任务快照是否同源、可复算 */
export function verifyRequisitionBasis(requisitionId: string): RequisitionBasisCheck | null {
  const state = loadProtectionState()
  const requisition = state.requisitions.find((item) => item.requisitionId === requisitionId)
  if (!requisition) return null
  const basisCheck = verifyAssessmentBasis(requisition.basis)
  const taskChecks = state.tasks
    .filter((task) => task.requisitionId === requisitionId)
    .map((task) => {
      const check = verifyAssessmentBasis(task.basis)
      const sameSnapshot =
        task.basis.basisId === requisition.basis.basisId &&
        task.basis.severity === requisition.basis.severity &&
        task.basis.recommendations.join('|') === requisition.basis.recommendations.join('|')
      return {
        taskId: task.taskId,
        measure: task.measure,
        consistent: check.consistent && sameSnapshot,
        issues: [...check.issues, ...(sameSnapshot ? [] : ['任务依据快照与领用单依据不一致'])],
      }
    })
  return {
    requisitionId,
    consistent: basisCheck.consistent && taskChecks.every((item) => item.consistent),
    basisCheck,
    taskChecks,
  }
}

/**
 * 兼容性别名：与叙事/测试中可能使用的动词命名对齐，行为与上面的主入口完全一致。
 */
export const createRequisition = requisitionFromPest
export const requisitionPestAssessment = requisitionFromPest
export const getDoableTasks = listDoableTasks
export const confirmProtectionExecution = confirmExecution
export const registerReceipt = registerExecutionReceipt
export const withdrawAssessment = withdrawPestAssessment
export const openWithdrawalCaseForPestRecord = recordWithdrawalCase
export const processWithdrawalSettlement = settleWithdrawal
export const settleWithdrawalCaseAction = settleWithdrawal
export const verifyAssessmentBasisForTask = verifyTaskBasis
export const verifyRequisition = verifyRequisitionBasis
