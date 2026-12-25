import {
  AI_PREREVIEW_DIMENSION_LABELS,
  type AiPrereviewDimensionSummary,
  type AiPrereviewFinding,
  type AiPrereviewStageCode,
} from '../../shared/ai-prereview/index';
import type { IpdTemplateDeliverableSpec } from '../../shared/ipd/index';
import { retiredSlots, slotName } from '../ipd/deliverable-slots';
import { PLM_CONTROLLED_ARTIFACT_KINDS } from '../ipd/plm-link-verifier';
import { PMO_PREREVIEW_DELIVERABLES } from '../ipd/pmo-prereview-data';
import type { TableQueryOutcome } from './db-query';
import { sanitizeOwnerRole } from './errors';
import {
  makeTableDiagnosticFinding,
  type AuditProjectContext,
} from './audit-plm-dimensions';
import type { StageMappingConfig } from './audit-ipd-dimensions';

export interface TemplateLoadContext {
  status: 'default_standard' | 'loaded' | 'not_found' | 'error';
  templateKey?: string;
  deliverables: readonly IpdTemplateDeliverableSpec[];
  gateNodeKeysOverride?: readonly string[];
}

/**
 * Dimension 1: Target-stage mandatory deliverable readiness (`rd_node_deliverables`).
 * - Strictly scoped to target stage gate node keys (aligned with loaded template nodes when present).
 * - If an explicit `template_key` cannot be loaded (`not_found` / `error`), NEVER silently falls back
 *   to standard template to issue green `ready` — flags `TEMPLATE_UNAVAILABLE` and blocks `ready`.
 * - Matches every required template deliverable spec by `spec.name` AND verifies exact
 *   `PLM_CONTROLLED_ARTIFACT_KINDS` (`spec.suggestedArtifactKind`) parity with `tr-gate-service.ts`.
 */
function hasValidMarkdownContent(row: Record<string, unknown>): boolean {
  const verified = String(row.last_verified_status ?? '').trim();
  const status = String(row.status ?? '').trim();
  if (['block', 'fail', 'blocked'].includes(verified) || status === 'blocked') return false;
  return typeof row.content_markdown === 'string' && row.content_markdown.trim().length > 0;
}

export function auditDeliverablesDimension(
  project: AuditProjectContext,
  stageCode: AiPrereviewStageCode,
  stageCfg: StageMappingConfig,
  delivTable: TableQueryOutcome,
  templateCtx: TemplateLoadContext = {
    status: 'default_standard',
    deliverables: PMO_PREREVIEW_DELIVERABLES,
  },
  linkedCertRefIds: Set<string> = new Set<string>(),
): {
  findings: AiPrereviewFinding[];
  dimension: AiPrereviewDimensionSummary;
  mandatoryMissingCount: number;
  isIncompleteCore: boolean;
} {
  if (templateCtx.status === 'not_found' || templateCtx.status === 'error') {
    const tplKey = templateCtx.templateKey ?? project.templateKey;
    const reasonText =
      templateCtx.status === 'not_found' ? '未找到对应流程模板定义' : '流程模板读取异常';
    const finding: AiPrereviewFinding = {
      findingId: `tpl_unavailable_${stageCode}`,
      dimension: 'deliverables',
      title: `项目显式绑定模板不可核验（${tplKey}）`,
      severity: 'critical',
      status: 'unavailable',
      isVeto: false,
      evidenceStatus: 'unavailable',
      sourceTable: 'rd_ipd_templates',
      sourceId: 'TEMPLATE_UNAVAILABLE',
      sourceRecordId: null,
      diagnosticFlag: 'TEMPLATE_UNAVAILABLE',
      evidenceSummary: `项目声明流程模板 ${tplKey} ${reasonText}，严禁静默套用标准模板放行绿灯，需修复模板配置后重跑预审。`,
      ownerRole: 'PMO评审员',
      recommendedAction: `核实并补齐流程模板 ${tplKey} 配置后再执行关口 ${stageCode} 交付件核验`,
      deductionPoints: 20,
    };
    return {
      findings: [finding],
      mandatoryMissingCount: 0,
      isIncompleteCore: true,
      dimension: {
        dimension: 'deliverables',
        label: AI_PREREVIEW_DIMENSION_LABELS.deliverables,
        sourceTables: ['rd_ipd_templates', 'rd_node_deliverables'],
        evidenceStatus: 'unavailable',
        totalChecked: 0,
        passedCount: 0,
        failedCount: 1,
        warningCount: 0,
        summary: finding.evidenceSummary,
      },
    };
  }

  const effectiveGateNodes =
    templateCtx.gateNodeKeysOverride && templateCtx.gateNodeKeysOverride.length > 0
      ? templateCtx.gateNodeKeysOverride
      : stageCfg.gateNodeKeys;
  const validNodeKeys = new Set<string>(effectiveGateNodes);
  const stageSpecs = templateCtx.deliverables.filter(spec => {
    if (!stageCfg.pmoStages.includes(spec.stage)) return false;
    // Stage catalogs can contain the same output for different nodes.
    const owner = /^pdf26_(\d+_\d+)_/.exec(spec.key)?.[1] ??
      /^(\d+\.\d+)\s/.exec(spec.description ?? '')?.[1].replace('.', '_');
    const node = owner ? 'node_' + owner : effectiveGateNodes.length === 1 ? effectiveGateNodes[0] : '';
    return !retiredSlots.get(node)?.has(slotName(spec.name));
  });
  const deferred = new Set(stageSpecs.filter(s => s.deliveryTiming === 'post_review_auto_archive').map(s => s.name));
  const requiredSpecs = stageSpecs.filter(s => s.isRequired && s.deliveryTiming !== 'post_review_auto_archive');

  if (delivTable.state !== 'ok' || delivTable.isEmptyTable) {
    const diag = makeTableDiagnosticFinding('deliverables', 'rd_node_deliverables', delivTable, true);
    const findings: AiPrereviewFinding[] = [diag];
    const missingCount = Math.max(requiredSpecs.length, project.source === 'native' ? 1 : 0);

    if (requiredSpecs.length > 0) {
      findings.push({
        findingId: `deliv_template_gap_${stageCode}`,
        dimension: 'deliverables',
        title: `目标关口 ${stageCode} 缺失 ${requiredSpecs.length} 项模板必交交付件`,
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: diag.evidenceStatus,
        sourceTable: 'rd_node_deliverables',
        sourceId: 'MISSING_DELIVERABLE',
        sourceRecordId: null,
        diagnosticFlag: 'MISSING_DELIVERABLE',
        evidenceSummary: `项目（来源：${project.source}）在目标关口 ${stageCode} 应提交 ${requiredSpecs.length} 项必交交付件，当前库表无挂接记录（未借用其他阶段替代）。`,
        ownerRole: 'PDT经理',
        recommendedAction: `按模板在目标关口 ${stageCode} 挂接并核验全部 ${requiredSpecs.length} 项必交交付件`,
        deductionPoints: Math.min(30, requiredSpecs.length * 5),
      });
    }

    return {
      findings,
      mandatoryMissingCount: missingCount,
      isIncompleteCore: true,
      dimension: {
        dimension: 'deliverables',
        label: AI_PREREVIEW_DIMENSION_LABELS.deliverables,
        sourceTables: ['rd_node_deliverables'],
        evidenceStatus: diag.evidenceStatus,
        totalChecked: requiredSpecs.length,
        passedCount: 0,
        failedCount: missingCount,
        warningCount: 1,
        summary:
          project.source === 'meegle'
            ? `飞书同步项目在目标关口 ${stageCode} 无挂接交付件证据（${diag.diagnosticFlag}），未借用其他阶段替代。`
            : diag.evidenceSummary,
      },
    };
  }

  const stageDelivs = delivTable.rows.filter(
    (r) =>
      String(r.project_work_item_id ?? '').trim() === project.projectCode &&
      validNodeKeys.has(String(r.node_key ?? '').trim()) &&
      !retiredSlots.get(String(r.node_key).trim())?.has(slotName(String(r.deliverable_name ?? ''))),
  );

  for (const d of stageDelivs) {
    if (String(d.artifact_kind ?? '') === 'compliance_cert' && d.artifact_ref_id) {
      linkedCertRefIds.add(String(d.artifact_ref_id).trim());
    }
  }

  if (stageDelivs.length === 0) {
    const isMeegle = project.source === 'meegle';
    const expectedCount = Math.max(1, requiredSpecs.length);
    const finding: AiPrereviewFinding = {
      findingId: `deliv_nomatch_${stageCode}`,
      dimension: 'deliverables',
      title: isMeegle
        ? `飞书项目目标关口 ${stageCode} 缺少交付件证据`
        : `目标关口 ${stageCode} 未挂接必交交付件（应交 ${requiredSpecs.length} 项）`,
      severity: 'critical',
      status: 'no_match',
      isVeto: false,
      evidenceStatus: 'no_match',
      sourceTable: 'rd_node_deliverables',
      sourceId: isMeegle ? 'NO_MATCH' : 'MISSING_DELIVERABLE',
      sourceRecordId: null,
      diagnosticFlag: isMeegle ? 'NO_MATCH' : 'MISSING_DELIVERABLE',
      evidenceSummary: isMeegle
        ? `飞书同步项目（source=meegle）在目标关口 ${stageCode} 未匹配到任何交付件记录（不借用其他阶段交付件替代）。`
        : `原生项目在目标关口 ${stageCode}（节点 ${Array.from(validNodeKeys).join('/')}）未找到已挂接交付件，模板应交 ${requiredSpecs.length} 项。`,
      ownerRole: 'PDT经理',
      recommendedAction: `在目标关口 ${stageCode} 补齐并核验应交交付件`,
      deductionPoints: 15,
    };

    return {
      findings: [finding],
      mandatoryMissingCount: expectedCount,
      isIncompleteCore: true,
      dimension: {
        dimension: 'deliverables',
        label: AI_PREREVIEW_DIMENSION_LABELS.deliverables,
        sourceTables: ['rd_node_deliverables'],
        evidenceStatus: 'no_match',
        totalChecked: requiredSpecs.length,
        passedCount: 0,
        failedCount: expectedCount,
        warningCount: 0,
        summary: finding.evidenceSummary,
      },
    };
  }

  const findings: AiPrereviewFinding[] = [];
  const boundByName = new Map<string, Record<string, unknown>[]>();
  for (const d of stageDelivs) {
    const name = String(d.deliverable_name ?? '').trim();
    if (!name) continue;
    const list = boundByName.get(name) ?? [];
    list.push(d);
    boundByName.set(name, list);
  }

  let passCount = 0;
  let failCount = 0;
  let warnCount = 0;
  let mandatoryMissingCount = 0;
  const coveredSpecNames = new Set(deferred);

  // 1. Per-item template verification with controlled PLM artifact_kind check
  for (const spec of requiredSpecs) {
    coveredSpecNames.add(spec.name);
    const bindings = boundByName.get(spec.name) ?? [];
    const requiresExactPlmKind = PLM_CONTROLLED_ARTIFACT_KINDS.has(spec.suggestedArtifactKind);
    const validBinding = bindings.find((b) => {
      const verifiedPass = String(b.last_verified_status ?? '').trim() === 'pass';
      if (requiresExactPlmKind) {
        return verifiedPass && String(b.artifact_kind ?? '').trim() === spec.suggestedArtifactKind;
      }
      return verifiedPass || hasValidMarkdownContent(b);
    });

    if (validBinding) {
      passCount += 1;
      continue;
    }

    mandatoryMissingCount += 1;
    const blockedRow = bindings.find((b) => ['block', 'fail'].includes(String(b.last_verified_status ?? '').trim()));
    const wrongKindRow = requiresExactPlmKind
      ? bindings.find((b) => String(b.artifact_kind ?? '').trim() !== spec.suggestedArtifactKind)
      : undefined;
    const pendingRow = bindings[0];

    if (blockedRow) {
      failCount += 1;
      const recordId = String(blockedRow.id ?? spec.key);
      findings.push({
        findingId: `deliv_block_${spec.key}_${recordId}`,
        dimension: 'deliverables',
        title: `必交交付件核验阻断：${spec.name}`,
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_node_deliverables',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `关口 ${stageCode} 必交交付件「${spec.name}」（产物编号 ${String(blockedRow.artifact_ref_id ?? '—')}）核验状态为 block。`,
        ownerRole: sanitizeOwnerRole(blockedRow.bound_by_role, '研发工程师'),
        recommendedAction: `整改并重新核验必交交付件「${spec.name}」`,
        deductionPoints: 10,
      });
    } else if (wrongKindRow) {
      failCount += 1;
      const recordId = String(wrongKindRow.id ?? spec.key);
      findings.push({
        findingId: `deliv_kind_${spec.key}_${recordId}`,
        dimension: 'deliverables',
        title: `必交交付件产物类型不符：${spec.name}`,
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_node_deliverables',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: 'KIND_MISMATCH',
        evidenceSummary: `必交交付件「${spec.name}」要求受控产物类型 ${spec.suggestedArtifactKind}，实际挂接类型为 ${String(wrongKindRow.artifact_kind ?? '—')}，不可替代。`,
        ownerRole: sanitizeOwnerRole(wrongKindRow.bound_by_role, '研发工程师'),
        recommendedAction: `改挂类型为 ${spec.suggestedArtifactKind} 的受控 PLM 交付件「${spec.name}」`,
        deductionPoints: 10,
      });
    } else if (pendingRow) {
      warnCount += 1;
      const recordId = String(pendingRow.id ?? spec.key);
      findings.push({
        findingId: `deliv_pending_${spec.key}_${recordId}`,
        dimension: 'deliverables',
        title: `必交交付件待核验：${spec.name}`,
        severity: 'warning',
        status: 'pending',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_node_deliverables',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `关口 ${stageCode} 必交交付件「${spec.name}」状态为 ${String(pendingRow.last_verified_status ?? 'pending')}，尚未通过。`,
        ownerRole: sanitizeOwnerRole(pendingRow.bound_by_role, '研发工程师'),
        recommendedAction: `完成必交交付件「${spec.name}」归档核验`,
        deductionPoints: 10,
      });
    } else {
      failCount += 1;
      findings.push({
        findingId: `deliv_missing_${spec.key}`,
        dimension: 'deliverables',
        title: `缺失必交交付件：${spec.name}`,
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_node_deliverables',
        sourceId: 'MISSING_DELIVERABLE',
        sourceRecordId: null,
        diagnosticFlag: 'MISSING_DELIVERABLE',
        evidenceSummary: `目标关口 ${stageCode} 模板必交交付件「${spec.name}」（要求类型 ${spec.suggestedArtifactKind}）尚未挂接。`,
        ownerRole: 'PDT经理',
        recommendedAction: `上传并核验必交交付件「${spec.name}」`,
        deductionPoints: 10,
      });
    }
  }

  // 2. Also audit any extra required bound deliverables outside template catalog (e.g. PVT / custom specs)
  const extraRequired = stageDelivs.filter(
    (d) => d.is_required !== false && !coveredSpecNames.has(String(d.deliverable_name ?? '').trim()),
  );
  for (const d of extraRequired) {
    const status = d.last_verified_status === 'fail' ? 'block' : String(d.last_verified_status ?? 'pending').trim();
    const recordId = String(d.id ?? d.artifact_ref_id ?? 'unknown');
    if (status === 'pass' || hasValidMarkdownContent(d)) {
      passCount += 1;
    } else {
      mandatoryMissingCount += 1;
      if (status === 'block') failCount += 1;
      else warnCount += 1;
      findings.push({
        findingId: `deliv_extra_${recordId}`,
        dimension: 'deliverables',
        title: `扩展必交交付件未通过（${String(d.artifact_ref_id ?? recordId)}）`,
        severity: status === 'block' ? 'critical' : 'warning',
        status: status === 'block' ? 'fail' : 'pending',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_node_deliverables',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `节点 ${String(d.node_key ?? '—')} 必交交付件记录 #${recordId} 当前状态为 ${status}。`,
        ownerRole: sanitizeOwnerRole(d.bound_by_role, '研发工程师'),
        recommendedAction: `闭环交付件记录 #${recordId} 核验`,
        deductionPoints: 10,
      });
    }
  }

  const totalChecked = requiredSpecs.length + extraRequired.length;
  const rate = totalChecked > 0 ? Math.round((passCount / totalChecked) * 100) : 100;
  return {
    findings,
    mandatoryMissingCount,
    isIncompleteCore: false,
    dimension: {
      dimension: 'deliverables',
      label: AI_PREREVIEW_DIMENSION_LABELS.deliverables,
      sourceTables: ['rd_node_deliverables'],
      evidenceStatus: 'verified',
      totalChecked,
      passedCount: passCount,
      failedCount: failCount,
      warningCount: warnCount,
      summary: `目标关口 ${stageCode} 模板必交交付件齐套率 ${rate}%（通过 ${passCount}/${totalChecked}，阻断 ${failCount}，待核验 ${warnCount}）。`,
    },
  };
}
