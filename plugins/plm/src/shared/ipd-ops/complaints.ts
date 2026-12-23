import type { IpdIssueRecord } from './types';

export const complaintLabels = {
  productLine: '产品线', projectId: '项目 ID', productCode: '产品编码', customerAlias: '客户代称',
  reportedOn: '投诉日期', dueOn: '计划完成日', severity: '严重等级', status: '状态',
  team: 'D1 处理团队', title: 'D2 投诉标题', reproSteps: 'D2 现象与复现步骤',
  batch: 'D2 批次', quantity: 'D2 影响数量', serialNumber: 'D2 设备序列号',
  containment: 'D3 临时遏制措施', rootCause: 'D4 根因分析', escapeCause: 'D4 漏检原因',
  correctiveAction: 'D5 永久纠正措施', implementation: 'D6 实施情况', validation: 'D6 效果验证',
  prevention: 'D7 预防再发', closure: 'D8 结案总结',
} as const;
export type ComplaintKey = keyof typeof complaintLabels;
export const complaintKeys = Object.keys(complaintLabels) as ComplaintKey[];
export type ComplaintFields = Record<ComplaintKey, string>;
export const complaintLines = ['电声', '声像噪声', '数采传感'] as const;
export function normalizeComplaintLine(value = '') {
  const line = value.trim();
  return line === '电声异响' ? '电声' : line;
}

const commonExtensions = { productModel: '产品型号', faultCategory: '故障分类' };
export const lineExtensions: Record<string, Record<string, string>> = {
  电声: { ...commonExtensions, transducerType: '换能器类型', testStation: '测试工位',
    excitation: '激励信号', testFrequency: '测试频率（Hz）', distortion: '失真率（%）', abnormalSound: '异响特征' },
  声像噪声: { ...commonExtensions, arrayModel: '阵列型号', frequencyBand: '分析频段（Hz）',
    measurementDistance: '测量距离（m）', noiseSource: '噪声源' },
  数采传感: { ...commonExtensions, sensorModel: '传感器型号', channelCount: '通道数',
    samplingRate: '采样率（Hz）', inputRange: '输入量程' },
};
const templateKeys = new Set(Object.values(lineExtensions).flatMap(Object.keys));
export function complaintExtras(line: string, extras: Record<string, string>) {
  const template = Object.hasOwn(lineExtensions, line) ? lineExtensions[line] : commonExtensions;
  return Object.fromEntries(Object.entries(extras).filter(([key]) =>
    !templateKeys.has(key) || Object.hasOwn(template, key)));
}

export interface ComplaintDetail {
  issue: IpdIssueRecord;
  fields: ComplaintFields;
  customFields: Record<string, string>;
  collaborators: string[];
  ownerUserId: string;
  canEdit: boolean;
  admin: boolean;
}
export interface ComplaintRule {
  enabled: boolean;
  dryRun: boolean;
  hour: number;
  version: number;
  writeback: boolean;
}
export interface ComplaintCard {
  id: number;
  customer: string;
  href: string;
  severity: string;
  ownerUserId: string;
  collaborators: string[];
}
export function complaintLink(id: number) {
  return '/plm/issues?tab=complaints&complaintId=' + id;
}
export function maskCustomer(alias?: string) {
  const chars = Array.from(alias?.trim() || '');
  return chars.length > 1 ? chars[0] + '＊＊＊' : '＊＊＊';
}

// Only the host's internal people field can supply names. Never infer them from team or owner_name.
export function isFollowUpName(value: unknown): value is string {
  return typeof value === 'string' && /^\p{Script=Han}{2,12}$/u.test(value)
    && !/(?:部门|岗位|中心|团队|工程师|主管|经理|专员|负责人|总监|部|组|岗)$/.test(value);
}

export function complaintPeople(issue: IpdIssueRecord) {
  if (issue.followUpNames !== undefined) {
    const names = issue.followUpNames;
    if (!Array.isArray(names) || !names.every(isFollowUpName)) return { owner: '待分配', others: [] };
    return { owner: names[0] || '待分配', others: names.slice(1) };
  }
  // Local registrations have workbench IDs only.
  return {
    owner: /^成员 #[1-9]\d{0,15}$/.test(issue.ownerName) ? issue.ownerName : '待分配',
    others: (issue.collaborators ?? []).map(id => '成员 #' + id),
  };
}
