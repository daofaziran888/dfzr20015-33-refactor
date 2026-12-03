/**
 * 端到端验收场景（服务层）：
 *
 * 1. 先对轻/重输入核对原有处置（见 assessment-basis.test.ts，这里复核领用依据）；
 * 2. 用重度稻飞虱样本（种子 PEST-0002）发起植保领用，生成同源建议任务；
 * 3. 对其中一项措施现场执行并点「执行确认」——凭据立即本机正式登记，回执在途；
 * 4. 模拟手机休眠重开（丢弃内存缓存、从 localStorage 重读）；
 * 5. 从同一手机的评估页面撤回原评估（走 local-service 的 pest 撤回流转）；
 * 6. 再次重开：合法执行凭据可续接、可补登历史回执；未执行任务退出可办集合；
 * 7. 单独办理撤回交割：已执行保留并可按原依据回查，未执行标记退出。
 * 另覆盖：无有效程度历史记录不可领用、已撤回评估不可再领用、未执行不可登记回执。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { resetModule, listEntries, runAction } from '@/api/local-service'
import { saveRows, listRows } from '@/data/local-store'
import {
  resetProtectionWorkflow,
  reopenProtectionWorkflow,
  requisitionFromPest,
  confirmExecution,
  registerExecutionReceipt,
  registerHistoricalReceipt,
  resumeExecution,
  withdrawPestAssessment,
  settleWithdrawal,
  withdrawAndSettlePestAssessment,
  listDoableTasks,
  listExecutionRegistry,
  listWithdrawalCases,
  listProtectionTasks,
  getExecutionStatus,
  verifyTaskBasis,
  verifyRequisitionBasis,
  getProtectionTask,
} from '@/services/protection-service'
import { PROTECTION_STORAGE_KEY } from '@/data/protection-store'
import { recommendTreatment } from '@/services/assessment-basis'

const DEVICE = 'phone-acceptance-001'
const T0 = '2026-12-03 09:00:00'
const T1 = '2026-12-03 09:05:00' // 领用
const T2 = '2026-12-03 09:12:00' // 执行确认
const T3 = '2026-12-03 09:20:00' // 重开后续接
const T4 = '2026-12-03 09:25:00' // 撤回
const T5 = '2026-12-03 09:40:00' // 重开后补登历史回执 + 交割

beforeEach(() => {
  resetModule('pest')
  resetProtectionWorkflow()
  // 确保设备标识一致（服务默认也会生成，这里显式传同一 deviceId）
  localStorage.removeItem('field-patrol:device-id')
})

describe('验收脚本：重度稻飞虱领用 → 在途执行 → 休眠 → 撤回 → 重开 → 交割', () => {
  it('完整走完在途执行与撤回冲突的处理', () => {
    // 0) 先核对轻重输入的原有处置文本
    expect(recommendTreatment('轻度')).toEqual(['物理防治', '生物防治'])
    expect(recommendTreatment('重度')).toEqual(['高效化学药剂', '应急处理', '隔离处理'])

    // 种子中 PEST-0002 即「稻飞虱 / 重度 / 已确认」
    const pest = listEntries('pest').items.find((row) => row['登记编号'] === 'PEST-0002')!
    expect(pest).toBeTruthy()
    expect(pest['病虫种类']).toBe('稻飞虱')
    expect(pest['发生程度']).toBe('重度')
    expect(pest.status).toBe('已确认')
    const pestId = Number(pest.id)

    // 1) 重度样本发起领用：领用时记下病情评估依据
    const requisitionResult = requisitionFromPest(pestId, {
      operator: '李四',
      deviceId: DEVICE,
      now: T1,
    })
    expect(requisitionResult.ok, requisitionResult.message).toBe(true)
    const requisition = requisitionResult.data!.requisition
    const tasks = requisitionResult.data!.tasks
    expect(requisition.basis.severity).toBe('重度')
    expect(requisition.basis.pestType).toBe('稻飞虱')
    expect(requisition.basis.recommendations).toEqual(['高效化学药剂', '应急处理', '隔离处理'])
    expect(tasks.map((t) => t.measure)).toEqual(['高效化学药剂', '应急处理', '隔离处理'])
    expect(tasks.every((t) => t.basis.basisId === requisition.basis.basisId)).toBe(true)
    const executedTask = tasks.find((t) => t.measure === '高效化学药剂')!
    const pendingTaskA = tasks.find((t) => t.measure === '应急处理')!
    const pendingTaskB = tasks.find((t) => t.measure === '隔离处理')!

    // 可办清单初始为 3 项
    expect(listDoableTasks().map((t) => t.taskId).sort()).toEqual(
      tasks.map((t) => t.taskId).sort(),
    )

    // 2) 现场已施用措施并点执行确认（回执还没回来）
    const confirmResult = confirmExecution(executedTask.taskId, {
      operator: '李四',
      deviceId: DEVICE,
      now: T2,
      appliedMeasure: '高效化学药剂',
      pesticideName: '吡虫啉',
      dosage: '20克/亩',
    })
    expect(confirmResult.ok, confirmResult.message).toBe(true)
    const credential = confirmResult.data!.credential
    expect(credential.credentialId).toMatch(/^EX-\d{4}$/)
    expect(credential.formallyRegistered).toBe(true) // 点击确认即正式登记
    expect(credential.receiptState).toBe('待回执') // 手机还没显示回执
    expect(credential.deviceId).toBe(DEVICE)

    const statusBeforeSleep = getExecutionStatus(executedTask.taskId)
    expect(statusBeforeSleep.confirmed).toBe(true)
    expect(statusBeforeSleep.formallyRegistered).toBe(true)
    expect(statusBeforeSleep.receiptState).toBe('待回执')
    expect(statusBeforeSleep.credentialId).toBe(credential.credentialId)

    // 植保页执行登记核对能查到这笔正式登记
    const registry = listExecutionRegistry()
    expect(registry).toHaveLength(1)
    expect(registry[0].execution?.credentialId).toBe(credential.credentialId)

    // 3) 休眠：重开（清缓存，从 localStorage 恢复）
    const reopened = reopenProtectionWorkflow()
    expect(reopened.tasks).toHaveLength(3)
    const statusAfterReopen = getExecutionStatus(executedTask.taskId)
    expect(statusAfterReopen.confirmed).toBe(true)
    expect(statusAfterReopen.receiptState).toBe('待回执')
    expect(statusAfterReopen.credentialId).toBe(credential.credentialId) // 凭据续接

    const resume = resumeExecution(executedTask.taskId, T3)
    expect(resume.ok, resume.message).toBe(true)
    expect(getProtectionTask(executedTask.taskId)!.execution!.resumedAt).toBe(T3)

    // 原始工作流数据确实落在 localStorage
    const raw = JSON.parse(localStorage.getItem(PROTECTION_STORAGE_KEY) ?? '{}')
    expect(raw.requisitions).toHaveLength(1)
    expect(raw.tasks.find((t: { taskId: string }) => t.taskId === executedTask.taskId)
      .execution.credentialId).toBe(credential.credentialId)

    // 4) 同一手机的评估页面提交原评估撤回（走统一动作流转）
    const withdraw = withdrawPestAssessment(pestId, {
      operator: '李四',
      deviceId: DEVICE,
      now: T4,
      reason: '评估页面提交原评估撤回',
    })
    expect(withdraw.ok, withdraw.message).toBe(true)
    // 病虫害记录本身已撤回
    const pestAfterWithdraw = listRows('pest').find((row) => Number(row.id) === pestId)!
    expect(pestAfterWithdraw.status).toBe('已撤回')
    expect(pestAfterWithdraw.abnormal).toBe(true)

    const openCase = withdraw.data!.withdrawalCase
    expect(openCase.status).toBe('待交割')
    expect(openCase.deviceId).toBe(DEVICE) // 同一手机
    // 冲突快照：1 笔在途执行（回执待回传），2 项未执行
    expect(openCase.conflict.executedTaskIds).toEqual([executedTask.taskId])
    expect(openCase.conflict.pendingReceiptTaskIds).toEqual([executedTask.taskId])
    expect(openCase.conflict.unexecutedTaskIds.sort()).toEqual([pendingTaskA.taskId, pendingTaskB.taskId].sort())

    // 5) 再次重开
    reopenProtectionWorkflow()

    // 5a) 未执行任务立即从可办集合退出（来源评估已撤回的派生口径）
    const doableAfterWithdraw = listDoableTasks()
    expect(doableAfterWithdraw.map((t) => t.taskId)).not.toContain(pendingTaskA.taskId)
    expect(doableAfterWithdraw.map((t) => t.taskId)).not.toContain(pendingTaskB.taskId)
    expect(doableAfterWithdraw.map((t) => t.taskId)).not.toContain(executedTask.taskId) // 已在途
    expect(doableAfterWithdraw).toHaveLength(0)

    // 5b) 合法执行凭据仍可核对、续接，并为已实际完成的处置补登历史回执
    const statusFinal = getExecutionStatus(executedTask.taskId)
    expect(statusFinal.formallyRegistered).toBe(true)
    expect(statusFinal.receiptState).toBe('待回执')
    const historicalReceipt = registerHistoricalReceipt(executedTask.taskId, {
      receiptNo: 'HIST-RCPT-20261203-01',
      now: T5,
    })
    expect(historicalReceipt.ok, historicalReceipt.message).toBe(true)
    expect(historicalReceipt.data!.credential.receiptState).toBe('已回执')
    expect(historicalReceipt.data!.credential.receiptSource).toBe('历史回执补登记')
    expect(historicalReceipt.data!.credential.receiptNo).toBe('HIST-RCPT-20261203-01')
    expect(getProtectionTask(executedTask.taskId)!.status).toBe('回执已登记')

    // 回执也可以走在线登记（幂等：已登记时返回成功且不覆盖编号）
    const repeatReceipt = registerExecutionReceipt(executedTask.taskId, { receiptNo: 'ONLINE-X', now: T5 })
    expect(repeatReceipt.ok).toBe(true)
    expect(getProtectionTask(executedTask.taskId)!.execution!.receiptNo).toBe('HIST-RCPT-20261203-01')

    // 6) 手机单独办理撤回交割
    const settle = settleWithdrawal(openCase.caseId, { operator: '植保人员', now: T5 })
    expect(settle.ok, settle.message).toBe(true)
    const settlement = settle.data!.settlement
    expect(settlement.outcomes).toHaveLength(3)
    const executedOutcome = settlement.outcomes.find((o) => o.taskId === executedTask.taskId)!
    expect(executedOutcome.outcome).toBe('执行保留')
    expect(executedOutcome.credentialId).toBe(credential.credentialId)
    for (const task of [pendingTaskA, pendingTaskB]) {
      const outcome = settlement.outcomes.find((o) => o.taskId === task.taskId)!
      expect(outcome.outcome).toBe('未执行退出')
    }

    const cases = listWithdrawalCases()
    expect(cases).toHaveLength(1)
    expect(cases[0].status).toBe('已交割')
    expect(cases[0].settlement?.settlementId).toBe(settlement.settlementId)

    // 任务终态
    expect(getProtectionTask(executedTask.taskId)!.status).toBe('回执已登记') // 执行保留，不被撤回推翻
    expect(getProtectionTask(pendingTaskA.taskId)!.status).toBe('已退出')
    expect(getProtectionTask(pendingTaskB.taskId)!.status).toBe('已退出')
    expect(getProtectionTask(pendingTaskA.taskId)!.exitReason).toContain('撤回交割')

    // 交割后可办清单仍为空；执行登记核对仍有那笔正式登记
    expect(listDoableTasks()).toHaveLength(0)
    expect(listExecutionRegistry()).toHaveLength(1)

    // 7) 已实际执行的处置仍按原评估依据回查，且依据复算一致（撤回不改变快照）
    const taskBasisCheck = verifyTaskBasis(executedTask.taskId)
    expect(taskBasisCheck?.consistent).toBe(true)
    const retainedTask = getProtectionTask(executedTask.taskId)!
    expect(retainedTask.basis.severity).toBe('重度')
    expect(retainedTask.basis.recommendations).toEqual(['高效化学药剂', '应急处理', '隔离处理'])
    expect(retainedTask.basis.basisId).toBe(requisition.basis.basisId)
    const reqCheck = verifyRequisitionBasis(requisition.requisitionId)
    expect(reqCheck?.consistent).toBe(true)

    // 重复交割被拒绝
    const repeatSettle = settleWithdrawal(openCase.caseId, { now: T5 })
    expect(repeatSettle.ok).toBe(false)

    // 撤回动作本身也通过统一 local-service 动作规则留痕（再撤一次状态幂等流转仍合法）
    const actionResult = runAction('pest', pestId, '撤回记录')
    expect(actionResult.ok).toBe(true)
  })

  it('支持撤回并立即交割的组合入口', () => {
    const result = withdrawAndSettlePestAssessment(2, { deviceId: DEVICE, now: T4 })
    expect(result.ok, result.message).toBe(true)
    expect(result.data?.settlement).toBeTruthy()
    // PEST-0002 没有先领用 → 没有任务；这里只验证评估撤回 + 交割案正常登记
    expect(listProtectionTasks().filter((t) => t.pestSourceId === 2)).toHaveLength(0)
    expect(listWithdrawalCases()[0].status).toBe('已交割')
  })
})

describe('领用/执行/回执的准入约束', () => {
  it('没有有效程度的历史记录保持可读，但不能发起领用', () => {
    // 直接注入一条早期历史记录（绕过当前必填校验，模拟存量脏数据）
    const rows = listRows('pest')
    const legacy = {
      id: 9901,
      status: '已确认',
      pending: false,
      abnormal: false,
      '发现日期': '2026-01-02',
      '病虫种类': '稻飞虱',
      '发生程度': '',
      '危害部位': '',
      '登记编号': 'PEST-LEGACY-01',
      '负责人': '张三',
      '生效版本': 'v0.9',
      '备注说明': '纸质补录，程度缺失',
    }
    saveRows('pest', [...rows, legacy])

    // 列表仍可读
    const listed = listEntries('pest').items.find((row) => Number(row.id) === 9901)
    expect(listed).toBeTruthy()
    expect(listed!['发生程度']).toBe('')

    const result = requisitionFromPest(9901, { deviceId: DEVICE, now: T1 })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('没有有效发生程度')
    // 没有产生任何领用单/任务
    expect(listDoableTasks()).toHaveLength(0)
  })

  it('已撤回评估不能再作为领用依据（未执行措施不得领用撤回依据）', () => {
    const requisition = requisitionFromPest(2, { deviceId: DEVICE, now: T1 })
    expect(requisition.ok).toBe(true)
    runAction('pest', 2, '撤回记录')
    const again = requisitionFromPest(2, { deviceId: DEVICE, now: T4 })
    expect(again.ok).toBe(false)
    expect(again.message).toContain('已撤回')
  })

  it('未执行的任务不能登记回执；已退出任务不能再确认执行', () => {
    const requisition = requisitionFromPest(2, { deviceId: DEVICE, now: T1 })
    const task = requisition.data!.tasks[0]
    const receipt = registerExecutionReceipt(task.taskId, { now: T2 })
    expect(receipt.ok).toBe(false)
    expect(receipt.message).toContain('尚未执行确认')

    confirmExecution(task.taskId, { deviceId: DEVICE, now: T2 })
    withdrawPestAssessment(2, { deviceId: DEVICE, now: T4 })
    settleWithdrawal(2, { now: T5 })
    // task[0] 已执行 → 保留；其余任务退出。对一个未执行且已退出的任务再确认：
    const unexecuted = requisition.data!.tasks.find((t) => t.taskId !== task.taskId)!
    const confirmExited = confirmExecution(unexecuted.taskId, { deviceId: DEVICE, now: '2026-12-03 09:50:00' })
    expect(confirmExited.ok).toBe(false)
    expect(confirmExited.message).toContain('退出可办清单')
    expect(getProtectionTask(unexecuted.taskId)!.status).toBe('已退出')
  })

  it('执行确认幂等：重复点击不生成第二笔凭据', () => {
    const requisition = requisitionFromPest(3, { deviceId: DEVICE, now: T1 }) // PEST-0003 纹枯病轻度
    expect(requisition.data!.basis.severity).toBe('轻度')
    expect(requisition.data!.tasks.map((t) => t.measure)).toEqual(['物理防治', '生物防治'])
    const task = requisition.data!.tasks[0]
    const first = confirmExecution(task.taskId, { deviceId: DEVICE, now: T2 })
    const second = confirmExecution(task.taskId, { deviceId: DEVICE, now: T2 })
    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(second.data!.duplicated).toBe(true)
    expect(second.data!.credential.credentialId).toBe(first.data!.credential.credentialId)
    expect(listExecutionRegistry()).toHaveLength(1)
  })
})
