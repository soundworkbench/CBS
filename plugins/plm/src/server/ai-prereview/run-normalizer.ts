import {
  AI_PREREVIEW_DIAGNOSTIC_FLAGS, isReviewNodeKey, AI_PREREVIEW_STAGE_LABELS,
  AI_PREREVIEW_DIMENSION_KEYS,
  AI_PREREVIEW_DIMENSION_LABELS,
  type AiPrereviewDiagnosticFlag,
  type AiPrereviewDimensionKey,
  type AiPrereviewDimensionSummary,
  type AiPrereviewEvidenceStatus,
  type AiPrereviewFinding,
  type AiPrereviewRunRecord,
  type AiPrereviewSnapshotPayload,
  type AiPrereviewStageCode,
  type AiPrereviewVerdict,
  type AiPrereviewVetoItem,
} from '../../shared/ai-prereview/index';
import { nodeSummary } from './node-audit';
import { CANONICAL_NINE_VETOS, PMO_STAGE_ORDER } from './audit-ipd-dimensions';
import {
  LEGACY_FREETEXT_OMITTED_PLACEHOLDER,
  deriveRecommendedActions,
  formatProvenanceLabel,
  generateExecutiveBrief,
} from './brief-generator';
import {
  parseSafeBigIntId,
  redactFreeTextPii,
  sanitizeOwnerRole,
} from './errors';
import { appendReviewSummarySection, sanitizeSingleTilde } from './review-finding-sync';

export { LEGACY_FREETEXT_OMITTED_PLACEHOLDER };

const CANONICAL_VETO_BY_KEY = new Map(CANONICAL_NINE_VETOS.map((v) => [v.itemKey, v]));
const VALID_DIMENSIONS = new Set<string>(AI_PREREVIEW_DIMENSION_KEYS);
const VALID_DIAGNOSTIC_FLAGS = new Set<string>(AI_PREREVIEW_DIAGNOSTIC_FLAGS);
const VALID_SEVERITIES = new Set<string>(['veto', 'critical', 'warning', 'info']);
const VALID_FINDING_STATUSES = new Set<string>([
  'pass',
  'na',
  'fail',
  'warning',
  'pending',
  'missing',
  'empty_table',
  'no_match',
  'unlinked_project',
  'unavailable',
]);
const VALID_EVIDENCE_STATUSES = new Set<string>([
  'verified',
  'partial',
  'empty_table',
  'no_match',
  'unlinked_project',
  'unavailable',
  'not_retained',
]);
const VALID_VETO_STAGES = new Set<string>([
  ...Object.keys(PMO_STAGE_ORDER),
  ...CANONICAL_NINE_VETOS.map((v) => v.stage),
  'ALL',
]);
const VALID_VETO_VERDICTS = new Set<string>([
  'pass',
  'na',
  'fail',
  'conditional_pass',
  'pending',
  'not_seeded',
  'not_retained',
]);
const SAFE_TABLE_RE = /^rd_[a-z0-9_]{1,60}$/;
const SAFE_RECORD_ID_RE = /^(?:\d+|[A-Z]{2,8}-\d[A-Za-z0-9-]*|[a-z][a-z0-9]*_[a-z0-9_]+)$/;
const SAFE_FINDING_ID_RE = /^[a-z][a-z0-9_:-]{1,79}$/i;

const SEVERITY_LABEL: Record<AiPrereviewFinding['severity'], string> = {
  veto: '一票否决阻断',
  critical: '严重阻断',
  warning: '预警关注',
  info: '实库提示',
};

const DIMENSION_TABLES: Record<AiPrereviewDimensionKey, string[]> = {
  deliverables: ['rd_node_deliverables'],
  prereview_checklists: ['rd_prereview_checklists'],
  issues_defects: ['rd_ipd_issues', 'rd_plm_quality_issues'],
  changes_substitutes: ['rd_plm_ecrs', 'rd_plm_substitute_audits'],
  certs_compat: ['rd_plm_compliance_certs', 'rd_plm_hw_fw_compat'],
  workflow_nodes: ['rd_workflow_nodes'],
};

function sanitizeRecordIdToken(raw: unknown): string | null {
  const s = String(raw ?? '').trim();
  return s && SAFE_RECORD_ID_RE.test(s) ? s : null;
}

function sanitizeDiagnosticFlagToken(raw: unknown): AiPrereviewDiagnosticFlag | null {
  const s = String(raw ?? '').trim();
  return VALID_DIAGNOSTIC_FLAGS.has(s) ? (s as AiPrereviewDiagnosticFlag) : null;
}

function sanitizeTableName(raw: unknown): string {
  const s = String(raw ?? '').trim();
  return SAFE_TABLE_RE.test(s) ? s : 'unknown_table';
}

/**
 * Reconstructs a persisted finding strictly from controlled structured fields
 * (`dimension`, `severity`, `status`, `evidenceStatus`, `sourceTable`, `sourceRecordId`,
 * `diagnosticFlag`, allowlisted `ownerRole`) so historical free-text PII can NEVER
 * leak into history lists, detail JSON, snapshots, Markdown, or CSV exports.
 */
function reconstructFindingFromControlledFields(f: AiPrereviewFinding): AiPrereviewFinding {
  const safeRole = sanitizeOwnerRole(f.ownerRole, '研发工程师');
  const safeDim: AiPrereviewDimensionKey = VALID_DIMENSIONS.has(String(f.dimension))
    ? f.dimension
    : 'deliverables';
  const safeSeverity: AiPrereviewFinding['severity'] = VALID_SEVERITIES.has(String(f.severity))
    ? f.severity
    : 'info';
  const safeStatus: AiPrereviewFinding['status'] = VALID_FINDING_STATUSES.has(String(f.status))
    ? f.status
    : 'fail';
  const safeEvidenceStatus: AiPrereviewEvidenceStatus = VALID_EVIDENCE_STATUSES.has(
    String(f.evidenceStatus),
  )
    ? f.evidenceStatus
    : 'not_retained';
  const safeTable = sanitizeTableName(f.sourceTable);
  const safeDiagFlag = sanitizeDiagnosticFlagToken(f.diagnosticFlag);
  const safeRecordId =
    sanitizeRecordIdToken(f.sourceRecordId) ??
    (!safeDiagFlag ? sanitizeRecordIdToken(f.sourceId) : null);
  const safeSourceId = safeRecordId ?? safeDiagFlag ?? 'NOT_RETAINED';
  const rawFindingId = String(f.findingId ?? '').trim();
  const safeFindingId =
    rawFindingId && SAFE_FINDING_ID_RE.test(rawFindingId) && /[_:-]/.test(rawFindingId)
      ? rawFindingId
      : `legacy_${safeDim}`;

  const dimLabel = AI_PREREVIEW_DIMENSION_LABELS[safeDim] ?? '预审核验';
  const sevLabel = SEVERITY_LABEL[safeSeverity] ?? '核验提示';
  const prov = formatProvenanceLabel(safeTable, safeRecordId, safeDiagFlag, safeSourceId);

  const safeTitle = f.isVeto
    ? `一票否决核验异常（${prov}）`
    : `[${dimLabel}] ${sevLabel}（${prov}）`;

  const safeSummary = `来源：${prov}；维度：${dimLabel}；状态：${safeStatus}；证据：${safeEvidenceStatus}；责任角色：${safeRole}。${LEGACY_FREETEXT_OMITTED_PLACEHOLDER}`;

  return {
    findingId: safeFindingId,
    dimension: safeDim,
    title: safeTitle,
    severity: safeSeverity,
    status: safeStatus,
    isVeto: Boolean(f.isVeto),
    evidenceStatus: safeEvidenceStatus,
    sourceTable: safeTable,
    sourceId: safeSourceId,
    sourceRecordId: safeRecordId,
    diagnosticFlag: safeDiagFlag,
    evidenceSummary: safeSummary,
    ownerRole: safeRole,
    ...(safeStatus !== 'pass' && safeStatus !== 'na'
      ? { recommendedAction: `由 ${safeRole} 核查并闭环 ${prov} 对应事项` }
      : {}),
    ...(typeof f.deductionPoints === 'number' ? { deductionPoints: f.deductionPoints } : {}),
  };
}

function sanitizeFreshFinding(f: AiPrereviewFinding): AiPrereviewFinding {
  return {
    ...f,
    title: sanitizeSingleTilde(redactFreeTextPii(f.title)),
    evidenceSummary: sanitizeSingleTilde(redactFreeTextPii(f.evidenceSummary)),
    ...(f.ownerRole ? { ownerRole: sanitizeOwnerRole(f.ownerRole, '研发工程师') } : {}),
    ...(f.recommendedAction ? { recommendedAction: sanitizeSingleTilde(redactFreeTextPii(f.recommendedAction)) } : {}),
  };
}

function sanitizeSnapshotForOutput(
  s: AiPrereviewSnapshotPayload,
  overallVerdict: AiPrereviewVerdict,
  trustFreshStructured: boolean,
): AiPrereviewSnapshotPayload {
  const safeDimensions: AiPrereviewDimensionSummary[] = Array.isArray(s.dimensions)
    ? s.dimensions.map((d) => {
        const safeDim: AiPrereviewDimensionKey = VALID_DIMENSIONS.has(String(d.dimension))
          ? d.dimension
          : 'deliverables';
        const safeLabel = AI_PREREVIEW_DIMENSION_LABELS[safeDim];
        const safeEvStatus: AiPrereviewEvidenceStatus = VALID_EVIDENCE_STATUSES.has(
          String(d.evidenceStatus),
        )
          ? d.evidenceStatus
          : 'not_retained';
        const totalChecked = Number(d.totalChecked ?? 0);
        const passedCount = Number(d.passedCount ?? 0);
        const failedCount = Number(d.failedCount ?? 0);
        const warningCount = Number(d.warningCount ?? 0);
        return {
          dimension: safeDim,
          label: safeLabel,
          sourceTables: DIMENSION_TABLES[safeDim],
          evidenceStatus: safeEvStatus,
          totalChecked,
          passedCount,
          failedCount,
          warningCount,
          summary: `${safeLabel}（状态：${safeEvStatus}，已检 ${totalChecked} / 通过 ${passedCount} / 阻断 ${failedCount} / 预警 ${warningCount}）`,
        };
      })
    : [];

  const safeVetos: AiPrereviewVetoItem[] = Array.isArray(s.vetoItems)
    ? s.vetoItems.map((v) => {
        const safeRole = v.checkedByRole ? sanitizeOwnerRole(v.checkedByRole, 'PMO评审员') : null;
        const canonical = CANONICAL_VETO_BY_KEY.get(v.itemKey);
        const safeItemKey = canonical ? canonical.itemKey : 'custom_veto_item';
        const safeTitle = canonical ? canonical.title : '自定义否决项';
        const safeStage = (
          canonical
            ? canonical.stage
            : VALID_VETO_STAGES.has(String(v.stage))
              ? String(v.stage)
              : 'ALL'
        ) as AiPrereviewVetoItem['stage'];
        const safeVerdict = (VALID_VETO_VERDICTS.has(String(v.verdict))
          ? v.verdict
          : 'not_retained') as AiPrereviewVetoItem['verdict'];
        const safeDiagFlag = sanitizeDiagnosticFlagToken(v.diagnosticFlag);
        const safeRecordId =
          sanitizeRecordIdToken(v.sourceRecordId) ??
          (!safeDiagFlag ? sanitizeRecordIdToken(v.sourceId) : null);
        const safeSourceId = safeRecordId ?? safeDiagFlag ?? 'NOT_RETAINED';
        const diagNote = safeDiagFlag ? `，诊断标志：${safeDiagFlag}` : '';
        return {
          itemKey: safeItemKey,
          stage: safeStage,
          title: safeTitle,
          verdict: safeVerdict,
          passed: Boolean(v.passed),
          applicableToStage: Boolean(v.applicableToStage),
          sourceTable: sanitizeTableName(v.sourceTable || 'rd_prereview_checklists'),
          sourceId: safeSourceId,
          sourceRecordId: safeRecordId,
          diagnosticFlag: safeDiagFlag,
          checkedByRole: safeRole,
          evidenceSummary: `阶段「${safeStage}」条目 ${safeItemKey} 核验状态：${safeVerdict}${diagNote}（核验角色：${safeRole ?? '未指定'}）。`,
        };
      })
    : [];

  const safeTopRisks = Array.isArray(s.topRisks)
    ? s.topRisks.map((r) =>
        trustFreshStructured
          ? sanitizeFreshFinding(r)
          : reconstructFindingFromControlledFields(r),
      )
    : [];

  const safeActions = trustFreshStructured
    ? (Array.isArray(s.recommendedActions)
        ? s.recommendedActions.map((a) => sanitizeSingleTilde(redactFreeTextPii(a)))
        : [])
    : deriveRecommendedActions(overallVerdict, safeTopRisks, safeDimensions);

  return {
    schemaVersion: 1,
    projectName: sanitizeSingleTilde(redactFreeTextPii(s.projectName)),
    projectSource: s.projectSource === 'native' ? 'native' : 'meegle',
    dimensions: safeDimensions,
    vetoItems: safeVetos,
    topRisks: safeTopRisks,
    recommendedActions: safeActions,
    ...(s.sourceKind === 'ipd_review_findings'
      ? {
          sourceKind: 'ipd_review_findings' as const,
          ...(s.reviewRunId ? { reviewRunId: String(s.reviewRunId) } : {}),
          ...(s.reviewSummaryMarkdown
            ? { reviewSummaryMarkdown: sanitizeSingleTilde(redactFreeTextPii(s.reviewSummaryMarkdown)) }
            : {}),
        }
      : {}),
  };
}

function buildLegacyFallbackBrief(params: {
  projectCode: string;
  projectName: string;
  stageCode: AiPrereviewStageCode;
  runMode: AiPrereviewRunRecord['run_mode'];
  overallVerdict: AiPrereviewVerdict;
  readinessScore: number;
  vetoFailCount: number;
  mandatoryMissingCount: number;
  actorName: string;
  createdAt: string;
  findings: AiPrereviewFinding[];
}): string {
  const dimensions: AiPrereviewDimensionSummary[] = AI_PREREVIEW_DIMENSION_KEYS.map((dimKey) => ({
    dimension: dimKey,
    label: AI_PREREVIEW_DIMENSION_LABELS[dimKey],
    sourceTables: DIMENSION_TABLES[dimKey],
    evidenceStatus: 'not_retained',
    totalChecked: 0,
    passedCount: 0,
    failedCount: params.findings.filter(
      (f) => f.dimension === dimKey && (f.severity === 'veto' || f.severity === 'critical'),
    ).length,
    warningCount: params.findings.filter((f) => f.dimension === dimKey && f.severity === 'warning')
      .length,
    summary: LEGACY_FREETEXT_OMITTED_PLACEHOLDER,
  }));

  const vetoItems: AiPrereviewVetoItem[] = CANONICAL_NINE_VETOS.map((v) => ({
    itemKey: v.itemKey,
    stage: v.stage,
    title: v.title,
    verdict: 'not_retained',
    passed: false,
    applicableToStage: false,
    sourceTable: 'rd_prereview_checklists',
    sourceId: 'NOT_RETAINED',
    sourceRecordId: null,
    diagnosticFlag: 'NOT_RETAINED',
    evidenceSummary: LEGACY_FREETEXT_OMITTED_PLACEHOLDER,
    checkedByRole: null,
  }));

  const rebuilt = generateExecutiveBrief({
    projectCode: params.projectCode,
    projectName: params.projectName,
    stageCode: params.stageCode,
    runMode: params.runMode,
    overallVerdict: params.overallVerdict,
    readinessScore: params.readinessScore,
    vetoFailCount: params.vetoFailCount,
    mandatoryMissingCount: params.mandatoryMissingCount,
    actorName: params.actorName,
    createdAtIso: params.createdAt,
    dimensions,
    vetoItems,
    findings: params.findings,
  });

  return `${rebuilt.briefMarkdown}\n> 说明：${LEGACY_FREETEXT_OMITTED_PLACEHOLDER}\n`;
}

/**
 * Normalizes a persisted run row for API output:
 * - Prefers immutable `snapshot_json.projectName` over live project names.
 * - Omits `actor_user_id` from executive brief responses (kept in DB audit column only).
 * - On historical reads (`trustFreshStructured = false`), NEVER echoes raw stored free text
 *   from legacy `brief_markdown`, `findings_json`, or `snapshot_json`; strictly reconstructs
 *   from controlled structured fields and replaces unreconstructable text with the fixed placeholder.
 */
export function normalizeRunRecord(
  raw: Record<string, unknown>,
  fallbackProjectName?: string,
  options: { trustFreshStructured?: boolean } = {},
): AiPrereviewRunRecord {
  const trustFresh = options.trustFreshStructured === true;
  const overallVerdict = String(raw.overall_verdict ?? 'conditional_pass') as AiPrereviewVerdict;

  let parsedRawSnapshot: AiPrereviewSnapshotPayload | null = null;
  if (raw.snapshot_json && typeof raw.snapshot_json === 'object' && !Array.isArray(raw.snapshot_json)) {
    parsedRawSnapshot = raw.snapshot_json as AiPrereviewSnapshotPayload;
  } else if (typeof raw.snapshot_json === 'string' && raw.snapshot_json.trim()) {
    try {
      const parsed = JSON.parse(raw.snapshot_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedRawSnapshot = parsed as AiPrereviewSnapshotPayload;
      }
    } catch {
      parsedRawSnapshot = null;
    }
  }
  const isReviewFindingSync =
    String(raw.run_mode ?? '') === 'ai_assisted' &&
    parsedRawSnapshot?.sourceKind === 'ipd_review_findings';
  const trustStructured = trustFresh || isReviewFindingSync;

  let rawFindings: AiPrereviewFinding[] = [];
  if (Array.isArray(raw.findings_json)) {
    rawFindings = raw.findings_json as AiPrereviewFinding[];
  } else if (typeof raw.findings_json === 'string' && raw.findings_json.trim()) {
    try {
      const parsed = JSON.parse(raw.findings_json);
      if (Array.isArray(parsed)) rawFindings = parsed as AiPrereviewFinding[];
    } catch {
      rawFindings = [];
    }
  }
  const findings = rawFindings.map((f) =>
    trustStructured ? sanitizeFreshFinding(f) : reconstructFindingFromControlledFields(f),
  );

  const snapshot = parsedRawSnapshot
    ? sanitizeSnapshotForOutput(parsedRawSnapshot, overallVerdict, trustStructured)
    : null;

  const createdRaw = raw.created_at ?? raw.createdAt ?? new Date().toISOString();
  const createdAt = createdRaw instanceof Date ? createdRaw.toISOString() : String(createdRaw);
  const resolvedName = snapshot?.projectName
    ? redactFreeTextPii(snapshot.projectName)
    : fallbackProjectName
      ? redactFreeTextPii(fallbackProjectName)
      : undefined;
  const safeActorName = sanitizeOwnerRole(raw.actor_name, 'PMO评审员');
  const stageCode = String(raw.stage_code ?? 'TR5') as AiPrereviewStageCode;
  const runMode = String(raw.run_mode ?? 'deterministic_audit') as AiPrereviewRunRecord['run_mode'];
  const projectCode = String(raw.project_code ?? '');
  const readinessScore = Number(raw.readiness_score ?? 0);
  const vetoFailCount = Number(raw.veto_fail_count ?? 0);
  const mandatoryMissingCount = Number(raw.mandatory_missing_count ?? 0);

  if (snapshot && isReviewNodeKey(stageCode) && !isReviewFindingSync) {
    const checklist = snapshot.dimensions.find(d => d.dimension === 'prereview_checklists');
    if (checklist) checklist.summary = nodeSummary(stageCode, checklist, vetoFailCount);
    // Persisted free text is untrusted. Rebuild historical labels from row IDs and structured statuses.
    const statuses: Record<string, string> = { pass: '通过', na: '不适用（按通过计）', fail: '不通过', pending: '待核验' };
    for (const item of findings) {
      if (trustFresh) continue;
      item.title = `${item.isVeto ? '否决项' : '审查项'} #${item.sourceId}`;
      item.evidenceSummary = statuses[item.status] ?? '待核验';
    }
    snapshot.vetoItems = findings.filter(item => item.isVeto).map(item => ({
      itemKey: item.findingId, title: item.title, stage: AI_PREREVIEW_STAGE_LABELS[stageCode],
      verdict: item.status === 'pass' || item.status === 'na' || item.status === 'fail' ? item.status : 'pending',
      passed: item.status === 'pass' || item.status === 'na', applicableToStage: true,
      sourceTable: item.sourceTable, sourceId: item.sourceId, sourceRecordId: item.sourceRecordId,
      evidenceSummary: item.evidenceSummary, checkedByRole: item.ownerRole,
    }));
  }

  const generatedBrief = snapshot
    ? generateExecutiveBrief({
        projectCode,
        projectName: snapshot.projectName || resolvedName || projectCode,
        stageCode,
        runMode,
        overallVerdict,
        readinessScore,
        vetoFailCount,
        mandatoryMissingCount,
        actorName: safeActorName,
        createdAtIso: createdAt,
        dimensions: snapshot.dimensions,
        vetoItems: snapshot.vetoItems,
        findings,
      }).briefMarkdown
    : buildLegacyFallbackBrief({
        projectCode,
        projectName: resolvedName || projectCode,
        stageCode,
        runMode,
        overallVerdict,
        readinessScore,
        vetoFailCount,
        mandatoryMissingCount,
        actorName: safeActorName,
        createdAt,
        findings,
      });
  const safeBriefMarkdown = isReviewFindingSync
    ? appendReviewSummarySection(sanitizeSingleTilde(generatedBrief), snapshot?.reviewSummaryMarkdown)
    : generatedBrief;

  return {
    id: parseSafeBigIntId(raw.id) ?? 0,
    project_id: parseSafeBigIntId(raw.project_id),
    project_code: projectCode,
    ...(resolvedName ? { project_name: resolvedName } : {}),
    stage_code: stageCode,
    run_mode: runMode,
    overall_verdict: overallVerdict,
    readiness_score: readinessScore,
    veto_fail_count: vetoFailCount,
    mandatory_missing_count: mandatoryMissingCount,
    findings_json: findings,
    snapshot_json: snapshot,
    brief_markdown: safeBriefMarkdown,
    actor_name: safeActorName,
    created_at: createdAt,
  };
}
