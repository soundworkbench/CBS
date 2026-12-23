import type { QmsScorecardRules } from './runtimeSettings';

export const QMS_SUPPLIER_GRADES = ['A', 'B', 'C', 'D', 'insufficient_sample'] as const;
export const QMS_FREEZE_TARGETS = ['watch', 'restricted', 'frozen'] as const;
export const QMS_SUPPLIER_RISKS = ['normal', ...QMS_FREEZE_TARGETS] as const;
export const QMS_FREEZE_STATUSES = ['pending', 'approved', 'rejected', 'released'] as const;
export const QMS_PLM_SYNC_STATUSES = ['pending', 'synced', 'deferred'] as const;

export interface QmsSupplierScorecard {
  id: number;
  scorecardCode: string;
  periodKey: string;
  supplierCode: string;
  supplierName: string;
  lotCount: number;
  passedLotCount: number;
  lotPassRatePct: number | null;
  sampleQty: number;
  defectQty: number;
  dppm: number | null;
  scarTotal: number;
  scarOnTimeCount: number;
  scarOnTimeRatePct: number | null;
  compositeScore: number | null;
  grade: typeof QMS_SUPPLIER_GRADES[number];
  trustLevel: 'certified_rule' | 'empirical_estimate';
  plmRiskLevel: typeof QMS_SUPPLIER_RISKS[number];
  snapshotJson: {
    start: string; end: string; overdueOpen: number; supplierCodeConflict: boolean;
    // Absent on cards computed before the rules became configurable.
    configVersion?: number; rules?: QmsScorecardRules;
  };
  computedBy: string;
  computedAt: string;
  rowVersion: number;
}

export interface QmsSupplierFreeze {
  id: number;
  freezeCode: string;
  scorecardId: number | null;
  supplierCode: string;
  supplierName: string;
  partSapCode: string | null;
  targetRiskLevel: typeof QMS_FREEZE_TARGETS[number];
  freezePreferred: boolean;
  reason: string;
  status: typeof QMS_FREEZE_STATUSES[number];
  requestedBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  plmSyncStatus: typeof QMS_PLM_SYNC_STATUSES[number];
  plmRiskId: number | null;
  proofId: number | null;
  proofCode: string | null;
  rowVersion: number;
}
