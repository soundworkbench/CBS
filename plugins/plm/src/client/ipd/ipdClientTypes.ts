import { CBB_FLOW_TEMPLATE } from '../../shared/ipd/cbbFlowTemplate';
import { SOFTWARE_FLOW_TEMPLATE } from '../../shared/ipd/softwareFlowTemplate';
import { CUSTOMER_FLOW_TEMPLATE } from '../../shared/ipd/customerFlowTemplate';
import { PRE_RESEARCH_FLOW_TEMPLATE } from '../../shared/ipd/preResearchFlowTemplate';
import { DEFAULT_IPD_TEMPLATE_KEY, IPD_STANDARD_PHASES, IPD_STANDARD_LANES, IPD_STANDARD_PDP_NODES } from '../../shared/ipd/demo';
import {
  PRODUCT_DEV_FLOW_NODES,
  PRODUCT_DEV_FLOW_PHASES,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_TEMPLATE_NAME,
  PRODUCT_DEV_FLOW_TEMPLATE_VERSION,
} from '../../shared/ipd/productDevFlowTemplate';
import {
  PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
  TREND_DEV_FLOW_TEMPLATE_KEY,
} from '../../shared/projectStages';
/**
 * Frontend domain types & canonical metadata aligned 100% with Track A (`src/shared/ipd/types.ts`).
 * Zero PII: all actor/owner fields represent organizational roles or internal user IDs only.
 */

export type IpdProjectSource = 'native' | 'meegle';
export type IpdProjectGrade = 'S' | 'A' | 'B';
export type IpdProjectLevel = '公司级' | '部门级';
export type IpdProjectCategory = '进行中' | '维护中' | '已结项' | '已暂停';
export type IpdTemplateCategory = 'PDP' | 'TDP';

export type { IpdPhaseKey } from '../../shared/ipd/types';
import type { IpdPhaseKey } from '../../shared/ipd/types';

export type IpdSwimlaneKey = 'gate' | 'biz' | 'eng' | 'mfg';
export type IpdNodeType = 'gate' | 'activity';

export type IpdNodeStatus =
  | 'not_started'
  | 'in_progress'
  | 'pre_review'
  | 'done'
  | 'blocked'
  | 'skipped';

export type IpdPreReviewStage =
  | '立项'
  | '需求'
  | '总设计方案'
  | '研发评审'
  | '详细设计方案'
  | 'EVT'
  | 'DVT'
  | 'PVT'
  | 'MP';

export type IpdDeliverableArtifactKind =
  | 'ebom_baseline'
  | 'vault_file_3d'
  | 'dvt_report'
  | 'release_package'
  | 'quality_gate'
  | 'compliance_cert'
  | 'document';

export type IpdAutoCheckRule =
  | 'ebom_frozen'
  | 'markups_closed'
  | 'dvt_critical_zero'
  | 'vault_released';

export type IpdPreReviewCheckMode = 'auto_plm' | 'ai_doc' | 'manual';
export type IpdPreReviewVerdict = 'pending' | 'pass' | 'fail' | 'conditional_pass';
export type IpdDeliverableStatus = import('../../shared/ipd/types').IpdNodeDeliverable['lastVerifiedStatus'];
export type IpdSourceChannel = 'workbench' | 'feishu_card' | 'system_guard';
export type IpdTrDecision = 'approve' | 'reject';

export type IpdAuditAction =
  | 'project_created'
  | 'status_changed'
  | 'node_updated'
  | 'deliverable_bound'
  | 'checklist_toggled'
  | 'comment_added'
  | 'tr_approved'
  | 'tr_rejected'
  | 'tr_reopened'
  | 'feishu_callback'
  | 'template_rematched'
  | 'template_rematch_rolled_back';

export type IpdFeishuCardKind =
  | 'tr_review'
  | 'node_assignment'
  | 'delay_alert'
  | 'result_notice';

export type IpdFeishuDispatchKind = 'tr_review' | 'node_assignment' | 'delay_alert';

// ==================== Template & Entity Models ====================

export interface IpdTemplatePhase {
  key: IpdPhaseKey;
  label: string;
  order: number;
}

export interface IpdTemplateLane {
  key: IpdSwimlaneKey;
  label: string;
  order: number;
}

export interface IpdTemplateNode {
  nodeKey: string;
  code: string;
  name: string;
  phaseKey: IpdPhaseKey;
  phaseLabel: string;
  laneKey: IpdSwimlaneKey;
  nodeType: IpdNodeType;
  ownerRole: string;
  order: number;
  mandatoryGrades: IpdProjectGrade[];
  preReviewStage?: IpdPreReviewStage;
  autoRules?: IpdAutoCheckRule[];
  predecessors: string[];
  successors: string[];
  foolproofTip?: string;
  wbsLinked?: boolean;
  isSummary?: boolean;
}

export interface IpdTemplate {
  templateKey: string;
  name: string;
  category: IpdTemplateCategory;
  version: string;
  isActive: boolean;
  description?: string;
  phases: IpdTemplatePhase[];
  lanes: IpdTemplateLane[];
  nodes: IpdTemplateNode[];
}

export interface IpdProjectRecord {
  weekly?: Partial<import('../../shared/weekly').Weekly>;
  id?: number | string;
  workItemId: string;
  name: string;
  lineName: string;
  templateKey: string;
  templateName: string;
  source: IpdProjectSource;
  grade: IpdProjectGrade;
  planningProductCode: string | null;
  projectMembers?: string[];
  lpdtRoleCode: string | null;
  stage: string;
  status: 'open' | 'done' | 'archived';
  projectCategory?: IpdProjectCategory;
  isKeyProject?: boolean;
  plannedReleaseDate: string | null;
  pvtDate?: string | null;
  lockVersion: number;
  localEditedFields?: string[];
  localEditedAt?: string | null;
  localEditedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface UpdateIpdProjectInput {
  weekly?: Partial<import('../../shared/weekly').Weekly>;
  projectId: string;
  expectedLockVersion: number;
  localOnly?: true;
  productLine?: string;
  projectLevel?: 'company' | 'department';
  name?: string;
  stage?: string;
  status?: 'open' | 'done' | 'archived';
  lineName?: string;
  plannedReleaseDate?: string | null;
  pvtDate?: string | null;
  projectMembers?: string[];
  lpdtRoleCode?: string | null;
  isKeyProject?: boolean;
  projectCategory?: IpdProjectCategory;
  grade?: IpdProjectGrade;
  planningProductCode?: string | null;
}

export interface UpdateIpdProjectResult {
  project: IpdProjectRecord;
  auditLog: IpdNodeAuditLog;
  changedFields: string[];
}

export interface IpdWorkflowNodeRecord extends Pick<
  import('../../shared/ipd/types').IpdWorkflowNodeRecord, 'note' | 'syncState' | 'syncedEditable' | 'wbsLinked'
> {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  code: string;
  name: string;
  stageKey: IpdPhaseKey;
  stageLabel: string;
  laneKey: IpdSwimlaneKey;
  nodeType: IpdNodeType;
  status: IpdNodeStatus;
  source: IpdProjectSource;
  ownerRole: string;
  ownerName?: string | null;
  isTailoredOut: boolean;
  plannedStart: string | null;
  plannedEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  progressDone: number;
  progressTotal: number;
  lockVersion: number;
  preReviewStage?: IpdPreReviewStage | null;
  autoRules?: IpdAutoCheckRule[];
}

export interface IpdNodeDeliverable {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  deliverableName: string;
  artifactKind: IpdDeliverableArtifactKind;
  artifactRefId: string;
  isRequired: boolean;
  autoCheckRule?: IpdAutoCheckRule | null;
  lastVerifiedStatus: IpdDeliverableStatus;
  lastVerifiedAt: string | null;
  boundByUserId: string | null;
  boundByRole: string;
  note?: string | null;
}

export interface IpdPlmCandidateArtifact {
  deliverableName: string;
  artifactKind: IpdDeliverableArtifactKind;
  artifactRefId: string;
  autoCheckRule?: IpdAutoCheckRule | null;
  note?: string | null;
  previewStatus?: IpdDeliverableStatus;
}

export interface IpdPreReviewCriterion {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  itemKey: string;
  stage: IpdPreReviewStage;
  sortOrder: number;
  title: string;
  isVeto: boolean;
  checkMode: IpdPreReviewCheckMode;
  autoRule?: IpdAutoCheckRule | null;
  crossStageRef?: string | null;
  relatedDocs: string[];
  criteriaPrompt: string;
  verdict: IpdPreReviewVerdict;
  isChecked: boolean;
  checkedByRole: string | null;
  checkedByUserId: string | null;
  checkedAt: string | null;
  evidenceNote: string | null;
}

export interface IpdNodeComment {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  authorUserId: string | null;
  authorRole: string;
  mentionRoles: string[];
  body: string;
  sourceChannel: IpdSourceChannel;
  feishuMessageId: string | null;
  createdAt: string;
}

export interface IpdNodeAuditLog {
  id?: number | string;
  projectWorkItemId: string;
  nodeKey: string;
  action: IpdAuditAction;
  actorUserId: string | null;
  actorRole: string;
  sourceChannel: IpdSourceChannel;
  summary?: string;
  beforeJson: Record<string, unknown> | null;
  afterJson: Record<string, unknown> | null;
  idempotencyKey: string | null;
  createdAt: string;
}

export interface IpdWorkflowNodeDetail extends IpdWorkflowNodeRecord {
  projectName?: string;
  laneLabel?: string;
  foolproofTip?: string | null;
  deliverables: IpdNodeDeliverable[];
  criteria: IpdPreReviewCriterion[];
  comments: IpdNodeComment[];
  auditLogs: IpdNodeAuditLog[];
}

// ==================== TR Gate Verdict (Matches Track A 100%) ====================

export type IpdTrGateCheckSource =
  | 'plm_auto'
  | 'prereview_checklist'
  | 'prereview_run'
  | 'deliverable';

export interface IpdTrGateCheckItem {
  key: string;
  source: IpdTrGateCheckSource;
  label: string;
  status: 'pass' | 'fail' | 'pending';
  isVeto: boolean;
  autoRule?: IpdAutoCheckRule;
  detail: string;
  refIds?: string[];
}

export interface IpdTrGateBlocker {
  code: string;
  source: IpdTrGateCheckSource;
  label: string;
  isVeto: boolean;
  detail: string;
  autoRule?: IpdAutoCheckRule;
  refIds?: string[];
}

export interface IpdTrGateVerdict {
  projectId: string;
  nodeKey: string;
  nodeName: string;
  stageName: string;
  canPass: boolean;
  blockers: IpdTrGateBlocker[];
  vetoFailures: IpdTrGateBlocker[];
  checks: IpdTrGateCheckItem[];
  summary: {
    totalChecks: number;
    passedChecks: number;
    failedChecks: number;
    pendingChecks: number;
    vetoFailureCount: number;
  };
  evaluatedAt: string;
}

export type * from './ipdApiTypes';

// ==================== Labels & Canonical Defaults ====================

export const IPD_STATUS_META: Record<
  IpdNodeStatus,
  { label: string; dotColor: string }
> = {
  not_started: { label: '未开始', dotColor: 'var(--muted-foreground)' },
  in_progress: { label: '进行中', dotColor: 'var(--cs-brand)' },
  pre_review: { label: '待预评审', dotColor: 'var(--cs-warning-fg)' },
  done: { label: '已完成', dotColor: 'var(--cs-success-fg)' },
  blocked: { label: '延期阻塞', dotColor: 'var(--cs-danger-fg)' },
  skipped: { label: '不适用（跳过）', dotColor: 'var(--muted-foreground)' },
};

export const IPD_DELIVERABLE_STATUS_META: Record<
  IpdDeliverableStatus,
  { label: string; dotColor: string }
> = {
  pass: { label: '已通过', dotColor: 'var(--cs-success-fg)' },
  fail: { label: '已退回', dotColor: 'var(--destructive)' },
  block: { label: '存在阻断', dotColor: 'var(--cs-danger-fg)' },
  pending: { label: '待核验', dotColor: 'var(--cs-warning-fg)' },
};

export const IPD_TR_CHECK_STATUS_META: Record<
  'pass' | 'fail' | 'pending',
  { label: string; dotColor: string }
> = {
  pass: { label: '已通过', dotColor: 'var(--cs-success-fg)' },
  fail: { label: '不通过', dotColor: 'var(--cs-danger-fg)' },
  pending: { label: '待核验', dotColor: 'var(--cs-warning-fg)' },
};

export const IPD_TR_CHECK_SOURCE_LABELS: Record<IpdTrGateCheckSource, string> = {
  plm_auto: 'PLM 同库自动核验',
  prereview_checklist: 'PMO 预评审自检清单',
  prereview_run: 'PMO 预评审记录',
  deliverable: '节点受控交付件',
};

export const IPD_ARTIFACT_KIND_LABELS: Record<IpdDeliverableArtifactKind, string> = {
  ebom_baseline: 'EBOM 基线',
  vault_file_3d: '3D 受控图档',
  dvt_report: 'DVT 缺陷报告',
  release_package: '受控外发包',
  quality_gate: '质量核验单',
  compliance_cert: '合规测试报告',
  document: '受控技术文档',
};

export const IPD_SOURCE_CHANNEL_LABELS: Record<IpdSourceChannel, string> = {
  workbench: '工作台',
  feishu_card: '飞书卡片',
  system_guard: '系统核验',
};

export const IPD_SWIMLANE_LABELS: Record<IpdSwimlaneKey, string> = {
  gate: '评审关口',
  biz: '市场与业务',
  eng: '研发与工程',
  mfg: '制造与供应链',
};

export const IPD_ROLE_OPTIONS: readonly string[] = [
  'PDT经理',
  'LPDT',
  '产品经理',
  '系统架构师',
  '硬件工程师',
  '结构工程师',
  '嵌入式软件',
  '测试负责人',
  '质量工程师 QE',
  '制造工程师',
  '采购工程师',
  'TR评审专家',
  'PMO',
];

export const IPD_MENTION_CHIPS: ReadonlyArray<{ label: string; role: string }> = [
  { label: '@LPDT', role: 'PDT经理' },
  { label: '@硬件', role: '硬件工程师' },
  { label: '@QE', role: '质量工程师 QE' },
  { label: '@NPI', role: '制造工程师' },
];

export const IPD_PROJECT_LEVELS: readonly IpdProjectLevel[] = [
  '公司级',
  '部门级',
];

export const IPD_PROJECT_CATEGORIES: readonly IpdProjectCategory[] = [
  '进行中',
  '维护中',
  '已结项',
  '已暂停',
];

const ipdLpdtRoleOptions: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'LPDT_ALPHA', label: 'PDT经理（示例甲 PDT）' },
  { code: 'LPDT_BETA', label: 'PDT经理（示例乙 PDT）' },
  { code: 'LPDT_GAMMA', label: 'PDT经理（示例丙 PDT）' },
];

export const IPD_LPDT_ROLES = ipdLpdtRoleOptions;

export {
  DEFAULT_IPD_TEMPLATE_KEY,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
  IPD_STANDARD_PHASES,
  IPD_STANDARD_LANES,
};
export const DEFAULT_PDP_TEMPLATE_NODES: readonly IpdTemplateNode[] = IPD_STANDARD_PDP_NODES;

function buildProductDevVariantTemplate(
  templateKey: string,
  name: string,
  firstPhaseKey: 'concept' | 'plan',
): IpdTemplate {
  const startIdx = PRODUCT_DEV_FLOW_PHASES.findIndex((p) => p.key === firstPhaseKey);
  const phases = PRODUCT_DEV_FLOW_PHASES.slice(startIdx).map((phase, idx) => ({
    ...phase,
    order: idx + 1,
  }));
  const phaseKeys = new Set(phases.map((p) => p.key));
  const rawNodes = PRODUCT_DEV_FLOW_NODES.filter((n) => phaseKeys.has(n.phaseKey));
  const nodeKeys = new Set(rawNodes.map((n) => n.nodeKey));
  const nodes: IpdTemplateNode[] = rawNodes.map((node, idx) => ({
    ...node,
    order: idx + 1,
    predecessors: node.predecessors.filter((k) => nodeKeys.has(k)),
    successors: node.successors.filter((k) => nodeKeys.has(k)),
  }));
  return {
    templateKey,
    name,
    category: 'PDP',
    version: PRODUCT_DEV_FLOW_TEMPLATE_VERSION,
    isActive: true,
    description: `${name}（${phases.length}阶段·${nodes.length}节点）`,
    phases,
    lanes: [...IPD_STANDARD_LANES],
    nodes,
  };
}

export const DEFAULT_IPD_TEMPLATES: readonly IpdTemplate[] = [
  {
    templateKey: PRODUCT_DEV_FLOW_TEMPLATE_KEY,
    name: PRODUCT_DEV_FLOW_TEMPLATE_NAME,
    category: 'PDP',
    version: PRODUCT_DEV_FLOW_TEMPLATE_VERSION,
    isActive: true,
    description: '产品开发流程（6阶段·144节点）· 17 阶段评审 · 180 交付物',
    phases: [...PRODUCT_DEV_FLOW_PHASES],
    lanes: [...IPD_STANDARD_LANES],
    nodes: [...PRODUCT_DEV_FLOW_NODES],
  },
  buildProductDevVariantTemplate(TREND_DEV_FLOW_TEMPLATE_KEY, '趋势开发流程', 'concept'),
  buildProductDevVariantTemplate(PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY, '产品改进流程', 'plan'),
  {
    ...PRE_RESEARCH_FLOW_TEMPLATE,
    description: `预研开发流程（${PRE_RESEARCH_FLOW_TEMPLATE.phases.length}阶段·${PRE_RESEARCH_FLOW_TEMPLATE.nodes.length}节点）`,
  },
  {
    ...CUSTOMER_FLOW_TEMPLATE,
    description: `应用开发流程（${CUSTOMER_FLOW_TEMPLATE.phases.length}阶段·${CUSTOMER_FLOW_TEMPLATE.nodes.length}节点）`,
  },
  {
    ...SOFTWARE_FLOW_TEMPLATE,
    description: `软研流程（${SOFTWARE_FLOW_TEMPLATE.phases.length}阶段·${SOFTWARE_FLOW_TEMPLATE.nodes.length}节点）`,
  },
  {
    ...CBB_FLOW_TEMPLATE,
    description: `CBB流程（${CBB_FLOW_TEMPLATE.phases.length}阶段·${CBB_FLOW_TEMPLATE.nodes.length}节点）`,
  },
  {
    templateKey: DEFAULT_IPD_TEMPLATE_KEY,
    name: '标准研发流程（旧7阶段）',
    category: 'PDP',
    version: '2.0',
    isActive: true,
    description: '保留旧 7 阶段模板 · 4 泳道 · 24 管控节点',
    phases: [...IPD_STANDARD_PHASES],
    lanes: [...IPD_STANDARD_LANES],
    nodes: [...DEFAULT_PDP_TEMPLATE_NODES],
  },
  {
    templateKey: 'tdp_v1_standard',
    name: '技术开发预研流程 TDP',
    category: 'TDP',
    version: '1.0',
    isActive: true,
    description: '核心技术预研与 CBB 货架入库流程（5 阶段）',
    phases: IPD_STANDARD_PHASES.filter((p) => p.key !== 'release'),
    lanes: [...IPD_STANDARD_LANES],
    nodes: DEFAULT_PDP_TEMPLATE_NODES.filter(n => n.phaseKey !== 'release').map(n => ({
      ...n, successors: n.successors.filter(key =>
        DEFAULT_PDP_TEMPLATE_NODES.some(next => next.nodeKey === key && next.phaseKey !== 'release')),
    })),
  },
];

// ==================== Pure Domain Helpers ====================

export function computeRecommendedNodeKeys(
  template: IpdTemplate,
  grade: IpdProjectGrade,
): string[] {
  return template.nodes
    .slice()
    .sort((a, b) => a.order - b.order)
    .filter((node) => node.mandatoryGrades.includes(grade))
    .map((node) => node.nodeKey);
}

/**
 * Mirrors Track A `tailorTemplateNodesForGrade`:
 * - Mandatory review gates for the selected grade are strictly locked (cannot be tailored out).
 * - Mandatory activities for S/A grades are locked; B-grade activities may be optionally tailored.
 */
export function isNodeLockedForGrade(
  node: IpdTemplateNode,
  grade: IpdProjectGrade,
): boolean {
  const isMandatory = node.mandatoryGrades.includes(grade);
  if (node.nodeType === 'gate' && isMandatory) return true;
  if (isMandatory && grade !== 'B') return true;
  return false;
}

export function isTrVerdictBlocked(verdict: IpdTrGateVerdict | null | undefined): boolean {
  if (!verdict) return true;
  if (!verdict.canPass) return true;
  if (verdict.blockers.length > 0 || verdict.vetoFailures.length > 0) return true;
  return verdict.checks.some(
    (c) => c.status === 'fail' || (c.isVeto && c.status !== 'pass'),
  );
}

export function formatIpdTimestamp(raw: string | null | undefined): string {
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return raw;
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
