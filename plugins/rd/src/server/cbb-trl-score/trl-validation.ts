import {
  CBB_TRL_DEFAULT_NPI_TARGET,
  CBB_TRL_HARD_NPI_BASELINE,
  CBB_TRL_MAX_LEVEL,
  CBB_TRL_MIN_EVIDENCE_CHARS,
  CBB_TRL_MIN_LEVEL,
  TECH_DOMAINS,
  TRL_RISK_FLAGS,
  computeTrlRiskFlag,
  getEffectiveNpiTrlBaseline,
  isTrlBlockedForNpi,
  type TechDomain,
  type TechTrlAssessmentRecord,
  type TrlRiskFlag,
} from '../../shared/cbb-trl-score/index';
import {
  CbbTrlScoreError,
  assertNoSensitivePii,
  parseNumericUserId,
  parseStringArrayJson,
  sanitizePlainText,
  toIsoTimestamp,
  toPlainRow,
} from './errors';

const TECH_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/;

export function parseTrlInteger(value: unknown, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new CbbTrlScoreError(
      'INVALID_TRL_LEVEL',
      400,
      `${fieldName} 必须为 1 至 9 之间的整数`,
      { field: fieldName, value },
    );
  }
  if (value < CBB_TRL_MIN_LEVEL || value > CBB_TRL_MAX_LEVEL) {
    throw new CbbTrlScoreError(
      'INVALID_TRL_LEVEL',
      400,
      `${fieldName} 超出合法区间，仅允许 1 至 9 的整数`,
      { field: fieldName, value, min: CBB_TRL_MIN_LEVEL, max: CBB_TRL_MAX_LEVEL },
    );
  }
  return value;
}

export function parseTechDomain(value: unknown): TechDomain {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!(TECH_DOMAINS as readonly string[]).includes(raw)) {
    throw new CbbTrlScoreError(
      'INVALID_TECH_DOMAIN',
      400,
      `技术领域不合法，仅允许：${TECH_DOMAINS.join(' / ')}`,
      { value: raw },
    );
  }
  return raw as TechDomain;
}

export function parseTechCode(value: unknown): string {
  const raw = typeof value === 'string' ? sanitizePlainText(value) : '';
  if (!raw || !TECH_CODE_RE.test(raw)) {
    throw new CbbTrlScoreError(
      'INVALID_TECH_CODE',
      400,
      '核心技术编码须为 2-80 位字母、数字、连字符或点号组合（如 TECH-AC-001）',
    );
  }
  assertNoSensitivePii(raw, '核心技术编码');
  return raw;
}

export function parseLinkedProjectCodes(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new CbbTrlScoreError(
      'INVALID_LINKED_PROJECTS',
      400,
      '关联项目/整机编码清单必须为字符串数组',
    );
  }
  if (raw.length > 50) {
    throw new CbbTrlScoreError(
      'INVALID_LINKED_PROJECTS',
      400,
      '单条核心技术最多关联 50 个项目或整机编码',
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new CbbTrlScoreError(
        'INVALID_LINKED_PROJECTS',
        400,
        '关联项目/整机编码必须为非空字符串',
      );
    }
    const cleaned = sanitizePlainText(item).slice(0, 80);
    if (!cleaned) continue;
    assertNoSensitivePii(cleaned, '关联项目编码');
    const dedupKey = cleaned.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    out.push(cleaned);
  }
  return out;
}

export function buildEvidenceText(rawSummary: unknown, rawReportRef: unknown): string {
  const summary = sanitizePlainText(String(rawSummary ?? '')).slice(0, 1800);
  const reportRef = sanitizePlainText(String(rawReportRef ?? '')).slice(0, 160);
  if (summary) assertNoSensitivePii(summary, '成熟度验证依据摘要');
  if (reportRef) assertNoSensitivePii(reportRef, '验证报告编号');

  if (!reportRef) return summary;
  const prefix = `[报告:${reportRef}]`;
  if (!summary) return prefix;
  return summary.includes(reportRef) ? summary : `${prefix} ${summary}`.slice(0, 2000);
}

export function hasValidTrlEvidence(evidenceSummary: string, hasReportRef = false): boolean {
  if (hasReportRef) return true;
  return evidenceSummary.replace(/\s+/g, '').length >= CBB_TRL_MIN_EVIDENCE_CHARS;
}

/**
 * Enforces legal TRL transitions & sustained structured evidence:
 * - ANY record with `nextTrl >= 6` (create, upgrade, OR any in-place update) MUST retain valid non-empty evidence
 *   (clearing evidence on a TRL >= 6 record is strictly rejected with 400).
 * - Any multi-level upward jump (> +1 level, e.g. TRL 3 -> 9) MUST explicitly submit valid non-empty evidence.
 */
export function assertValidTrlTransitionAndEvidence(params: {
  previousTrl: number | null;
  nextTrl: number;
  evidenceSummary: string;
  hasReportRef: boolean;
  evidenceExplicitlyProvided: boolean;
}): void {
  const { previousTrl, nextTrl, evidenceSummary, hasReportRef, evidenceExplicitlyProvided } =
    params;
  const hasValidEvidence = hasValidTrlEvidence(evidenceSummary, hasReportRef);

  const isMultiLevelJump = previousTrl !== null && nextTrl - previousTrl > 1;
  const reachesNpiBaseline = nextTrl >= CBB_TRL_HARD_NPI_BASELINE;

  if (isMultiLevelJump) {
    if (!hasValidEvidence || !evidenceExplicitlyProvided) {
      throw new CbbTrlScoreError(
        'TRL_TRANSITION_EVIDENCE_REQUIRED',
        400,
        `核心技术跨级跃迁（TRL ${previousTrl} → TRL ${nextTrl}，跨度超过 +1 级）必须提交非空规范验证证据（至少 ${CBB_TRL_MIN_EVIDENCE_CHARS} 字摘要或验证报告编号）`,
        { previousTrl, nextTrl, minEvidenceChars: CBB_TRL_MIN_EVIDENCE_CHARS },
      );
    }
  }

  if (reachesNpiBaseline && !hasValidEvidence) {
    throw new CbbTrlScoreError(
      'TRL_EVIDENCE_REQUIRED',
      400,
      `成熟度处于 TRL ${nextTrl}（≥ TRL ${CBB_TRL_HARD_NPI_BASELINE} 量产基准）必须持续保留非空规范验证依据（至少 ${CBB_TRL_MIN_EVIDENCE_CHARS} 字摘要或报告编号），严禁清空证据`,
      { nextTrl, minEvidenceChars: CBB_TRL_MIN_EVIDENCE_CHARS },
    );
  }
}

export function mapTrlRow(raw: unknown): TechTrlAssessmentRecord {
  const p = toPlainRow(raw);
  const currentTrl = Number(p.current_trl ?? 1);
  const targetTrlForNpi = Number(p.target_trl_for_npi ?? CBB_TRL_DEFAULT_NPI_TARGET);
  const effectiveNpiMinTrl = getEffectiveNpiTrlBaseline(targetTrlForNpi);
  const evidenceSummary = String(p.evidence_summary ?? '');
  const hasValidEvidence = hasValidTrlEvidence(evidenceSummary);
  const npiBlocked = isTrlBlockedForNpi(currentTrl, targetTrlForNpi) || !hasValidEvidence;

  const domainRaw = String(p.tech_domain ?? 'signal_processing');
  const techDomain: TechDomain = (TECH_DOMAINS as readonly string[]).includes(domainRaw)
    ? (domainRaw as TechDomain)
    : 'signal_processing';

  const riskRaw = String(p.risk_flag ?? '');
  const riskFlag: TrlRiskFlag = (TRL_RISK_FLAGS as readonly string[]).includes(riskRaw)
    ? (riskRaw as TrlRiskFlag)
    : computeTrlRiskFlag(currentTrl, targetTrlForNpi);

  const updatedByName = String(p.updated_by_name ?? '研发架构师');

  return {
    id: Number(p.id ?? 0),
    techCode: String(p.tech_code ?? ''),
    techName: String(p.tech_name ?? ''),
    techDomain,
    currentTrl,
    targetTrlForNpi,
    effectiveNpiMinTrl,
    hasValidEvidence,
    npiBlocked,
    evidenceSummary,
    linkedProjectCodes: parseStringArrayJson(p.linked_project_codes_json),
    riskFlag,
    ownerName: String(p.owner_name ?? '预研负责人'),
    assessedAt: toIsoTimestamp(p.assessed_at),
    lockVersion: Number(p.lock_version ?? 1),
    updatedByName,
    evaluatedByName: updatedByName,
    updatedByUserId: parseNumericUserId(p.updated_by_user_id),
    createdAt: toIsoTimestamp(p.created_at ?? p.createdAt),
    updatedAt: toIsoTimestamp(p.updated_at ?? p.updatedAt),
  };
}
