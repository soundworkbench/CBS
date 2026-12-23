/**
 * Thin compatibility facade re-exporting focused PLM P2+P3 domain modules under `./plm/`.
 * Preserves 100% API compatibility for `plugin.ts`, sibling services, and existing tests.
 */
export {
  PartRequestCreateSchema,
  PartRequestReviewSchema,
  BaselineFreezeSchema,
  EcrCreateSchema,
  EcrUpdateSchema,
  EcrTransitionSchema,
  EcnSignoffSchema,
  EcnVerifyCloseSchema,
  QualityCreateSchema,
  QualityUpdateSchema,
  QualityToEcrSchema,
  CertCreateSchema,
  CertUpdateSchema,
  RequirementCreateSchema,
  RequirementUpdateSchema,
  AvlQualApproveSchema,
  CadBomImportSchema,
  escapeCsvFormulaCell,
} from './plm/p2p3-common';
export {
  findSimilarParts,
  listPartRequests,
  createPartRequest,
  reviewPartRequest,
} from './plm/part-requests-service';
export {
  listBomBaselines,
  freezeBomBaseline,
  diffBomBaselines,
} from './plm/baseline-service';
export {
  listEcrs,
  createEcr,
  updateEcr,
  transitionEcr,
  signoffEcrReviewNode,
  previewEcrNotification,
  dispatchEcrNotification,
  importHistoricalEcrs,
  signoffEcnCcb,
  verifyCloseEcn,
} from './plm/ecr-service';
export {
  listQualityIssues,
  createQualityIssue,
  updateQualityIssue,
  convertQualityIssueToEcr,
} from './plm/quality-service';
export {
  computeCertExpiryState,
  listComplianceCerts,
  createComplianceCert,
  updateComplianceCert,
  listRequirements,
  createRequirement,
  updateRequirement,
  approveAvlQualification,
} from './plm/compliance-service';
export { getTrReadiness, getSyncHealth } from './plm/tr-readiness-service';
export { exportCadBridgeLibrary, importCadBom } from './plm/cad-bridge-service';
