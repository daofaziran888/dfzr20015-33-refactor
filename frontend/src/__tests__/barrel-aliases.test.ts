/**
 * 备用导入路径与命名别名的冒烟测试：确保收拢后的规则与工作流
 * 无论从哪个约定入口引用，都是同一套行为。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import * as pestRules from '@/services/pest-rules'
import * as protectionBarrel from '@/services/protection'
import * as workflowBarrel from '@/services/protection-workflow'
import { resetModule } from '@/api/local-service'
import { resetProtectionWorkflow } from '@/services/protection-service'

beforeEach(() => {
  resetModule('pest')
  resetProtectionWorkflow()
})

describe('规则入口别名', () => {
  it('pest-rules 与 assessment-basis 同源同行为', () => {
    expect(pestRules.recommendTreatment('稻飞虱')).toEqual([]) // 病虫种类不是等级 → 空建议，不回落轻度
    expect(pestRules.recommendTreatment('重度')).toEqual(['高效化学药剂', '应急处理', '隔离处理'])
    expect(pestRules.evaluatePestAssessment({ pestType: '稻飞虱', occurrenceDegree: '轻度' }).threat).toBe('低')
    expect(pestRules.buildAssessmentBasis({ pestType: '稻飞虱', occurrenceDegree: '重度' }).valid).toBe(true)
    expect(pestRules.gradeOccurrenceDegree('严重')).toBeNull()
  })
})

describe('工作流入口别名', () => {
  it('protection / protection-workflow 桶导出包含同一套动作且可完成剧本', () => {
    expect(protectionBarrel.requisitionFromPest).toBe(workflowBarrel.requisitionFromPest)
    expect(protectionBarrel.createRequisition).toBe(protectionBarrel.requisitionFromPest)
    expect(protectionBarrel.withdrawAssessment).toBe(protectionBarrel.withdrawPestAssessment)
    expect(protectionBarrel.processWithdrawalSettlement).toBe(protectionBarrel.settleWithdrawal)
    expect(protectionBarrel.getDoableTasks).toBe(protectionBarrel.listDoableTasks)

    const req = protectionBarrel.requisitionFromPest(2, { deviceId: 'barrel-device', now: '2026-12-03 10:00:00' })
    expect(req.ok, req.message).toBe(true)
    const task = req.data!.tasks[0]
    const confirm = protectionBarrel.confirmProtectionExecution(task.taskId, { deviceId: 'barrel-device', now: '2026-12-03 10:05:00' })
    expect(confirm.ok).toBe(true)
    expect(protectionBarrel.listExecutionCredentials()).toHaveLength(1)
    expect(protectionBarrel.findExecutionCredential(confirm.data!.credential.credentialId)?.task.taskId).toBe(task.taskId)

    const withdrawn = protectionBarrel.withdrawAssessment(2, { deviceId: 'barrel-device', now: '2026-12-03 10:10:00' })
    expect(withdrawn.ok).toBe(true)
    // 撤回后未执行任务退出可办集合
    expect(protectionBarrel.getDoableTasks()).toHaveLength(0)
    const settled = protectionBarrel.processWithdrawalSettlement(withdrawn.data!.withdrawalCase.caseId, { now: '2026-12-03 10:15:00' })
    expect(settled.ok).toBe(true)
    expect(settled.data!.settlement.outcomes.filter((o) => o.outcome === '执行保留')).toHaveLength(1)
    expect(settled.data!.settlement.outcomes.filter((o) => o.outcome === '未执行退出')).toHaveLength(2)

    // 重开后补登历史回执 + 依据回查
    protectionBarrel.reopenProtectionWorkflow()
    const receipt = protectionBarrel.registerHistoricalReceipt(task.taskId, { now: '2026-12-03 10:20:00' })
    expect(receipt.ok).toBe(true)
    expect(protectionBarrel.verifyAssessmentBasisForTask(task.taskId)?.consistent).toBe(true)
    expect(protectionBarrel.verifyRequisition(req.data!.requisition.requisitionId)?.consistent).toBe(true)
  })
})
