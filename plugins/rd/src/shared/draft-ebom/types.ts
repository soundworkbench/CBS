// ==================== NPI Draft EBOM Types ====================

export const DRAFT_BOM_STATUSES = ['draft', 'frozen', 'promoted_to_sap'] as const;
export type DraftBomStatus = (typeof DRAFT_BOM_STATUSES)[number];

export const DRAFT_BOM_STATUS_LABELS: Record<DraftBomStatus, string> = {
  draft: '草稿编辑中',
  frozen: '已冻结基线',
  promoted_to_sap: '已转 SAP 正式',
};

export const DRAFT_BOM_ROW_CATEGORIES = ['结构', 'PCBA', '器件', '辅料'] as const;
export type DraftBomRowCategory = (typeof DRAFT_BOM_ROW_CATEGORIES)[number];

export interface DraftBomFrozenSnapshotRow {
  rowId: number;
  parentRowId: number | null;
  sortOrder: number;
  itemNo: string;
  sapCode: string | null;
  tempPartCode: string | null;
  partName: string;
  spec: string;
  qty: number;
  unit: string;
  refDes: string;
  category: DraftBomRowCategory;
  notes: string;
}

export interface DraftBomFrozenSnapshot {
  snapshotAt: string;
  frozenByName: string;
  frozenByUserId: string | null;
  version: string;
  note: string;
  totalRows: number;
  newPartCount: number;
  rows: DraftBomFrozenSnapshotRow[];
}

export interface DraftBomRecord {
  id: number;
  draftCode: string;
  projectId: string | null;
  planningModelCode: string | null;
  productName: string;
  version: string;
  status: DraftBomStatus;
  lockVersion: number;
  createdByUserId: string | null;
  createdByName: string;
  ownerName: string;
  frozenAt: string | null;
  frozenByName: string | null;
  frozenNote: string | null;
  frozenSnapshot: DraftBomFrozenSnapshot | null;
  notes: string;
  rowCount: number;
  newPartCount: number;
  refDesWarningCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DraftBomRowRecord {
  id: number;
  draftBomId: number;
  parentRowId: number | null;
  sortOrder: number;
  itemNo: string;
  sapCode: string | null;
  tempPartCode: string | null;
  partName: string;
  spec: string;
  qty: number;
  unit: string;
  refDes: string;
  refDesCount: number;
  refDesWarning: string | null;
  category: DraftBomRowCategory;
  notes: string;
  lockVersion: number;
  isNewPart: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DraftBomTreeNode extends DraftBomRowRecord {
  depth: number;
  children: DraftBomTreeNode[];
}

export interface DraftBomListFilter {
  q?: string;
  status?: DraftBomStatus | 'ALL';
  projectId?: string;
  planningModelCode?: string;
}

export interface DraftBomListResponse {
  items: DraftBomRecord[];
  total: number;
  summary: {
    total: number;
    draft: number;
    frozen: number;
    promotedToSap: number;
  };
}

export interface DraftBomDetailResponse {
  bom: DraftBomRecord;
  rows: DraftBomRowRecord[];
  tree: DraftBomTreeNode[];
  summary: {
    totalRows: number;
    newPartCount: number;
    sapMatchedCount: number;
    refDesWarningCount: number;
    byProductCount: number;
  };
}

export interface DraftBomCreateInput {
  draftCode?: string;
  projectId?: string | null;
  planningModelCode?: string | null;
  productName: string;
  version?: string;
  ownerName?: string;
  notes?: string;
  dataSource?: string;
}

export interface DraftBomUpdateInput {
  projectId?: string | null;
  planningModelCode?: string | null;
  productName?: string;
  version?: string;
  ownerName?: string;
  notes?: string;
  expectedLockVersion?: number;
  dataSource?: string;
}

export interface DraftBomFreezeInput {
  note?: string;
  version?: string;
  expectedLockVersion?: number;
}

export interface DraftBomRowCreateInput {
  parentRowId?: number | null;
  itemNo?: string;
  sapCode?: string | null;
  tempPartCode?: string | null;
  partName: string;
  spec?: string;
  qty: number;
  unit?: string;
  refDes?: string;
  category?: DraftBomRowCategory;
  notes?: string;
  sortOrder?: number;
  expectedLockVersion?: number;
  dataSource?: string;
}

export interface DraftBomRowUpdateInput {
  parentRowId?: number | null;
  itemNo?: string;
  sapCode?: string | null;
  tempPartCode?: string | null;
  partName?: string;
  spec?: string;
  qty?: number;
  unit?: string;
  refDes?: string;
  category?: DraftBomRowCategory;
  notes?: string;
  sortOrder?: number;
  expectedLockVersion?: number;
  expectedRowLockVersion?: number;
  dataSource?: string;
}

export interface DraftBomRowReorderItem {
  rowId: number;
  parentRowId?: number | null;
  sortOrder: number;
  itemNo?: string;
}

export interface DraftBomRowReorderInput {
  items: DraftBomRowReorderItem[];
  expectedLockVersion?: number;
}

// ==================== CSV Import Types ====================

export type DraftBomCsvMatchStatus = 'matched_sap' | 'new_unregistered';
export type DraftBomCsvDiffAction = 'add' | 'update' | 'unchanged';

export interface DraftBomCsvImportInput {
  draftBomId: number;
  csvText: string;
  dryRun?: boolean;
  replaceExisting?: boolean;
  defaultParentRowId?: number | null;
  expectedLockVersion?: number;
  targetDataSource?: string;
}

export interface DraftBomCsvPreviewRow {
  lineNo: number;
  itemNo: string;
  parentItemNo: string | null;
  sapCode: string | null;
  tempPartCode: string | null;
  partName: string;
  spec: string;
  qty: number;
  unit: string;
  refDes: string;
  refDesCount: number;
  refDesWarning: string | null;
  category: DraftBomRowCategory;
  notes: string;
  matchStatus: DraftBomCsvMatchStatus;
  matchedPartName: string | null;
  matchedReuseGrade: string | null;
  diffAction: DraftBomCsvDiffAction;
  existingRowId: number | null;
  formulaSanitized: boolean;
}

export interface DraftBomCsvImportResult {
  draftBomId: number;
  dryRun: boolean;
  applied: boolean;
  totalParsed: number;
  matchedSapCount: number;
  newPartCount: number;
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
  refDesWarningCount: number;
  formulaSanitizedCount: number;
  rows: DraftBomCsvPreviewRow[];
  savedRows?: DraftBomRowRecord[];
}

// ==================== CBB Shelf Tagging & Planning Export Types ====================

/**
 * Canonical reuse_grade enum strictly aligned with `rd_plm_parts` & `PlmReuseLevel`.
 */
export const CBB_REUSE_GRADES = ['CBB 复用', '优选标准件', '专用件'] as const;
export type CbbReuseGrade = (typeof CBB_REUSE_GRADES)[number];

/**
 * Accepts canonical values plus legacy shorthand `'优选'` (normalized to `'优选标准件'`).
 */
export type CbbReuseGradeInput = CbbReuseGrade | '优选';

export function normalizeCbbReuseGrade(raw: string): CbbReuseGrade | null {
  const trimmed = raw.trim();
  if (trimmed === 'CBB 复用') return 'CBB 复用';
  if (trimmed === '优选标准件' || trimmed === '优选') return '优选标准件';
  if (trimmed === '专用件') return '专用件';
  return null;
}

export interface CbbTagMaterialInput {
  sapCode: string;
  reuseGrade: CbbReuseGradeInput;
  ownerName?: string;
  cbbNote?: string;
  linkedPlatforms?: string[];
  planningCbbId?: string;
}

export interface CbbBatchTagMaterialsInput {
  items?: CbbTagMaterialInput[];
  sapCodes?: string[];
  reuseGrade?: CbbReuseGradeInput;
  ownerName?: string;
  cbbNote?: string;
  linkedPlatforms?: string[];
}

export interface CbbTagRecordResult {
  sapCode: string;
  partName: string;
  previousReuseGrade: string | null;
  reuseGrade: CbbReuseGrade;
  ownerName: string | null;
  cbbNote: string | null;
  linkedPlatforms: string[];
  updatedAt: string;
  auditLogId: number;
}

export interface CbbBatchTagResult {
  total: number;
  updatedCount: number;
  failedCount: number;
  updated: CbbTagRecordResult[];
  failed: Array<{
    sapCode: string;
    code: string;
    message: string;
  }>;
}

export interface CbbPlanningCatalogItem {
  id: string;
  sapCode: string;
  name: string;
  productType: string;
  productGroup: string;
  reuseGrade: string;
  ownerName: string;
  status: string;
  linkedPlatforms: string[];
  note: string;
  updatedAt: string;
}

export interface CbbPlanningExportPayload {
  schema: 'soundworkbench.planning.cbb_catalog.v1';
  exportedAt: string;
  exportedBy: string;
  totalCount: number;
  summary: {
    cbbReuseCount: number;
    preferredCount: number;
    dedicatedCount: number;
  };
  cbbs: CbbPlanningCatalogItem[];
}

export interface CbbExportCatalogFilter {
  reuseGrades?: string[];
  sapCodes?: string[];
  includeDedicated?: boolean;
}
