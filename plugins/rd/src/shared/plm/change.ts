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

// ==================== P2-E: ECR Pre-Evaluation ====================

export type PlmEcrReasonType = '降本' | '品质整改' | '供应替代' | '客户定制' | '工艺优化';
export type PlmEcrStatus = 'draft' | 'evaluating' | 'approved' | 'rejected' | 'converted';
export type PlmEcrAction = 'submit' | 'approve' | 'reject' | 'convert_to_ecn';

export interface PlmEcrAffectedProduct {
  material: string;
  name: string;
  sourceSap: string;
  productType?: string;
  safetyCertNos?: string[];
}

export interface PlmEcr {
  id: number;
  ecrNo: string;
  title: string;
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
  applicantUserId: string | null;
  evaluator: string | null;
  evaluatorUserId: string | null;
  evalNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlmEcrsListResponse {
  total: number;
  items: PlmEcr[];
}

export interface PlmEcrCreateInput {
  title: string;
  reasonType: PlmEcrReasonType;
  targetMaterials: string[];
  moldCostEst?: number;
  obsoleteStockEst?: number;
  cycleDaysEst?: number;
  evalNote?: string;
  submitImmediately?: boolean;
}

export interface PlmEcrTransitionInput {
  ecrNo: string;
  action: PlmEcrAction;
  evalNote?: string;
  switchMode?: string;
  tool?: string;
  overrideReason?: string;
}

export interface PlmEcrTransitionResponse {
  ok: true;
  ecr: PlmEcr;
  createdEcn?: PlmEcn;
}
