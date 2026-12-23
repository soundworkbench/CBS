// ==================== PLM Parts, CAD Lock & Material Deduplication Types ====================

export type PlmPartLifecycle = 'WIP' | '变更中' | '已发布' | '已停用';

export type PlmCadTool = 'SolidWorks' | 'UG' | 'Cadence' | 'Altium' | '采购标准件';

export type PlmReuseLevel = 'CBB 复用' | '优选标准件' | '专用件';

export type PlmPartShape = 'enclosure' | 'pcb' | 'cylinder' | 'mic_array' | 'oring';

export type PlmCadLockState = 'controlled' | 'checked_out';

export type PlmCadFileCategory = 'native' | 'deliverable' | 'library' | 'spec';

export type PlmDataSource = 'seed' | 'sap_live';

export type PlmStorageStatus = 'postgres' | 'file' | 'memory' | 'dev-seed';

export interface PlmAvlSupplier {
  vendor: string;
  role: '主' | '备' | '优选' | '内部';
  mpn?: string;
  status: 'approved' | 'pending_ecn' | 'restricted';
  note?: string;
}

export interface PlmActorContext {
  name: string;
  unionId?: string;
}

export interface PlmCadFile {
  fileName: string;
  fileType: string;
  category: PlmCadFileCategory;
  rev: string;
  tool: PlmCadTool;
  lockState: PlmCadLockState;
  checkedOutBy: string | null;
  lockedByUnionId?: string | null;
  checkedOutAt: string | null;
  updatedAt: string;
  note?: string;
}

export interface PlmRevisionEntry {
  rev: string;
  date: string;
  summary: string;
  actor?: string;
  ecnId?: string;
}

export interface PlmPart {
  sap: string;
  name: string;
  rev: string;
  tool: PlmCadTool;
  category: string;
  reuse: PlmReuseLevel;
  lifecycle: PlmPartLifecycle;
  lockLabel: string;
  sapSyncStatus: string;
  shape: PlmPartShape;
  owner: string;
  spec: string;
  readonly mpn?: string;
  readonly mfrBrand?: string;
  readonly packageSpec?: string;
  readonly preferredGrade?: string;
  specNormalized?: string;
  hasImage?: boolean;
  imageRevision?: string;
  cleansingStatus?: 'pending' | 'pending_review' | 'external_draft' | 'conflict' | 'approved';
  specDraft?: {
    id: number;
    expected_lock_version: number;
    confidence: number;
    specNormalized?: string;
    source?: string;
    conflictsCount?: number;
  };
  unit: string;
  productType?: string;
  productGroup?: string;
  baseUnit?: string;
  plants?: string[];
  sapChangedAt?: string | null;
  dataSource?: PlmDataSource;
  hasBom?: boolean;
  modelFiles?: import('./vault').PlmVaultFile[];
  files: PlmCadFile[];
  avl: PlmAvlSupplier[];
  usedIn: string[];
  history: PlmRevisionEntry[];
  updatedAt: string;
}

// ==================== Parts Query, Facets & Mutations ====================

export const NON_CLEANSABLE_PRODUCT_TYPES = [
  '9001',
  '9002',
  '9003',
  '9004',
  '9006',
  '9011',
  '9012',
  'FERT',
  'SERV',
] as const;

export interface PlmPartsFilter {
  cleansingStatus?: string;
  excludeProductTypes?: string;
  q?: string;
  productType?: string;
  productGroup?: string;
  dataSource?: PlmDataSource | 'all';
  tool?: string;
  lifecycle?: PlmPartLifecycle;
  reuse?: PlmReuseLevel | 'STD';
  lockedOnly?: boolean;
  hasBom?: boolean;
  category?: string;
  page?: number;
  pageSize?: number;
}

export const DEFAULT_PRODUCT_TYPE_LABELS: Record<string, string> = {
  'FERT': '整机成品',
  'HALB': '自制半成品',
  'HAWA': '外购组件',
  'ROH': '原料器件',
  // Customer-defined SAP types can be named by the private material dictionary.
  '9001': '自定义物料',
  '9002': '产品物料',
  OTHER: '其他',
};

export interface PlmProductTypeFacet {
  code: string;
  label?: string;
  count: number;
}

export interface PlmCleansingSummary {
  cleansableTotal: number;
  excludedTotal: number;
  approved: number;
  externalDraft: number;
  pendingReview: number;
  conflict: number;
  pending: number;
}

export interface PlmPartsFacets {
  productTypes: PlmProductTypeFacet[];
  sapLiveParts: number;
  seedParts: number;
  totalBomHeaders: number;
  cleansingSummary?: PlmCleansingSummary;
}

export interface PlmPartsListResponse {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  items: PlmPart[];
  facets: PlmPartsFacets;
  sourceStatus: PlmStorageStatus;
}

export interface PlmCreatePartInput {
  sap: string;
  name: string;
  rev?: string;
  tool: PlmCadTool;
  category: string;
  reuse: PlmReuseLevel;
  lifecycle?: PlmPartLifecycle;
  shape?: PlmPartShape;
  spec: string;
  unit?: string;
  avl?: PlmAvlSupplier[];
  usedIn?: string[];
  files?: Array<{
    fileName: string;
    fileType: string;
    category?: PlmCadFileCategory;
    rev?: string;
  }>;
}

export interface PlmUpdatePartPatch {
  name?: string;
  rev?: string;
  tool?: PlmCadTool;
  category?: string;
  reuse?: PlmReuseLevel;
  lifecycle?: PlmPartLifecycle;
  sapSyncStatus?: string;
  shape?: PlmPartShape;
  spec?: string;
  unit?: string;
  avl?: PlmAvlSupplier[];
  usedIn?: string[];
  revisionNote?: string;
  ecnNo?: string;
}

export interface PlmCadLockInput {
  sap: string;
  fileName: string;
  action: 'checkout' | 'checkin';
  nextRev?: string;
  note?: string;
}

export interface PlmCadLockResponse {
  ok: true;
  part: PlmPart;
  file: PlmCadFile;
}

// ==================== P2-C: Smart Material Deduplication & Pre-Code Requests ====================

export type PlmPartRequestProductType = 'FERT' | 'HALB' | 'HAWA' | 'ROH';
export type PlmPartRequestStatus = 'draft' | 'review' | 'approved' | 'rejected';

export interface PlmSimilarPartHit {
  sap: string;
  name: string;
  spec: string;
  productType?: string;
  productGroup?: string;
  unit: string;
  lifecycle: PlmPartLifecycle;
  reuse: PlmReuseLevel;
  score: number; // 0..1 similarity score
}

export interface PlmPartSimilarResponse {
  query: string;
  productType?: string;
  hits: PlmSimilarPartHit[];
  total: number;
}

export interface PlmPartRequest {
  id: number;
  requestNo: string;
  proposedName: string;
  spec: string;
  productType: PlmPartRequestProductType;
  productGroup: string;
  baseUnit: string;
  reuseGrade: PlmReuseLevel;
  similarHits: PlmSimilarPartHit[];
  generatedSapCode: string;
  status: PlmPartRequestStatus;
  applicant: string;
  applicantUserId: string | null;
  reviewer: string | null;
  reviewerUserId: string | null;
  reviewComment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlmPartRequestsListResponse {
  total: number;
  items: PlmPartRequest[];
}

export interface PlmPartRequestCreateInput {
  proposedName: string;
  spec: string;
  productType: PlmPartRequestProductType;
  productGroup?: string;
  baseUnit?: string;
  reuseGrade?: PlmReuseLevel;
}

export interface PlmPartRequestReviewInput {
  requestNo: string;
  decision: 'approve' | 'reject';
  comment?: string;
  overrideReason?: string;
}

export interface PlmPartRequestReviewResponse {
  ok: true;
  request: PlmPartRequest;
  createdPart?: PlmPart;
}
