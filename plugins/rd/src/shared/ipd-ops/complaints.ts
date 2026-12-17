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
export const lineExtensions: Record<string, Record<string, string>> = {
  '硬件': { hardwareRevision: '硬件版本', station: '生产工位' },
  '软件': { softwareVersion: '软件版本', platform: '运行平台' },
  '系统集成': { configuration: '系统配置', scenario: '使用场景' },
};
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
  return '/rd/issues?tab=complaints&complaintId=' + id;
}
export function maskCustomer(alias?: string) {
  const chars = Array.from(alias?.trim() || '');
  return chars.length > 1 ? chars[0] + '＊＊＊' : '＊＊＊';
}
