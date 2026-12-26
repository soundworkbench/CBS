import { hasPlmOverrides } from './rbac-policy';
import { bomCatalogParams, requireBomCatalogRead } from './plm-access';
import { invalidatePartFacets } from './plm/parts-facet-cache';
import { invalidateMembership, membershipCacheKey, projectScope } from './project-scope';
import { shanghaiDay } from './project-release';
import type { Database } from '@nocobase/database';
import type { ActionContext, ActionHandler } from '@nocobase/server';
import { hasFinancialViewRole } from '../shared/access-control/types';
import { queryCanonicalDbRoles } from './access-control/auth-resolver';
import {
  extractRoleNames,
  getActorFromContext,
  getQueryString,
  getRequestBody,
  hydrateNocoBaseAuthIfNeeded,
} from './auth-helpers';
import { parseOptionalBoolean } from './plugin-action-helpers';

export const DEFAULT_READ_CACHE_TTL_MS = 45_000;
export const DEFAULT_READ_CACHE_MAX_ENTRIES = 500;

export const RD_CACHE_NAMESPACES = [
  'overview',
  'products',
  'growth',
  'projects',
  'ipd',
  'tests',
  'plm',
  'insights',
  'inbox',
  'access',
] as const;

export type RdCacheNamespace = (typeof RD_CACHE_NAMESPACES)[number];

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const IGNORED_PARAM_KEYS = new Set([
  'values',
  'refresh',
  'forceRefresh',
  'resourceName',
  'actionName',
  'resourceOf',
  '_t',
  '_ts',
]);

export interface CachedReadActionSpec {
  readonly namespaces: readonly RdCacheNamespace[];
  readonly userScoped?: boolean | ((ctx: ActionContext) => boolean);
  readonly includeBodyKeys?: readonly string[];
  readonly methodFilter?: 'GET_ONLY';
}

const isMineTaskQuery = (ctx: ActionContext): boolean =>
  parseOptionalBoolean(getQueryString(ctx, 'mine')) === true;

/**
 * Exhaustive allowlist of cacheable JSON read actions and their dependency namespaces.
 * Every cached entry is strictly keyed by DB-verified actor roles + `canViewFinancials`
 * + `userId` + action name + canonicalized params.
 */
const optimizationRead = {
  namespaces: ['plm'], userScoped: true,
  includeBodyKeys: ['includeFinancials','financialOnly','includeFinancial','section'],
} as const;

export const CACHED_READ_ACTION_SPECS: Readonly<Record<string, CachedReadActionSpec>> = {
  // ---- Overview & Cockpit ----
  bizOverviewSummary: { namespaces: ['overview', 'products', 'projects', 'ipd', 'growth'] },
  dataGapRegistryList: { namespaces: ['overview', 'products', 'projects', 'ipd', 'growth', 'plm'] },

  // ---- Products Hub ----
  productCatalogList: { namespaces: ['products', 'projects'] },
  productTreeList: { namespaces: ['products', 'projects'] },
  productDetailGet: { namespaces: ['products', 'projects'], includeBodyKeys: ['id', 'product_code', 'productCode'] },
  productVersionsList: { namespaces: ['products'] },
  productImageList: { namespaces: ['products'] },
  techTreeGet: { namespaces: ['products', 'plm'] },

  // ---- Growth, Commercial Loop & GTM ----
  growthSummary: { namespaces: ['growth'] },
  gtmSummary: { namespaces: ['growth'] },
  gtmLaunchList: { namespaces: ['growth'] },
  gtmValuePropList: { namespaces: ['growth'] },
  gtmSalesKitList: { namespaces: ['growth'] },
  gtmFirstOrdersList: { namespaces: ['growth'] },
  businessCasesList: { namespaces: ['growth', 'products', 'projects'] },
  businessCaseGet: { namespaces: ['growth', 'products', 'projects'], includeBodyKeys: ['id'] },
  businessCaseCompare: { namespaces: ['growth', 'products', 'projects'] },
  plrList: { namespaces: ['growth', 'products', 'projects'] },
  leadAttributionsList: { namespaces: ['growth', 'products'] },
  commercialSimulationsList: { namespaces: ['growth', 'products'] },
  plrGapActionsList: { namespaces: ['growth', 'products', 'ipd'] },
  roadmapDepsList: { namespaces: ['growth', 'projects', 'ipd'] },

  // ---- Projects & IPD Engine ----
  ipdTemplates: { namespaces: ['projects', 'ipd'] },
  ipdEmployeeDirectory: { namespaces: ['projects', 'ipd'] },
  ipdPlanChangeList: { namespaces: ['projects', 'ipd'], userScoped: true, methodFilter: 'GET_ONLY' },
  ipdPlanChangeGet: { namespaces: ['projects', 'ipd'], userScoped: true, methodFilter: 'GET_ONLY' },
  ipdProjectDetail: { namespaces: ['projects', 'ipd', 'plm'] },
  ipdProjectTeamGet: { namespaces: ['projects', 'ipd'] },
  ipdReviewRolePolicyGet: { namespaces: ['ipd', 'projects'] },
  scheduleBaselinesList: { namespaces: ['projects', 'ipd'] },
  scheduleBaselineCompare: { namespaces: ['projects', 'ipd'] },
  capacityHeatmap: { namespaces: ['projects', 'ipd'] },
  capacityBudgetsList: { namespaces: ['projects', 'ipd'] },

  // ---- IPD-Ops ----
  ipdTasksList: { namespaces: ['ipd', 'projects'], userScoped: isMineTaskQuery },
  ipdIssuesList: { namespaces: ['ipd', 'projects'] },
  ipdRisksList: { namespaces: ['ipd', 'projects'] },
  ipdRequirementsList: { namespaces: ['ipd', 'projects'] },
  ipdReviewFlowsList: { namespaces: ['ipd', 'projects', 'tests'] },
  ipdReviewCriteriaList: { namespaces: ['ipd'] },
  ipdScheduleWeeklyLoad: { namespaces: ['ipd', 'projects'] },
  ipdTimesheetList: { namespaces: ['ipd'], userScoped: true },
  ipdTimesheetSummary: { namespaces: ['ipd'], userScoped: true },
  ipdTimesheetDepartmentsList: { namespaces: ['ipd'], userScoped: true },
  ipdTimesheetMonthly: { namespaces: ['ipd'], userScoped: true },

  // ---- Native Test Management ----
  testSuitesList: { namespaces: ['tests'] },
  testCasesList: { namespaces: ['tests'] },
  testCaseHistory: { namespaces: ['tests'] },
  testPlansList: { namespaces: ['tests', 'projects', 'ipd'] },
  testPlanRoundsList: { namespaces: ['tests', 'ipd', 'projects'] },
  testPlanRunsList: { namespaces: ['tests', 'ipd'] },
  testCoverageReport: { namespaces: ['tests', 'projects', 'ipd'] },

  // ---- PLM, BOM, Materials, Docs & Changes ----
  plmOptimizationSummary: optimizationRead,
  plmNormalizationClusters: optimizationRead,
  plmDeadstockList: optimizationRead,
  plmOverview: { namespaces: ['plm'] },
  plmParts: { namespaces: ['plm'] },
  plmPartDetail: { namespaces: ['plm'] },
  plmPartMasterDetail: { namespaces: ['plm'] },
  plmPartAuditLogs: { namespaces: ['plm'] },
  plmWhereUsed: { namespaces: ['plm'] },
  plmBomCatalogTree: { namespaces: ['plm'] },
  plmBomSearch: { namespaces: ['plm'] },
  plmBom: { namespaces: ['plm'] },
  plmBomDiff: { namespaces: ['plm'] },
  plmBomLinkedDocs: { namespaces: ['plm'], includeBodyKeys: ['sapCodes', 'sap_codes'] },
  plmEcns: { namespaces: ['plm'] },
  plmEcrs: { namespaces: ['plm'] },
  plmPartRequests: { namespaces: ['plm'] },
  plmPartSimilar: { namespaces: ['plm'] },
  plmBaselines: { namespaces: ['plm'] },
  plmBaselineDiff: { namespaces: ['plm'] },
  plmVaultFiles: { namespaces: ['plm'] },
  plmVaultHistory: { namespaces: ['plm'] },
  plmReleasePkgs: { namespaces: ['plm'] },
  plmQualityIssues: { namespaces: ['plm'] },
  plmCerts: { namespaces: ['plm'] },
  plmRequirements: { namespaces: ['plm'] },
  plmSyncHealth: { namespaces: ['plm'] },
  plmFileMarkups: { namespaces: ['plm'] },
  plmSapSync: { namespaces: ['plm'], methodFilter: 'GET_ONLY' },
  cbbShelf: { namespaces: ['plm', 'products'] },
  draftBomsList: { namespaces: ['plm'] },
  draftBomsGet: { namespaces: ['plm'] },
  drawingPkgList: { namespaces: ['plm'] },
  drawingPkgDetail: { namespaces: ['plm'] },
  bomSubstitutesList: { namespaces: ['plm'] },
  exGuardLocksList: { namespaces: ['plm'] },
  bomSubstituteAuditsList: { namespaces: ['plm'] },
  firmwareList: { namespaces: ['plm'] },
  hwFwCompatList: { namespaces: ['plm'] },
  productSoftwareBomGet: { namespaces: ['plm', 'products'] },
  bomCostTargetsList: { namespaces: ['plm'] },
  partTargetCostsList: { namespaces: ['plm'] },
  bomReuseScore: { namespaces: ['plm', 'products'] },
  bomReuseSnapshotsList: { namespaces: ['plm'] },
  techTrlList: { namespaces: ['plm', 'products'] },
  techTrlGet: { namespaces: ['plm', 'products'] },
  techTrlProjectBottleneck: { namespaces: ['plm', 'projects'] },
  dfmeaProjectOptions: { namespaces: ['plm', 'projects'] },
  dfmeaList: { namespaces: ['plm', 'projects'] },
  dfmeaGet: { namespaces: ['plm', 'projects'] },
  labMetricTemplates: { namespaces: ['plm'] },
  labMetricsList: { namespaces: ['plm', 'projects'] },
  labMetricGet: { namespaces: ['plm', 'projects'] },
  docTemplateList: { namespaces: ['plm'] },
  docNoSequenceList: { namespaces: ['plm'] },
  rmaFeedbackList: { namespaces: ['overview', 'plm', 'ipd'] },
  pilotBatchShortageList: { namespaces: ['plm', 'projects'], methodFilter: 'GET_ONLY' },
  pilotBatchShortageSubstitutes: { namespaces: ['plm', 'projects'], methodFilter: 'GET_ONLY' },
  pilotBatchIssuesList: { namespaces: ['plm', 'ipd', 'projects'] },
  pilotBatchList: { namespaces: ['plm', 'projects'] },
  pilotYieldTrendGet: { namespaces: ['plm', 'projects'] },
  ecnDispositionsList: { namespaces: ['plm'] },
  ecnMassReplaceJobsList: { namespaces: ['plm'] },
  parametricCategoryTree: { namespaces: ['plm'] },
  parametricTemplatesList: { namespaces: ['plm'] },
  parametricPartGet: { namespaces: ['plm'] },
  sapWritebackList: { namespaces: ['plm'] },
  feishuSunsetReadiness: { namespaces: ['overview', 'projects'] },
  feishuSunsetControls: { namespaces: ['overview'] },
  cadPilotList: { namespaces: ['plm'] },
  unifiedDefectsList: { namespaces: ['ipd', 'plm'] },
  feishuApprovalCardsList: { namespaces: ['ipd', 'plm', 'inbox'] },
  commentsList: { namespaces: ['ipd', 'plm', 'projects'] },
  escalationLogsList: { namespaces: ['ipd', 'projects'] },

  // ---- Insights ----
  insightsList: { namespaces: ['insights', 'projects', 'plm'] },
  insightsReconcileStatus: { namespaces: ['insights'] },
  insightRecsList: { namespaces: ['insights'] },
  insightRecStats: { namespaces: ['insights'] },
  insightSyncStatus: { namespaces: ['insights'] },

  // ---- Viewer-Scoped Inbox & Profile ----
  workboxSummary: { namespaces: ['inbox', 'ipd', 'plm', 'projects'], userScoped: true },
  workboxDelegationsList: { namespaces: ['inbox'], userScoped: true },
  savedViewsList: { namespaces: ['inbox'], userScoped: true },
  accessProfileMe: { namespaces: ['access'], userScoped: true },
};

/**
 * Pure read-only actions that should NOT be cached (e.g. binary downloads, exports,
 * live searches, token-authenticated summaries, or externally cached bundles)
 * and should NOT invalidate the read cache.
 */
const NON_CACHED_READ_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  'ipdStandupBoardGet', // Recompute passed items at the Shanghai day boundary.
  'pilotFieldPolicyGet',
  'testCasesImportTemplate', 'testPlanReportGet', 'testCaseAiReviewRun', 'testPlanRunEvidenceList',
  'testCasesExport',
  // `snapshot` uses dedicated `SnapshotCache` (30s TTL, singleflight, viewer/role/view isolated,
  // invalidated by RdReadCache only when writes touch `projects` or `ipd`).
  'snapshot',
  'systemOverview',
  'trReadiness',
  'ipdTrEvaluate',
  'planningBundle',
  'engineeringCatalog',
  'hubSummary',
  'refreshStatus',
  'plmEmployeeDirectory',
  'plmPartImageList', 'plmPartImageServe',
  'meegleWritebackStatus',
  'plmVaultDownload',
  'productImageServe',
  'plmReleasePkgDownload',
  'plmReleasePkgFileDownload',
  'drawingPkgDownload',
  'ipdTimesheetExport',
  'ipdWorkItemLinks', 'ipdWorkItemCloseCheck', 'ipdWorkItemHistory',
  'cbbExportCatalog',
  'commandPaletteSearch',
  'gtmSalesKitExportCheck',
  'ipdFeishuCardPreview',
  'ipdProjectRecycleBinList', 'ipdProjectDocsList',
  'ipdStageDeliverableReviews',
  'ipdDeliverablePreview',
  'ipdStageDeliverablesZip',
  'partSelectorSearch',
  'partSelectorDetail',
  'partFindSimilarByParams',
  'partSelectorCheckDuplicate',
  'parametricSearch',
  'plmPartsCatalogTree', 'plmPartsUnifiedQuery',
  'parametricCategoryList', 'parametricParseRuleTest',
  'parametricExternalLookup',
  'drawingDiffCandidates',
  'drawingDiffPreview',
  'drawingDiffSessions',
  'drawingMarkupsList',
  'bomRollupCalculate',
  'ecnImpactAnalyze',
  'ecnMassReplacePreview',
  'labMetricsCompare',
  'aiPrereviewHistoryList',
  'aiPrereviewBriefGet',
  'accessMembersList',
  'accessAllowlistList',
  'accessAuditLogsList',
  'plmCadBridgeExport',
]);

/**
 * Targeted namespace invalidation map for EVERY known write/mutation/sync action.
 * Any action not present in `CACHED_READ_ACTION_SPECS`, `NON_CACHED_READ_ONLY_ACTIONS`,
 * or this map fails safe by invalidating ALL namespaces.
 */
export const WRITE_INVALIDATION_NAMESPACES: Readonly<Record<string, readonly RdCacheNamespace[]>> = {
  // ---- Product Workbench writes ----
  productCreate: ['products', 'overview', 'growth'],
  productUpdate: ['products', 'overview', 'growth'],
  productPromoteFormal: ['products', 'overview', 'growth'],
  productTreeNodeUpsert: ['products', 'overview', 'growth'],
  productVersionUpsert: ['products', 'overview', 'growth'],
  productProjectLinkCreate: ['products', 'overview', 'projects'],
  productProjectLinkDelete: ['products', 'overview', 'projects'],
  productImageUpload: ['products'],
  productImageSetPrimary: ['products'],
  productImageDelete: ['products'],
  productImageBatchImport: ['products'],
  techTreeNodeUpsert: ['products', 'plm', 'overview'],
  techTreeLinkCbb: ['products', 'plm', 'overview'],
  techTreeSyncFromPlanning: ['products', 'plm', 'overview'],
  leadAttributionUpsert: ['growth', 'overview'],
  commercialSimulationCreate: ['growth', 'overview'],
  commercialSimulationDelete: ['growth', 'overview'],
  plrConvertGapToAction: ['growth', 'overview', 'ipd', 'inbox'],
  plrReopenGapVerification: ['growth', 'overview', 'ipd', 'inbox'],
  dataGapRegistryUpsert: ['overview'],

  // ---- Commercial Loop writes ----
  businessCaseCreate: ['growth', 'overview', 'products'],
  businessCaseUpdate: ['growth', 'overview', 'products'],
  businessCaseFreeze: ['growth', 'overview', 'products'],
  businessCasesTransition: ['growth', 'overview', 'products'],
  plrCreate: ['growth', 'overview', 'products'],
  plrUpdate: ['growth', 'overview', 'products'],
  roadmapDepCreate: ['growth', 'projects', 'overview'],
  roadmapDepUpdate: ['growth', 'projects', 'overview'],
  roadmapDepDelete: ['growth', 'projects', 'overview'],

  // ---- GTM writes ----
  gtmLaunchUpsert: ['growth', 'overview'],
  gtmLaunchStatusUpdate: ['growth', 'overview'],
  gtmValuePropUpsert: ['growth', 'overview'],
  gtmValuePropStatusUpdate: ['growth', 'overview'],
  gtmSalesKitUpsert: ['growth', 'overview'],
  gtmSalesKitPublish: ['growth', 'overview'],
  gtmFirstOrderUpsert: ['growth', 'overview'],

  // ---- IPD Engine & IPD-Ops writes ----
  ipdProjectCreate: ['projects', 'ipd', 'overview', 'products', 'growth', 'inbox', 'insights'],
  ipdProjectUpdate: ['projects', 'ipd', 'overview', 'products', 'growth', 'inbox', 'insights'],
  ipdProjectSchedule: ['projects', 'ipd', 'overview', 'growth'],
  ipdPlanChangeSaveDraft: ['projects', 'ipd'],
  ipdPlanChangeSubmit: ['projects', 'ipd', 'inbox'],
  ipdPlanChangeDecide: ['projects', 'ipd', 'overview', 'growth', 'inbox'],
  ipdPlanChangeWithdraw: ['projects', 'ipd', 'inbox'],
  ipdStageBaselineUpdate: ['projects', 'ipd', 'overview', 'growth'],
  ipdNodeUpdate: ['projects', 'ipd', 'overview', 'growth', 'inbox'],
  ipdDeliverableBind: ['projects', 'ipd', 'inbox'],
  ipdDeliverableContentSave: ['projects', 'ipd', 'inbox'],
  ipdStageDeliverablesBatchSubmit: ['projects', 'ipd', 'inbox'],
  ipdNodeAgentEventTrigger: ['ipd'],
  ipdPreReviewToggle: ['projects', 'ipd', 'inbox'],
  ipdCommentCreate: ['projects', 'ipd'],
  ipdTrDecide: ['projects', 'ipd', 'overview', 'growth', 'inbox'],
  ipdFormalReviewStart: ['projects', 'ipd', 'overview', 'inbox'],
  ipdFormalReviewSubmit: ['projects', 'ipd', 'overview', 'growth', 'inbox'],
  ipdProjectTeamSave: ['projects', 'ipd', 'overview', 'inbox'],
  ipdReviewRolePolicySave: ['ipd', 'projects'],
  ipdFeishuCardSend: ['projects', 'ipd', 'inbox'],
  ipdFeishuCardCallback: ['projects', 'ipd', 'overview', 'inbox'],
  ipdTasksCreate: ['ipd', 'projects', 'inbox', 'overview'],
  ipdStandupFocusSave: ['projects', 'ipd', 'overview'],
  ipdStandupScopeSave: ['projects', 'ipd', 'overview'],
  ipdStandupItemMark: ['projects', 'ipd', 'overview'],
  ipdStandupItemQuickUpdate: ['projects', 'ipd', 'overview'],
  ipdStandupActionCreate: ['projects', 'ipd', 'overview'],
  ipdTasksUpdate: ['ipd', 'projects', 'inbox', 'overview'],
  ipdTasksDelete: ['ipd', 'projects', 'inbox', 'overview'],
  ipdIssuesCreate: ['ipd', 'projects', 'inbox', 'overview', 'insights', 'tests'],
  ipdIssuesUpdate: ['ipd', 'projects', 'inbox', 'overview', 'insights', 'tests'],
  ipdIssuesTransition: ['ipd', 'projects', 'inbox', 'overview', 'insights', 'tests'],
  ipdIssueDueRemindersRun: ['ipd'],
  ipdIssuesEscalateEcr: ['ipd', 'projects', 'inbox', 'overview', 'plm', 'insights'],
  ipdTimesheetCreate: ['ipd', 'overview'],
  ipdTimesheetUpdate: ['ipd', 'overview'],
  ipdTimesheetDelete: ['ipd', 'overview'],
  ipdTimesheetRemind: ['ipd'],
  ipdRequirementsCreate: ['ipd', 'projects', 'inbox', 'tests'],
  ipdRequirementsUpdate: ['ipd', 'projects', 'inbox', 'tests'],
  ipdRequirementsDelete: ['ipd', 'projects', 'inbox', 'tests'],
  ipdRisksCreate: ['ipd', 'projects'],
  ipdRiskConvertToTask: ['ipd', 'projects', 'inbox', 'overview'],
  ipdRisksUpdate: ['ipd', 'projects'],
  ipdRisksDelete: ['ipd', 'projects'],
  ipdTaskDeriveIssue: ['ipd', 'projects', 'inbox', 'overview', 'insights', 'tests'],
  ipdRiskDeriveIssue: ['ipd', 'projects', 'inbox', 'overview', 'insights', 'tests'],
  ipdIssueDeriveRisk: ['ipd', 'projects', 'inbox', 'overview', 'insights', 'tests'],
  ipdWorkItemDeriveTask: ['ipd', 'projects', 'inbox', 'overview', 'insights', 'tests'],

  // ---- Native Test Management writes ----
  testSuiteCreate: ['tests'],
  testSuiteUpdate: ['tests'],
  testCaseCreate: ['tests'],
  testCaseUpdate: ['tests'],
  testPlanCreate: ['tests', 'ipd', 'projects', 'overview'],
  testPlanUpdate: ['tests', 'ipd', 'projects', 'overview'],
  testCasesBatchMove: ['tests'],
  testCasesBatchImport: ['tests', 'ipd', 'projects', 'overview'],
  testCaseAiReviewAdopt: ['tests', 'ipd', 'projects', 'overview'],
  testPlanRunEvidenceUpload: ['tests'],
  testCasesBatchDelete: ['tests', 'ipd', 'projects', 'overview'],
  testPlanArchive: ['tests', 'ipd', 'projects', 'overview'],
  testPlanRoundCreate: ['tests', 'ipd', 'projects', 'overview'],
  testPlanAddCases: ['tests', 'ipd', 'projects', 'overview'],
  testPlanRunRecord: ['tests', 'ipd', 'projects', 'overview'],
  testPlanRunCreateIssue: ['tests', 'ipd', 'projects', 'overview', 'inbox', 'insights'],

  // ---- PLM, Vault & Engineering writes ----
  syncSapInventory: ['plm'],
  plmNormalizationApply: ['plm','products'],
  plmDeadstockSubstitute: ['plm'],
  plmCreatePart: ['plm', 'overview', 'products'],
  plmUpdatePart: ['plm', 'overview', 'products'],
  plmPartImageUpload: ['plm'],
  plmPartImageBatchImport: ['plm'],
  plmPartImageSetPrimary: ['plm'],
  plmPartImageDelete: ['plm'],
  plmPartImageDeriveFromVault: ['plm'],
  plmPartCatalogLookup: ['plm'],
  plmPartSpecSaveDraft: ['plm'],
  plmPartSpecApprove: ['plm'],
  plmPartSpecBatchApprove: ['plm'],
  partSpecsBatchParse: ['plm'],
  partSpecsBatchEnrichExternal: ['plm'],
  plmPartEngineeringUpdate: ['plm', 'products'],
  plmPartBulkEnrich: ['plm', 'products'],
  plmCreateEcn: ['plm', 'inbox', 'overview'],
  plmTransitionEcn: ['plm', 'inbox', 'overview'],
  plmEcnSignoff: ['plm', 'inbox', 'overview'],
  plmEcnVerifyClose: ['plm', 'inbox', 'overview'],
  plmEcrCreate: ['plm', 'inbox', 'overview'],
  plmEcrUpdate: ['plm', 'inbox', 'overview'],
  plmEcrTransition: ['plm', 'inbox', 'overview'],
  plmEcrNodeSignoff: ['plm', 'inbox', 'overview'],
  plmEcrNotifyDispatch: ['plm', 'inbox', 'overview'],
  plmEcrHistoricalImport: ['plm', 'inbox', 'overview'],
  plmCadLock: ['plm'],
  plmSapSync: ['plm', 'overview'],
  plmPartRequestCreate: ['plm'],
  plmPartRequestReview: ['plm'],
  plmBaselineFreeze: ['plm', 'projects', 'ipd'],
  plmBomRefDesBatchUpdate: ['plm'],
  plmVaultUpload: ['plm', 'projects', 'ipd'],
  plmVaultUploadInit: ['plm'],
  plmVaultUploadChunk: ['plm'],
  plmVaultUploadComplete: ['plm', 'projects', 'ipd'],
  plmVaultRelease: ['plm', 'projects', 'ipd'],
  plmReleasePkgCreate: ['plm', 'projects', 'ipd'],
  plmReleasePkgRevoke: ['plm', 'projects', 'ipd'],
  plmQualityCreate: ['projects', 'plm', 'overview', 'insights'],
  plmQualityUpdate: ['projects', 'plm', 'overview', 'insights'],
  plmQualityToEcr: ['projects', 'plm', 'inbox', 'overview'],
  qmsCapaCreateEcr: ['projects', 'plm', 'inbox', 'overview'],
  plmCertCreate: ['plm', 'insights', 'overview'],
  plmCertUpdate: ['plm', 'insights', 'overview'],
  plmRequirementCreate: ['plm'],
  plmRequirementUpdate: ['plm'],
  plmAvlQualApprove: ['plm'],
  plmCadBomImport: ['plm', 'overview', 'products'],
  plmFileMarkupCreate: ['plm'],
  plmFileMarkupUpdate: ['plm'],
  plmFileMarkupToIssue: ['plm', 'ipd', 'inbox', 'overview'],
  plmFileMarkupDelete: ['plm'],
  drawingPkgCreate: ['plm', 'inbox', 'projects'],
  drawingPkgAttachFile: ['plm'],
  drawingPkgOrganizeFolders: ['plm'],
  drawingPkgSubmitSignoff: ['plm', 'inbox'],
  drawingPkgDecideSignoff: ['plm', 'inbox'],
  drawingPkgRelease: ['plm', 'inbox', 'projects'],
  draftBomsCreate: ['plm'],
  draftBomsUpdate: ['plm'],
  draftBomsDelete: ['plm'],
  draftBomsFreeze: ['plm', 'projects'],
  draftBomRowsCreate: ['plm'],
  draftBomRowsUpdate: ['plm'],
  draftBomRowsDelete: ['plm'],
  draftBomRowsReorder: ['plm'],
  draftBomsImportCsv: ['plm'],
  cbbTagMaterial: ['plm', 'products'],
  cbbBatchTagMaterials: ['plm', 'products'],
  plmComplianceSync: ['plm', 'insights', 'overview'],
  plmComplianceBulkImport: ['plm', 'insights', 'overview'],
  plmAvlBulkImport: ['plm'],
  bomSubstituteAdd: ['plm'],
  bomSubstituteUpdate: ['plm'],
  bomSubstituteRemove: ['plm'],
  exGuardLockUpsert: ['plm'],
  firmwareUpsert: ['plm', 'products'],
  firmwareTransition: ['plm', 'products'],
  hwFwCompatUpsert: ['plm', 'products'],
  hwFwCompatDelete: ['plm', 'products'],
  bomRollupSnapshotSave: ['plm', 'overview'],
  bomCostTargetUpsert: ['plm', 'overview'],
  partTargetCostUpsert: ['plm', 'overview'],
  ecnDispositionUpsert: ['plm'],
  ecnDispositionDelete: ['plm'],
  ecnMassReplaceExecute: ['plm', 'overview'],
  parametricCategoryUpsert: ['plm'],
  parametricCategoryReorder: ['plm'],
  parametricTemplateUpsert: ['plm'],
  parametricPartSave: ['plm'],
  parametricPartAutoParse: ['plm'],
  parametricBatchAutoParse: ['plm'],
  importAsNewPartRequest: ['plm'],
  importAsAvlCandidate: ['plm'],
  bomReuseSnapshotSave: ['plm', 'products'],
  techTrlCreate: ['plm', 'products', 'projects'],
  techTrlUpdate: ['plm', 'products', 'projects'],
  techTrlDelete: ['plm', 'products', 'projects'],

  // ---- Doc / RMA / Pilot / DFMEA / Lab / Capacity / Collab / Workbox ----
  rmaFeedbackUpsert: ['overview', 'plm', 'ipd'],
  rmaConvertToIssue: ['overview', 'plm', 'ipd', 'inbox'],
  rmaLinkEcr: ['overview', 'plm', 'inbox'],
  docTemplateUpsert: ['plm'],
  docTemplateSeedDefaults: ['plm'],
  docNoAllocate: ['plm'],
  pilotBatchUpsert: ['plm', 'projects'],
  pilotBatchVoid: ['plm', 'projects'],
  pilotBatchRunUpsert: ['plm', 'projects'],
  pilotBatchRunDelete: ['plm', 'projects'],
  pilotBatchShortageUpsert: ['plm', 'projects'],
  pilotBatchShortageApplySubstitute: ['plm', 'projects'],
  pilotBatchShortageUrge: ['plm', 'projects', 'inbox'],
  pilotBatchShortageToIssue: ['ipd', 'projects', 'inbox', 'overview', 'plm', 'insights', 'tests'],
  pilotBatchIssueCreate: ['ipd', 'projects', 'inbox', 'overview', 'plm', 'insights', 'tests'],
  dfmeaCreate: ['plm', 'projects'],
  dfmeaUpdate: ['plm', 'projects'],
  dfmeaDelete: ['plm', 'projects'],
  dfmeaConvertToTask: ['plm', 'projects', 'ipd', 'inbox'],
  labMetricCreate: ['plm', 'projects'],
  labMetricUpdate: ['plm', 'projects'],
  labMetricDelete: ['plm', 'projects'],
  capacityBudgetUpsert: ['ipd', 'projects'],
  scheduleBaselineFreeze: ['ipd', 'projects'],
  workboxDelegationUpsert: ['inbox'],
  workboxDelegationRevoke: ['inbox'],
  savedViewsUpsert: ['inbox'],
  savedViewsDelete: ['inbox'],
  bulkEditWorkItems: ['ipd', 'plm', 'projects', 'inbox', 'overview'],
  commentsCreate: ['ipd', 'plm', 'projects'],
  commentsDelete: ['ipd', 'plm', 'projects'],
  escalationScanRun: ['ipd', 'projects', 'inbox'],
  unifiedDefectSync: ['ipd', 'plm', 'inbox', 'overview'],
  feishuApprovalDispatch: ['ipd', 'plm', 'inbox'],
  feishuApprovalCallback: ['ipd', 'plm', 'inbox', 'overview'],
  sapWritebackCreate: ['plm'],
  sapWritebackRevalidate: ['plm'],
  sapWritebackApprove: ['plm'],
  sapWritebackDryRun: ['plm'],
  feishuSunsetUpdate: ['overview', 'projects'],
  cadPilotRegister: ['plm'],
  cadPilotHeartbeat: ['plm'],
  cadPilotVerify: ['plm'],

  // ---- AI Pre-Review & Drawing Diff writes ----
  aiPrereviewRun: ['projects', 'ipd'],
  drawingDiffAnalyze: ['plm'],
  drawingMarkupCreate: ['plm'],
  drawingMarkupStatusUpdate: ['plm'],
  drawingMarkupConvertDefect: ['plm', 'ipd', 'inbox', 'overview'],
  drawingMarkupConvertEcr: ['plm', 'inbox', 'overview'],

  // ---- Insights writes ----
  insightsCreate: ['insights', 'overview'],
  insightsUpdate: ['insights', 'overview'],
  insightsReconcileRun: ['insights', 'overview', 'plm', 'projects'],
  insightRecsGenerate: ['insights', 'overview'],
  insightRecAdoptConvert: ['insights', 'overview', 'ipd', 'inbox', 'products'],
  insightRecDismiss: ['insights'],
  insightRecStatusUpdate: ['insights'],

  // ---- Access Control writes ----
  accessMemberRolesUpdate: ['access', 'overview', 'products', 'growth', 'inbox'],
  accessAllowlistUpsert: ['access'],
  accessAllowlistToggle: ['access'],

  // ---- Full-scope external syncs ----
  meegleWritebackClaim: [], // Polling only changes private queue state.
  meegleWritebackToggle: ['ipd'],
  meegleWritebackAck: ['ipd', 'projects', 'overview'],
  syncMeegle: RD_CACHE_NAMESPACES,
  syncMeegleWorkItems: RD_CACHE_NAMESPACES,
  syncSapPlm: RD_CACHE_NAMESPACES,
  syncRefreshComplete: RD_CACHE_NAMESPACES,
  requestRefresh: ['projects', 'ipd'],
  syncRefreshQueue: ['projects'],
};

interface CachedPayload {
  status: number;
  body: Record<string, unknown>;
}

interface CacheEntry extends CachedPayload {
  expiresAt: number;
  namespaces: readonly RdCacheNamespace[];
}

export interface RdReadCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  nowFn?: () => number;
  onInvalidate?: (namespaces: readonly RdCacheNamespace[]) => void;
}

export interface RdReadCacheStats {
  size: number;
  inFlight: number;
  hits: number;
  misses: number;
  coalescedHits: number;
  bypasses: number;
  invalidations: number;
}

function getRequestMethod(ctx: ActionContext): string {
  return String(
    ctx.request?.method ?? (ctx as { method?: string }).method ?? 'GET',
  ).toUpperCase();
}

export function isRefreshRequested(ctx: ActionContext): boolean {
  const refresh = getQueryString(ctx, 'refresh');
  const forceRefresh = getQueryString(ctx, 'forceRefresh');
  return (
    parseOptionalBoolean(refresh) === true ||
    parseOptionalBoolean(forceRefresh) === true
  );
}

export function isReadOnlyAction(name: string, ctx?: ActionContext): boolean {
  const spec = CACHED_READ_ACTION_SPECS[name];
  if (spec) {
    if (spec.methodFilter === 'GET_ONLY' && ctx) {
      return getRequestMethod(ctx) === 'GET';
    }
    return true;
  }
  return NON_CACHED_READ_ONLY_ACTIONS.has(name);
}

function normalizeParamValue(val: unknown): unknown {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (Array.isArray(val)) {
    const cleaned = val
      .map((item) => (typeof item === 'string' ? item.trim() : item))
      .filter((item) => item !== undefined && item !== null && item !== '');
    if (cleaned.length === 0) return undefined;
    return cleaned.every((x) => typeof x === 'string')
      ? Array.from(new Set(cleaned as string[])).sort()
      : cleaned;
  }
  return undefined;
}

function canonicalizeActionParams(
  ctx: ActionContext,
  includeBodyKeys?: readonly string[],
): string {
  const merged = new Map<string, unknown>();

  const query = ctx.request?.query;
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (IGNORED_PARAM_KEYS.has(k)) continue;
      const norm = normalizeParamValue(Array.isArray(v) ? v[0] : v);
      if (norm !== undefined) merged.set(k, norm);
    }
  }

  const actionParams = ctx.action?.params;
  if (actionParams && typeof actionParams === 'object') {
    for (const [k, v] of Object.entries(actionParams)) {
      if (IGNORED_PARAM_KEYS.has(k)) continue;
      const norm = normalizeParamValue(v);
      if (norm !== undefined) merged.set(k, norm);
    }
  }

  if (includeBodyKeys && includeBodyKeys.length > 0) {
    const body = getRequestBody(ctx);
    for (const key of includeBodyKeys) {
      const norm = normalizeParamValue(body[key]);
      if (norm !== undefined) merged.set(`body:${key}`, norm);
    }
  }

  const sortedEntries = Array.from(merged.entries()).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(sortedEntries);
}

function narrowDbRoles(ctx: ActionContext, dbRoles: string[]): string[] {
  if (dbRoles.length === 0) return [];
  const syntheticCtx: ActionContext = {
    ...ctx,
    state: {
      ...(ctx.state ?? {}),
      currentUser: {
        ...(ctx.state?.currentUser ?? { id: '' }),
        roles: dbRoles,
      },
    },
  };
  return extractRoleNames(syntheticCtx, { requireActiveRole: false });
}

interface ActorScopePrefix {
  keyPrefix: string;
}

/**
 * Computes a strictly fail-closed actor-scope prefix from DB-verified canonical roles:
 * - Never trusts client `X-Role` or session `currentUser.roles` for privilege escalation.
 * - `canViewFinancials` is computed via the effective DB role check
 *   and ONLY true when `verifiedFromDb === true`.
 * - Returns `null` for anonymous/guest sessions so callers bypass cache and fail closed with 401.
 */
async function resolveActorScopePrefix(
  ctx: ActionContext,
  fallbackDb: Database,
  userScoped: boolean,
): Promise<ActorScopePrefix | null> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser as Record<string, unknown> | undefined;
  if (!user || typeof user !== 'object') return null;

  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String(user.username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    user.isGuest === true
  ) {
    return null;
  }

  const lookupDb = (ctx.db as Database | undefined) ?? fallbackDb;
  const { roles: dbRoles, verifiedFromDb, hasOnlyGuestRole } = await queryCanonicalDbRoles(
    lookupDb,
    rawId,
    ctx,
  );
  if (hasOnlyGuestRole) return null;

  const canViewFinancials = verifiedFromDb === true && hasFinancialViewRole(narrowDbRoles(ctx, dbRoles));
  const sortedDbRoles = Array.from(
    new Set(dbRoles.map((r) => r.trim().toLowerCase()).filter(Boolean)),
  ).sort();
  const sortedNarrowedRoles = verifiedFromDb
    ? Array.from(
        new Set(narrowDbRoles(ctx, dbRoles).map((r) => r.trim().toLowerCase()).filter(Boolean)),
      ).sort()
    : Array.from(
        new Set(extractRoleNames(ctx).map((r) => r.trim().toLowerCase()).filter(Boolean)),
      ).sort();

  const tenantId =
    ctx.state?.tenantId !== undefined && ctx.state?.tenantId !== null
      ? String(ctx.state.tenantId)
      : '';

  // Members with identical active roles can have disjoint project assignments.
  const scopeUserId = rawId;
  const actorName = userScoped ? getActorFromContext(ctx).name : '';

  const keyPrefix = JSON.stringify([
    canViewFinancials ? 1 : 0,
    verifiedFromDb ? 1 : 0,
    sortedDbRoles,
    sortedNarrowedRoles,
    scopeUserId,
    actorName,
    tenantId,
    membershipCacheKey(fallbackDb),
  ]);
  return { keyPrefix };
}

function isCacheableSuccessResponse(ctx: ActionContext): CachedPayload | null {
  const status = typeof ctx.status === 'number' ? ctx.status : 200;
  if (status !== 200) return null;
  const body = ctx.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) return null;
  const record = body as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(record, 'data')) return null;
  if (Object.prototype.hasOwnProperty.call(record, 'error')) return null;

  try {
    return {
      status,
      body: structuredClone(record),
    };
  } catch {
    return null;
  }
}

export class RdReadCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly nowFn: () => number;
  private readonly onInvalidate?: (namespaces: readonly RdCacheNamespace[]) => void;

  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<
    string,
    { promise: Promise<CachedPayload | null>; namespaces: readonly RdCacheNamespace[] }
  >();
  private readonly generations = new Map<RdCacheNamespace, number>(
    RD_CACHE_NAMESPACES.map((ns) => [ns, 0]),
  );

  private hits = 0;
  private misses = 0;
  private coalescedHits = 0;
  private bypasses = 0;
  private invalidations = 0;

  constructor(options: RdReadCacheOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_READ_CACHE_TTL_MS;
    this.maxEntries = options.maxEntries ?? DEFAULT_READ_CACHE_MAX_ENTRIES;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.onInvalidate = options.onInvalidate;
  }

  getStats(): RdReadCacheStats {
    return {
      size: this.entries.size,
      inFlight: this.inFlight.size,
      hits: this.hits,
      misses: this.misses,
      coalescedHits: this.coalescedHits,
      bypasses: this.bypasses,
      invalidations: this.invalidations,
    };
  }

  clear(): void {
    this.invalidateNamespaces(RD_CACHE_NAMESPACES);
  }

  invalidateNamespaces(namespaces: readonly RdCacheNamespace[]): void {
    if (namespaces.length === 0) return;
    this.invalidations += 1;
    const targetSet = new Set<RdCacheNamespace>(namespaces);
    if (targetSet.has('plm')) invalidatePartFacets();
    if (targetSet.has('projects') || targetSet.has('ipd') || targetSet.has('tests') || targetSet.has('access')) {
      invalidateMembership();
    }
    for (const ns of targetSet) {
      this.generations.set(ns, (this.generations.get(ns) ?? 0) + 1);
    }
    for (const [key, entry] of this.entries) {
      if (entry.namespaces.some((ns) => targetSet.has(ns))) {
        this.entries.delete(key);
      }
    }
    for (const [key, inflight] of this.inFlight) {
      if (inflight.namespaces.some((ns) => targetSet.has(ns))) {
        this.inFlight.delete(key);
      }
    }
    this.onInvalidate?.(namespaces);
  }

  private captureGenerations(namespaces: readonly RdCacheNamespace[]): number[] {
    return namespaces.map((ns) => this.generations.get(ns) ?? 0);
  }

  private areGenerationsUnchanged(
    namespaces: readonly RdCacheNamespace[],
    captured: readonly number[],
  ): boolean {
    for (let i = 0; i < namespaces.length; i++) {
      if ((this.generations.get(namespaces[i]!) ?? 0) !== captured[i]) {
        return false;
      }
    }
    return true;
  }

  private writeEntry(
    key: string,
    payload: CachedPayload,
    namespaces: readonly RdCacheNamespace[],
    now: number,
  ): void {
    // Re-insert so Map maintains strict LRU ordering
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      for (const [k, entry] of this.entries) {
        if (entry.expiresAt <= now) {
          this.entries.delete(k);
        }
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      status: payload.status,
      body: payload.body,
      expiresAt: now + this.ttlMs,
      namespaces,
    });
  }

  wrap(actionName: string, handler: ActionHandler, db: Database): ActionHandler {
    const spec = CACHED_READ_ACTION_SPECS[actionName];

    if (!spec) {
      if (NON_CACHED_READ_ONLY_ACTIONS.has(actionName)) {
        return handler;
      }
      const targetNamespaces =
        WRITE_INVALIDATION_NAMESPACES[actionName] ?? RD_CACHE_NAMESPACES;
      return async (ctx, next) => {
        this.invalidateNamespaces(targetNamespaces);
        try {
          await handler(ctx, async () => {
            this.invalidateNamespaces(targetNamespaces);
            await next();
          });
        } finally {
          this.invalidateNamespaces(targetNamespaces);
        }
      };
    }

    return async (ctx, next) => {
      // Handle dual-method actions such as plmSapSync (GET reads, POST writes)
      if (spec.methodFilter === 'GET_ONLY' && getRequestMethod(ctx) !== 'GET') {
        const targetNamespaces =
          WRITE_INVALIDATION_NAMESPACES[actionName] ?? spec.namespaces;
        this.invalidateNamespaces(targetNamespaces);
        try {
          await handler(ctx, async () => {
            this.invalidateNamespaces(targetNamespaces);
            await next();
          });
        } finally {
          this.invalidateNamespaces(targetNamespaces);
        }
        return;
      }

      // A cached response skips handler authorization. Never reuse default-policy data
      // while platform rules are active or their current state could not be verified.
      if (hasPlmOverrides()) return handler(ctx, next);

      const userScoped =
        typeof spec.userScoped === 'function' ? spec.userScoped(ctx) : spec.userScoped === true;

      let scope: ActorScopePrefix | null = null;
      try {
        scope = await resolveActorScopePrefix(ctx, db, userScoped);
      } catch {
        scope = null;
      }

      // Unauthenticated / guest / unresolvable actor -> bypass cache completely (fail-closed)
      if (!scope) {
        await handler(ctx, next);
        return;
      }

      const now = this.nowFn();
      let cacheKey: string;
      try {
        // A cache hit skips the handler. BOM access requires an explicit active role
        // even when the generic scope would fall back to all assigned roles.
        if (actionName === 'plmBomCatalogTree') await requireBomCatalogRead(ctx, db);
        const paramsKey = actionName === 'plmBomCatalogTree'
          ? JSON.stringify(bomCatalogParams(ctx))
          : canonicalizeActionParams(ctx, spec.includeBodyKeys);
        cacheKey = `${actionName}|${scope.keyPrefix}|${paramsKey}`;
        if (['ipdProjectDetail', 'pilotBatchList', 'pilotBatchShortageList'].includes(actionName)) cacheKey += `|${shanghaiDay(now)}`;
      } catch {
        await handler(ctx, next);
        return;
      }

      const bypass = isRefreshRequested(ctx);
      if (bypass && actionName === 'plmParts') invalidatePartFacets(db);

      if (!bypass) {
        const hit = this.entries.get(cacheKey);
        if (hit) {
          if (hit.expiresAt > now) {
            // Refresh LRU recency
            this.entries.delete(cacheKey);
            this.entries.set(cacheKey, hit);
            this.hits += 1;
            ctx.withoutDataWrapping = true;
            ctx.status = hit.status;
            ctx.body = structuredClone(hit.body);
            await next();
            return;
          }
          this.entries.delete(cacheKey);
        }

        const existingInFlight = this.inFlight.get(cacheKey);
        if (existingInFlight) {
          const shared = await existingInFlight.promise;
          if (shared) {
            this.coalescedHits += 1;
            ctx.withoutDataWrapping = true;
            ctx.status = shared.status;
            ctx.body = structuredClone(shared.body);
            await next();
            return;
          }
          // Leader returned error / non-cacheable status (e.g. 403) -> execute normally
          await handler(ctx, next);
          return;
        }
      } else {
        this.bypasses += 1;
      }

      this.misses += 1;
      const startGenerations = this.captureGenerations(spec.namespaces);

      let resolveInFlight!: (val: CachedPayload | null) => void;
      const inFlightPromise = new Promise<CachedPayload | null>((resolve) => {
        resolveInFlight = resolve;
      });
      const inFlightRecord = { promise: inFlightPromise, namespaces: spec.namespaces };
      if (!bypass) {
        this.inFlight.set(cacheKey, inFlightRecord);
      }

      let cachedPayload: CachedPayload | null = null;
      try {
        await handler(ctx, async () => {});
        cachedPayload = projectScope(db)?.denied ? null : isCacheableSuccessResponse(ctx);
        if (cachedPayload && this.areGenerationsUnchanged(spec.namespaces, startGenerations)) {
          this.writeEntry(cacheKey, cachedPayload, spec.namespaces, this.nowFn());
        }
      } finally {
        if (!bypass && this.inFlight.get(cacheKey) === inFlightRecord) {
          this.inFlight.delete(cacheKey);
        }
        resolveInFlight(cachedPayload);
      }

      await next();
    };
  }

  wrapActions<T extends Record<string, ActionHandler>>(actions: T, db: Database): T {
    const wrapped = { ...actions } as Record<string, ActionHandler>;
    for (const [name, handler] of Object.entries(actions)) {
      wrapped[name] = this.wrap(name, handler, db);
    }
    return wrapped as T;
  }
}
