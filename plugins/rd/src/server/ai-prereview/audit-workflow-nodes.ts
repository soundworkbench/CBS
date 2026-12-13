import {
  AI_PREREVIEW_DIMENSION_LABELS,
  type AiPrereviewDimensionSummary,
  type AiPrereviewFinding,
} from '../../shared/ai-prereview/index';
import { normalizeIpdNodeStatus } from '../ipd/ipd-mappers';
import type { TableQueryOutcome } from './db-query';
import { sanitizeOwnerRole } from './errors';
import {
  makeTableDiagnosticFinding,
  type AuditProjectContext,
} from './audit-plm-dimensions';

/**
 * Dimension 6: Workflow node schedule & status check (`rd_workflow_nodes`).
 * Reuses canonical `normalizeIpdNodeStatus` so both native `'done'` and Meegle `'finished'`
 * resolve as completed, while `'blocked'` and non-done overdue nodes are flagged.
 */
export function auditWorkflowNodes(
  project: AuditProjectContext,
  nodesTable: TableQueryOutcome,
): { findings: AiPrereviewFinding[]; dimension: AiPrereviewDimensionSummary; isIncompleteCore: boolean } {
  if (nodesTable.state !== 'ok' || nodesTable.isEmptyTable) {
    const f = makeTableDiagnosticFinding('workflow_nodes', 'rd_workflow_nodes', nodesTable, true);
    return {
      findings: [f],
      isIncompleteCore: true,
      dimension: {
        dimension: 'workflow_nodes',
        label: AI_PREREVIEW_DIMENSION_LABELS.workflow_nodes,
        sourceTables: ['rd_workflow_nodes'],
        evidenceStatus: f.evidenceStatus,
        totalChecked: 0,
        passedCount: 0,
        failedCount: f.severity === 'critical' ? 1 : 0,
        warningCount: f.severity === 'warning' ? 1 : 0,
        summary: f.evidenceSummary,
      },
    };
  }

  const projNodes = nodesTable.rows.filter(
    (r) =>
      String(r.project_work_item_id ?? '').trim() === project.projectCode &&
      r.is_tailored_out !== true,
  );

  if (projNodes.length === 0) {
    const f: AiPrereviewFinding = {
      findingId: 'nodes_no_match',
      dimension: 'workflow_nodes',
      title: '项目无关联流程节点记录',
      severity: 'warning',
      status: 'no_match',
      isVeto: false,
      evidenceStatus: 'no_match',
      sourceTable: 'rd_workflow_nodes',
      sourceId: 'NO_MATCH',
      sourceRecordId: null,
      diagnosticFlag: 'NO_MATCH',
      evidenceSummary: `rd_workflow_nodes 存在数据，但项目 ${project.projectCode}（来源：${project.source}）未关联任何有效流程节点。`,
      ownerRole: 'PMO评审员',
      recommendedAction: '请同步或初始化本项目 IPD 流程节点后再复跑预审',
      deductionPoints: 15,
    };
    return {
      findings: [f],
      isIncompleteCore: true,
      dimension: {
        dimension: 'workflow_nodes',
        label: AI_PREREVIEW_DIMENSION_LABELS.workflow_nodes,
        sourceTables: ['rd_workflow_nodes'],
        evidenceStatus: 'no_match',
        totalChecked: 0,
        passedCount: 0,
        failedCount: 0,
        warningCount: 1,
        summary: f.evidenceSummary,
      },
    };
  }

  const findings: AiPrereviewFinding[] = [];
  let passCount = 0;
  let failCount = 0;
  let warnCount = 0;

  for (const node of projNodes) {
    const delayDays = Number(node.delay_days ?? 0);
    const normalizedStatus = normalizeIpdNodeStatus(node.status);
    const recordId = String(node.id ?? node.node_key ?? 'unknown');
    const nodeKey = String(node.node_key ?? recordId).trim();
    const nodeCode = String(node.code ?? '').trim();
    const controlledLabel = nodeCode ? `${nodeCode} (${nodeKey})` : nodeKey;
    const ownerRole = sanitizeOwnerRole(node.owner_role ?? node.owner_name, 'PDT经理');

    if (normalizedStatus === 'done') {
      passCount += 1;
      continue;
    }
    if (normalizedStatus === 'blocked') {
      failCount += 1;
      findings.push({
        findingId: `node_blocked_${recordId}`,
        dimension: 'workflow_nodes',
        title: `流程节点处于阻断状态：${controlledLabel}`,
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_workflow_nodes',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `节点 ${controlledLabel} 当前归一化状态为 blocked（原值 ${String(node.status ?? '')}，责任角色：${ownerRole}）。`,
        ownerRole,
        recommendedAction: `解除流程节点 ${controlledLabel} 的阻断依赖`,
        deductionPoints: 12,
      });
      continue;
    }
    if (delayDays > 0) {
      const severe = delayDays >= 7;
      if (severe) failCount += 1;
      else warnCount += 1;
      findings.push({
        findingId: `node_delay_${recordId}`,
        dimension: 'workflow_nodes',
        title: `流程节点超期 ${delayDays} 天：${controlledLabel}`,
        severity: severe ? 'critical' : 'warning',
        status: severe ? 'fail' : 'warning',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_workflow_nodes',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `节点 ${controlledLabel}（状态 ${normalizedStatus}，责任角色：${ownerRole}）当前已超期 ${delayDays} 天。`,
        ownerRole,
        recommendedAction: `对超期节点 ${controlledLabel} 制定赶工纠偏计划`,
        deductionPoints: severe ? 12 : 5,
      });
    } else {
      passCount += 1;
    }
  }

  return {
    findings,
    isIncompleteCore: false,
    dimension: {
      dimension: 'workflow_nodes',
      label: AI_PREREVIEW_DIMENSION_LABELS.workflow_nodes,
      sourceTables: ['rd_workflow_nodes'],
      evidenceStatus: 'verified',
      totalChecked: projNodes.length,
      passedCount: passCount,
      failedCount: failCount,
      warningCount: warnCount,
      summary: `共检查 ${projNodes.length} 个有效流程节点，阻断/严重超期(≥7天) ${failCount} 个，轻度超期 ${warnCount} 个。`,
    },
  };
}
