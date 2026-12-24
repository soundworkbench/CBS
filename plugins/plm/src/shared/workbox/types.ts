export const DELEGATION_SCOPES = [
  'all',
  'ipd_review',
  'plm_change',
  'drawing_signoff',
] as const;

export type DelegationScope = (typeof DELEGATION_SCOPES)[number];

export const DELEGATION_SCOPE_LABELS: Record<DelegationScope, string> = {
  all: '全部审批与会签',
  ipd_review: 'IPD 阶段评审',
  plm_change: 'PLM 工程变更（ECR/ECN）',
  drawing_signoff: '结构图纸包会签',
};

export const DELEGATION_STATUSES = ['active', 'revoked', 'expired'] as const;

export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];

export const DELEGATION_STATUS_LABELS: Record<DelegationStatus, string> = {
  active: '生效中',
  revoked: '已撤销',
  expired: '已过期',
};

import { workboxAdminRoles } from '../access-control/roles';

export const WORKBOX_ADMIN_ROLES = workboxAdminRoles;

export type WorkboxUrgency = 'overdue' | 'due_soon' | 'normal';

export type WorkboxTabKey = 'tasks' | 'approvals' | 'deliverables' | 'delegations';

export type WorkboxApprovalCategory = 'ipd_review' | 'plm_change' | 'drawing_signoff';

export interface WorkboxNavigateTarget {
  kind:
    | 'project'
    | 'ipd_task'
    | 'ipd_issue'
    | 'ipd_node'
    | 'deliverable'
    | 'plm_ecr'
    | 'plm_ecn'
    | 'drawing_pkg';
  refId: string;
  projectId?: string;
  nodeKey?: string;
  tab?: string;
}

export interface WorkboxTaskItem {
  id: string;
  dedupeKey?: string;
  round?: number;
  source: 'task' | 'issue';
  code: string;
  title: string;
  projectId: string;
  projectName: string;
  phase: string;
  priority: string;
  status: string;
  assigneeName: string;
  dueDate: string | null;
  daysUntilDue: number | null;
  urgency: WorkboxUrgency;
  navigateTarget: WorkboxNavigateTarget;
}

export interface WorkboxApprovalItem {
  id: string;
  dedupeKey?: string;
  round?: number;
  category: WorkboxApprovalCategory;
  refCode: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
  stageLabel: string;
  status: string;
  dueDate: string | null;
  daysUntilDue: number | null;
  urgency: WorkboxUrgency;
  isDelegated: boolean;
  delegatedFromUserId?: string;
  delegatedFromName?: string;
  delegationId?: number;
  delegationScope?: DelegationScope;
  delegationValidTo?: string;
  navigateTarget: WorkboxNavigateTarget;
}

export interface WorkboxDeliverableItem {
  id: string;
  dedupeKey?: string;
  round?: number;
  projectId: string;
  projectName: string;
  nodeKey: string;
  nodeName: string;
  deliverableName: string;
  artifactKind: string;
  artifactRefId: string;
  isRequired: boolean;
  verifiedStatus: 'pending' | 'block' | 'pass';
  dueDate: string | null;
  daysUntilDue: number | null;
  urgency: WorkboxUrgency;
  boundByRole: string;
  navigateTarget: WorkboxNavigateTarget;
}

export interface WorkboxKpiSummary {
  overdueCount: number;
  dueSoonCount: number;
  pendingApprovals: number;
  delegatedToMeCount: number;
  totalOpen: number;
}

export interface WorkboxDelegationRecord {
  id: number;
  delegator_user_id: string;
  delegator_name: string;
  delegate_user_id: string;
  delegate_name: string;
  scope: DelegationScope;
  valid_from: string;
  valid_to: string;
  reason: string;
  status: DelegationStatus;
  effective_status: DelegationStatus;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface WorkboxAuditLogRecord {
  id: number;
  delegation_id: number | null;
  action: string;
  actor_user_id: string;
  actor_name: string;
  detail_json: Record<string, unknown>;
  created_at: string;
}

export interface WorkboxActorSnapshot {
  userId: string;
  name: string;
  roles: string[];
}

export const WORKBOX_SOURCE_LABELS = {
  rd_projects: '研发项目',
  rd_tasks: '研发任务',
  rd_issues: '问题与缺陷',
  rd_workflow_nodes: '流程评审',
  rd_node_deliverables: '阶段交付件',
  rd_plm_drawing_packages: '图纸包',
  rd_plm_drawing_signoffs: '图纸会签',
  rd_plm_ecrs: '工程变更申请',
  rd_plm_ecns: '工程变更执行',
  rd_approval_delegations: '代理转签',
} as const;

export type WorkboxSource = keyof typeof WORKBOX_SOURCE_LABELS;

export function isWorkboxSource(value: string): value is WorkboxSource {
  return Object.hasOwn(WORKBOX_SOURCE_LABELS, value);
}

export interface WorkboxSummaryResponse {
  actor: WorkboxActorSnapshot;
  generatedAt: string;
  kpi: WorkboxKpiSummary;
  myTasks: WorkboxTaskItem[];
  myApprovals: WorkboxApprovalItem[];
  dueDeliverables: WorkboxDeliverableItem[];
  activeDelegationsOut: WorkboxDelegationRecord[];
  activeDelegationsIn: WorkboxDelegationRecord[];
  degradedSources: string[];
}

export interface WorkboxDelegationsListResponse {
  items: WorkboxDelegationRecord[];
  incoming: WorkboxDelegationRecord[];
  total: number;
}

export interface UpsertDelegationInput {
  id?: number;
  delegator_user_id?: string | number;
  delegator_name?: string;
  delegate_user_id: string | number;
  delegate_name: string;
  scope: DelegationScope;
  valid_from: string;
  valid_to: string;
  reason?: string;
  expected_lock_version?: number;
}

export interface RevokeDelegationInput {
  id: number;
  expected_lock_version?: number;
  reason?: string;
}

export function scopesConflict(a: DelegationScope, b: DelegationScope): boolean {
  return a === 'all' || b === 'all' || a === b;
}

export function scopeCoversCategory(
  scope: DelegationScope,
  category: WorkboxApprovalCategory,
): boolean {
  return scope === 'all' || scope === category;
}
