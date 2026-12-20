import type { QmsAudit, QmsAuditClause, QmsAuditFinding } from '../../shared/compliance';

export const auditTypes: Record<QmsAudit['auditType'], string> = {
  internal: '体系内审', external_surveillance: '外审监督', external_recert: '复评外审', customer_second_party: '客户二方审',
};
export const standards: Record<QmsAudit['standardSet'], string> = {
  iso9001: 'ISO 9001', ex_gb3836: '防爆体系', combined: '联合体系',
};
export const auditStatuses: Record<QmsAudit['status'], string> = {
  planned: '已计划', in_progress: '审核中', findings_open: '整改中', closed: '已关闭',
};
export const severities: Record<QmsAuditFinding['severity'], string> = {
  major_nc: '严重不符合', minor_nc: '一般不符合', observation: '观察建议项',
};
export const results: Record<QmsAuditClause['result'], string> = {
  pending: '待检查', conform: '符合', ...severities,
};
export const findingStatuses: Record<QmsAuditFinding['status'], string> = {
  open: '待整改', capa_linked: '已转 CAPA', verified_closed: '已验证关闭',
};
