import type { Database } from '@nocobase/database';
import {
  AI_PREREVIEW_DIMENSION_KEYS,
  AI_PREREVIEW_DIMENSION_LABELS,
  AI_PREREVIEW_STAGE_LABELS,
  isReviewNodeKey,
  type AiPrereviewDimensionKey,
  type AiPrereviewDimensionSummary,
  type AiPrereviewFinding,
  type AiPrereviewSnapshotPayload,
  type AiPrereviewStageCode,
  type AiPrereviewVerdict,
  type AiPrereviewVetoItem,
} from '../../shared/ai-prereview/index';
import { deriveRecommendedActions, extractTopRisks, generateExecutiveBrief } from './brief-generator';
import { parseSafeBigIntId, redactFreeTextPii, sanitizeOwnerRole } from './errors';

const DIMENSION_TABLES: Record<AiPrereviewDimensionKey, string[]> = {
  deliverables: ['rd_node_deliverables'],
  prereview_checklists: ['rd_prereview_checklists'],
  issues_defects: ['rd_ipd_issues', 'rd_plm_quality_issues'],
  changes_substitutes: ['rd_plm_ecrs', 'rd_plm_substitute_audits'],
  certs_compat: ['rd_plm_compliance_certs', 'rd_plm_hw_fw_compat'],
  workflow_nodes: ['rd_workflow_nodes'],
};

/**
 * Replaces isolated single tildes (`~`) with full-width `～` so ranges like `85~105C`
 * or `~20 dB` are never misrendered as GFM strikethrough in Markdown viewers.
 */
export function sanitizeSingleTilde(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/(?<!~)~(?!~)/g, '～');
}

function normalizeFindingSeverity(raw: unknown): AiPrereviewFinding['severity'] {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'S0' || val === 'P0' || val === 'VETO' || val === 'BLOCKER' || val === '严重') return 'veto';
  if (val === 'S1' || val === 'P1' || val === 'CRITICAL' || val === 'HIGH' || val === '高') return 'critical';
  if (val === 'S2' || val === 'P2' || val === 'WARNING' || val === 'MEDIUM' || val === '中') return 'warning';
  return 'info';
}

export function reviewSeverity(item: Record<string, unknown>) {
  const severity = normalizeFindingSeverity(item.severity ?? item.priority ?? item.level);
  return item.is_veto === true || item.isVeto === true ? 'veto' : severity;
}

function mapRawFindings(
  rawFindings: readonly Record<string, unknown>[],
  findingRowId: string,
  verdictSuggestion: 'ready' | 'conditional_pass' | 'veto_blocked',
): AiPrereviewFinding[] {
  return rawFindings.map((item, idx) => {
    const severity = reviewSeverity(item);
    const isVeto = severity === 'veto';
    const domain = sanitizeSingleTilde(redactFreeTextPii(String(item.domain ?? item.discipline ?? '综合评审').trim()));
    const deliverable = sanitizeSingleTilde(
      redactFreeTextPii(String(item.deliverable_name ?? item.deliverable ?? item.target_deliverable ?? '').trim()),
    );
    const titleCore = sanitizeSingleTilde(
      redactFreeTextPii(String(item.title ?? item.description ?? item.reason ?? `质询项 #${idx + 1}`).trim()),
    );
    const evidence = sanitizeSingleTilde(
      redactFreeTextPii(
        String(item.quantitative_evidence ?? item.evidence ?? item.reason ?? item.description ?? '').trim(),
      ),
    );
    const remediation = sanitizeSingleTilde(
      redactFreeTextPii(String(item.remediation ?? item.suggestion ?? item.recommended_action ?? '').trim()),
    );
    const ownerRole = sanitizeOwnerRole(item.ownerRole ?? item.owner_role, 'TR评审专家');
    const status: AiPrereviewFinding['status'] =
      isVeto || severity === 'critical'
        ? 'fail'
        : verdictSuggestion === 'ready'
          ? 'warning'
          : 'fail';
    const prefix = [domain, deliverable].filter(Boolean).join(' · ');
    return {
      findingId: `rf_${findingRowId}_${idx + 1}`,
      dimension: 'prereview_checklists',
      title: prefix ? `[${prefix}] ${titleCore}` : titleCore,
      severity: isVeto ? 'veto' : severity,
      status,
      isVeto,
      evidenceStatus: 'verified',
      sourceTable: 'rd_ipd_review_findings',
      sourceId: findingRowId,
      sourceRecordId: findingRowId,
      diagnosticFlag: null,
      evidenceSummary: evidence || titleCore,
      ownerRole,
      ...(remediation ? { recommendedAction: remediation } : {}),
    };
  });
}

export function appendReviewSummarySection(
  baseMarkdown: string,
  reviewSummaryMarkdown?: string | null,
): string {
  const cleanSummary = sanitizeSingleTilde(redactFreeTextPii(reviewSummaryMarkdown ?? '')).trim();
  if (!cleanSummary) return baseMarkdown;
  const section = `## AI 预审结论摘要\n\n${cleanSummary}\n`;
  const marker = '\n## 二、';
  const idx = baseMarkdown.indexOf(marker);
  if (idx >= 0) {
    return `${baseMarkdown.slice(0, idx)}\n\n${section}${baseMarkdown.slice(idx)}`;
  }
  return `${baseMarkdown.trimEnd()}\n\n${section}`;
}

export interface SyncReviewFindingInput {
  project: Record<string, unknown>;
  projectId: string;
  nodeKey: string;
  runId: string;
  verdictSuggestion: 'ready' | 'conditional_pass' | 'veto_blocked';
  summaryMarkdown: string;
  findings: readonly Record<string, unknown>[];
  findingRowId: unknown;
  actorUserId: string;
  actorRoles: readonly string[];
  createdAt: Date;
}

export async function syncReviewFindingToAiPrereview(
  db: Database,
  transaction: unknown,
  input: SyncReviewFindingInput,
): Promise<void> {
  const runsCol = db.getCollection?.('rd_ai_prereview_runs');
  if (!runsCol?.model) return;

  const findingRowId = String(input.findingRowId ?? input.runId);
  const stageCode = input.nodeKey.slice(0, 16) as AiPrereviewStageCode;
  const projectName = sanitizeSingleTilde(
    redactFreeTextPii(String(input.project.name ?? input.projectId)),
  );
  const cleanSummary = sanitizeSingleTilde(redactFreeTextPii(input.summaryMarkdown)).trim();
  const mappedFindings = mapRawFindings(input.findings, findingRowId, input.verdictSuggestion);

  const vetoFindings = mappedFindings.filter((f) => f.isVeto);
  const criticalCount = mappedFindings.filter((f) => f.severity === 'critical').length;
  const warningCount = mappedFindings.filter((f) => f.severity === 'warning').length;
  const vetoFailCount =
    input.verdictSuggestion === 'veto_blocked'
      ? Math.max(1, vetoFindings.length)
      : vetoFindings.length;
  const overallVerdict: AiPrereviewVerdict = input.verdictSuggestion;
  const readinessScore =
    overallVerdict === 'ready'
      ? Math.max(85, 100 - warningCount * 5)
      : overallVerdict === 'conditional_pass'
        ? Math.max(40, 80 - criticalCount * 10 - warningCount * 5)
        : Math.max(0, 45 - vetoFailCount * 15 - criticalCount * 10);

  const stageLabel = isReviewNodeKey(stageCode)
    ? AI_PREREVIEW_STAGE_LABELS[stageCode]
    : stageCode;
  const dimensions: AiPrereviewDimensionSummary[] = AI_PREREVIEW_DIMENSION_KEYS.map((dimKey) => {
    const isChecklist = dimKey === 'prereview_checklists';
    const failedCount = isChecklist
      ? mappedFindings.filter((f) => f.severity === 'veto' || f.severity === 'critical').length
      : 0;
    const warnCount = isChecklist ? warningCount : 0;
    const totalChecked = isChecklist ? mappedFindings.length : 0;
    return {
      dimension: dimKey,
      label: AI_PREREVIEW_DIMENSION_LABELS[dimKey],
      sourceTables: isChecklist ? ['rd_ipd_review_findings'] : DIMENSION_TABLES[dimKey],
      evidenceStatus: isChecklist ? 'verified' : 'partial',
      totalChecked,
      passedCount: 0,
      failedCount,
      warningCount: warnCount,
      summary: isChecklist
        ? `AI 预审质询共 ${totalChecked} 项（否决 ${vetoFailCount} / 严重 ${criticalCount} / 预警 ${warnCount}）`
        : '本轮由 AI 预审质询回写',
    };
  });

  const vetoItems: AiPrereviewVetoItem[] = vetoFindings.map((f) => ({
    itemKey: f.findingId,
    stage: stageLabel,
    title: f.title,
    verdict: 'fail',
    passed: false,
    applicableToStage: true,
    sourceTable: 'rd_ipd_review_findings',
    sourceId: findingRowId,
    sourceRecordId: findingRowId,
    diagnosticFlag: null,
    evidenceSummary: f.evidenceSummary,
    checkedByRole: f.ownerRole ?? 'TR评审专家',
  }));

  const topRisks = extractTopRisks(mappedFindings, 8);
  const recommendedActions = deriveRecommendedActions(overallVerdict, topRisks, dimensions);
  const actorName = sanitizeOwnerRole(input.actorRoles[0], 'TR评审专家');
  const createdAtIso = input.createdAt.toISOString();

  const snapshot: AiPrereviewSnapshotPayload = {
    schemaVersion: 1,
    projectName,
    projectSource: input.project.source === 'native' ? 'native' : 'meegle',
    dimensions,
    vetoItems,
    topRisks,
    recommendedActions,
    sourceKind: 'ipd_review_findings',
    reviewRunId: input.runId,
    reviewSummaryMarkdown: cleanSummary,
  };

  const baseBrief = generateExecutiveBrief({
    projectCode: input.projectId,
    projectName,
    stageCode,
    runMode: 'ai_assisted',
    overallVerdict,
    readinessScore,
    vetoFailCount,
    mandatoryMissingCount: 0,
    actorName,
    createdAtIso,
    dimensions,
    vetoItems,
    findings: mappedFindings,
  }).briefMarkdown;
  const briefMarkdown = appendReviewSummarySection(sanitizeSingleTilde(baseBrief), cleanSummary);

  await runsCol.model.create(
    {
      project_id: parseSafeBigIntId(input.project.id),
      project_code: input.projectId,
      stage_code: stageCode,
      run_mode: 'ai_assisted',
      overall_verdict: overallVerdict,
      readiness_score: readinessScore,
      veto_fail_count: vetoFailCount,
      mandatory_missing_count: 0,
      findings_json: mappedFindings,
      snapshot_json: snapshot,
      brief_markdown: briefMarkdown,
      actor_user_id: parseSafeBigIntId(input.actorUserId),
      actor_name: actorName,
      created_at: input.createdAt,
    },
    { transaction },
  );
}
