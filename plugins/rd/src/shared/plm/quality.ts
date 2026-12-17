import type { PLM_CERT_TYPES } from './certReports';
import type { PlmEcr } from './change.js';
import type { PlmPart } from './parts.js';

// ==================== P3-A: DVT Quality Issues / CAPA + 1-Click Turn into ECR ====================

export type PlmQualityStage = 'EVT' | 'DVT' | 'PVT' | '量产';
export type PlmQualitySeverity = 'S0致命' | 'S1严重' | 'S2一般';
export type PlmQualityStatus = 'open' | 'analyzing' | 'capa_pending' | 'verifying' | 'closed';

export interface PlmQualityIssue {
  id: number;
  issueNo: string;
  title: string;
  projectWorkItemId: string;
  material: string;
  stage: PlmQualityStage;
  severity: PlmQualitySeverity;
  status: PlmQualityStatus;
  rootCause: string;
  capaAction: string;
  linkedEcrNo: string | null;
  linkedEcnNo: string | null;
  resolvedRev: string | null;
  ownerName: string;
  reportedByUserId: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlmQualityIssuesListResponse {
  total: number;
  openCount: number;
  criticalOpenCount: number;
  items: PlmQualityIssue[];
}

export interface PlmQualityCreateInput {
  title: string;
  projectWorkItemId?: string;
  material: string;
  stage: PlmQualityStage;
  severity: PlmQualitySeverity;
  rootCause?: string;
  capaAction?: string;
  ownerName?: string;
}

export interface PlmQualityUpdateInput {
  issueNo: string;
  title?: string;
  stage?: PlmQualityStage;
  severity?: PlmQualitySeverity;
  status?: PlmQualityStatus;
  rootCause?: string;
  capaAction?: string;
  linkedEcrNo?: string | null;
  linkedEcnNo?: string | null;
  resolvedRev?: string | null;
  ownerName?: string;
}

export interface PlmQualityToEcrInput {
  issueNo: string;
  moldCostEst?: number;
  obsoleteStockEst?: number;
  cycleDaysEst?: number;
}

export interface PlmQualityToEcrResponse {
  ok: true;
  issue: PlmQualityIssue;
  ecr: PlmEcr;
}

// ==================== P3-B: Compliance Certs + 90-Day Expiry Alert ====================

export type PlmCertType = typeof PLM_CERT_TYPES[number];

export interface PlmCertAttachment {
  name: string;
  size?: number;
  mimeType?: string;
  url?: string;
}

export type PlmCertStatus = 'valid' | 'expiring_soon' | 'expired';

export interface PlmComplianceCert {
  id: number;
  certNo: string;
  certType: PlmCertType;
  material: string;
  productName: string;
  authority: string;
  issuedAt: string;
  expiresAt: string;
  safetyCritical: boolean;
  status: PlmCertStatus;
  daysRemaining: number | null;
  sourceSystem?: string;
  syncedAt?: string;
  reportName?: string;
  reportSubtype?: string;
  objectCategory?: string;
  supplierOrClient?: string;
  sourceChannel?: string;
  externalUrl?: string;
  attachments?: PlmCertAttachment[];
  fileId: string | null;
  note: string;
}

export interface PlmCertsListResponse {
  total: number;
  validCount: number;
  expiringSoonCount: number;
  expiredCount: number;
  items: PlmComplianceCert[];
}

export interface PlmCertCreateInput {
  certNo?: string;
  certType: PlmCertType;
  material: string;
  productName: string;
  authority: string;
  issuedAt: string;
  expiresAt: string;
  safetyCritical?: boolean;
  fileId?: string | null;
  note?: string;
}

export interface PlmCertUpdateInput {
  certNo: string;
  certType?: PlmCertType;
  productName?: string;
  authority?: string;
  issuedAt?: string;
  expiresAt?: string;
  safetyCritical?: boolean;
  fileId?: string | null;
  note?: string;
}

// ==================== P3-C: Requirements Traceability Matrix (RTM) & 2nd-Source AVL Qualification ====================

export type PlmRequirementRecordType = 'rtm' | 'avl_qual';
export type PlmRequirementTestResult = 'pending' | 'pass' | 'fail';

export interface PlmRequirementRecord {
  id: number;
  reqNo: string;
  recordType: PlmRequirementRecordType;
  productId: string;
  material: string;
  title: string;
  category: string;
  specTarget: string;
  designRef: string;
  testCaseRef: string;
  testResult: PlmRequirementTestResult;
  supplierName: string;
  mpn: string;
  status: string;
  ownerName: string;
  createdByUserId?: string | null;
  note: string;
  updatedAt: string;
}

export interface PlmRequirementsListResponse {
  total: number;
  passCount: number;
  failCount: number;
  pendingCount: number;
  passRate: number;
  items: PlmRequirementRecord[];
}

export interface PlmRequirementCreateInput {
  reqNo?: string;
  recordType: PlmRequirementRecordType;
  productId?: string;
  material?: string;
  title: string;
  category?: string;
  specTarget?: string;
  designRef?: string;
  testCaseRef?: string;
  testResult?: PlmRequirementTestResult;
  supplierName?: string;
  mpn?: string;
  status?: string;
  ownerName?: string;
  note?: string;
}

export interface PlmRequirementUpdateInput {
  reqNo: string;
  title?: string;
  category?: string;
  specTarget?: string;
  designRef?: string;
  testCaseRef?: string;
  testResult?: PlmRequirementTestResult;
  supplierName?: string;
  mpn?: string;
  status?: string;
  ownerName?: string;
  note?: string;
}

export interface PlmAvlQualApproveInput {
  reqNo: string;
  role?: '主' | '备' | '优选' | '内部';
  note?: string;
  ecnNo?: string;
  overrideReason?: string;
}

export interface PlmAvlQualApproveResponse {
  ok: true;
  record: PlmRequirementRecord;
  updatedPart: PlmPart | null;
}

// ==================== P3-D: TR / DCP Stage Readiness Check ====================

export type PlmTrReadinessStatus = 'pass' | 'warn' | 'fail';

export interface PlmTrReadinessCheckItem {
  key:
    | 'bomBaselineFrozen'
    | 'openEcnsCleared'
    | 'cadLocksCleared'
    | 'criticalDefectsCleared'
    | 'complianceCertsValid';
  label: string;
  status: PlmTrReadinessStatus;
  count: number;
  detail: string;
  jumpTab: string;
  jumpSubTab?: string;
}

export interface PlmTrReadinessResponse {
  projectId: string;
  material: string;
  overallStatus: PlmTrReadinessStatus;
  passedCount: number;
  totalCount: number;
  asOf: string;
  checks: PlmTrReadinessCheckItem[];
}
