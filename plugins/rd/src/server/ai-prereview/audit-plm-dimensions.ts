import {
  AI_PREREVIEW_DIMENSION_LABELS,
  type AiPrereviewDimensionSummary,
  type AiPrereviewEvidenceStatus,
  type AiPrereviewFinding,
  type SafeBigIntId,
} from '../../shared/ai-prereview/index';
import {
  extractMaterialCodes,
  makeTableDiagnosticFinding,
  makeTruncationFinding,
} from './audit-diagnostics';
import type { TableQueryOutcome } from './db-query';
import { sanitizeOwnerRole } from './errors';
export { auditWorkflowNodes } from './audit-workflow-nodes';
export { extractMaterialCodes, makeTableDiagnosticFinding, makeTruncationFinding };

export interface AuditProjectContext {
  numericId: SafeBigIntId | null;
  canonicalKey: string;
  projectCode: string;
  projectName: string;
  productCode: string;
  templateKey: string;
  source: 'native' | 'meegle';
}

const BLOCKING_SEVERITY_RE = /^(?:p0|s0|s1)/i;
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

function isBlockingSeverity(severity: unknown): boolean {
  const s = String(severity ?? '').trim();
  return BLOCKING_SEVERITY_RE.test(s) || s.includes('致命') || s.includes('严重');
}

function isS0OrP0(severity: unknown): boolean {
  const s = String(severity ?? '').trim();
  return /^(?:p0|s0)/i.test(s) || s.includes('致命');
}

function combineDualTableStatus(
  statusA: AiPrereviewEvidenceStatus,
  statusB: AiPrereviewEvidenceStatus,
): AiPrereviewEvidenceStatus {
  if (statusA === statusB) return statusA;
  if (statusA === 'verified' || statusB === 'verified') return 'partial';
  if (statusA === 'unavailable' || statusB === 'unavailable') return 'unavailable';
  if (statusA === 'unlinked_project' || statusB === 'unlinked_project') return 'unlinked_project';
  if (statusA === 'no_match' || statusB === 'no_match') return 'no_match';
  return 'empty_table';
}

function resolveSingleTableStatus(
  outcome: TableQueryOutcome,
  matchedCount: number,
  hasLinkKey = true,
): AiPrereviewEvidenceStatus {
  if (outcome.state === 'error') return 'unavailable';
  if (outcome.state === 'missing_table' || outcome.state === 'unregistered' || outcome.isEmptyTable) {
    return 'empty_table';
  }
  if (!hasLinkKey && matchedCount === 0) return 'unlinked_project';
  if (matchedCount === 0) return 'no_match';
  return 'verified';
}

export function auditIssuesAndDefects(
  project: AuditProjectContext,
  ipdIssuesTable: TableQueryOutcome,
  plmQualityTable: TableQueryOutcome,
  linkedEcrNos: Set<string>,
): { findings: AiPrereviewFinding[]; dimension: AiPrereviewDimensionSummary } {
  const findings: AiPrereviewFinding[] = [];
  if (ipdIssuesTable.state !== 'ok' || ipdIssuesTable.isEmptyTable) {
    findings.push(makeTableDiagnosticFinding('issues_defects', 'rd_ipd_issues', ipdIssuesTable, false));
  }
  if (plmQualityTable.state !== 'ok' || plmQualityTable.isEmptyTable) {
    findings.push(
      makeTableDiagnosticFinding('issues_defects', 'rd_plm_quality_issues', plmQualityTable, false),
    );
  }

  const projIpd = ipdIssuesTable.rows.filter(
    (r) =>
      String(r.project_id ?? '').trim() === project.projectCode ||
      (project.productCode !== '' && String(r.product_code ?? '').trim() === project.productCode),
  );
  const projQuality = plmQualityTable.rows.filter(
    (r) =>
      String(r.project_work_item_id ?? '').trim() === project.projectCode ||
      (project.productCode !== '' && String(r.material ?? '').trim() === project.productCode),
  );

  let passCount = 0;
  let failCount = 0;
  let warnCount = 0;

  for (const row of projIpd) {
    if (row.linked_ecr_no) linkedEcrNos.add(String(row.linked_ecr_no).trim());
    if (String(row.status ?? '').trim() === 'closed' || !isBlockingSeverity(row.severity)) {
      passCount += 1;
      continue;
    }
    const critical = isS0OrP0(row.severity);
    if (critical) failCount += 1;
    else warnCount += 1;
    const recordId = String(row.issue_code ?? row.id ?? 'unknown');
    const sev = String(row.severity ?? 'S1').trim();
    const srcType = String(row.source_type ?? 'hardware_dvt').trim();
    const status = String(row.status ?? 'open').trim();
    findings.push({
      findingId: `ipd_issue_${recordId}`,
      dimension: 'issues_defects',
      title: `IPD 未闭环高危问题 ${recordId} [${sev}]`,
      severity: critical ? 'critical' : 'warning',
      status: 'fail',
      isVeto: false,
      evidenceStatus: 'verified',
      sourceTable: 'rd_ipd_issues',
      sourceId: recordId,
      sourceRecordId: recordId,
      diagnosticFlag: null,
      evidenceSummary: `问题编号 ${recordId}（来源 ${srcType}，等级 ${sev}，状态 ${status}）尚未闭环。`,
      ownerRole: sanitizeOwnerRole(row.owner_name, '研发工程师'),
      recommendedAction: `推进问题 ${recordId} 根因整改并完成验证闭环`,
      deductionPoints: critical ? 12 : 5,
    });
  }

  for (const row of projQuality) {
    if (row.linked_ecr_no) linkedEcrNos.add(String(row.linked_ecr_no).trim());
    if (String(row.status ?? '').trim() === 'closed' || !isBlockingSeverity(row.severity)) {
      passCount += 1;
      continue;
    }
    const critical = isS0OrP0(row.severity);
    if (critical) failCount += 1;
    else warnCount += 1;
    const recordId = String(row.issue_no ?? row.id ?? 'unknown');
    const sev = String(row.severity ?? 'S1严重').trim();
    const stage = String(row.stage ?? 'DVT').trim();
    const status = String(row.status ?? 'open').trim();
    findings.push({
      findingId: `plm_q_${recordId}`,
      dimension: 'issues_defects',
      title: `PLM ${stage} 未闭环质量缺陷 ${recordId} [${sev}]`,
      severity: critical ? 'critical' : 'warning',
      status: 'fail',
      isVeto: false,
      evidenceStatus: 'verified',
      sourceTable: 'rd_plm_quality_issues',
      sourceId: recordId,
      sourceRecordId: recordId,
      diagnosticFlag: null,
      evidenceSummary: `质量缺陷 ${recordId}（阶段 ${stage}，等级 ${sev}，CAPA 状态 ${status}）尚未闭环。`,
      ownerRole: sanitizeOwnerRole(row.owner_name, '测试负责人'),
      recommendedAction: `闭环质量缺陷 ${recordId} 的 CAPA 整改与回归验证`,
      deductionPoints: critical ? 12 : 5,
    });
  }

  const stIpd = resolveSingleTableStatus(ipdIssuesTable, projIpd.length);
  const stPlm = resolveSingleTableStatus(plmQualityTable, projQuality.length);
  const evidenceStatus = combineDualTableStatus(stIpd, stPlm);
  const totalChecked = projIpd.length + projQuality.length;

  return {
    findings,
    dimension: {
      dimension: 'issues_defects',
      label: AI_PREREVIEW_DIMENSION_LABELS.issues_defects,
      sourceTables: ['rd_ipd_issues', 'rd_plm_quality_issues'],
      evidenceStatus,
      totalChecked,
      passedCount: passCount,
      failedCount: failCount,
      warningCount: warnCount,
      summary:
        evidenceStatus === 'empty_table'
          ? '问题池与 DVT 缺陷库当前均为空表/缺表，未假报零缺陷。'
          : evidenceStatus === 'unavailable'
            ? '问题池或 DVT 缺陷库查询异常，暂不可核验。'
            : evidenceStatus === 'no_match'
              ? '问题池与缺陷库有数据，但未匹配到本项目关联记录。'
              : `共扫描 ${totalChecked} 条问题/缺陷（状态：${evidenceStatus}），未闭环致命阻断 ${failCount} 条、严重预警 ${warnCount} 条。`,
    },
  };
}

export function auditChangesAndSubstitutes(
  project: AuditProjectContext,
  ecrsTable: TableQueryOutcome,
  subAuditsTable: TableQueryOutcome,
  linkedEcrNos: Set<string>,
): { findings: AiPrereviewFinding[]; dimension: AiPrereviewDimensionSummary } {
  const findings: AiPrereviewFinding[] = [];
  if (ecrsTable.state !== 'ok' || ecrsTable.isEmptyTable) {
    findings.push(makeTableDiagnosticFinding('changes_substitutes', 'rd_plm_ecrs', ecrsTable, false));
  }
  if (subAuditsTable.state !== 'ok' || subAuditsTable.isEmptyTable) {
    findings.push(
      makeTableDiagnosticFinding('changes_substitutes', 'rd_plm_substitute_audits', subAuditsTable, false),
    );
  }
  if (ecrsTable.truncated) {
    findings.push(makeTruncationFinding('changes_substitutes', 'rd_plm_ecrs'));
  }
  if (subAuditsTable.truncated) {
    findings.push(makeTruncationFinding('changes_substitutes', 'rd_plm_substitute_audits'));
  }

  const hasEcrLink = project.productCode !== '' || linkedEcrNos.size > 0;
  const hasSubLink = project.productCode !== '';

  const scopedEcrs = ecrsTable.rows.filter((r) => {
    const ecrNo = String(r.ecr_no ?? '').trim();
    if (ecrNo && linkedEcrNos.has(ecrNo)) return true;
    if (!project.productCode) return false;
    const affected = extractMaterialCodes(r.affected_products_json);
    const targets = extractMaterialCodes(r.target_materials_json);
    return affected.includes(project.productCode) || targets.includes(project.productCode);
  });

  const scopedAudits = subAuditsTable.rows.filter((r) => {
    if (!project.productCode) return false;
    const parent = String(r.parent_sap_code ?? '').trim();
    return parent === project.productCode;
  });

  let passCount = 0;
  let failCount = Number(Boolean(ecrsTable.truncated)) + Number(Boolean(subAuditsTable.truncated));
  let warnCount = 0;

  for (const ecr of scopedEcrs) {
    const status = String(ecr.status ?? '').trim();
    if (status !== 'draft' && status !== 'evaluating') {
      passCount += 1;
      continue;
    }
    const isSafety = ecr.safety_impact_flag === true;
    if (isSafety) failCount += 1;
    else warnCount += 1;
    const recordId = String(ecr.ecr_no ?? ecr.id ?? 'unknown');
    findings.push({
      findingId: `ecr_open_${recordId}`,
      dimension: 'changes_substitutes',
      title: `在途未闭环工程变更 ${recordId}${isSafety ? '（涉及安规关键件）' : ''}`,
      severity: isSafety ? 'critical' : 'warning',
      status: 'fail',
      isVeto: false,
      evidenceStatus: 'verified',
      sourceTable: 'rd_plm_ecrs',
      sourceId: recordId,
      sourceRecordId: recordId,
      diagnosticFlag: null,
      evidenceSummary: `ECR ${recordId}（动因 ${String(ecr.reason_type ?? '—')}，安规影响=${isSafety ? '是' : '否'}，状态 ${status}）尚未闭环。`,
      ownerRole: sanitizeOwnerRole(ecr.evaluator ?? ecr.applicant, 'PLM管理员'),
      recommendedAction: `完成工程变更 ${recordId} 评估审批或冻结前确认不纳入本阶段基线`,
      deductionPoints: isSafety ? 12 : 5,
    });
  }

  for (const audit of scopedAudits) {
    const blocked =
      String(audit.result ?? '').trim() === 'blocked' ||
      String(audit.action ?? '').trim() === 'blocked_by_ex_guard';
    if (!blocked) {
      passCount += 1;
      continue;
    }
    failCount += 1;
    const recordId = String(audit.id ?? 'unknown');
    findings.push({
      findingId: `sub_block_${recordId}`,
      dimension: 'changes_substitutes',
      title: `防爆/安规关键件禁替拦截：${String(audit.primary_sap_code ?? recordId)}`,
      severity: 'critical',
      status: 'fail',
      isVeto: false,
      evidenceStatus: 'verified',
      sourceTable: 'rd_plm_substitute_audits',
      sourceId: recordId,
      sourceRecordId: recordId,
      diagnosticFlag: null,
      evidenceSummary: `整机 ${String(audit.parent_sap_code ?? '—')} 主料 ${String(audit.primary_sap_code ?? '—')} 替代动作（${String(audit.action ?? 'blocked')}）已被防爆禁替护栏拦截。`,
      ownerRole: '安规工程师',
      recommendedAction: `核查防爆拦截记录 #${recordId}，恢复原受控关键件或走安规特批 ECR`,
      deductionPoints: 12,
    });
  }

  const stEcr = ecrsTable.truncated ? 'partial' : resolveSingleTableStatus(ecrsTable, scopedEcrs.length, hasEcrLink);
  const stSub = subAuditsTable.truncated ? 'partial' : resolveSingleTableStatus(subAuditsTable, scopedAudits.length, hasSubLink);
  const evidenceStatus =
    ecrsTable.truncated || subAuditsTable.truncated ? 'partial' : combineDualTableStatus(stEcr, stSub);

  if (evidenceStatus === 'unlinked_project') {
    findings.push({
      findingId: 'unlinked_changes_substitutes',
      dimension: 'changes_substitutes',
      title: '项目未维护产品料号，无法核验工程变更与防爆替代记录',
      severity: 'info',
      status: 'unlinked_project',
      isVeto: false,
      evidenceStatus: 'unlinked_project',
      sourceTable: 'rd_plm_ecrs',
      sourceId: 'UNLINKED_PROJECT',
      sourceRecordId: null,
      diagnosticFlag: 'UNLINKED_PROJECT',
      evidenceSummary: `项目（来源：${project.source}）未维护 planning_product_code 且无关联 ECR，无法建立可验证的 PLM 变更/禁替连接，未假报通过。`,
      ownerRole: 'PLM管理员',
    });
  }

  const totalChecked = scopedEcrs.length + scopedAudits.length;
  return {
    findings,
    dimension: {
      dimension: 'changes_substitutes',
      label: AI_PREREVIEW_DIMENSION_LABELS.changes_substitutes,
      sourceTables: ['rd_plm_ecrs', 'rd_plm_substitute_audits'],
      evidenceStatus,
      totalChecked,
      passedCount: passCount,
      failedCount: failCount,
      warningCount: warnCount,
      summary:
        evidenceStatus === 'empty_table'
          ? 'ECR 工程变更表与防爆替代审计表均为空表/缺表，未假报通过。'
          : evidenceStatus === 'unlinked_project'
            ? `项目（来源：${project.source}）未维护产品料号，无法关联变更与防爆替代记录。`
            : `共核查 ${totalChecked} 条变更与替代审计（状态：${evidenceStatus}），严重阻断 ${failCount} 条、预警 ${warnCount} 条。`,
    },
  };
}

export function auditCertsAndCompat(
  project: AuditProjectContext,
  certsTable: TableQueryOutcome,
  compatTable: TableQueryOutcome,
  linkedCertRefIds: Set<string>,
  nowMs: number,
): { findings: AiPrereviewFinding[]; dimension: AiPrereviewDimensionSummary } {
  const findings: AiPrereviewFinding[] = [];
  if (certsTable.state !== 'ok' || certsTable.isEmptyTable) {
    findings.push(
      makeTableDiagnosticFinding('certs_compat', 'rd_plm_compliance_certs', certsTable, false),
    );
  }
  if (compatTable.state !== 'ok' || compatTable.isEmptyTable) {
    findings.push(
      makeTableDiagnosticFinding('certs_compat', 'rd_plm_hw_fw_compat', compatTable, false),
    );
  }
  if (certsTable.truncated) {
    findings.push(makeTruncationFinding('certs_compat', 'rd_plm_compliance_certs'));
  }
  if (compatTable.truncated) {
    findings.push(makeTruncationFinding('certs_compat', 'rd_plm_hw_fw_compat'));
  }

  const hasCertLink = project.productCode !== '' || linkedCertRefIds.size > 0;
  const hasCompatLink = project.productCode !== '';

  const scopedCerts = certsTable.rows.filter((c) => {
    const mat = String(c.material ?? '').trim();
    const certNo = String(c.cert_no ?? '').trim();
    return (
      (project.productCode !== '' && mat === project.productCode) ||
      (certNo !== '' && linkedCertRefIds.has(certNo))
    );
  });

  const scopedCompat = compatTable.rows.filter((c) => {
    if (!project.productCode) return false;
    return String(c.product_sap_code ?? '').trim() === project.productCode;
  });

  let passCount = 0;
  let failCount = Number(Boolean(certsTable.truncated)) + Number(Boolean(compatTable.truncated));
  let warnCount = 0;

  for (const cert of scopedCerts) {
    const status = String(cert.status ?? 'valid').trim();
    const expiresMs = cert.expires_at ? Date.parse(String(cert.expires_at)) : Number.NaN;
    const isExpired = status === 'expired' || (Number.isFinite(expiresMs) && expiresMs < nowMs);
    const isExpiring =
      !isExpired &&
      (status === 'expiring_soon' || (Number.isFinite(expiresMs) && expiresMs - nowMs <= NINETY_DAYS_MS));
    const recordId = String(cert.cert_no ?? cert.id ?? 'unknown');

    if (isExpired) {
      failCount += 1;
      findings.push({
        findingId: `cert_expired_${recordId}`,
        dimension: 'certs_compat',
        title: `合规认证已过期：${String(cert.cert_type ?? '')} ${recordId}`.trim(),
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_plm_compliance_certs',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `证书 ${recordId}（类型 ${String(cert.cert_type ?? '—')}，料号 ${String(cert.material ?? '—')}）已过期（到期日 ${String(cert.expires_at ?? '—')}）。`,
        ownerRole: '合规认证工程师',
        recommendedAction: `更新认证证书 ${recordId} 续证并归档至受控电子仓`,
        deductionPoints: 12,
      });
    } else if (isExpiring) {
      warnCount += 1;
      findings.push({
        findingId: `cert_expiring_${recordId}`,
        dimension: 'certs_compat',
        title: `合规认证 90 天内临期：${String(cert.cert_type ?? '')} ${recordId}`.trim(),
        severity: 'warning',
        status: 'warning',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_plm_compliance_certs',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `证书 ${recordId}（类型 ${String(cert.cert_type ?? '—')}）即将到期（到期日 ${String(cert.expires_at ?? '—')}）。`,
        ownerRole: '合规认证工程师',
        recommendedAction: `提前启动证书 ${recordId} 续期申请流程`,
        deductionPoints: 5,
      });
    } else {
      passCount += 1;
    }
  }

  for (const row of scopedCompat) {
    const recordId = String(row.id ?? 'unknown');
    if (String(row.compat_status ?? '').trim() === 'blocked_incompatible') {
      failCount += 1;
      findings.push({
        findingId: `compat_block_${recordId}`,
        dimension: 'certs_compat',
        title: `软硬配套不兼容阻断：${String(row.hw_board_sap_code ?? '')} ${String(row.hw_rev ?? '')}`.trim(),
        severity: 'critical',
        status: 'fail',
        isVeto: false,
        evidenceStatus: 'verified',
        sourceTable: 'rd_plm_hw_fw_compat',
        sourceId: recordId,
        sourceRecordId: recordId,
        diagnosticFlag: null,
        evidenceSummary: `整机 ${String(row.product_sap_code ?? '—')} 板卡 ${String(row.hw_board_sap_code ?? '—')}（${String(row.hw_rev ?? '—')}）与固件 #${String(row.firmware_release_id ?? '—')} 标记为 blocked_incompatible。`,
        ownerRole: '嵌入式工程师',
        recommendedAction: `核对软硬配套矩阵记录 #${recordId}，切换至已验证兼容固件基线`,
        deductionPoints: 12,
      });
    } else {
      passCount += 1;
    }
  }

  const stCert = certsTable.truncated ? 'partial' : resolveSingleTableStatus(certsTable, scopedCerts.length, hasCertLink);
  const stCompat = compatTable.truncated ? 'partial' : resolveSingleTableStatus(compatTable, scopedCompat.length, hasCompatLink);
  const evidenceStatus =
    certsTable.truncated || compatTable.truncated ? 'partial' : combineDualTableStatus(stCert, stCompat);

  if (evidenceStatus === 'unlinked_project') {
    findings.push({
      findingId: 'unlinked_certs_compat',
      dimension: 'certs_compat',
      title: '项目未维护产品料号，无法核验合规认证与软硬配套矩阵',
      severity: 'info',
      status: 'unlinked_project',
      isVeto: false,
      evidenceStatus: 'unlinked_project',
      sourceTable: 'rd_plm_compliance_certs',
      sourceId: 'UNLINKED_PROJECT',
      sourceRecordId: null,
      diagnosticFlag: 'UNLINKED_PROJECT',
      evidenceSummary: `项目（来源：${project.source}）未维护 planning_product_code 且未挂接认证交付件，无法核验认证与软硬配套，未假报通过。`,
      ownerRole: '合规认证工程师',
    });
  }

  const totalChecked = scopedCerts.length + scopedCompat.length;
  return {
    findings,
    dimension: {
      dimension: 'certs_compat',
      label: AI_PREREVIEW_DIMENSION_LABELS.certs_compat,
      sourceTables: ['rd_plm_compliance_certs', 'rd_plm_hw_fw_compat'],
      evidenceStatus,
      totalChecked,
      passedCount: passCount,
      failedCount: failCount,
      warningCount: warnCount,
      summary:
        evidenceStatus === 'empty_table'
          ? '合规认证库与软硬配套矩阵当前均为空表/缺表，未假报通过。'
          : evidenceStatus === 'unlinked_project'
            ? `项目（来源：${project.source}）未维护产品料号且未挂接证书，无法核验合规认证与固件配套。`
            : `共核查 ${totalChecked} 条认证与配套记录（状态：${evidenceStatus}），失效/不兼容阻断 ${failCount} 条、临期预警 ${warnCount} 条。`,
    },
  };
}
