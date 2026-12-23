import type { PlmEcnChangeOp, PlmEcnStatus } from './change.js';
import type { PlmDataSource, PlmPart, PlmPartLifecycle, PlmReuseLevel } from './parts.js';

// ==================== Multi-level EBOM & Redline Diff ====================

export type PlmBomDiffKind = 'same' | 'add' | 'mod' | 'del';

export interface PlmBomRow {
  lvl: number;
  sap: string;
  qty: number;
  unit: string;
  diff: PlmBomDiffKind;
  diffTxt?: string;
  note?: string;
  itemNo?: string;
  bomKey?: string;
  plant?: string;
  parentMaterial?: string;
  refDes?: string;
  dataSource?: PlmDataSource;
}

export interface PlmBomInlineSubstitute {
  id?: number;
  scope: 'local_row' | 'global_part';
  rankLabel: string;
  priority: number;
  substituteSap: string;
  substituteName?: string;
  mpn?: string;
  mfrBrand?: string;
  preferredGrade?: string;
  status: string;
  note?: string;
}

export interface PlmBomEnrichedRow extends PlmBomRow {
  part: PlmPart | null;
  hasChildren: boolean;
  parentSap: string | null;
  substitutes?: PlmBomInlineSubstitute[];
}

export interface PlmBom {
  id: string;
  productName: string;
  baseRev: string;
  draftRev: string;
  feishuProjId: string;
  sapStatus: string;
  bomKey?: string;
  material?: string;
  productType?: string;
  plant?: string;
  bomUsage?: string;
  bomNo?: string;
  bomVersionStatus?: string;
  baseUnit?: string;
  baseQty?: number;
  itemCount?: number;
  dataSource?: PlmDataSource;
  rows: PlmBomRow[];
  updatedAt: string;
}

export interface PlmBomDiffCounts {
  total: number;
  same: number;
  added: number;
  modified: number;
  removed: number;
}

export interface PlmBomDiffSummary {
  productId: string;
  productName: string;
  baseRev: string;
  draftRev: string;
  feishuProjId: string;
  sapStatus: string;
  counts: PlmBomDiffCounts;
  rows: PlmBomEnrichedRow[];
}

export interface PlmBomSummaryCard {
  id: string;
  bomKey?: string;
  material?: string;
  plant?: string;
  productType?: string;
  dataSource?: PlmDataSource;
  productName: string;
  baseRev: string;
  draftRev: string;
  feishuProjId: string;
  sapStatus: string;
  rowCount: number;
  changedCount: number;
  openEcnCount: number;
}

export interface PlmBomOptionItem {
  id: string;
  bomKey?: string;
  material: string;
  name: string;
  productType?: string;
  plant?: string;
  bomUsage?: string;
  bomNo?: string;
  bomVersionStatus?: string;
  baseRev: string;
  draftRev: string;
  sapStatus: string;
  itemCount: number;
  dataSource: PlmDataSource;
  feishuProjId?: string;
}

export interface PlmBomSearchFilter {
  q?: string;
  plant?: string;
  productType?: string;
  dataSource?: PlmDataSource | 'all';
  page?: number;
  pageSize?: number;
}

export interface PlmBomSearchResponse {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  items: PlmBomOptionItem[];
}

export interface PlmBomResponse {
  bom: PlmBom;
  rows: PlmBomEnrichedRow[];
  diffSummary: PlmBomDiffSummary;
  productTypeLabels?: Record<string, string>;
  truncated?: boolean;
  maxDepthReached?: number;
}

// ==================== Where-Used Reverse Lookup ====================

export interface PlmWhereUsedBomRef {
  productId: string;
  productName: string;
  feishuProjId: string;
  lvl: number;
  qty: number;
  unit: string;
  parentSap: string | null;
  parentName: string | null;
  diff: PlmBomDiffKind;
}

export interface PlmWhereUsedEcnRef {
  id: string;
  title: string;
  status: PlmEcnStatus;
  op: PlmEcnChangeOp;
  desc: string;
  date: string;
}

export interface PlmWhereUsedSapParent {
  level: number;
  parentMaterial: string;
  parentName: string;
  productType?: string;
  plant?: string;
  bomKey: string;
  qty: number;
  unit: string;
  isTopLevel: boolean;
}

export interface PlmWhereUsedTopLevelProduct {
  material: string;
  name: string;
  productType?: string;
  plant?: string;
}

export interface PlmWhereUsedResult {
  sap: string;
  partName: string;
  rev: string;
  reuse: PlmReuseLevel;
  usedInProducts: string[];
  bomRefs: PlmWhereUsedBomRef[];
  ecnRefs: PlmWhereUsedEcnRef[];
  totalImpactedProducts: number;
  sapParents: PlmWhereUsedSapParent[];
  topLevelProducts: PlmWhereUsedTopLevelProduct[];
}

export interface PlmPartDetailResponse {
  part: PlmPart;
  whereUsed: PlmWhereUsedResult;
}

// ==================== P2-D: BOM Baseline Freeze & Two-Version Redline Diff ====================

export type PlmBaselineStageTag = 'EVT' | 'DVT' | 'PVT' | 'MP';

export interface PlmBomBaselineSnapshotRow {
  lvl: number;
  sap: string;
  name: string;
  rev: string;
  qty: number;
  unit: string;
  parentSap: string | null;
  itemNo?: string;
  note?: string;
}

export interface PlmBomBaseline {
  projectId?: string;
  id: number;
  baselineNo: string;
  productId: string;
  material: string;
  name: string;
  stageTag: PlmBaselineStageTag;
  plant: string;
  bomKey: string;
  snapshot: PlmBomBaselineSnapshotRow[];
  rowCount: number;
  frozenBy: string;
  frozenByUserId: string | null;
  frozenAt: string;
  note: string;
}

export interface PlmBaselinesListResponse {
  total: number;
  items: PlmBomBaseline[];
}

export interface PlmBaselineFreezeInput {
  productId: string;
  bomKey?: string;
  plant?: string;
  stageTag: PlmBaselineStageTag;
  name: string;
  note?: string;
}

export type PlmBaselineDiffStatus = 'added' | 'removed' | 'qty_changed' | 'rev_changed' | 'same';

export interface PlmBaselineDiffRow {
  itemNo?: string;
  parentPath?: string[];
  sap: string;
  name: string;
  parentSap: string | null;
  lvl: number;
  unit: string;
  status: PlmBaselineDiffStatus;
  fromQty: number | null;
  toQty: number | null;
  fromRev: string | null;
  toRev: string | null;
  detail: string;
}

export interface PlmBaselineDiffResponse {
  fromBaseline: {
    baselineNo: string;
    name: string;
    stageTag: string;
    material: string;
    frozenAt: string;
    rowCount: number;
  };
  toBaseline: {
    baselineNo: string; // baselineNo or 'current'
    name: string;
    stageTag: string;
    material: string;
    frozenAt: string;
    rowCount: number;
  };
  counts: {
    total: number;
    added: number;
    removed: number;
    qtyChanged: number;
    revChanged: number;
    same: number;
  };
  rows: PlmBaselineDiffRow[];
}

// ==================== P3-E: CAD Integration Bridge & CAD BOM Import ====================

export type PlmCadBridgeExportFormat = 'orcad_cis' | 'altium_dblib' | 'solidworks_props';

export interface PlmCadBridgeExportResponse {
  format: PlmCadBridgeExportFormat;
  fileName: string;
  mimeType: string;
  rowCount: number;
  generatedAt: string;
  content: string;
}

export interface PlmCadBomImportRowInput {
  sapCode: string;
  name?: string;
  qty: number;
  unit?: string;
  designator?: string;
  note?: string;
}

export interface PlmCadBomImportInput {
  tool: string;
  parentMaterial: string;
  rows?: PlmCadBomImportRowInput[];
  csvText?: string;
}

export interface PlmCadBomImportAnalyzedRow {
  lineNo: number;
  sapCode: string;
  inputName: string;
  sapName: string | null;
  sapLifecycle: PlmPartLifecycle | null;
  qty: number;
  unit: string;
  designator?: string;
  matchedInSap: boolean;
  bomDiff: 'matched' | 'added' | 'qty_changed' | 'unmatched_sap';
  currentBomQty: number | null;
  detail: string;
}

export interface PlmCadBomImportResponse {
  tool: string;
  parentMaterial: string;
  totalRows: number;
  matchedCount: number;
  unmatchedCount: number;
  addedCount: number;
  qtyChangedCount: number;
  removedFromCurrentBom: Array<{
    sapCode: string;
    name: string;
    currentBomQty: number;
    unit: string;
  }>;
  rows: PlmCadBomImportAnalyzedRow[];
}
