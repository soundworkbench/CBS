import type { ReviewNodeKey } from '../ai-prereview';

export interface IpdReviewRoleDef {
  roleKey: string;
  roleName: string;
  enabled: boolean;
  sortOrder: number;
}

export interface IpdProjectTeamMember {
  id?: string | number | null;
  projectId: string;
  roleKey: string;
  roleName: string;
  userId: string | null;
  memberId: string | null;
  displayName: string;
  sortOrder: number;
  updatedBy?: string;
  updatedAt?: string;
}

export interface IpdProjectTeamRoleGroup {
  roleKey: string;
  roleName: string;
  members: IpdProjectTeamMember[];
}

export interface IpdProjectTeamResponse {
  projectId: string;
  members: IpdProjectTeamMember[];
  roles: IpdProjectTeamRoleGroup[];
}

export type IpdReviewerConflictPolicy = 'allow_with_notice' | 'strict_block';
export const DEFAULT_REVIEWER_CONFLICT_POLICY: IpdReviewerConflictPolicy = 'allow_with_notice';
export const DEFAULT_REQUIRE_FULL_ROLE_SIGNOFF_WITHOUT_REJECT = true;

export type IpdReviewerConflictReason = 'initiator' | 'deliverable_uploader' | 'veto_checker';

export interface IpdReviewerConflictDisclosure {
  userId: string;
  displayName: string;
  reasons: IpdReviewerConflictReason[];
  roleKeys: string[];
  roleNames: string[];
}

const conflictReasonLabels: Record<IpdReviewerConflictReason, string> = {
  initiator: '本轮发起人',
  deliverable_uploader: '交付件绑定人',
  veto_checker: '否决项自检人',
};

export function formatReviewerConflict(item: IpdReviewerConflictDisclosure): string {
  const reasons = item.reasons.map(reason => conflictReasonLabels[reason]).join('、');
  return `${item.displayName}（原因：${reasons}；涉及角色：${item.roleNames.join('、') || '要素评审人'}）`;
}

export interface IpdReviewRolePolicy {
  version: number;
  reviewerConflictPolicy: IpdReviewerConflictPolicy;
  requireFullRoleSignoffWithoutReject: boolean;
  roles: IpdReviewRoleDef[];
  nodePolicies: Record<ReviewNodeKey, string[]>;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface IpdRoleReviewerRef {
  userId: string | null;
  memberId: string | null;
  displayName: string;
}

export interface IpdPresetRoleReviewers {
  roleKey: string;
  roleName: string;
  reviewers: IpdRoleReviewerRef[];
}

export type IpdRoleAssessmentDecision = 'pending' | 'yes' | 'no';
export type IpdFormalReviewOverallDecision = 'pass' | 'fail';
export type IpdFormalReviewStepStatus = 'deliverables' | 'prereview' | 'start' | 'signoff' | 'summary';

export interface IpdRoleReviewerVote {
  reviewerUserId: string;
  displayName?: string;
  decision: IpdRoleAssessmentDecision;
  /** Written only by this reviewer, together with their own vote. */
  opinion?: string;
  votedAt?: string | null;
  mine?: boolean;
}

export interface IpdRoleAssessment {
  roleKey: string;
  roleName: string;
  reviewerIds: string[];
  reviewers: IpdRoleReviewerRef[];
  decision: IpdRoleAssessmentDecision;
  votes?: IpdRoleReviewerVote[];
  mine?: boolean;
}

export interface IpdReviewTodoItem {
  text: string;
  owner?: string;
  dueDate?: string;
}

const defaultIpdReviewRoleCatalog: readonly IpdReviewRoleDef[] = [
  { roleKey: 'product_line_owner', roleName: '产品线负责人', enabled: true, sortOrder: 10 },
  { roleKey: 'general_manager', roleName: '总经理', enabled: true, sortOrder: 20 },
  { roleKey: 'sales', roleName: '销售', enabled: true, sortOrder: 30 },
  { roleKey: 'project_manager', roleName: '项目经理', enabled: true, sortOrder: 40 },
  { roleKey: 'marketing_manager', roleName: '市场经理', enabled: true, sortOrder: 50 },
  { roleKey: 'product_manager', roleName: '产品经理', enabled: true, sortOrder: 60 },
  { roleKey: 'system_engineer', roleName: '系统工程师', enabled: true, sortOrder: 70 },
  { roleKey: 'hardware_engineer', roleName: '硬件工程师', enabled: true, sortOrder: 80 },
  { roleKey: 'software_engineer', roleName: '软件工程师', enabled: true, sortOrder: 90 },
  { roleKey: 'structure_engineer', roleName: '结构工程师', enabled: true, sortOrder: 100 },
  { roleKey: 'test_lead', roleName: '测试负责人', enabled: true, sortOrder: 110 },
  { roleKey: 'quality_engineer', roleName: '质量工程师', enabled: true, sortOrder: 120 },
  { roleKey: 'supply_chain', roleName: '供应链代表', enabled: true, sortOrder: 130 },
  { roleKey: 'manufacturing', roleName: '制造代表', enabled: true, sortOrder: 140 },
  { roleKey: 'service_rep', roleName: '服务代表', enabled: true, sortOrder: 150 },
  { roleKey: 'finance_rep', roleName: '财务代表', enabled: true, sortOrder: 160 },
  { roleKey: 'pmo', roleName: 'PMO', enabled: true, sortOrder: 170 },
];

export const DEFAULT_IPD_REVIEW_ROLES: readonly IpdReviewRoleDef[] = defaultIpdReviewRoleCatalog;

export const DEFAULT_IPD_NODE_REVIEW_ROLES: Readonly<Record<ReviewNodeKey, readonly string[]>> = {
  // 1.13 任务书评审
  node_1_13: [
    'product_line_owner',
    'general_manager',
    'sales',
    'project_manager',
    'marketing_manager',
    'product_manager',
    'system_engineer',
  ],
  // 2.17 市场评审
  node_2_17: [
    'product_line_owner',
    'general_manager',
    'sales',
    'project_manager',
    'marketing_manager',
    'product_manager',
    'system_engineer',
    'finance_rep',
  ],
  // 3.10 产品总设计方案评审
  node_3_10: [
    'project_manager',
    'product_manager',
    'system_engineer',
    'hardware_engineer',
    'software_engineer',
    'structure_engineer',
    'test_lead',
    'quality_engineer',
  ],
  // 3.22 研发评审
  node_3_22: [
    'product_line_owner',
    'general_manager',
    'project_manager',
    'product_manager',
    'system_engineer',
    'test_lead',
    'quality_engineer',
    'supply_chain',
    'manufacturing',
    'finance_rep',
  ],
  // 4.9 详设方案评审
  node_4_9: [
    'project_manager',
    'system_engineer',
    'hardware_engineer',
    'software_engineer',
    'structure_engineer',
    'test_lead',
    'quality_engineer',
    'manufacturing',
  ],
  // 4.17 验证评审
  node_4_17: [
    'product_line_owner',
    'project_manager',
    'product_manager',
    'system_engineer',
    'hardware_engineer',
    'software_engineer',
    'structure_engineer',
    'test_lead',
    'quality_engineer',
    'supply_chain',
    'manufacturing',
  ],
  // 5.24 研发交付评审
  node_5_24: [
    'product_line_owner',
    'project_manager',
    'product_manager',
    'system_engineer',
    'test_lead',
    'quality_engineer',
    'supply_chain',
    'manufacturing',
    'service_rep',
  ],
  // 6.15 发布评审
  node_6_15: [
    'product_line_owner',
    'general_manager',
    'sales',
    'project_manager',
    'marketing_manager',
    'product_manager',
    'quality_engineer',
    'supply_chain',
    'manufacturing',
    'service_rep',
  ],
};
