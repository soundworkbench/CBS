import type { PlmBomRow } from './bom.js';
import type { PlmAvlSupplier, PlmCadTool, PlmPartLifecycle, PlmStorageStatus } from './parts.js';

// ==================== SAP ERP Sync & Validation ====================

export type PlmSapSyncTargetType = 'bom' | 'ecn' | 'part';

export type PlmSapSyncMode = 'dry_run' | 'queue';

export type PlmSapSyncStatus =
  | 'dry_run_ok'
  | 'dry_run_failed'
  | 'queued'
  | 'synced'
  | 'failed';

export type PlmSapValidationCode =
  | 'SAP_CODE_FORMAT'
  | 'AVL_COMPLETENESS'
  | 'LIFECYCLE_RELEASED'
  | 'CAD_LOCK_CLEAR'
  | 'ECN_APPROVED';

export interface PlmSapValidationCheck {
  code: PlmSapValidationCode;
  label: string;
  passed: boolean;
  severity: 'error' | 'warning';
  detail: string;
  affectedSaps?: string[];
}

export interface PlmSapSyncJob {
  id: string;
  targetType: PlmSapSyncTargetType;
  targetId: string;
  targetLabel: string;
  mode: PlmSapSyncMode;
  status: PlmSapSyncStatus;
  passed: boolean;
  checks: PlmSapValidationCheck[];
  requestedBy: string;
  requestedAt: string;
  completedAt: string | null;
  sapDocNo: string | null;
  message: string;
}

// ==================== 4-System Boundary & Hub Zero-PII Counters ====================

export type PlmSystemKey = 'feishu' | 'plm' | 'sap' | 'mes';

export interface PlmSystemBoundaryItem {
  key: PlmSystemKey;
  name: string;
  domainLabel: string;
  isCore?: boolean;
  responsibilities: string[];
  linkedCount: number;
  linkedMetricLabel: string;
  syncHealth: 'healthy' | 'pending' | 'attention';
}

export interface PlmCadToolCoverage {
  tool: PlmCadTool;
  partCount: number;
  fileCount: number;
  checkedOutCount: number;
}

/**
 * Strictly ZERO-PII counters safe for cross-portal /api/hub/summary aggregation.
 * Must NEVER contain any person names, emails, phones, open_ids, or union_ids.
 */
export interface PlmHubSummaryCounters {
  totalParts: number;
  sapLiveParts: number;
  totalBomHeaders: number;
  totalBomItems: number;
  releasedParts: number;
  cbbReuseRate: number;
  openEcns: number;
  pendingSapSync: number;
}

// ==================== SAP Sync Queue & Snapshot Push Contracts ====================

export interface PlmSapSyncQueueResponse {
  jobs: PlmSapSyncJob[];
  pendingCount: number;
  syncedCount: number;
  systemBoundaries: PlmSystemBoundaryItem[];
}

export interface PlmSapSyncRequest {
  targetType: PlmSapSyncTargetType;
  targetId: string;
  mode: PlmSapSyncMode;
}

export interface PlmSapSyncActionResponse {
  ok: boolean;
  validationPassed: boolean;
  job: PlmSapSyncJob;
}

export interface SapPlmMaterialSyncItem {
  sap: string;
  name?: string;
  rev?: string;
  sapSyncStatus?: string;
  lifecycle?: PlmPartLifecycle;
  spec?: string;
  avl?: PlmAvlSupplier[];
}

export interface SapPlmBomSyncItem {
  productId: string;
  baseRev?: string;
  sapStatus?: string;
  rows?: PlmBomRow[];
}

export interface SapPlmJobReceipt {
  jobId: string;
  status: 'synced' | 'failed';
  sapDocNo?: string;
  message?: string;
}

export interface SapPlmSnapshotPushPayload {
  fetchedAt: string;
  source?: string;
  materials?: SapPlmMaterialSyncItem[];
  boms?: SapPlmBomSyncItem[];
  jobReceipts?: SapPlmJobReceipt[];
}

export interface SapPlmSnapshotPushResponse {
  ok: true;
  fetchedAt: string;
  storage: PlmStorageStatus;
  updatedMaterials: number;
  updatedBoms: number;
  updatedJobs: number;
}

// ==================== Real-Scale SAP S/4HANA Cloud Batched Sync Contracts ====================

export interface SapPlmSyncPartItem {
  sapCode: string;
  name: string;
  productType?: string;
  productGroup?: string;
  baseUnit?: string;
  plants?: string[];
  sapChangedAt?: string | null;
  spec?: string;
  // Optional Wave 2 SAP 5-group extended attributes (read-only SAP backbone)
  productOldId?: string | null;
  materialShelf?: string | null;
  customAttr1?: string | null;
  lowLevelCode?: string | null;
  procurementType?: string | null;
  sapDeletionFlag?: boolean | string | null;
  serialProfile?: string | null;
  batchManaged?: boolean | string | null;
  purchaseText?: string | null;
}

export interface SapPlmSyncBomHeaderItem {
  bomKey: string;
  material: string;
  materialName?: string;
  productType?: string;
  plant: string;
  bomUsage: string;
  bomNo: string;
  bomVersionStatus?: string;
  baseUnit?: string;
  baseQty?: number;
  itemCount?: number;
}

export interface SapPlmSyncBomRowItem {
  bomKey: string;
  parentMaterial: string;
  childMaterial: string;
  itemNo?: string;
  refDes?: string | null;
  seq: number;
  qty: number;
  unit?: string;
  plant?: string;
  note?: string;
}

export type SapPlmSyncBatchInput =
  | {
      mode: 'parts_batch';
      syncRunId: string;
      items: SapPlmSyncPartItem[];
    }
  | {
      mode: 'bom_headers_batch';
      syncRunId: string;
      items: SapPlmSyncBomHeaderItem[];
    }
  | {
      mode: 'bom_items_batch';
      syncRunId: string;
      replaceBomKeys?: string[];
      items: SapPlmSyncBomRowItem[];
    }
  | {
      mode: 'finalize';
      syncRunId: string;
      pruneStaleSap?: boolean;
      counts?: {
        parts?: number;
        bomHeaders?: number;
        bomItems?: number;
      };
    };

export interface SapPlmSyncStats {
  totalParts: number;
  sapLiveParts: number;
  totalBomHeaders: number;
  totalBomItems: number;
}

export interface SapPlmSyncBatchResponse {
  ok: true;
  mode: SapPlmSyncBatchInput['mode'];
  syncRunId: string;
  upserted?: number;
  deleted?: number;
  updatedHasBom?: number;
  pruned?: number;
  stats?: SapPlmSyncStats;
  syncedAt: string;
}

// ==================== P2-G: Sync Freshness & Health ====================

export interface PlmSyncSourceHealth {
  key: 'meegle' | 'sap_parts' | 'sap_boms' | 'planning' | 'vault';
  label: string;
  status: 'fresh' | 'stale' | 'seed_only' | 'attention';
  recordCount: number;
  lastSyncedAt: string | null;
  ageMinutes: number | null;
  detail: string;
}

export interface PlmSyncHealthResponse {
  asOf: string;
  collectionCount: number;
  sources: PlmSyncSourceHealth[];
}
