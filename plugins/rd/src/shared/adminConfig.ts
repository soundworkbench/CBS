import { PROJECT_STAGES } from './projectStages';

export const ledgers = { projects: '项目清单', tasks: '研发任务', issues: '问题缺陷', reviews: '阶段评审' };
export const dictionaries = {
  project_category: '项目类别', task_type: '任务分类', issue_source: '问题来源', risk_type: '风险类型', change_scope: '变更范围',
};
export const systemDictionaries = {
  sync_status: '飞书同步状态', approval_status: '审批流转状态', sap_category: 'SAP物料大类',
};
export type Ledger = keyof typeof ledgers;
export type Dictionary = keyof typeof dictionaries;
export type Module = Ledger | Dictionary;
export const modules = { ...ledgers, ...dictionaries };
export const widths = { compact: '紧凑', standard: '标准', wide: '宽' };
export const tones = { quiet: '灰', info: '蓝', ok: '绿', warn: '橙' };
export type Option = { option_code: string; label: string; tone: keyof typeof tones; enabled: boolean };
export type Column = { key: string; visible: boolean; width: keyof typeof widths };
export type Layout = { columns: Column[]; filters: boolean };
export type Config = Layout | Option[];
export type Settings = { [K in Module]: K extends Ledger ? Layout : Option[] };
export type Snapshot = { module: Module; version: number; operation: string; time: string; actor: string };
export type AdminData = {
  settings: Settings; versions: Record<Module, number>; history: Snapshot[];
  counts: Record<Dictionary, Record<string, number>>;
  protectedOptions: Record<keyof typeof systemDictionaries, Record<string, string>>;
};

export const headings: Record<Ledger, Record<string, string>> = {
  projects: {
    project: '项目', productLine: '产品线', category: '项目类别', stage: '阶段', owner: '负责人', date: '计划发布与延期',
    ...Object.fromEntries(PROJECT_STAGES.map(({ label }) => ['stage:' + label, label])), ai: '预审',
  },
  tasks: {
    title: '任务编号 / WBS 层级标题', description: '任务描述', progress: '任务进展', type: '类型 / 阶段', priority: '优先级', status: '状态',
    owner: '负责角色', hours: '预计/已录工时', dates: '计划起止', actions: '操作',
  },
  issues: {
    title: '问题编号 / 标题', sourceType: '来源分类', severity: '严重等级', status: '状态',
    productCode: '产品 / 项目', ownerName: '责任角色', linkedEcrNo: 'ECR 变更',
  },
  reviews: {
    project: '项目', stage: '阶段', node: '评审节点', progress: '交付物完备度',
    veto: '一票否决项', status: '飞书评审状态', actions: '操作',
  },
};
export const locked: Record<Ledger, string[]> = {
  projects: ['project', 'category', 'stage'], tasks: ['title', 'status'],
  issues: ['title', 'status'], reviews: ['project', 'node', 'status'],
};
export function factoryLayout(key: Ledger): Layout {
  return { filters: true, columns: Object.keys(headings[key]).map(key => ({ key, visible: true, width: 'standard' })) };
}
export function isLedger(key: string): key is Ledger {
  return Object.hasOwn(ledgers, key);
}
