/**
 * 病情等级评估领域入口。
 *
 * 规则唯一真相源在 `@/services/assessment-basis`；这里面向病虫害记录场景
 * 提供「一条记录 → 评估依据」的领域口径，供病虫害页与植保工作流共同使用。
 */
export {
  ASSESSMENT_RULE_VERSION,
  PEST_SEVERITIES,
  SEVERITY_RULES,
  HIGH_RISK_PEST_TYPES,
  normalizeSeverity,
  getSeverityRule,
  recommendTreatment,
  threatLevel,
  assessPest,
  resolveAssessmentBasis,
  verifyAssessmentBasis,
  basisLabel,
} from '@/services/assessment-basis'
export type {
  PestSeverity,
  ThreatLevel,
  SeverityRule,
  AssessmentBasis,
  PestAssessment,
  BasisSourceRef,
  BasisVerification,
} from '@/services/assessment-basis'

import { resolveAssessmentBasis, verifyAssessmentBasis } from '@/services/assessment-basis'
import type { AssessmentBasis, BasisVerification } from '@/services/assessment-basis'
import type { EntryRow } from '@/data/types'

/** 从病虫害记录行解析评估依据 */
export function assessmentBasisOf(row: EntryRow | Record<string, unknown>): AssessmentBasis {
  return resolveAssessmentBasis(row as Record<string, unknown>)
}

/** 核对病虫害记录实际采用的评估依据能否按统一规则原样复算 */
export function verifyRecordBasis(row: EntryRow | Record<string, unknown>): BasisVerification {
  return verifyAssessmentBasis(resolveAssessmentBasis(row as Record<string, unknown>))
}
