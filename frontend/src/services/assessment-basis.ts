/**
 * 病情等级评估 → 植保建议 的统一规则组织（唯一真相源）。
 *
 * 重构前，「发生程度」的解释分散在两处：
 *  - `src/domain/pest.ts` 的 `getTreatmentRecommendation` 自行把缺失程度默认成「轻度」并强转类型；
 *  - `src/services/business-rules.ts` 的 `SEVERITY_TREATMENT_MAP` 单独维护等级→建议表。
 *
 * 现在病虫害记录模块、跨模块业务规则、植保领用/执行工作流都从本模块取同一套
 * 「发生程度 → 等级 / 威胁 / 建议」依据（带规则版本号），并通过 `resolveAssessmentBasis`
 * 生成可核对、可快照的 `AssessmentBasis`：同一评估里的等级与建议必然来自同一条规则。
 */

/** 病虫害发生程度（正常三级，顺序即严重度顺序） */
export type PestSeverity = '轻度' | '中度' | '重度'

/** 威胁等级 */
export type ThreatLevel = '低' | '中' | '高' | '紧急'

/** 当前生效的病情评估规则版本；领用快照与核对都以此版本为准 */
export const ASSESSMENT_RULE_VERSION = 'pest-degree-basis@1.0'

/** 合法发生程度，与 pest 域 VALID_SEVERITIES、模块元数据保持同一口径 */
export const PEST_SEVERITIES: readonly PestSeverity[] = ['轻度', '中度', '重度']

/** 高风险病虫种类：命中后同等程度下威胁上调（沿用既有业务口径） */
export const HIGH_RISK_PEST_TYPES = ['稻飞虱', '螟虫', '稻瘟病', '锈病', '白粉病', '根腐病']

export interface SeverityRule {
  /** 等级文本 */
  severity: PestSeverity
  /** 严重度排序（1 最轻） */
  order: number
  /**
   * 该等级对应的植保建议。
   * 数组文本与顺序与重构前的 SEVERITY_TREATMENT_MAP 逐字一致，保证既有输出可原样复算。
   */
  recommendations: readonly string[]
  /** 发生程度解释（收拢后的唯一职责口径） */
  interpretation: string
}

/**
 * 发生程度规则表：等级、解释、建议同处一条记录，
 * 从结构上保证「等级与对应建议来自同一套处理依据」。
 */
export const SEVERITY_RULES: Record<PestSeverity, SeverityRule> = {
  轻度: {
    severity: '轻度',
    order: 1,
    recommendations: ['物理防治', '生物防治'],
    interpretation: '零星发生、未造成明显危害，优先物理防治与生物防治，持续监测。',
  },
  中度: {
    severity: '中度',
    order: 2,
    recommendations: ['低毒化学药剂', '生物农药'],
    interpretation: '局部扩散、危害趋于明显，可选用低毒化学药剂并配合生物农药。',
  },
  重度: {
    severity: '重度',
    order: 3,
    recommendations: ['高效化学药剂', '应急处理', '隔离处理'],
    interpretation: '集中爆发、危害严重，需高效化学药剂处置，并同步应急与隔离处理。',
  },
}

/** 把任意原始发生程度归一化为合法等级；无有效程度（空值、缺失、历史非法值）返回 null */
export function normalizeSeverity(raw: unknown): PestSeverity | null {
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  return (PEST_SEVERITIES as readonly string[]).includes(text) ? (text as PestSeverity) : null
}

/** 取某等级对应的完整规则；非法/缺失等级返回 null（不再偷偷回落到轻度） */
export function getSeverityRule(severity: unknown): SeverityRule | null {
  const normalized = normalizeSeverity(severity)
  return normalized ? SEVERITY_RULES[normalized] : null
}

/**
 * 发生程度 → 推荐植保措施（既有公开行为，文本与顺序保持不变）。
 * 合法三级返回原数组；任何无有效程度的输入返回空数组，绝不默认轻度。
 */
export function recommendTreatment(severity: unknown): string[] {
  const rule = getSeverityRule(severity)
  return rule ? [...rule.recommendations] : []
}

/**
 * 威胁等级评估：结合病虫种类与发生程度（沿用既有判定，保证旧测试与旧输出不变）。
 * 注意：本函数保留历史宽松口径——非「重度/中度」的输入按最低威胁「低」处理；
 * 面向评估依据的新流程请使用 `assessPest`，无有效程度时 threat 为 null。
 */
export function threatLevel(pestType: string, severity: string): ThreatLevel {
  const isHighRisk = HIGH_RISK_PEST_TYPES.some((type) => String(pestType ?? '').includes(type))
  if (severity === '重度') return isHighRisk ? '紧急' : '高'
  if (severity === '中度') return isHighRisk ? '高' : '中'
  return '低'
}

/** 评估依据所来源的病虫害记录定位信息 */
export interface BasisSourceRef {
  module: 'pest'
  id: number | string
  registrationNo: string
  recordVersion: string
  status: string
}

/**
 * 一份可核对、可快照的「病情评估依据」。
 * 植保领用时把它整体快照进领用单/任务；之后即使原评估撤回，
 * 已执行处置仍可凭这份快照按原依据回查复算。
 */
export interface AssessmentBasis {
  /** 稳定的依据编号：来源记录 + 等级 + 规则版本 */
  basisId: string
  /** 采用的规则版本（两处核对的就是它） */
  ruleVersion: string
  ruleSource: 'unified-assessment-rules'
  pestType: string
  /** 记录里的原始发生程度文本（可能为空或非法，历史记录原样保留） */
  degreeRaw: string
  /** 解析出的合法等级；无有效程度时为 null */
  severity: PestSeverity | null
  /** 是否具备有效发生程度 */
  valid: boolean
  /** 统一口径下的威胁等级；无效程度为 null */
  threat: ThreatLevel | null
  /** 与 severity 同源于一条 SeverityRule 的建议文本 */
  recommendations: string[]
  /** 等级解释 */
  interpretation: string
  /** 来源病虫害记录 */
  source: BasisSourceRef | null
  /** 快照生成时间（领用快照时写入；直接解析历史行时为 null） */
  capturedAt: string | null
}

export interface PestAssessment {
  valid: boolean
  degreeRaw: string
  severity: PestSeverity | null
  pestType: string
  threat: ThreatLevel | null
  recommendations: string[]
  rule: SeverityRule | null
  basis: AssessmentBasis
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
}

function buildBasisId(source: BasisSourceRef | null, severity: PestSeverity | null): string {
  const sourcePart = source
    ? `${source.module}:${source.registrationNo || `row-${source.id}`}`
    : 'adhoc'
  return `BASIS-${sourcePart}-${severity ?? 'INVALID'}-${ASSESSMENT_RULE_VERSION}`
}

/**
 * 统一评估入口：输入病虫种类与原始发生程度，一次性返回等级、威胁、建议与依据。
 * 等级与建议在同一个 `SeverityRule` 上取出，保证同源。
 */
export function assessPest(input: {
  pestType?: unknown
  occurrenceDegree?: unknown
  /** 兼容直接传 severity 字段名 */
  severity?: unknown
}): PestAssessment {
  const pestType = asText(input.pestType).trim()
  const degreeRaw = asText(input.occurrenceDegree ?? input.severity)
  const severity = normalizeSeverity(degreeRaw)
  const rule = severity ? SEVERITY_RULES[severity] : null
  const valid = rule !== null
  const recommendations = rule ? [...rule.recommendations] : []
  const threat: ThreatLevel | null = valid && severity ? threatLevel(pestType, severity) : null

  const basis: AssessmentBasis = {
    basisId: buildBasisId(null, severity),
    ruleVersion: ASSESSMENT_RULE_VERSION,
    ruleSource: 'unified-assessment-rules',
    pestType,
    degreeRaw,
    severity,
    valid,
    threat,
    recommendations,
    interpretation: rule?.interpretation ?? '该记录没有有效的发生程度等级，无法生成等级化处置依据；历史记录保持可读，但不得按轻度重新确认。',
    source: null,
    capturedAt: null,
  }

  return { valid, degreeRaw, severity, pestType, threat, recommendations, rule, basis }
}

/**
 * 从一条病虫害记录（EntryRow 或表单 values）解析实际采用的病情评估依据。
 * 不会因为缺少「发生程度」就回落到轻度：无效记录得到 `valid: false` 的依据，
 * 行数据本身仍由列表原样展示，保持历史可读。
 */
export function resolveAssessmentBasis(
  record: Record<string, unknown> | null | undefined,
  options: { capturedAt?: string | null } = {},
): AssessmentBasis {
  const row = record ?? {}
  const pestType = asText(row['病虫种类']).trim()
  const degreeRaw = asText(row['发生程度'])
  const assessment = assessPest({ pestType, occurrenceDegree: degreeRaw })

  const idValue = row['id']
  const hasSource = idValue !== undefined && idValue !== null && idValue !== ''
  const source: BasisSourceRef | null = hasSource
    ? {
        module: 'pest',
        id: (typeof idValue === 'number' ? idValue : Number(idValue)) || asText(idValue),
        registrationNo: asText(row['登记编号']).trim(),
        recordVersion: asText(row['生效版本']).trim(),
        status: asText(row['status']).trim(),
      }
    : null

  return {
    ...assessment.basis,
    basisId: buildBasisId(source, assessment.severity),
    source,
    capturedAt: options.capturedAt === undefined ? null : options.capturedAt,
  }
}

export interface BasisVerification {
  /** 快照依据能否用当前统一规则原样复算 */
  consistent: boolean
  issues: string[]
  /** 用依据里的原始字段重新评估的结果 */
  recomputed: PestAssessment
}

/**
 * 核对一份评估依据：用其中保留的原始病虫种类/发生程度重新走统一规则，
 * 比对规则版本、有效性、等级、威胁与建议文本（含顺序）。
 * 病虫害侧与植保侧都调用它来核对「实际采用的病情评估依据」。
 */
export function verifyAssessmentBasis(basis: AssessmentBasis | null | undefined): BasisVerification {
  if (!basis) {
    return { consistent: false, issues: ['缺少病情评估依据'], recomputed: assessPest({}) }
  }
  const recomputed = assessPest({ pestType: basis.pestType, occurrenceDegree: basis.degreeRaw })
  const issues: string[] = []

  if (basis.ruleVersion !== ASSESSMENT_RULE_VERSION) {
    issues.push(`规则版本不一致：依据为 ${basis.ruleVersion}，当前为 ${ASSESSMENT_RULE_VERSION}`)
  }
  if (basis.valid !== recomputed.valid) {
    issues.push(`有效程度判定不一致：依据 valid=${String(basis.valid)}，复算 valid=${String(recomputed.valid)}`)
  }
  if (basis.severity !== recomputed.severity) {
    issues.push(`等级不一致：依据为 ${basis.severity ?? '无'}，复算为 ${recomputed.severity ?? '无'}`)
  }
  if (basis.threat !== recomputed.threat) {
    issues.push(`威胁等级不一致：依据为 ${basis.threat ?? '无'}，复算为 ${recomputed.threat ?? '无'}`)
  }
  const expected = recomputed.recommendations
  if (basis.recommendations.length !== expected.length ||
      basis.recommendations.some((item, index) => item !== expected[index])) {
    issues.push('建议文本与同套规则复算结果不一致（等级与建议未同源）')
  }
  const rule = basis.severity ? SEVERITY_RULES[basis.severity] : null
  if (rule && basis.interpretation !== rule.interpretation) {
    issues.push('等级解释与规则表不一致')
  }

  return { consistent: issues.length === 0, issues, recomputed }
}

/** 便捷摘要：供界面与回执展示「依据编号 / 等级 / 版本」 */
export function basisLabel(basis: AssessmentBasis | null | undefined): string {
  if (!basis) return '无评估依据'
  const level = basis.valid && basis.severity ? basis.severity : '无有效程度'
  return `${basis.basisId} · ${level} · ${basis.ruleVersion}`
}

/** 兼容别名：直接按病虫种类与原始程度构建依据快照（无来源记录定位时使用） */
export function buildAssessmentBasis(input: {
  pestType?: unknown
  occurrenceDegree?: unknown
  severity?: unknown
}): AssessmentBasis {
  return assessPest(input).basis
}

/** 兼容别名：评估一条病虫害输入 */
export const evaluatePestAssessment = assessPest

/** 兼容别名：把原始发生程度归一化为合法等级 */
export const gradeOccurrenceDegree = normalizeSeverity
