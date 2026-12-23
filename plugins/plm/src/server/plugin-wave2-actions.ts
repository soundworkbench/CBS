import type { Database } from '@nocobase/database';
import { createDraftEbomActions } from './draft-ebom/actions';
import { createPartMasterActions, PART_MASTER_ACTION_NAMES } from './part-master/actions';
import type { ResourcerActionHandler } from './plugin-action-helpers';
import { createWave2OpsActions, WAVE2_OPS_ACTION_NAMES } from './wave2-ops/actions';

export const DRAFT_EBOM_ACTION_NAMES = [
  'draftBomsList',
  'draftBomsGet',
  'draftBomsCreate',
  'draftBomsUpdate',
  'draftBomsDelete',
  'draftBomsFreeze',
  'draftBomRowsCreate',
  'draftBomRowsUpdate',
  'draftBomRowsDelete',
  'draftBomRowsReorder',
  'draftBomsImportCsv',
  'cbbTagMaterial',
  'cbbBatchTagMaterials',
  'cbbExportCatalog',
] as const;

export const WAVE2_LOGGED_IN_ACTION_NAMES = [
  ...PART_MASTER_ACTION_NAMES,
  ...DRAFT_EBOM_ACTION_NAMES,
  ...WAVE2_OPS_ACTION_NAMES,
] as const;

/**
 * `insightsReconcileRun` additionally supports `trigger: 'scheduled'` guarded by
 * `isAuthorizedForSync` (RD_SYNC_TOKEN or rd_meegle_sync/root) while remaining strictly
 * fail-closed (401/403) for anonymous/guest/unauthorized callers.
 */
export const WAVE2_SCHEDULED_SYNC_ACTION_NAMES = ['insightsReconcileRun'] as const;

export function registerPartMasterActions(db: Database): Record<string, ResourcerActionHandler> {
  return createPartMasterActions(db);
}

export function registerDraftEbomActions(db: Database): Record<string, ResourcerActionHandler> {
  return createDraftEbomActions(db);
}

export function registerWave2OpsActions(db: Database): Record<string, ResourcerActionHandler> {
  return createWave2OpsActions(db);
}

export function createWave2Actions(db: Database): Record<string, ResourcerActionHandler> {
  return {
    ...registerPartMasterActions(db),
    ...registerDraftEbomActions(db),
    ...registerWave2OpsActions(db),
  };
}
