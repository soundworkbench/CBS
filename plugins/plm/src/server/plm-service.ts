/**
 * Thin compatibility facade re-exporting focused PLM domain modules under `./plm/`.
 * Preserves 100% API compatibility for `plugin.ts`, sibling services, and existing tests.
 */
export {
  SAP_MATERIAL_CODE_PATTERN,
  CCB_DEPARTMENTS,
  createDefaultCcbSignoffs,
  normalizeCcbSignoffs,
  enforceSeparationOfDuties,
  assertActiveEcnForMaterial,
  formatProductTypeFacets,
  PlmServiceError,
  CreatePartInputSchema,
  UpdatePartPatchSchema,
  CreateEcnInputSchema,
  EcnTransitionInputSchema,
  CadLockInputSchema,
  SapSyncRequestSchema,
  toPlain,
  toIso,
  parseJsonArray,
  mapCadRow,
  mapPartRow,
  mapEcnRow,
  bumpPlmRevision,
  loadPartsBySapCodes,
} from './plm/common';
export { getPlmBomOverview, getPlmHubSummaryCounters, getPlmOverview } from './plm/overview-service';
export { listParts, getPartDetail, createPart, updatePart } from './plm/parts-service';
export { searchBoms, getBom, computeBomDiff, type GetBomOptions } from './plm/bom-service';
export { getWhereUsed, type GetWhereUsedOptions } from './plm/bom-where-used-service';
export { listEcns, createEcn, transitionEcn } from './plm/ecn-service';
export { toggleCadLock } from './plm/cad-lock-service';
export { getSapSyncQueue, runSapDryRunAndQueue } from './plm/sap-queue-service';
