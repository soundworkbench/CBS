import {
  AI_PREREVIEW_DIMENSION_LABELS,
  type AiPrereviewDiagnosticFlag,
  type AiPrereviewDimensionSummary,
  type AiPrereviewEvidenceStatus,
  type AiPrereviewFinding,
  type AiPrereviewStageCode,
  type AiPrereviewVetoItem,
} from '../../shared/ai-prereview/index';
import { PMO_PREREVIEW_CRITERIA } from '../ipd/pmo-prereview-data';
import type { TableQueryOutcome } from './db-query';
import { sanitizeOwnerRole } from './errors';
import {
  makeTableDiagnosticFinding,
  type AuditProjectContext,
} from './audit-plm-dimensions';
export { auditDeliverablesDimension } from './audit-ipd-deliverables';

export interface StageMappingConfig {
  pmoStages: readonly string[];
  gateNodeKeys: readonly string[];
  stageOrder: number;
}

/**
 * Strict 1:1 gate-to-stage and gate-to-node mapping (no cross-stage aliasing).
 */
export const STAGE_MAPPING: Record<AiPrereviewStageCode, StageMappingConfig> = {
  CDCP: { pmoStages: ['需求'], gateNodeKeys: ['gate_cdcp'], stageOrder: 2 },
  TR1: { pmoStages: ['需求'], gateNodeKeys: ['gate_tr1', 'gate_cdcp'], stageOrder: 2 },
  TR2: { pmoStages: ['总设计方案'], gateNodeKeys: ['gate_tr2'], stageOrder: 3 },
  PDCP: { pmoStages: ['研发评审'], gateNodeKeys: ['gate_pdcp'], stageOrder: 4 },
  TR3: { pmoStages: ['详细设计方案'], gateNodeKeys: ['gate_tr3'], stageOrder: 5 },
  TR4: { pmoStages: ['EVT'], gateNodeKeys: ['gate_tr4'], stageOrder: 6 },
  TR4A: { pmoStages: ['EVT'], gateNodeKeys: ['gate_tr4a'], stageOrder: 6 },
  TR5: { pmoStages: ['DVT'], gateNodeKeys: ['gate_tr5'], stageOrder: 7 },
  TR6: { pmoStages: ['PVT'], gateNodeKeys: ['gate_tr5a'], stageOrder: 8 },
  GA: { pmoStages: ['MP'], gateNodeKeys: ['gate_tr6', 'gate_ga'], stageOrder: 9 },
};

export const CANONICAL_STAGE_NODE_KEYS: Record<string, readonly string[]> = {
  立项: ['gate_charter'],
  需求: ['gate_cdcp', 'gate_tr1'],
  总设计方案: ['gate_tr2'],
  研发评审: ['gate_pdcp'],
  详细设计方案: ['gate_tr3'],
  EVT: ['gate_tr4', 'gate_tr4a'],
  DVT: ['gate_tr5'],
  PVT: ['gate_tr5a'],
  MP: ['gate_tr6', 'gate_ga'],
};

export const PMO_STAGE_ORDER: Record<string, number> = {
  立项: 1,
  需求: 2,
  CDCP: 2,
  TR1: 2,
  总设计方案: 3,
  TR2: 3,
  研发评审: 4,
  PDCP: 4,
  详细设计方案: 5,
  TR3: 5,
  EVT: 6,
  TR4: 6,
  TR4A: 6,
  DVT: 7,
  TR5: 7,
  PVT: 8,
  TR6: 8,
  MP: 9,
  GA: 9,
};

export const CANONICAL_NINE_VETOS = PMO_PREREVIEW_CRITERIA.filter((c) => c.isVeto);

const VERDICT_SEVERITY_RANK: Record<string, number> = {
  fail: 0,
  pending: 1,
  conditional_pass: 2,
  pass: 3,
};

function selectWorstRow(rows: Record<string, unknown>[]): {
  worst: Record<string, unknown>;
  hasConflict: boolean;
  allIds: string[];
} {
  const allIds = rows.map((r) => String(r.id ?? r.item_key ?? 'unknown'));
  const verdicts = new Set(rows.map((r) => String(r.verdict ?? 'pending').trim() || 'pending'));
  const sorted = rows.slice().sort((a, b) => {
    const va = String(a.verdict ?? 'pending').trim() || 'pending';
    const vb = String(b.verdict ?? 'pending').trim() || 'pending';
    return (VERDICT_SEVERITY_RANK[va] ?? 1) - (VERDICT_SEVERITY_RANK[vb] ?? 1);
  });
  return {
    worst: sorted[0]!,
    hasConflict: rows.length > 1 && verdicts.size > 1,
    allIds,
  };
}

function rowMatchesCanonicalStageAndNode(
  row: Record<string, unknown>,
  canonicalStage: string,
): boolean {
  const rowStage = String(row.stage ?? '').trim();
  const rowNode = String(row.node_key ?? '').trim();
  if (rowStage !== canonicalStage) return false;
  if (!rowNode) return false;
  const allowedNodes = CANONICAL_STAGE_NODE_KEYS[canonicalStage];
  if (allowedNodes && !allowedNodes.includes(rowNode)) {
    return false;
  }
  return true;
}

/**
 * Dimension 2: PMO Pre-Review Checklists & 9 Canonical One-Veto Guardrails (`rd_prereview_checklists`).
 * - Enforces BOTH `item_key` AND canonical `(stage, node_key)` provenance (mis-staged rows cannot satisfy vetos).
 * - Synthesizes structured evidence from controlled columns only (zero raw free-text PII leakage).
 */
export function auditChecklistsAndVetos(
  project: AuditProjectContext,
  stageCode: AiPrereviewStageCode,
  stageCfg: StageMappingConfig,
  checklistTable: TableQueryOutcome,
): {
  findings: AiPrereviewFinding[];
  dimension: AiPrereviewDimensionSummary;
  vetoItems: AiPrereviewVetoItem[];
  vetoFailCount: number;
  isIncompleteCore: boolean;
} {
  const findings: AiPrereviewFinding[] = [];
  const tableHealthy = checklistTable.state === 'ok' && !checklistTable.isEmptyTable;
  const projChecks = checklistTable.rows.filter(
    (r) => String(r.project_work_item_id ?? '').trim() === project.projectCode,
  );

  if (!tableHealthy) {
    findings.push(
      makeTableDiagnosticFinding('prereview_checklists', 'rd_prereview_checklists', checklistTable, true),
    );
  }

  const rowsByKey = new Map<string, Record<string, unknown>[]>();
  for (const row of projChecks) {
    const key = String(row.item_key ?? '').trim();
    if (!key) continue;
    const bucket = rowsByKey.get(key) ?? [];
    bucket.push(row);
    rowsByKey.set(key, bucket);
  }

  const isRowTargetStage = (row: Record<string, unknown>): boolean => {
    const st = String(row.stage ?? '').trim();
    const nk = String(row.node_key ?? '').trim();
    return stageCfg.pmoStages.includes(st) && Boolean(nk) && stageCfg.gateNodeKeys.includes(nk);
  };

  const vetoItems: AiPrereviewVetoItem[] = [];
  const seenVetoKeys = new Set<string>();
  let vetoFailCount = 0;
  let passCount = 0;
  let failCount = 0;
  let warnCount = 0;
  let checkedTotal = 0;

  // 1. Evaluate all 9 canonical PMO veto items cumulatively up to target stageOrder
  for (const canonical of CANONICAL_NINE_VETOS) {
    seenVetoKeys.add(canonical.itemKey);
    const canonicalOrder = PMO_STAGE_ORDER[canonical.stage] ?? 99;
    const applicable = canonicalOrder <= stageCfg.stageOrder;
    const allMatchedRows = rowsByKey.get(canonical.itemKey) ?? [];
    const validStageRows = allMatchedRows.filter((r) =>
      rowMatchesCanonicalStageAndNode(r, canonical.stage),
    );
    const misStagedRows = allMatchedRows.filter(
      (r) => !rowMatchesCanonicalStageAndNode(r, canonical.stage),
    );

    if (validStageRows.length === 0) {
      const hasMisStaged = misStagedRows.length > 0;
      const diagFlag: AiPrereviewDiagnosticFlag = hasMisStaged
        ? 'STAGE_MISMATCH'
        : checklistTable.state === 'error'
          ? 'QUERY_ERROR'
          : checklistTable.state === 'missing_table'
            ? 'TABLE_MISSING'
            : checklistTable.state === 'unregistered'
              ? 'TABLE_UNREGISTERED'
              : checklistTable.isEmptyTable
                ? 'TABLE_EMPTY'
                : 'NOT_SEEDED';

      const misDetail = hasMisStaged
        ? `发现同键记录归属错位（stage=${String(misStagedRows[0]?.stage ?? '—')}, node_key=${String(misStagedRows[0]?.node_key ?? '—')}），不符合正典归属（stage=${canonical.stage}, node=${(CANONICAL_STAGE_NODE_KEYS[canonical.stage] ?? []).join('/')}），不得替代核验。`
        : diagFlag === 'QUERY_ERROR'
          ? 'rd_prereview_checklists 查询异常，无法确认该一票否决项通过。'
          : diagFlag === 'TABLE_EMPTY' || diagFlag === 'TABLE_MISSING' || diagFlag === 'TABLE_UNREGISTERED'
            ? 'rd_prereview_checklists 为空表/缺表，该一票否决项未获实库通过证据。'
            : `rd_prereview_checklists 缺失阶段「${canonical.stage}」该正典一票否决项核验记录。`;

      vetoItems.push({
        itemKey: canonical.itemKey,
        stage: canonical.stage,
        title: canonical.title,
        verdict: hasMisStaged ? 'fail' : 'not_seeded',
        passed: false,
        applicableToStage: applicable,
        sourceTable: 'rd_prereview_checklists',
        sourceId: diagFlag,
        sourceRecordId: null,
        diagnosticFlag: diagFlag,
        evidenceSummary: misDetail,
        checkedByRole: null,
      });

      if (applicable) {
        checkedTotal += 1;
        vetoFailCount += 1;
        failCount += 1;
        const evStatus: AiPrereviewEvidenceStatus = hasMisStaged
          ? 'verified'
          : diagFlag === 'QUERY_ERROR'
            ? 'unavailable'
            : diagFlag === 'TABLE_EMPTY' || diagFlag === 'TABLE_MISSING' || diagFlag === 'TABLE_UNREGISTERED'
              ? 'empty_table'
              : 'no_match';
        findings.push({
          findingId: `veto_missing_${canonical.itemKey}`,
          dimension: 'prereview_checklists',
          title: hasMisStaged
            ? `一票否决项阶段/节点错位无效：${canonical.title}`
            : `一票否决项缺失实库核验记录：${canonical.title}`,
          severity: 'veto',
          status: evStatus === 'empty_table' ? 'empty_table' : 'fail',
          isVeto: true,
          evidenceStatus: evStatus,
          sourceTable: 'rd_prereview_checklists',
          sourceId: diagFlag,
          sourceRecordId: null,
          diagnosticFlag: diagFlag,
          evidenceSummary: misDetail,
          ownerRole: 'PMO评审员',
          recommendedAction: `在正典阶段「${canonical.stage}」对应关口节点补齐一票否决项「${canonical.title}」并核验通过`,
          deductionPoints: 30,
        });
      }
      continue;
    }

    const { worst, hasConflict, allIds } = selectWorstRow(validStageRows);
    const verdict = (String(worst.verdict ?? 'pending').trim() || 'pending') as AiPrereviewVetoItem['verdict'];
    const recordId = String(worst.id ?? canonical.itemKey);
    const passed = verdict === 'pass' && !hasConflict;
    const checkedByRole = worst.checked_by_role
      ? sanitizeOwnerRole(worst.checked_by_role, 'PMO评审员')
      : null;
    // Structured controlled-field evidence only (never pass raw free-text evidence_note)
    const evidenceSummary = hasConflict
      ? `阶段「${canonical.stage}」发现 ${validStageRows.length} 条重复冲突记录（ID: ${allIds.join(', ')}），按最严结论 ${verdict} 判定。`
      : `阶段「${canonical.stage}」节点 ${String(worst.node_key ?? '—')} 条目 ${canonical.itemKey} 结论：${verdict}（${worst.is_checked ? '已勾选' : '未勾选'}，核验角色：${checkedByRole ?? '未指定'}）。`;

    vetoItems.push({
      itemKey: canonical.itemKey,
      stage: canonical.stage,
      title: canonical.title,
      verdict,
      passed,
      applicableToStage: applicable,
      sourceTable: 'rd_prereview_checklists',
      sourceId: recordId,
      sourceRecordId: recordId,
      diagnosticFlag: hasConflict ? 'DUPLICATE_CONFLICT' : null,
      evidenceSummary,
      checkedByRole,
    });

    if (applicable) {
      checkedTotal += 1;
      if (passed) {
        passCount += 1;
      } else {
        vetoFailCount += 1;
        failCount += 1;
        findings.push({
          findingId: `veto_${recordId}`,
          dimension: 'prereview_checklists',
          title: `一票否决项未通过：${canonical.title}`,
          severity: 'veto',
          status: verdict === 'fail' ? 'fail' : 'pending',
          isVeto: true,
          evidenceStatus: 'verified',
          sourceTable: 'rd_prereview_checklists',
          sourceId: recordId,
          sourceRecordId: recordId,
          diagnosticFlag: hasConflict ? 'DUPLICATE_CONFLICT' : null,
          evidenceSummary,
          ownerRole: checkedByRole ?? 'PDT经理',
          recommendedAction: `立即闭环一票否决条款「${canonical.title}」并由评审负责人核验置为通过`,
          deductionPoints: 30,
        });
      }
    }
  }

  // 2. Evaluate custom project is_veto rows and target-stage non-veto criteria
  const processedKeys = new Set<string>(seenVetoKeys);
  for (const row of projChecks) {
    const key = String(row.item_key ?? `row_${row.id ?? ''}`).trim();
    if (processedKeys.has(key)) continue;
    processedKeys.add(key);

    const bucket = rowsByKey.get(key) ?? [row];
    const { worst, hasConflict } = selectWorstRow(bucket);
    const st = String(worst.stage ?? '').trim();
    const rowOrder = PMO_STAGE_ORDER[st] ?? stageCfg.stageOrder;
    const isVeto = bucket.some((r) => r.is_veto === true);
    const verdict = (String(worst.verdict ?? 'pending').trim() || 'pending') as AiPrereviewVetoItem['verdict'];
    const recordId = String(worst.id ?? key);
    const ownerRole = sanitizeOwnerRole(worst.checked_by_role, isVeto ? 'PDT经理' : '研发工程师');

    if (isVeto) {
      const applicable = isRowTargetStage(worst) || rowOrder <= stageCfg.stageOrder;
      const passed = verdict === 'pass' && !hasConflict;
      const structuredSummary = `自定义否决项 ${key}（阶段 ${st || stageCode}，节点 ${String(worst.node_key ?? '—')}）结论：${verdict}。`;
      vetoItems.push({
        itemKey: key,
        stage: st || stageCode,
        title: `自定义否决项（${key}）`,
        verdict,
        passed,
        applicableToStage: applicable,
        sourceTable: 'rd_prereview_checklists',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: hasConflict ? 'DUPLICATE_CONFLICT' : null,
        evidenceSummary: structuredSummary,
        checkedByRole: ownerRole,
      });
      if (applicable) {
        checkedTotal += 1;
        if (passed) passCount += 1;
        else {
          vetoFailCount += 1;
          failCount += 1;
          findings.push({
            findingId: `custom_veto_${recordId}`,
            dimension: 'prereview_checklists',
            title: `自定义一票否决项未通过（${key}）`,
            severity: 'veto',
            status: verdict === 'fail' ? 'fail' : 'pending',
            isVeto: true,
            evidenceStatus: 'verified',
            sourceTable: 'rd_prereview_checklists',
            sourceId: recordId,
            sourceRecordId: recordId,
            diagnosticFlag: hasConflict ? 'DUPLICATE_CONFLICT' : null,
            evidenceSummary: structuredSummary,
            ownerRole,
            recommendedAction: `立即闭环自定义一票否决条款 ${key}`,
            deductionPoints: 30,
          });
        }
      }
      continue;
    }

    if (!isRowTargetStage(worst)) continue;
    checkedTotal += 1;
    if (verdict === 'pass' && !hasConflict) {
      passCount += 1;
    } else if (verdict === 'fail' || hasConflict) {
      failCount += 1;
      findings.push({
        findingId: `check_fail_${recordId}`,
        dimension: 'prereview_checklists',
        title: `预评审准则不通过（${key}）`,
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_prereview_checklists',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: hasConflict ? 'DUPLICATE_CONFLICT' : null,
        evidenceSummary: `阶段「${st || stageCode}」条目 ${key} 当前核验结论为 ${verdict}（责任角色：${ownerRole}）。`,
        ownerRole,
        recommendedAction: `整改准则 ${key} 并重新核验`,
        deductionPoints: 12,
      });
    } else {
      warnCount += 1;
      findings.push({
        findingId: `check_pending_${recordId}`,
        dimension: 'prereview_checklists',
        title: `预评审准则待闭环（${key}）`,
        severity: 'warning',
        status: verdict === 'conditional_pass' ? 'warning' : 'pending',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_prereview_checklists',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `阶段「${st || stageCode}」条目 ${key} 当前状态为 ${verdict}，尚未最终通过。`,
        ownerRole: sanitizeOwnerRole(worst.checked_by_role, 'PMO评审员'),
        recommendedAction: `完成准则 ${key} 核验确认`,
        deductionPoints: 5,
      });
    }
  }

  const dimStatus: AiPrereviewEvidenceStatus =
    checklistTable.state === 'error'
      ? 'unavailable'
      : !tableHealthy
        ? 'empty_table'
        : projChecks.length === 0
          ? 'no_match'
          : 'verified';

  return {
    findings,
    vetoItems,
    vetoFailCount,
    isIncompleteCore: dimStatus !== 'verified',
    dimension: {
      dimension: 'prereview_checklists',
      label: AI_PREREVIEW_DIMENSION_LABELS.prereview_checklists,
      sourceTables: ['rd_prereview_checklists'],
      evidenceStatus: dimStatus,
      totalChecked: checkedTotal,
      passedCount: passCount,
      failedCount: failCount,
      warningCount: warnCount,
      summary: `关口 ${stageCode} 累计核验 ${checkedTotal} 条准则（通过 ${passCount}，阻断 ${failCount}，待闭环 ${warnCount}，一票否决未通过 ${vetoFailCount} 项）。`,
    },
  };
}
