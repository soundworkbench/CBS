import type { GtmAppealsDimension, GtmReadinessCheckItem } from './gtm/types';
import type { PlatformLine } from './product-lines';
import { PROJECT_STAGES } from './projectStages';

export const ledgers = { projects: '项目清单', tasks: '研发任务', issues: '问题缺陷', reviews: '阶段评审' };
export const dictionaries = {
  product_line: '产品线', test_type: '测试类型',
  project_category: '项目类别', task_type: '任务分类', issue_source: '问题来源', risk_type: '风险类型', change_scope: '变更范围',
};
export const systemDictionaries = {
  sync_status: '飞书同步状态', approval_status: '审批流转状态', sap_category: 'SAP物料大类',
};
export type Ledger = keyof typeof ledgers;
export type Dictionary = keyof typeof dictionaries;
export const policies = {
  rd_dashboard_policy: '研发看板阈值',
  sap_material_types: 'SAP 物料类型', gtm_policy: 'GTM 策略', escalation_policy: '预警升级策略',
  ipd_ai_prereview_policy: 'IPD AI 预审策略', mcp_role_policy: 'MCP 角色策略',
};
export type Policy = keyof typeof policies;
export const PMO_MANAGEABLE_CONFIG_MODULES = ['ipd_ai_prereview_policy', 'escalation_policy'] as const;
export function isPolicy(key: string): key is Policy {
  return Object.hasOwn(policies, key);
}
export type SapMaterialType = {
  code: string; label: string; isFinishedProduct: boolean; cleansable: boolean;
  bomGroup: string; precodePrefix: string; enabled: boolean;
};
export type GtmPolicy = {
  appealsLabels: Record<GtmAppealsDimension, string>;
  lighthouseThreshold: number; onePagerMinWords: number; onePagerMaxWords: number;
  readinessChecklistDefaults: GtmReadinessCheckItem[];
};
export type EscalationDays = { warningDays: number; overdueDays: number; escalationDays: number };
export type EscalationPolicy = Record<'task' | 'issue' | 'review_node' | 'compliance_cert', EscalationDays>;
export type IpdAiPrereviewPolicy = {
  autoCompleteNonGateNodeOnDeliverablePass: boolean;
  autoPrecheckMode: 'off' | 'regular_pass_only' | 'include_veto';
  protectManualChecks: boolean; vetoAlwaysManual: boolean; maxRegularFailBeforeBlock: number;
  writebackMode: 'summary_and_findings' | 'summary_only';
};
export type McpRolePolicy = {
  allowPersonalKeyDirectWrite: boolean;
  toolGroupRoles: Record<'read_tools' | 'draft_write_tools' | 'prereview_write_tools' | 'governance_tools', string[]>;
};
export type RdDashboardPolicy = {
  planRateOnlyInProgress: boolean;
  criticalIssueStayDays: number;
  majorIssueStayDays: number;
  reviewSignoffOverdueHours: number;
  riskStaleDays: number;
  testExitPassRatePct: number;
  capacityIdlePct: number;
};
export type PolicySettings = {
  rd_dashboard_policy: RdDashboardPolicy;
  sap_material_types: SapMaterialType[]; gtm_policy: GtmPolicy; escalation_policy: EscalationPolicy;
  ipd_ai_prereview_policy: IpdAiPrereviewPolicy; mcp_role_policy: McpRolePolicy;
};
export type Module = Ledger | Dictionary | Policy;
export const modules = { ...ledgers, ...dictionaries, ...policies };
export const widths = { compact: '紧凑', standard: '标准', wide: '宽' };
export const tones = { quiet: '灰', info: '蓝', ok: '绿', warn: '橙' };
export type Option = { option_code: string; label: string; tone: keyof typeof tones; enabled: boolean };
export type Column = { key: string; visible: boolean; width: keyof typeof widths };
export type Layout = { columns: Column[]; filters: boolean };
export type Settings = Record<Ledger, Layout> & Record<Dictionary, Option[]> & PolicySettings;
export type RuntimeSettings = Settings & { platform_lines?: PlatformLine[] };
export type Config = Settings[Module];
export type Snapshot = { module: Module; version: number; operation: string; time: string; actor: string };
export type AdminData = {
  settings: Settings; versions: Record<Module, number>; history: Snapshot[];
  counts: Record<Dictionary, Record<string, number>>;
  protectedOptions: Record<keyof typeof systemDictionaries, Record<string, string>>;
};

export const headings: Record<Ledger, Record<string, string>> = {
  projects: {
    project: '项目',
    productLine: '产品线',
    projectGrade: '项目等级',
    category: '项目类别',
    stage: '阶段',
    owner: '负责人',
    planCompletionRate: '计划完成率',
    warningLevel: '预警等级',
    stagePlannedEnd: '阶段计划完成日',
    stageActualEnd: '阶段实际完成日',
    date: '计划发布与延期',
    ...Object.fromEntries(PROJECT_STAGES.map(({ label }) => ['stage:' + label, label])), ai: '预审',
  },
  tasks: {
    title: '任务标题', projectName: '所属项目', description: '任务描述', progress: '任务进展', taskType: '任务类型', phase: '项目阶段', priority: '优先级', status: '状态',
    ownerName: '责任人', ownerRole: '负责角色', hours: '工时进度', dates: '任务时间', actions: '操作',
  },
  issues: {
    title: '问题标题', sourceType: '来源分类', severity: '严重等级', status: '状态',
    projectName: '所属项目', productCode: '产品型号', ownerName: '责任人', dueDate: '截止日期', linkedEcrNo: '关联变更',
  },
  reviews: {
    project: '项目名称', productLine: '产品线', stage: '阶段', node: '评审节点', nodeStatus: '节点状态',
    progress: '交付完备度', veto: '一票否决', status: '审批状态', actions: '操作',
  },
};
export const defaultHidden: Record<Ledger, string[]> = {
  projects: [],
  tasks: ['ownerRole'],
  issues: ['productCode'],
  reviews: ['productLine'],
};
export const locked: Record<Ledger, string[]> = {
  projects: ['project', 'category', 'stage'], tasks: ['title', 'status'],
  issues: ['title', 'status'], reviews: ['project', 'node', 'status'],
};
export const LEGACY_COLUMN_SPLITS: Record<Ledger, Record<string, string[]>> = {
  projects: {},
  tasks: {
    type: ['taskType', 'phase'],
    owner: ['ownerName', 'ownerRole'],
  },
  issues: {
    productCode: ['projectName', 'productCode'],
  },
  reviews: {
    project: ['project', 'productLine'],
    node: ['node', 'nodeStatus'],
  },
};
export function factoryLayout(key: Ledger): Layout {
  const hidden = new Set(defaultHidden[key]);
  return {
    filters: true,
    columns: Object.keys(headings[key]).map(colKey => ({
      key: colKey, visible: !hidden.has(colKey), width: 'standard',
    })),
  };
}
export function isLedger(key: string): key is Ledger {
  return Object.hasOwn(ledgers, key);
}
export function reconcileLayout(key: Ledger, raw: unknown): Layout {
  if (!raw || typeof raw !== 'object') return factoryLayout(key);
  const candidate = raw as { filters?: unknown; columns?: unknown };
  if (!Array.isArray(candidate.columns)) return factoryLayout(key);
  const filters = typeof candidate.filters === 'boolean' ? candidate.filters : true;
  const validKeys = Object.keys(headings[key]);
  const validSet = new Set(validKeys);
  const hiddenSet = new Set(defaultHidden[key]);
  const lockedSet = new Set(locked[key]);
  const splits = LEGACY_COLUMN_SPLITS[key];
  const rawColumns = candidate.columns.filter(
    (c): c is { key: string; visible?: unknown; width?: unknown } =>
      Boolean(c && typeof c === 'object' && typeof (c as { key?: unknown }).key === 'string'),
  );
  const rawKeySet = new Set(rawColumns.map(c => c.key));
  const seen = new Set<string>();
  const columns: Column[] = [];
  const normWidth = (w: unknown): keyof typeof widths =>
    w === 'compact' || w === 'standard' || w === 'wide' ? w : 'standard';

  for (const col of rawColumns) {
    const visible = typeof col.visible === 'boolean' ? col.visible : true;
    const width = normWidth(col.width);
    if (Object.hasOwn(splits, col.key)) {
      const targets = splits[col.key];
      const needsSplit = targets.some(t => !rawKeySet.has(t));
      if (needsSplit) {
        for (const target of targets) {
          if (!validSet.has(target) || seen.has(target)) continue;
          seen.add(target);
          columns.push({
            key: target,
            visible: lockedSet.has(target) || (visible && !hiddenSet.has(target)),
            width,
          });
        }
        continue;
      }
    }
    if (validSet.has(col.key) && !seen.has(col.key)) {
      seen.add(col.key);
      columns.push({
        key: col.key,
        visible: lockedSet.has(col.key) || visible,
        width,
      });
    }
  }

  for (let i = 0; i < validKeys.length; i += 1) {
    const k = validKeys[i];
    if (seen.has(k)) continue;
    seen.add(k);
    const entry: Column = {
      key: k,
      visible: lockedSet.has(k) || !hiddenSet.has(k),
      width: 'standard',
    };
    const prevKey = i > 0 ? validKeys[i - 1] : undefined;
    const prevIdx = prevKey ? columns.findIndex(c => c.key === prevKey) : -1;
    if (prevIdx >= 0) columns.splice(prevIdx + 1, 0, entry);
    else columns.push(entry);
  }

  return { filters, columns };
}
