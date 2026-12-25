import type { Database } from '@nocobase/database';
import {
  AI_PREREVIEW_DIMENSION_LABELS, AI_PREREVIEW_STAGE_LABELS, REVIEW_THRESHOLDS,
  type AiPrereviewDimensionSummary, type AiPrereviewFinding, type AiPrereviewVerdict,
  type AiPrereviewVetoItem, type ReviewNodeKey,
} from '../../shared/ai-prereview';
import { retiredSlots, slotName } from '../ipd/deliverable-slots';
import { queryTableRows } from './db-query';
import { AiPrereviewServiceError, redactFreeTextPii, sanitizeOwnerRole } from './errors';

const table = 'rd_prereview_checklists';
const dimension = 'prereview_checklists';
const labels = { pass: '通过', na: '不适用（按通过计）', fail: '不通过', pending: '待核验' };

const legacyChecklists: Record<ReviewNodeKey, { keys: string[]; stages: string[] }> = {
  node_1_13: { keys: ['gate_charter', 'gate_cdcp'], stages: ['立项', 'CDCP'] },
  node_2_17: { keys: ['gate_tr1'], stages: ['需求', 'TR1'] },
  node_3_10: { keys: ['gate_tr2'], stages: ['总设计方案', 'TR2'] },
  node_3_22: { keys: ['gate_pdcp'], stages: ['研发评审', 'PDCP'] },
  node_4_9: { keys: ['gate_tr3'], stages: ['详细设计方案', 'TR3'] },
  node_4_17: { keys: ['gate_tr4', 'gate_tr4a'], stages: ['EVT', 'TR4', 'TR4A'] },
  node_5_24: { keys: ['gate_tr5'], stages: ['DVT', 'TR5'] },
  node_6_15: { keys: ['gate_tr6', 'gate_ga'], stages: ['MP', 'TR6', 'GA'] },
};

function matchesLegacyChecklist(row: Record<string, unknown>, node: ReviewNodeKey) {
  const key = String(row.node_key ?? '').trim().toLowerCase();
  const stage = String(row.stage ?? '').trim().toUpperCase();
  // Some native templates stored requirements at gate_cdcp instead of gate_tr1.
  if (key === 'gate_cdcp' && legacyChecklists.node_2_17.stages.includes(stage)) return node === 'node_2_17';
  if (key.startsWith('node_')) return false;
  if (key.startsWith('gate_')) return legacyChecklists[node].keys.includes(key);
  return legacyChecklists[node].stages.includes(stage);
}

function criterionStatus(row: Record<string, unknown>, isVeto: boolean): keyof typeof labels {
  const verdict = String(row.verdict ?? '').trim().toLowerCase();
  if (['fail', 'failed', 'block', 'blocked', 'veto_blocked', 'reject', 'rejected', '不通过', '阻断'].includes(verdict)) return 'fail';
  if (['na', 'not_applicable', '不适用'].includes(verdict)) return 'na';
  if (verdict === 'pass' || (!isVeto && verdict === 'conditional_pass')) return 'pass';
  if (!verdict && row.is_checked === true) return 'pass';
  return 'pending';
}

export function nodeSummary(
  node: ReviewNodeKey,
  counts: Pick<AiPrereviewDimensionSummary, 'totalChecked' | 'passedCount' | 'failedCount' | 'warningCount'>,
  vetoFails: number,
  threshold = REVIEW_THRESHOLDS[node],
) {
  if (!counts.totalChecked) return '该节点尚未绑定评审要素，待补核验（待核验 0 项）。';
  return `共 ${counts.totalChecked} 项，通过 ${counts.passedCount} 项（含不适用），否决项不通过 ${vetoFails} 项，` +
    `常规审查项不通过 ${counts.failedCount - vetoFails} 项（阈值 ${threshold} 项），待核验 ${counts.warningCount} 项。`;
}

async function readChecklist(db: Database, projectCode: string, node?: ReviewNodeKey) {
  const result = await queryTableRows(db, table, {
    where: { project_work_item_id: projectCode, ...(node && { node_key: node }) },
    order: [['sort_order', 'ASC'], ['id', 'ASC']],
    attributes: ['id', 'project_work_item_id', 'node_key', 'stage', 'item_key', 'title', 'is_veto',
      'verdict', 'is_checked', 'checked_by_role', 'sort_order'],
  });
  if (result.state !== 'ok') {
    throw new AiPrereviewServiceError('STORAGE_UNAVAILABLE', 503, '节点预审清单读取失败');
  }
  return result.rows.filter(row => String(row.project_work_item_id) === projectCode && (!node || row.node_key === node));
}

export async function auditReviewNode(
  db: Database,
  projectCode: string,
  node: ReviewNodeKey,
  allowLegacyChecklist: boolean,
  regularFailThreshold?: number,
) {
  let rows = await readChecklist(db, projectCode, node);
  if (!rows.length && allowLegacyChecklist) {
    rows = (await readChecklist(db, projectCode)).filter(row => matchesLegacyChecklist(row, node));
  }
  const findings: AiPrereviewFinding[] = [];
  const vetoItems: AiPrereviewVetoItem[] = [];
  let vetoFailCount = 0;
  let regularFailures = 0;
  let pending = 0;
  let pendingVetos = 0;
  for (const row of rows) {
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
  const threshold = typeof regularFailThreshold === 'number' && Number.isFinite(regularFailThreshold) && regularFailThreshold > 0
    ? regularFailThreshold
    : REVIEW_THRESHOLDS[node];
  let overallVerdict: AiPrereviewVerdict;
  if (vetoFailCount) overallVerdict = 'veto_blocked';
  else if (regularFailures >= threshold) overallVerdict = 'failed';
  else if (!total || pendingVetos) overallVerdict = 'pending';
  else if (regularFailures) overallVerdict = 'conditional_pass';
  else overallVerdict = pending ? 'pending' : 'ready';

  const counts = { totalChecked: total, passedCount, failedCount, warningCount: pending };
  const summary: AiPrereviewDimensionSummary = {
    ...counts, dimension, label: AI_PREREVIEW_DIMENSION_LABELS[dimension], sourceTables: [table],
    evidenceStatus: !total ? 'no_match' : pending ? 'partial' : 'verified',
    summary: nodeSummary(node, counts, vetoFailCount, threshold),
  };
  const dimensions: AiPrereviewDimensionSummary[] = [summary];
  let readinessScore = total ? Math.round(100 * passedCount / total) : 0;

  // Treat non-empty content_markdown deliverables as valid evidence so fallback checks never score 0.
  const delivRes = await queryTableRows(db, 'rd_node_deliverables', {
    where: { project_work_item_id: projectCode, node_key: node },
    attributes: ['id', 'project_work_item_id', 'node_key', 'deliverable_name', 'status', 'content_markdown', 'last_verified_status'],
  });
  if (delivRes.state === 'ok') {
    const nodeDelivs = delivRes.rows.filter(
      row => String(row.project_work_item_id) === projectCode && String(row.node_key) === node &&
        !retiredSlots.get(node)?.has(slotName(String(row.deliverable_name ?? ''))),
    );
    const validDelivs = nodeDelivs.filter(row => {
      const verified = String(row.last_verified_status ?? '').trim();
      const status = String(row.status ?? '').trim();
      if (['block', 'fail', 'blocked'].includes(verified) || status === 'blocked') return false;
      return verified === 'pass' || (typeof row.content_markdown === 'string' && row.content_markdown.trim().length > 0);
    });
    if (validDelivs.length > 0) {
      const delivTotal = nodeDelivs.length;
      const delivPassed = validDelivs.length;
      dimensions.push({
        dimension: 'deliverables',
        label: AI_PREREVIEW_DIMENSION_LABELS.deliverables,
        sourceTables: ['rd_node_deliverables'],
        evidenceStatus: delivPassed === delivTotal ? 'verified' : 'partial',
        totalChecked: delivTotal,
        passedCount: delivPassed,
        failedCount: 0,
        warningCount: Math.max(0, delivTotal - delivPassed),
        summary: `当前节点有效交付件 ${delivPassed}/${delivTotal} 项（含在线 Markdown 正文）。`,
      });
      if (readinessScore === 0 && vetoFailCount === 0 && regularFailures === 0) {
        readinessScore = Math.max(1, Math.min(80, Math.round(80 * delivPassed / delivTotal)));
      }
    }
  }

  return {
    stage_code: node, findings, vetoItems, dimensions, overallVerdict,
    readinessScore,
    vetoFailCount, mandatoryMissingCount: 0,
  };
}
