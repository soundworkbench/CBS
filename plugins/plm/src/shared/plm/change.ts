import type { PlmPart } from './parts.js';
import type { PlmSapSyncJob } from './sap.js';

// ==================== Engineering Change Notice (ECN) ====================

export type PlmEcnStatus = '草稿' | '评审中' | '待推 SAP' | '已生效' | '已驳回';

export type PlmEcnStepState = 'done' | 'doing' | 'wait' | 'rejected';

export type PlmEcnAction = 'submit' | 'approve' | 'reject' | 'push_sap';

export type PlmEcnChangeOp = '升版' | '新增' | '删除' | '扩充 AVL' | '替换';

export type PlmCcbDepartment = '研发' | '结构' | '硬件' | '品质采购';

export interface PlmEcnStep {
  name: string;
  state: PlmEcnStepState;
  actor?: string;
  at?: string;
  comment?: string;
}

export interface PlmEcnChangeItem {
  op: PlmEcnChangeOp;
  sap: string;
  desc: string;
  fromRev?: string;
  toRev?: string;
}

export interface PlmEcnCcbSignoff {
  dept: PlmCcbDepartment;
  decision: 'pending' | 'approved' | 'rejected';
  signer?: string | null;
  signerUserId?: string | null;
  signedAt?: string | null;
  comment?: string | null;
}

export interface PlmEcn {
  id: string;
  title: string;
  status: PlmEcnStatus;
  tool: string;
  owner: string;
  initiatorUserId?: string | null;
  date: string;
  switchMode: string;
  feishuProjId?: string;
  feishuLink: string;
  sapSync: string;
  impact: string[];
  changes: PlmEcnChangeItem[];
  steps: PlmEcnStep[];
  ccbSignoffs?: PlmEcnCcbSignoff[];
  effectiveBatchOrWo?: string | null;
  closedVerifiedAt?: string | null;
  sourceEcrNo?: string | null;
  updatedAt: string;
}

export interface PlmEcnsFilter {
  status?: PlmEcnStatus;
  q?: string;
  tool?: string;
}

export interface PlmEcnsListResponse {
  total: number;
  items: PlmEcn[];
}

export interface PlmCreateEcnInput {
  title: string;
  tool: string;
  switchMode: string;
  feishuProjId?: string;
  feishuLink?: string;
  impact?: string[];
  changes: PlmEcnChangeItem[];
  submitImmediately?: boolean;
  sourceEcrNo?: string;
}

export interface PlmEcnTransitionInput {
  action: PlmEcnAction;
  comment?: string;
  overrideReason?: string;
}

export interface PlmEcnTransitionResponse {
  ok: true;
  ecn: PlmEcn;
  updatedParts: PlmPart[];
  sapJob?: PlmSapSyncJob;
}

export interface PlmEcnSignoffInput {
  ecnId: string;
  dept: PlmCcbDepartment;
  decision: 'approved' | 'rejected';
  comment?: string;
}

export interface PlmEcnSignoffResponse {
  ok: true;
  ecn: PlmEcn;
  allApproved: boolean;
}

export interface PlmEcnVerifyCloseInput {
  ecnId: string;
  effectiveBatchOrWo: string;
  note?: string;
}

export interface PlmEcnVerifyCloseResponse {
  ok: true;
  ecn: PlmEcn;
}

// ==================== P2-E: ECR Pre-Evaluation & JL-QA-005 V1.5 Design Change Review ====================

export type PlmEcrReasonType = '降本' | '品质整改' | '供应替代' | '客户定制' | '工艺优化';
export type PlmEcrStatus =
  | 'draft'
  | 'evaluating'
  | 'approved'
  | 'rejected'
  | 'converted'
  | 'in_review'
  | 'approved_pending_notify'
  | 'notified_archived';
export type PlmEcrAction = 'update_applicant' | 'submit' | 'submit_review' | 'approve' | 'reject' | 'convert_to_ecn';
export type PlmEcrNotifyStatus = 'unnotified' | 'notified';

export type PlmEcrReviewRole =
  | 'dqe'
  | 'product_manager'
  | 'project_manager'
  | 'rd_lead'
  | 'sqe'
  | 'mfg_eng'
  | 'qa_test'
  | 'custom';

export type PlmEcrReviewNodeStatus = 'pending' | 'approved' | 'rejected';

export interface PlmDirectoryMember {
  memberKey: string | null;
  userId: string | null;
  name: string;
  departmentName: string;
}

export interface PlmEcrProxySignoff {
  isProxySignoff: true;
  proxyReason: string;
}

export interface PlmEcrReviewNode {
  nodeId: string;
  role: PlmEcrReviewRole;
  roleLabel: string;
  assigneeName: string;
  assigneeUserId?: string | null;
  assigneeMemberKey?: string | null;
  required: boolean;
  lockedReason?: string | null;
  status: PlmEcrReviewNodeStatus;
  comment?: string | null;
  signedAt?: string | null;
  signedBy?: string | null;
  signedByUserId?: string | null;
  isProxySignoff?: boolean;
  proxySignerUserId?: string;
  proxySignerName?: string;
  originalAssigneeName?: string;
  proxyReason?: string;
}

export interface PlmEcrInventoryPlan {
  currentStock?: number | null;
  inTransitPo?: number | null;
  supplierWip?: number | null;
  disposition?: string | null;
}

export interface PlmEcrAffectedProduct {
  material: string;
  name: string;
  sourceSap: string;
  productType?: string;
  safetyCertNos?: string[];
}

export interface PlmEcr {
  signoffScope?: { userId: string; nodeIds: string[] };
  id: number;
  ecrNo: string;
  title: string;
  changeScope?: string;
  reasonType: PlmEcrReasonType;
  targetMaterials: string[];
  affectedProducts: PlmEcrAffectedProduct[];
  safetyImpactFlag: boolean;
  moldCostEst: number;
  obsoleteStockEst: number;
  cycleDaysEst: number;
  status: PlmEcrStatus;
  convertedEcnNo: string | null;
  applicant: string;
  /** Original authenticated initiator for separation of duties, independent of the form name. */
  applicantUserId: string | null;
  /** Authenticated user who actually submitted the ECR for review/evaluation (for SoD). */
  submittedByUserId?: string | null;
  evaluator: string | null;
  evaluatorUserId: string | null;
  evalNote: string | null;
  // JL-QA-005 V1.5 Design Change Review fields
  applyDate?: string | null;
  projectName?: string | null;
  productModel?: string | null;
  beforeChangeDesc?: string | null;
  afterChangePlan?: string | null;
  rohsCompliant?: boolean;
  rdTestResult?: string | null;
  qaTestResult?: string | null;
  pilotRunQty?: number | null;
  inventoryPlan?: PlmEcrInventoryPlan | null;
  involvesCertification?: boolean;
  notifyDepartments?: string[];
  notifyStatus?: PlmEcrNotifyStatus;
  originalEcrNo?: string | null;
  externalTableKey?: string | null;
  externalRecordId?: string | null;
  isHistoricalImport?: boolean;
  reviewNodes?: PlmEcrReviewNode[];
  notifiedAt?: string | null;
  notifiedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlmEcrsListResponse {
  total: number;
  items: PlmEcr[];
  page?: number;
  pageSize?: number;
  autoNotifyEnabled?: boolean;
}

export interface PlmEcrReviewNodeInput {
  nodeId?: string;
  role: PlmEcrReviewRole;
  roleLabel?: string;
  assigneeName: string;
  assigneeUserId?: string | null;
  assigneeMemberKey?: string | null;
  required?: boolean;
}

export interface PlmEcrCreateInput {
  applicantName?: string;
  title: string;
  changeScope?: string;
  reasonType?: PlmEcrReasonType;
  targetMaterials: string[] | string;
  moldCostEst?: number;
  obsoleteStockEst?: number;
  cycleDaysEst?: number;
  evalNote?: string;
  submitImmediately?: boolean;
  // JL-QA-005 V1.5 fields
  applyDate?: string;
  projectName?: string;
  productModel?: string;
  beforeChangeDesc?: string;
  afterChangePlan?: string;
  rohsCompliant?: boolean;
  rdTestResult?: string;
  qaTestResult?: string;
  pilotRunQty?: number;
  inventoryPlan?: PlmEcrInventoryPlan;
  involvesCertification?: boolean;
  notifyDepartments?: string[];
  reviewNodes?: PlmEcrReviewNodeInput[];
  formMode?: 'jl_qa_005' | 'legacy';
}

export interface PlmEcrUpdateInput extends PlmEcrCreateInput {
  ecrNo: string;
}

export interface PlmEcrTransitionInput {
  applicantName?: string;
  expectedApplicant?: string;
  ecrNo: string;
  action: PlmEcrAction;
  evalNote?: string;
  switchMode?: string;
  tool?: string;
  overrideReason?: string;
  reviewNodes?: PlmEcrReviewNodeInput[];
}

export interface PlmEcrTransitionResponse {
  ok: true;
  ecr: PlmEcr;
  createdEcn?: PlmEcn;
}

export interface PlmEcrNodeSignoffInput extends Partial<PlmEcrProxySignoff> {
  ecrNo: string;
  nodeId: string;
  decision: 'approved' | 'rejected';
  comment?: string;
}

export interface PlmEcrNodeSignoffResponse {
  ok: true;
  ecr: PlmEcr;
  signedNode: PlmEcrReviewNode;
  allRequiredApproved: boolean;
}

export interface PlmEcrNotifyDeptMapping {
  department: string;
  groupName: string;
  channelTag: string;
  deliveryMode: 'dry_run' | 'live_disabled' | 'live_enabled';
}

export interface PlmEcrFeishuCard {
  template: 'purple' | 'blue' | 'orange';
  title: string;
  subtitle: string;
  fields: Array<{ label: string; value: string }>;
  deepLink: string;
  buttonText: string;
}

export interface PlmEcrNotifyPreviewResponse {
  ok: true;
  ecrNo: string;
  status: PlmEcrStatus;
  notifyStatus: PlmEcrNotifyStatus;
  autoNotifyEnabled: boolean;
  isHistoricalImport: boolean;
  safetyNotice: string;
  deepLink: string;
  departmentMappings: PlmEcrNotifyDeptMapping[];
  feishuCard: PlmEcrFeishuCard;
}

export interface PlmEcrNotifyDispatchInput {
  ecrNo: string;
  mode?: 'dry_run' | 'mark_notified';
  departments?: string[];
  note?: string;
}

export interface PlmEcrNotifyDispatchResponse {
  ok: true;
  ecr: PlmEcr;
  mode: 'dry_run' | 'mark_notified';
  autoNotifyEnabled: boolean;
  externalSent: boolean;
  blockedBySafetySwitch: boolean;
  preview: PlmEcrNotifyPreviewResponse;
}

export interface PlmEcrHistoricalImportItem {
  externalTableKey?: string;
  externalRecordId: string;
  ecrNo?: string;
  title: string;
  applicant?: string;
  applyDate?: string;
  projectName?: string;
  productModel?: string;
  reasonType?: PlmEcrReasonType;
  beforeChangeDesc?: string;
  afterChangePlan?: string;
  targetMaterials?: string[] | string;
  rohsCompliant?: boolean;
  rdTestResult?: string;
  qaTestResult?: string;
  pilotRunQty?: number;
  inventoryPlan?: PlmEcrInventoryPlan;
  involvesCertification?: boolean;
  notifyDepartments?: string[];
  status?: 'notified_archived' | 'rejected';
  evalNote?: string;
  reviewNodes?: PlmEcrReviewNode[];
}

export interface PlmEcrHistoricalImportInput {
  /** Default source table ID for records without an individual table key. */
  externalTableKey?: string;
  records: PlmEcrHistoricalImportItem[];
}

export interface PlmEcrHistoricalImportResponse {
  ok: true;
  created: number;
  updated: number;
  skipped: number;
  externalNotificationsSent: 0;
  items: PlmEcr[];
}
