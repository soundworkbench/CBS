import type { Database } from '@nocobase/database';
import {
  AI_PREREVIEW_DIMENSION_LABELS, AI_PREREVIEW_STAGE_LABELS, REVIEW_THRESHOLDS,
  type AiPrereviewDimensionSummary, type AiPrereviewFinding, type AiPrereviewVerdict,
  type AiPrereviewVetoItem, type ReviewNodeKey,
} from '../../shared/ai-prereview';
import { queryTableRows } from './db-query';
import { AiPrereviewServiceError, redactFreeTextPii, sanitizeOwnerRole } from './errors';

const table = 'rd_prereview_checklists';
const dimension = 'prereview_checklists';
const labels = { pass: '通过', na: '不适用（按通过计）', fail: '不通过', pending: '待核验' };

function criterionStatus(row: Record<string, unknown>, isVeto: boolean): keyof typeof labels {
  const verdict = String(row.verdict ?? '').trim().toLowerCase();
  if (['fail', 'failed', 'block', 'blocked', 'veto_blocked', 'reject', 'rejected', '不通过', '阻断'].includes(verdict)) return 'fail';
  if (['na', 'not_applicable', '不适用'].includes(verdict)) return 'na';
  if (verdict === 'pass' || (!isVeto && verdict === 'conditional_pass')) return 'pass';
  if (!verdict && row.is_checked === true) return 'pass';
  return 'pending';
}

export function nodeSummary(node: ReviewNodeKey, counts: Pick<AiPrereviewDimensionSummary,
  'totalChecked' | 'passedCount' | 'failedCount' | 'warningCount'>, vetoFails: number) {
  if (!counts.totalChecked) return '该节点尚未绑定评审要素，待补核验（待核验 0 项）。';
  return `共 ${counts.totalChecked} 项，通过 ${counts.passedCount} 项（含不适用），否决项不通过 ${vetoFails} 项，` +
    `常规审查项不通过 ${counts.failedCount - vetoFails} 项（阈值 ${REVIEW_THRESHOLDS[node]} 项），待核验 ${counts.warningCount} 项。`;
}

export async function auditReviewNode(db: Database, projectCode: string, node: ReviewNodeKey) {
  const result = await queryTableRows(db, table, {
    where: { project_work_item_id: projectCode, node_key: node },
    order: [['sort_order', 'ASC'], ['id', 'ASC']],
    attributes: ['id', 'project_work_item_id', 'node_key', 'item_key', 'title', 'is_veto',
      'verdict', 'is_checked', 'checked_by_role', 'sort_order'],
  });
  if (result.state !== 'ok') {
    throw new AiPrereviewServiceError('STORAGE_UNAVAILABLE', 503, '节点预审清单读取失败');
  }
  const findings: AiPrereviewFinding[] = [];
  const vetoItems: AiPrereviewVetoItem[] = [];
  let vetoFailCount = 0;
  let regularFailures = 0;
  let pending = 0;
  let pendingVetos = 0;
  for (const row of result.rows) {
    if (String(row.project_work_item_id) !== projectCode || row.node_key !== node) continue;
    const isVeto = row.is_veto === true || row.is_veto === 1 || row.is_veto === 'true';
    const status = criterionStatus(row, isVeto);
    if (status === 'fail') {
      if (isVeto) vetoFailCount++;
      else regularFailures++;
    }
    if (status === 'pending') {
      pending++;
      if (isVeto) pendingVetos++;
    }
    const itemKey = redactFreeTextPii(String(row.item_key ?? row.id));
    const title = redactFreeTextPii(String(row.title || itemKey));
    const sourceId = String(row.id ?? itemKey);
    const ownerRole = sanitizeOwnerRole(row.checked_by_role, 'PMO评审员');
    const evidenceSummary = `${isVeto ? '否决项' : '审查项'} · ${itemKey} · ${labels[status]}`;
    const evidence = { sourceTable: table, sourceId, sourceRecordId: sourceId, evidenceSummary };
    findings.push({
      ...evidence, findingId: `criterion_${sourceId}`, dimension, title, isVeto, status, ownerRole,
      severity: status === 'fail' ? (isVeto ? 'veto' : 'critical') : status === 'pending' ? 'warning' : 'info',
      evidenceStatus: status === 'pending' ? 'partial' : 'verified',
    });
    if (isVeto) vetoItems.push({
      ...evidence, itemKey, stage: AI_PREREVIEW_STAGE_LABELS[node], title, verdict: status,
      passed: status === 'pass' || status === 'na', applicableToStage: true, checkedByRole: ownerRole,
    });
  }

  const total = findings.length;
  const failedCount = vetoFailCount + regularFailures;
  const passedCount = total - failedCount - pending;
  let overallVerdict: AiPrereviewVerdict;
  if (vetoFailCount) overallVerdict = 'veto_blocked';
  else if (regularFailures >= REVIEW_THRESHOLDS[node]) overallVerdict = 'failed';
  else if (!total || pendingVetos) overallVerdict = 'pending';
  else if (regularFailures) overallVerdict = 'conditional_pass';
  else overallVerdict = pending ? 'pending' : 'ready';

  const counts = { totalChecked: total, passedCount, failedCount, warningCount: pending };
  const summary: AiPrereviewDimensionSummary = {
    ...counts, dimension, label: AI_PREREVIEW_DIMENSION_LABELS[dimension], sourceTables: [table],
    evidenceStatus: !total ? 'no_match' : pending ? 'partial' : 'verified',
    summary: nodeSummary(node, counts, vetoFailCount),
  };
  return {
    stage_code: node, findings, vetoItems, dimensions: [summary], overallVerdict,
    readinessScore: total ? Math.round(100 * passedCount / total) : 0,
    vetoFailCount, mandatoryMissingCount: 0,
  };
}
