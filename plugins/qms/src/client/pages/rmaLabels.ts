import type { QmsRmaCase, QmsRmaSyncEvent } from '../../shared/rma';

export const severityLabels = {
  ex_safety: '防爆安全', batch_failure: '批量失效', single_unit: '单台故障', general: '一般咨询',
} satisfies Record<QmsRmaCase['severity'], string>;

export const blameLabels = {
  design_defect: '设计缺陷', incoming_material: '来料不良', process_mfg: '生产工艺',
  firmware_software: '软件固件', misuse: '误操作', pending: '待定性',
} satisfies Record<QmsRmaCase['blameCategory'], string>;

export const channelLabels = {
  customer_complaint: '客户投诉', field_failure: '现场故障', rma_return: '客退返修', after_sales: '售后反馈',
} satisfies Record<QmsRmaCase['sourceChannel'], string>;

export const statusLabels = {
  open: '待分诊', triage: '分诊中', teardown: '拆检分析', capa_linked: '已转纠正', report_ready: '待发报告', closed: '已结案',
} satisfies Record<QmsRmaCase['status'], string>;

export const eventLabels = {
  status_sync: '售后进度', escalate_capa: '转入纠正', escalate_plm_issue: '关联研发缺陷', external_report_issued: '签发对外报告',
} satisfies Record<QmsRmaSyncEvent['eventType'], string>;

export function choices<K extends string>(labels: Record<K, string>) {
  return (Object.keys(labels) as K[]).map(value => ({ value, label: labels[value] }));
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试';
}
