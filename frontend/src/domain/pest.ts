import type { EntryRow } from '@/data/types'
import { assessPest, resolveAssessmentBasis, verifyAssessmentBasis } from '@/services/assessment-basis'
import type { AssessmentBasis } from '@/services/assessment-basis'

// 病情评估依据统一从规则组织转出，病虫害模块与跨模块规则核对的是同一套依据。
export {
  assessPest,
  resolveAssessmentBasis,
  verifyAssessmentBasis,
  recommendTreatment,
  threatLevel,
  ASSESSMENT_RULE_VERSION,
  SEVERITY_RULES,
  PEST_SEVERITIES,
} from '@/services/assessment-basis'
export type { AssessmentBasis, PestSeverity, PestAssessment, BasisVerification } from '@/services/assessment-basis'

export const MODULE = 'pest'
export const ENTITY = '虫害记录'
export const NAME = '病虫害记录'
export const OPERATION_TERM = "上报虫情"
export const FIELDS = ["发现日期", "病虫种类", "发生程度", "危害部位", "登记编号", "负责人", "生效版本", "备注说明"]
export const REQUIRED_FIELDS = ["发现日期", "病虫种类", "发生程度"]
export const VALID_SEVERITIES = ["轻度", "中度", "重度"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"上报虫情": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
  if (!missing.length && values['发生程度'] && !VALID_SEVERITIES.includes(values['发生程度'])) {
    missing.push('发生程度（需为：轻度、中度、重度）')
  }
  return missing
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/**
 * 病虫害→植保联动：根据记录实际采用的病情评估依据返回威胁等级与推荐措施。
 *
 * 重构要点：等级与建议都来自统一规则 `assessPest` 的同一条 SeverityRule，
 * 并附带可核对的 `basis`（含规则版本与依据编号）。
 * 没有有效发生程度的历史记录返回 `valid: false`、空建议，
 * 不再把缺失程度默认成「轻度」重新确认。
 */
export function getTreatmentRecommendation(values: Record<string, string>): {
  threat: string
  severity: string
  recommendations: string[]
  valid: boolean
  basis: AssessmentBasis
} {
  const assessment = assessPest({
    pestType: values['病虫种类'] ?? '',
    occurrenceDegree: values['发生程度'] ?? '',
  })
  const basis = resolveAssessmentBasis(values as Record<string, unknown>)
  return {
    threat: assessment.threat ?? '',
    severity: assessment.severity ?? '',
    recommendations: assessment.recommendations,
    valid: assessment.valid,
    basis,
  }
}

/** 直接核对一条病虫害记录实际采用的评估依据（两处核对入口之一） */
export function inspectAssessmentBasis(row: EntryRow | Record<string, string>): ReturnType<typeof verifyAssessmentBasis> {
  return verifyAssessmentBasis(resolveAssessmentBasis(row as Record<string, unknown>))
}

export function domainSnapshot(rows: EntryRow[]) {
  const severityCounts: Record<string, number> = {}
  for (const row of rows) {
    const sev = String(row['发生程度'] ?? '')
    severityCounts[sev] = (severityCounts[sev] ?? 0) + 1
  }
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    severityCounts,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
