/**
 * 统一病情评估依据规则测试：
 *  - 轻/重稻飞虱的分级、威胁与建议文本按原样复算；
 *  - 等级与建议来自同一套规则；
 *  - 无有效程度的历史记录不被当作重新确认的轻度。
 */
import { describe, it, expect } from 'vitest'
import * as rules from '@/services/business-rules'
import {
  ASSESSMENT_RULE_VERSION,
  SEVERITY_RULES,
  assessPest,
  resolveAssessmentBasis,
  verifyAssessmentBasis,
  recommendTreatment,
  threatLevel,
  normalizeSeverity,
} from '@/services/assessment-basis'
import * as pestDomain from '@/domain/pest'
import * as pestAssessment from '@/domain/pest-assessment'

describe('统一规则与既有 business-rules 输出一致', () => {
  it('轻度建议文本与顺序原样保留', () => {
    expect(recommendTreatment('轻度')).toEqual(['物理防治', '生物防治'])
    expect(rules.recommendTreatment('轻度')).toEqual(['物理防治', '生物防治'])
  })

  it('中度建议文本与顺序原样保留', () => {
    expect(recommendTreatment('中度')).toEqual(['低毒化学药剂', '生物农药'])
    expect(rules.recommendTreatment('中度')).toEqual(['低毒化学药剂', '生物农药'])
  })

  it('重度建议文本与顺序原样保留', () => {
    const expected = ['高效化学药剂', '应急处理', '隔离处理']
    expect(recommendTreatment('重度')).toEqual(expected)
    expect(rules.recommendTreatment('重度')).toEqual(expected)
    expect(SEVERITY_RULES['重度'].recommendations).toEqual(expected)
  })

  it('business-rules 与 assessment-basis 转出的是同一函数（职责已收拢）', () => {
    expect(rules.recommendTreatment).toBe(recommendTreatment)
    expect(rules.threatLevel).toBe(threatLevel)
  })

  it('威胁等级既有口径不变', () => {
    expect(threatLevel('稻飞虱', '重度')).toBe('紧急')
    expect(threatLevel('稻飞虱', '中度')).toBe('高')
    expect(threatLevel('稻飞虱', '轻度')).toBe('低')
    expect(threatLevel('蚜虫', '重度')).toBe('高')
    expect(rules.threatLevel('稻飞虱', '重度')).toBe('紧急')
  })
})

describe('稻飞虱轻/重样本按同一套依据复算', () => {
  it('重度稻飞虱：等级=重度、威胁=紧急、三条建议同源', () => {
    const result = assessPest({ pestType: '稻飞虱', occurrenceDegree: '重度' })
    expect(result.valid).toBe(true)
    expect(result.severity).toBe('重度')
    expect(result.threat).toBe('紧急')
    expect(result.recommendations).toEqual(['高效化学药剂', '应急处理', '隔离处理'])
    expect(result.basis.severity).toBe('重度')
    expect(result.basis.threat).toBe('紧急')
    expect(result.basis.recommendations).toEqual(result.recommendations)
    expect(result.basis.ruleVersion).toBe(ASSESSMENT_RULE_VERSION)
    // 等级与建议必须来自同一条 SeverityRule
    expect(result.rule?.severity).toBe(result.severity)
    expect(result.rule?.recommendations).toEqual(result.recommendations)
    expect(verifyAssessmentBasis(result.basis).consistent).toBe(true)
  })

  it('轻度稻飞虱：等级=轻度、威胁=低、物理/生物防治', () => {
    const result = assessPest({ pestType: '稻飞虱', occurrenceDegree: '轻度' })
    expect(result.valid).toBe(true)
    expect(result.severity).toBe('轻度')
    expect(result.threat).toBe('低')
    expect(result.recommendations).toEqual(['物理防治', '生物防治'])
    expect(verifyAssessmentBasis(result.basis).consistent).toBe(true)
  })

  it('pest 域 getTreatmentRecommendation 对重/轻输入复算结果与旧行为一致并携带依据', () => {
    const heavy = pestDomain.getTreatmentRecommendation({ '病虫种类': '稻飞虱', '发生程度': '重度' })
    expect(heavy.threat).toBe('紧急')
    expect(heavy.severity).toBe('重度')
    expect(heavy.recommendations).toEqual(['高效化学药剂', '应急处理', '隔离处理'])
    expect(heavy.valid).toBe(true)
    expect(heavy.basis.ruleVersion).toBe(ASSESSMENT_RULE_VERSION)
    expect(pestDomain.inspectAssessmentBasis({ '病虫种类': '稻飞虱', '发生程度': '重度' }).consistent).toBe(true)

    const light = pestDomain.getTreatmentRecommendation({ '病虫种类': '稻飞虱', '发生程度': '轻度' })
    expect(light.threat).toBe('低')
    expect(light.severity).toBe('轻度')
    expect(light.recommendations).toEqual(['物理防治', '生物防治'])
  })

  it('pest-assessment 领域入口给出同样的依据', () => {
    const basis = pestAssessment.assessmentBasisOf({ '病虫种类': '稻飞虱', '发生程度': '重度' })
    expect(basis.severity).toBe('重度')
    expect(pestAssessment.verifyRecordBasis({ '病虫种类': '稻飞虱', '发生程度': '重度' }).consistent).toBe(true)
  })
})

describe('无有效程度的历史记录', () => {
  it.each([
    ['缺失字段', { '病虫种类': '稻飞虱' }],
    ['空字符串', { '病虫种类': '稻飞虱', '发生程度': '' }],
    ['纯空白', { '病虫种类': '稻飞虱', '发生程度': '   ' }],
    ['非法历史值', { '病虫种类': '稻飞虱', '发生程度': '严重' }],
    ['未知等级', { '病虫种类': '蚜虫', '发生程度': '未定' }],
  ])('%s：解析为无效依据，不回落轻度', (_label, recordRaw) => {
    const record = recordRaw as Record<string, string>
    expect(normalizeSeverity(record['发生程度'])).toBeNull()
    const basis = resolveAssessmentBasis(record)
    expect(basis.valid).toBe(false)
    expect(basis.severity).toBeNull()
    expect(basis.threat).toBeNull()
    expect(basis.recommendations).toEqual([])
    // 关键回归：绝不能被当作一笔重新确认的轻度评估
    expect(basis.recommendations).not.toEqual(SEVERITY_RULES['轻度'].recommendations)
    expect(basis.severity).not.toBe('轻度')
    expect(verifyAssessmentBasis(basis).consistent).toBe(true)
  })

  it('历史行带 id/登记编号时依据可定位且仍可读', () => {
    const legacy = {
      id: 99,
      status: '已确认',
      '登记编号': 'PEST-LEGACY-01',
      '生效版本': 'v0.9',
      '发现日期': '2026-01-02',
      '病虫种类': '稻飞虱',
      '发生程度': '',
      '备注说明': '早期纸质记录补录，程度栏空缺',
    }
    const basis = resolveAssessmentBasis(legacy)
    expect(basis.valid).toBe(false)
    expect(basis.source?.registrationNo).toBe('PEST-LEGACY-01')
    expect(basis.basisId).toContain('PEST-LEGACY-01')
    expect(basis.basisId).toContain('INVALID')
  })

  it('依据被篡改后核对能发现等级/建议不一致', () => {
    const basis = resolveAssessmentBasis({ '病虫种类': '稻飞虱', '发生程度': '重度' })
    const tampered = { ...basis, recommendations: ['物理防治', '生物防治'] }
    const check = verifyAssessmentBasis(tampered)
    expect(check.consistent).toBe(false)
    expect(check.issues.join('；')).toContain('建议文本')
  })
})
