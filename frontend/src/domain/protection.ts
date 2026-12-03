/**
 * 植保领用 → 现场执行确认 → 回执 → 原评估撤回冲突 → 撤回交割 的领域模型与纯规则。
 *
 * 设计要点（对应本次重构的业务约定）：
 *  1. 领用单与每个任务都快照一份 `AssessmentBasis`，等级与建议同源、可按原依据回查；
 *  2. 点「执行确认」即在本机正式登记执行凭据（`formallyRegistered=true`），
 *     此时回执可能尚未到达（`receiptState='待回执'`），休眠重开后凭据仍可续接、
 *     已实际完成的处置仍可补登历史回执；
 *  3. 原评估撤回会登记一个「撤回冲突案」：已确认执行的任务保留凭据，
 *     未执行的任务在交割后退出可办清单；
 *  4. 撤回交割是单独办理的动作，逐任务给出「执行保留 / 未执行退出」结果。
 */
import type { EntryRow } from '@/data/types'
import type { AssessmentBasis } from '@/services/assessment-basis'

/** 任务状态机：待执行 → 执行确认在途 → 回执已登记；分支：已退出 */
export type ProtectionTaskStatus = '待执行' | '执行确认在途' | '回执已登记' | '已退出'

/** 回执状态：执行确认后先待回执，回执（含历史补登）到达后已回执 */
export type ReceiptState = '待回执' | '已回执'

export type ReceiptSource = '在线回执' | '历史回执补登记'

/** 一笔现场执行的正式凭据：点击执行确认即本机登记，不依赖回执到达 */
export interface ExecutionCredential {
  credentialId: string
  taskId: string
  /** 实际执行/确认人 */
  confirmedBy: string
  /** 执行确认时间（本机时间字符串，测试可注入） */
  confirmedAt: string
  /** 发起操作的手机设备标识（同一手机的领用/执行/撤回可据此核对） */
  deviceId: string
  /** 实际施用的措施（默认取建议措施文本） */
  appliedMeasure: string
  /** 可选：关联的药剂与用量 */
  pesticideName?: string
  dosage?: string
  applicationDate?: string
  /** 关联写入的植保措施记录 id（若在确认时补录了防治记录） */
  treatmentRowId?: number
  /** 凭据是否已正式登记（点击确认即为 true；回执状态另计） */
  formallyRegistered: boolean
  receiptState: ReceiptState
  receiptNo?: string
  receiptSource?: ReceiptSource
  receiptRegisteredAt?: string
  /** 休眠重开后续接凭据的记录时间 */
  resumedAt?: string
}

export interface ProtectionTask {
  taskId: string
  requisitionId: string
  /** 来源病虫害记录 id（pest 模块 EntryRow.id） */
  pestSourceId: number
  pestRegistrationNo: string
  pestType: string
  /** 领用时刻快照的病情评估依据（等级+建议同源，撤回后仍可回查） */
  basis: AssessmentBasis
  /** 该任务对应的具体建议措施（取自 basis.recommendations 同一条规则） */
  measure: string
  measureIndex: number
  status: ProtectionTaskStatus
  createdAt: string
  operator: string
  execution: ExecutionCredential | null
  /** 退出可办清单的原因（未执行且原评估撤回交割） */
  exitReason?: string
  settlementId?: string
}

export interface ProtectionRequisition {
  requisitionId: string
  /** 领用所依据的病虫害记录 */
  pestSourceId: number
  pestRegistrationNo: string
  pestType: string
  /** 领用时记下的病情评估依据快照 */
  basis: AssessmentBasis
  operator: string
  deviceId: string
  createdAt: string
  taskIds: string[]
  /** 领用时来源评估的状态留痕 */
  sourceStatusAtRequisition: string
}

export interface WithdrawalConflictSnapshot {
  /** 已点执行确认、持有正式凭据的任务（含回执在途） */
  executedTaskIds: string[]
  /** 其中回执尚未到达的凭据 */
  pendingReceiptTaskIds: string[]
  /** 尚未执行、仍在可办集合的任务 */
  unexecutedTaskIds: string[]
}

export type WithdrawalCaseStatus = '待交割' | '已交割'

export interface WithdrawalOutcome {
  taskId: string
  measure: string
  /** 执行保留：已实际执行，凭据与原依据保留可回查 */
  outcome: '执行保留' | '未执行退出'
  credentialId?: string
  basisId: string
}

export interface WithdrawalSettlement {
  settlementId: string
  caseId: string
  pestSourceId: number
  pestRegistrationNo: string
  settledAt: string
  operator: string
  outcomes: WithdrawalOutcome[]
  summary: string
}

export interface WithdrawalCase {
  caseId: string
  pestSourceId: number
  pestRegistrationNo: string
  pestType: string
  reason: string
  operator: string
  deviceId: string
  openedAt: string
  status: WithdrawalCaseStatus
  conflict: WithdrawalConflictSnapshot
  settlement?: WithdrawalSettlement
}

export interface ProtectionEvent {
  id: number
  at: string
  type: string
  message: string
  refId?: string
}

export interface ProtectionWorkflowState {
  version: 1
  /** 单调序号，用于生成各类业务编号与事件 id */
  seq: number
  requisitions: ProtectionRequisition[]
  tasks: ProtectionTask[]
  cases: WithdrawalCase[]
  events: ProtectionEvent[]
}

export function createWorkflowState(): ProtectionWorkflowState {
  return { version: 1, seq: 0, requisitions: [], tasks: [], cases: [], events: [] }
}

export interface DomainResult<T> {
  ok: boolean
  message: string
  data?: T
}

function nextEventId(state: ProtectionWorkflowState): number {
  state.seq += 1
  return state.seq
}

/** 各业务实体按自身集合顺序编号（LY/PT/EX/WD/JS 各自从 0001 起） */
function numbered(prefix: string, ordinal: number): string {
  return `${prefix}-${String(ordinal).padStart(4, '0')}`
}

function appendEvent(
  state: ProtectionWorkflowState,
  at: string,
  type: string,
  message: string,
  refId?: string,
): void {
  state.events.push({ id: nextEventId(state), at, type, message, refId })
}

export interface RequisitionInput {
  pest: EntryRow
  basis: AssessmentBasis
  operator: string
  deviceId: string
  now: string
  /** 可选：只领用依据中的部分建议；缺省领用全部同源建议 */
  measures?: string[]
}

export interface RequisitionBuilt {
  state: ProtectionWorkflowState
  requisition: ProtectionRequisition
  tasks: ProtectionTask[]
}

/**
 * 领用植保建议：校验依据有效且来源评估未撤回，
 * 把同一套依据下的每条建议展开为一个可办任务，并快照评估依据。
 */
export function buildRequisition(
  current: ProtectionWorkflowState,
  input: RequisitionInput,
): DomainResult<RequisitionBuilt> {
  const { pest, basis, operator, deviceId, now } = input
  const pestId = Number(pest.id)
  if (!Number.isFinite(pestId)) {
    return { ok: false, message: '病虫害记录编号无效，不能发起植保领用' }
  }
  if (!basis.valid || !basis.severity) {
    return { ok: false, message: '该病虫害记录没有有效发生程度，不能作为植保领用依据（历史记录保持可读，但不按轻度重新确认）' }
  }
  if (String(pest.status) === '已撤回') {
    return { ok: false, message: `原评估 ${String(pest['登记编号'] ?? pestId)} 已撤回，未执行的建议不能以撤回依据发起领用` }
  }
  const allowed = new Set(basis.recommendations)
  const measures = (input.measures && input.measures.length ? input.measures : basis.recommendations).map((m) => m.trim())
  const invalidMeasure = measures.find((m) => !allowed.has(m))
  if (invalidMeasure) {
    return { ok: false, message: `措施「${invalidMeasure}」不在该评估依据（${basis.ruleVersion}）的同源建议内` }
  }
  if (!measures.length) {
    return { ok: false, message: '没有可领用的建议措施' }
  }

  const state: ProtectionWorkflowState = structuredCloneSafe(current)
  const requisitionId = numbered('LY', state.requisitions.length + 1)
  const createdAt = now
  const requisition: ProtectionRequisition = {
    requisitionId,
    pestSourceId: pestId,
    pestRegistrationNo: String(pest['登记编号'] ?? ''),
    pestType: basis.pestType || String(pest['病虫种类'] ?? ''),
    basis: cloneBasis(basis, now),
    operator,
    deviceId,
    createdAt,
    taskIds: [],
    sourceStatusAtRequisition: String(pest.status ?? ''),
  }

  const tasks: ProtectionTask[] = measures.map((measure, index) => {
    const taskId = numbered('PT', state.tasks.length + index + 1)
    requisition.taskIds.push(taskId)
    return {
      taskId,
      requisitionId,
      pestSourceId: pestId,
      pestRegistrationNo: requisition.pestRegistrationNo,
      pestType: requisition.pestType,
      basis: requisition.basis,
      measure,
      measureIndex: index,
      status: '待执行',
      createdAt,
      operator,
      execution: null,
    }
  })

  state.requisitions.push(requisition)
  state.tasks.push(...tasks)
  appendEvent(
    state,
    now,
    'requisition',
    `植保领用 ${requisitionId}：依据 ${basis.basisId}（${basis.severity}）展开 ${tasks.length} 项建议任务`,
    requisitionId,
  )
  return { ok: true, message: `已按${basis.severity}评估依据领用 ${tasks.length} 项措施`, data: { state, requisition, tasks } }
}

function cloneBasis(basis: AssessmentBasis, capturedAt: string): AssessmentBasis {
  return {
    ...basis,
    recommendations: [...basis.recommendations],
    capturedAt,
    source: basis.source ? { ...basis.source } : null,
  }
}

export interface ExecutionConfirmInput {
  operator: string
  deviceId: string
  now: string
  appliedMeasure?: string
  pesticideName?: string
  dosage?: string
  applicationDate?: string
  treatmentRowId?: number
}

export interface ExecutionConfirmed {
  state: ProtectionWorkflowState
  task: ProtectionTask
  credential: ExecutionCredential
  duplicated: boolean
}

/**
 * 现场执行确认：立即登记正式执行凭据（回执可在途）。
 * 对已确认的任务幂等返回既有凭据，便于休眠重开后安全续接，不重复登记。
 */
export function confirmTaskExecution(
  current: ProtectionWorkflowState,
  taskId: string,
  input: ExecutionConfirmInput,
): DomainResult<ExecutionConfirmed> {
  const task = current.tasks.find((item) => item.taskId === taskId)
  if (!task) return { ok: false, message: `没有找到可执行任务 ${taskId}` }
  if (task.status === '已退出') {
    return { ok: false, message: `任务 ${taskId} 已随原评估撤回退出可办清单，不能再确认执行` }
  }
  if (task.execution?.formallyRegistered) {
    return {
      ok: true,
      message: `执行凭据 ${task.execution.credentialId} 已正式登记（${task.execution.receiptState}）`,
      data: { state: current, task, credential: task.execution, duplicated: true },
    }
  }

  const state = structuredCloneSafe(current)
  const target = state.tasks.find((item) => item.taskId === taskId)!
  const credentialOrdinal = state.tasks.filter((item) => item.execution?.formallyRegistered).length + 1
  const credentialId = numbered('EX', credentialOrdinal)
  const credential: ExecutionCredential = {
    credentialId,
    taskId,
    confirmedBy: input.operator || task.operator,
    confirmedAt: input.now,
    deviceId: input.deviceId,
    appliedMeasure: input.appliedMeasure?.trim() || task.measure,
    pesticideName: input.pesticideName?.trim() || undefined,
    dosage: input.dosage?.trim() || undefined,
    applicationDate: input.applicationDate?.trim() || undefined,
    treatmentRowId: input.treatmentRowId,
    formallyRegistered: true,
    receiptState: '待回执',
  }
  target.execution = credential
  target.status = '执行确认在途'
  appendEvent(
    state,
    input.now,
    'execution-confirm',
    `任务 ${taskId}（${task.measure}）已现场执行并确认，凭据 ${credentialId} 正式登记，回执待回传`,
    credentialId,
  )
  return {
    ok: true,
    message: `执行确认已登记：凭据 ${credentialId} 已正式登记，等待回执`,
    data: { state, task: target, credential, duplicated: false },
  }
}

export interface ReceiptInput {
  now: string
  receiptNo?: string
  source?: ReceiptSource
}

export interface ReceiptRegistered {
  state: ProtectionWorkflowState
  task: ProtectionTask
  credential: ExecutionCredential
}

/**
 * 登记执行回执（含休眠重开后的「历史回执补登记」）。
 * 只有已点执行确认、持有正式凭据的处置才能登记回执；未执行措施没有凭据。
 */
export function registerTaskReceipt(
  current: ProtectionWorkflowState,
  taskId: string,
  input: ReceiptInput,
): DomainResult<ReceiptRegistered> {
  const task = current.tasks.find((item) => item.taskId === taskId)
  if (!task) return { ok: false, message: `没有找到任务 ${taskId}` }
  if (!task.execution?.formallyRegistered) {
    return { ok: false, message: '该措施尚未执行确认，没有合法执行凭据，不能登记回执' }
  }
  if (task.execution.receiptState === '已回执') {
    return {
      ok: true,
      message: `凭据 ${task.execution.credentialId} 的回执已登记（${task.execution.receiptNo ?? '无编号'}）`,
      data: { state: current, task, credential: task.execution },
    }
  }

  const state = structuredCloneSafe(current)
  const target = state.tasks.find((item) => item.taskId === taskId)!
  const credential = target.execution!
  credential.receiptState = '已回执'
  credential.receiptNo = input.receiptNo?.trim() || `RCPT-${credential.credentialId}`
  credential.receiptSource = input.source ?? '在线回执'
  credential.receiptRegisteredAt = input.now
  target.status = '回执已登记'
  appendEvent(
    state,
    input.now,
    'receipt',
    `任务 ${taskId} 回执已登记（${credential.receiptSource}，编号 ${credential.receiptNo}）`,
    credential.credentialId,
  )
  return { ok: true, message: `回执已登记：${credential.receiptNo}`, data: { state, task: target, credential } }
}

/** 休眠重开后续接既有执行凭据：不改变状态，只留续接痕迹并返回凭据 */
export function resumeTaskCredential(
  current: ProtectionWorkflowState,
  taskId: string,
  now: string,
): DomainResult<{ state: ProtectionWorkflowState; task: ProtectionTask; credential: ExecutionCredential }> {
  const task = current.tasks.find((item) => item.taskId === taskId)
  if (!task || !task.execution?.formallyRegistered) {
    return { ok: false, message: `任务 ${taskId} 没有可续接的合法执行凭据` }
  }
  const state = structuredCloneSafe(current)
  const target = state.tasks.find((item) => item.taskId === taskId)!
  target.execution!.resumedAt = now
  appendEvent(state, now, 'resume', `手机重开后续接执行凭据 ${target.execution!.credentialId}（回执状态：${target.execution!.receiptState}）`, target.execution!.credentialId)
  return { ok: true, message: `已续接凭据 ${target.execution!.credentialId}`, data: { state, task: target, credential: target.execution! } }
}

export interface WithdrawalInput {
  reason?: string
  operator: string
  deviceId: string
  now: string
}

/**
 * 原评估撤回时登记冲突案：冻结撤回瞬间哪些任务已执行（持有凭据）、
 * 哪些回执在途、哪些仍未执行。同一评估已有待交割案件时幂等返回。
 */
export function openWithdrawalCase(
  current: ProtectionWorkflowState,
  pest: EntryRow,
  input: WithdrawalInput,
): DomainResult<{ state: ProtectionWorkflowState; case: WithdrawalCase; duplicated: boolean }> {
  const pestId = Number(pest.id)
  const existing = current.cases.find((c) => c.pestSourceId === pestId && c.status === '待交割')
  if (existing) {
    return { ok: true, message: `评估 ${existing.pestRegistrationNo} 已有待交割撤回案 ${existing.caseId}`, data: { state: current, case: existing, duplicated: true } }
  }

  const linked = current.tasks.filter((task) => task.pestSourceId === pestId)
  const conflict: WithdrawalConflictSnapshot = {
    executedTaskIds: linked.filter((t) => t.execution?.formallyRegistered).map((t) => t.taskId),
    pendingReceiptTaskIds: linked.filter((t) => t.execution?.formallyRegistered && t.execution.receiptState === '待回执').map((t) => t.taskId),
    unexecutedTaskIds: linked.filter((t) => !t.execution?.formallyRegistered && t.status === '待执行').map((t) => t.taskId),
  }

  const state = structuredCloneSafe(current)
  const caseId = numbered('WD', state.cases.length + 1)
  const withdrawalCase: WithdrawalCase = {
    caseId,
    pestSourceId: pestId,
    pestRegistrationNo: String(pest['登记编号'] ?? ''),
    pestType: String(pest['病虫种类'] ?? ''),
    reason: input.reason?.trim() || '原病情评估被撤回',
    operator: input.operator,
    deviceId: input.deviceId,
    openedAt: input.now,
    status: '待交割',
    conflict,
  }
  state.cases.push(withdrawalCase)
  appendEvent(
    state,
    input.now,
    'withdraw-open',
    `评估 ${withdrawalCase.pestRegistrationNo} 撤回，登记在途执行冲突：已执行 ${conflict.executedTaskIds.length} 项（待回执 ${conflict.pendingReceiptTaskIds.length}），未执行 ${conflict.unexecutedTaskIds.length} 项`,
    caseId,
  )
  return { ok: true, message: `已登记撤回冲突案 ${caseId}，等待办理撤回交割`, data: { state, case: withdrawalCase, duplicated: false } }
}

/** 找到待交割案件：可按案件号或病虫害记录 id */
export function findOpenCase(current: ProtectionWorkflowState, caseIdOrPestId: string | number): WithdrawalCase | undefined {
  const key = String(caseIdOrPestId)
  return (
    current.cases.find((c) => c.caseId === key && c.status === '待交割') ??
    current.cases.find((c) => c.pestSourceId === Number(key) && c.status === '待交割')
  )
}

/**
 * 办理撤回交割：
 *  - 已实际执行（有正式凭据）的任务 → 执行保留，凭据与原依据快照不受撤回影响；
 *  - 未执行的任务 → 标记「已退出」，退出可办清单，并写明交割依据。
 */
export function settleWithdrawalCase(
  current: ProtectionWorkflowState,
  caseIdOrPestId: string | number,
  input: { operator: string; now: string },
): DomainResult<{ state: ProtectionWorkflowState; case: WithdrawalCase; settlement: WithdrawalSettlement }> {
  const openCase = findOpenCase(current, caseIdOrPestId)
  if (!openCase) {
    const settled = current.cases.find((c) => c.caseId === String(caseIdOrPestId) || c.pestSourceId === Number(caseIdOrPestId))
    if (settled?.settlement) {
      return { ok: false, message: `撤回案 ${settled.caseId} 已交割：${settled.settlement.summary}` }
    }
    return { ok: false, message: `没有找到待办理的撤回交割案（${String(caseIdOrPestId)}）` }
  }

  const state = structuredCloneSafe(current)
  const withdrawalCase = state.cases.find((c) => c.caseId === openCase.caseId)!
  const settlementId = numbered('JS', state.cases.filter((c) => c.settlement).length + 1)

  const linked = state.tasks.filter((task) => task.pestSourceId === withdrawalCase.pestSourceId)
  const outcomes: WithdrawalOutcome[] = linked.map((task) => {
    const credential = task.execution?.formallyRegistered ? task.execution : null
    if (credential) {
      task.settlementId = settlementId
      // 已执行处置保持原状态与凭据：回执在途的仍可补登，不被撤回推翻。
      return {
        taskId: task.taskId,
        measure: task.measure,
        outcome: '执行保留',
        credentialId: credential.credentialId,
        basisId: task.basis.basisId,
      }
    }
    if (task.status !== '已退出') {
      task.status = '已退出'
      task.exitReason = `原评估 ${withdrawalCase.pestRegistrationNo} 于 ${withdrawalCase.openedAt} 撤回；撤回交割 ${settlementId} 确认该措施未执行，退出可办清单`
      task.settlementId = settlementId
    }
    return {
      taskId: task.taskId,
      measure: task.measure,
      outcome: '未执行退出',
      basisId: task.basis.basisId,
    }
  })

  const retained = outcomes.filter((o) => o.outcome === '执行保留').length
  const exited = outcomes.filter((o) => o.outcome === '未执行退出').length
  const settlement: WithdrawalSettlement = {
    settlementId,
    caseId: withdrawalCase.caseId,
    pestSourceId: withdrawalCase.pestSourceId,
    pestRegistrationNo: withdrawalCase.pestRegistrationNo,
    settledAt: input.now,
    operator: input.operator,
    outcomes,
    summary: `撤回交割 ${settlementId}：${retained} 项已实际执行予以保留（按原评估依据回查），${exited} 项未执行退出可办清单`,
  }
  withdrawalCase.status = '已交割'
  withdrawalCase.settlement = settlement
  appendEvent(state, input.now, 'withdraw-settle', settlement.summary, settlementId)

  return { ok: true, message: settlement.summary, data: { state, case: withdrawalCase, settlement } }
}

/**
 * 可办清单选择器：任务自身处于「待执行」，且来源评估当前未撤回。
 * 第二个条件覆盖「撤回已提交、交割尚未办理/重开后」的窗口，
 * 保证未执行建议在评估撤回后立即退出可办集合。
 */
export function selectDoableTasks(state: ProtectionWorkflowState, pestRows: EntryRow[] = []): ProtectionTask[] {
  const statusByPestId = new Map<number, string>()
  for (const row of pestRows) statusByPestId.set(Number(row.id), String(row.status))
  return state.tasks.filter((task) => {
    if (task.status !== '待执行') return false
    const sourceStatus = statusByPestId.get(task.pestSourceId)
    return sourceStatus !== '已撤回'
  })
}

/** 执行登记核对表：所有持有正式凭据的任务（含回执在途/已回执） */
export function selectExecutionRegistry(state: ProtectionWorkflowState): ProtectionTask[] {
  return state.tasks
    .filter((task) => task.execution?.formallyRegistered)
    .sort((a, b) => (a.execution!.confirmedAt < b.execution!.confirmedAt ? 1 : -1))
}

export function getExecutionStatus(
  state: ProtectionWorkflowState,
  taskId: string,
): {
  taskId: string
  exists: boolean
  confirmed: boolean
  formallyRegistered: boolean
  receiptState: ReceiptState | null
  taskStatus: ProtectionTaskStatus | null
  credentialId: string | null
} {
  const task = state.tasks.find((item) => item.taskId === taskId)
  if (!task) {
    return { taskId, exists: false, confirmed: false, formallyRegistered: false, receiptState: null, taskStatus: null, credentialId: null }
  }
  return {
    taskId,
    exists: true,
    confirmed: Boolean(task.execution),
    formallyRegistered: Boolean(task.execution?.formallyRegistered),
    receiptState: task.execution?.receiptState ?? null,
    taskStatus: task.status,
    credentialId: task.execution?.credentialId ?? null,
  }
}

export function selectTasksForPest(state: ProtectionWorkflowState, pestId: number): ProtectionTask[] {
  return state.tasks.filter((task) => task.pestSourceId === Number(pestId))
}

/** 深拷贝状态（结构化克隆在 happy-dom/现代浏览器与 Node 18+ 均可用），失败时回退 JSON */
function structuredCloneSafe<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value)
  }
  return JSON.parse(JSON.stringify(value)) as T
}
