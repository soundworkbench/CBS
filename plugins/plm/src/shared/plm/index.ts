// ==================== PLM Single-Source-of-Truth Barrel ====================

export * from './parts.js';
export * from './bom.js';
export * from './change.js';
export * from './vault.js';
export * from './quality.js';
export * from './sap.js';
export * from './sap-rectification.js';

import type { PlmBom, PlmBomSummaryCard } from './bom.js';
import type { PlmEcn } from './change.js';
import type { PlmPart, PlmStorageStatus } from './parts.js';
import type {
  PlmCadToolCoverage,
  PlmHubSummaryCounters,
  PlmSapSyncJob,
  PlmSystemBoundaryItem,
} from './sap.js';

export interface PlmStateSnapshot {
  version: string;
  updatedAt: string;
  parts: PlmPart[];
  boms: Record<string, PlmBom>;
  ecns: PlmEcn[];
  sapSyncJobs: PlmSapSyncJob[];
}

export interface PlmDefaultSapBom {
  bomKey: string;
  material: string;
  materialName: string;
  plant: string;
  productType?: string;
}

export interface PlmBomOverviewResponse {
  bomSummaries: PlmBomSummaryCard[];
  defaultSapBom: PlmDefaultSapBom | null;
  totalBomHeaders: number;
}

export interface PlmOverviewResponse {
  asOf: string;
  sourceStatus: PlmStorageStatus;
  counters: PlmHubSummaryCounters;
  bomSummaries: PlmBomSummaryCard[];
  boms?: PlmBomSummaryCard[];
  defaultSapBom?: PlmDefaultSapBom | null;
  cadCoverage: PlmCadToolCoverage[];
  systemBoundaries: PlmSystemBoundaryItem[];
  recentSapJobs: PlmSapSyncJob[];
}
