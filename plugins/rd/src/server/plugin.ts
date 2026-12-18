import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { forProjectViewer, projectScope, projectCollection } from './project-scope';
import { resolveSafeUserDisplayName } from './mcp/key-service';
import { tagMcpAction } from './meegle-writeback/enqueue';
import { ensureWritebackSchema } from './meegle-writeback/schema';
import { writebackActions } from './meegle-writeback/actions';
import { readSunsetState } from './wave4-readiness/sunset-controls';
import { computeWorkbenchCapabilities, hasBlueprintReadRole } from '../shared/access-control';
import { isRefreshRequested, RdReadCache } from './read-cache';
import { SnapshotCache } from './snapshot-cache';
import { catalogActions } from './part-selector/catalog';
import { Plugin, type ActionHandler } from '@nocobase/server';
import { resolveTrustedAccessActor } from './access-control/auth-resolver';
import { ensureAccessControlTables } from './access-control/collections';
import { ACCESS_CONTROL_ADMIN_ROLES, AccessControlError } from './access-control/errors';
import { ensureInsightActionsTables } from './insight-actions/collections';
import { ensureGtmTables } from './gtm/ddl';
import { ensurePartSelectorSchema } from './part-selector/ddl';
import {
  getActorFromContext,
  getBearerToken,
  getProjectQuery,
  getQueryString,
  getRequestBody,
  isAuthorizedForHubSummary,
  isAuthorizedForSync,
  requireWorkbenchWriteAccess,
  WORKBENCH_WRITE_ALLOWED_ROLES,
  loadUserRolesFromDb,
  sendError,
} from './auth-helpers';
import { constantTimeTokenEqual } from './pii-guard';
import {
  IPD_OPS_WAVE2A_COLLECTION_NAMES,
  PRODUCT_WORKBENCH_COLLECTION_NAMES,
  RD_WORKBENCH_COLLECTIONS,
  READONLY_REST_COLLECTION_NAMES,
  TEST_MGMT_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_COLLECTION_NAMES,
  TECH_TREE_COLLECTION_NAMES,
  V2272_COLLECTION_NAMES,
} from './collections';
import { getCbbShelf } from './cbb-shelf-service';
import {
  applyDrawingPkgAdditiveSchemaMigration,
  registerDrawingPkgCollections,
} from './drawing-pkg/collections';
import {
  createInsightIssue,
  listInsightsIssues,
  updateInsightIssue,
} from './insights-service';
import { applyIpdAdditiveSchemaMigration, registerIpdCollections } from './ipd/collections';
import { complaintActions } from './ipd-ops/complaint-actions';
import { createIpdOpsActions } from './ipd-ops/actions';
import { IpdOpsServiceError } from './ipd-ops/errors';
import { syncMeegleWorkItemsToDb } from './ipd-ops/meegle-workitems-sync-service';
import { getOrgConfig } from './org-config';
import { registerPartMasterCollections } from './part-master/schema';
import { getPlanningBundle } from './planning-service';
import { ensureOrgDirectory, syncOrgDirectory } from './plm/org-directory';
import { ensureComplianceSyncSchema, syncComplianceCerts } from './plm/compliance-sync';
import { PlmServiceError } from './plm/common';
import { createEcr } from './plm/ecr-service';
import { getPlmHubSummaryCounters } from './plm-service';
import { handleActionError, sendJson } from './plugin-action-helpers';
import {
  createDrawingPkgActions,
  DRAWING_PKG_ACTION_NAMES,
} from './plugin-drawing-pkg-actions';
import {
  createIpdEngineActions,
  IPD_CALLBACK_ACTION_NAMES,
  IPD_LOGGED_IN_ACTION_NAMES,
} from './plugin-ipd-actions';
import { OPTIMIZATION_ACTIONS, createOptimizationActions } from './plm-optimization/actions';
import { PART_GOVERNANCE_ACTIONS } from './plm-media/actions';
import { createPlmCoreActions } from './plugin-plm-actions';
import {
  applyWave2AdditiveSchemaBootstrap,
  applyWave3AdditiveSchemaBootstrap,
  ensureMissingNativeTablesExist,
  ensureRdPmoRoleExists,
} from './plugin-schema-bootstrap';
import { createPlmVaultAndP3Actions } from './plugin-vault-p3-actions';
import {
  createWave2Actions,
  WAVE2_LOGGED_IN_ACTION_NAMES,
  WAVE2_SCHEDULED_SYNC_ACTION_NAMES,
} from './plugin-wave2-actions';
import {
  createWave3Actions,
  WAVE3_CALLBACK_ACTION_NAMES,
  WAVE3_LOGGED_IN_ACTION_NAMES,
} from './plugin-wave3-actions';
import {
  createV2272Actions,
  createWave4Actions,
  V2272_LOGGED_IN_ACTION_NAMES,
  WAVE4_LOGGED_IN_ACTION_NAMES,
} from './plugin-wave4-actions';
import {
  createProductWorkbenchActions,
  PRODUCT_WORKBENCH_ACTION_NAMES,
} from './product-workbench/actions';
import { ensureProductWorkbenchTables } from './product-workbench/ddl';
import { createTechTreeActions, TECH_TREE_ACTION_NAMES } from './tech-tree/actions';
import { ensureTechTreeTables } from './tech-tree/ddl';
import {
  createMcpActions,
  ensureMcpTables,
  MCP_ALL_ACTION_NAMES,
  MCP_LOGGED_IN_ACTION_NAMES,
  MCP_TOKEN_ACTION_NAMES,
} from './mcp';
import {
  createTestMgmtActions,
  TEST_MGMT_ACTION_NAMES,
} from './test-mgmt/actions';
import { ensureTestMgmtTables } from './test-mgmt/ddl';
import {
  buildSnapshotFromDb,
  buildZeroPiiHubSummary,
  claimPendingRefreshJobs,
  completeRefreshJob,
  enqueueProjectRefresh,
  getLatestProjectRefreshStatus,
  syncMeegleToDb,
} from './rd-service';
import { ensurePlmScaleIndexes, isPostgresDb, syncSapPlmBatch } from './sap-plm-service';
import { seedWorkbenchCollections } from './seed';
import { registerRdShellDomain } from './shell-registration';

const BASE_COLLECTIONS = RD_WORKBENCH_COLLECTIONS.filter(
  ({ name }) =>
    !V2272_COLLECTION_NAMES.includes(name) &&
    !IPD_OPS_WAVE2A_COLLECTION_NAMES.includes(name) &&
    !(PRODUCT_WORKBENCH_COLLECTION_NAMES as readonly string[]).includes(name) &&
    !(TEST_MGMT_COLLECTION_NAMES as readonly string[]).includes(name) &&
    !(SSOT_TREE_IMAGE_COLLECTION_NAMES as readonly string[]).includes(name) &&
    !(TECH_TREE_COLLECTION_NAMES as readonly string[]).includes(name),
);

const LOGGED_IN_ACTIONS = [
  ...complaintActions,
  'meegleWritebackStatus', 'meegleWritebackToggle',
  'engineeringCatalog', 'snapshot', 'planningBundle', 'cbbShelf',
  'insightsList', 'insightsCreate', 'insightsUpdate',
  'systemOverview', 'requestRefresh', 'refreshStatus',
  'plmOverview', 'plmParts', 'plmPartDetail', 'plmCreatePart', 'plmUpdatePart', 'plmWhereUsed',
  'plmBomSearch', 'plmBom', 'plmBomDiff', 'plmBomLinkedDocs', 'plmEcns', 'plmCreateEcn', 'plmTransitionEcn',
  ...PART_GOVERNANCE_ACTIONS,
  ...OPTIMIZATION_ACTIONS,
  'plmCadLock', 'plmSapSync',
  // P2 + P3 PLM Governance, Electronic Vault, Quality, Compliance & CAD Bridge actions
  'plmPartSimilar', 'plmPartRequests', 'plmPartRequestCreate', 'plmPartRequestReview',
  'plmBaselines', 'plmBaselineFreeze', 'plmBaselineDiff',
  'plmEmployeeDirectory', 'plmEcrs', 'plmEcrCreate', 'plmEcrTransition', 'plmEcrNodeSignoff', 'plmEcrNotifyPreview',
  'plmEcrNotifyDispatch', 'plmEcrHistoricalImport', 'plmEcnSignoff', 'plmEcnVerifyClose',
  'plmVaultFiles', 'plmVaultHistory', 'plmVaultUpload', 'plmVaultUploadInit',
  'plmVaultUploadChunk', 'plmVaultUploadComplete', 'plmVaultDownload', 'plmVaultRelease',
  'plmReleasePkgs', 'plmReleasePkgCreate', 'plmReleasePkgDownload',
  'plmReleasePkgFileDownload', 'plmReleasePkgRevoke',
  'plmQualityIssues', 'plmQualityCreate', 'plmQualityUpdate', 'plmQualityToEcr',
  'plmCerts', 'plmCertCreate', 'plmCertUpdate',
  'plmRequirements', 'plmRequirementCreate', 'plmRequirementUpdate',
  'plmAvlQualApprove', 'trReadiness', 'plmCadBridgeExport', 'plmCadBomImport', 'plmSyncHealth',
  // 3D CAD Viewer Markup Annotations
  'plmFileMarkups', 'plmFileMarkupCreate', 'plmFileMarkupUpdate',
  'plmFileMarkupToIssue', 'plmFileMarkupDelete',
  // Native IPD Engine actions
  ...IPD_LOGGED_IN_ACTION_NAMES,
  // IPD-Ops (WBS Tasks, Unified Issues, Lightweight Daily Timesheet, Requirements, Risks, Reviews, Weekly Schedule)
  'ipdTasksList', 'ipdTasksCreate', 'ipdTasksUpdate', 'ipdTasksDelete',
  'ipdIssuesList', 'ipdIssuesCreate', 'ipdIssuesUpdate', 'ipdIssuesTransition', 'ipdIssuesEscalateEcr',
  'ipdTimesheetList', 'ipdTimesheetCreate', 'ipdTimesheetUpdate', 'ipdTimesheetDelete', 'ipdTimesheetSummary',
  'ipdTimesheetDepartmentsList', 'ipdTimesheetMonthly', 'ipdTimesheetExport', 'ipdTimesheetRemind',
  'ipdRequirementsList', 'ipdRequirementsCreate', 'ipdRequirementsUpdate', 'ipdRequirementsDelete',
  'ipdRisksList', 'ipdRisksCreate', 'ipdRisksUpdate', 'ipdRisksDelete',
  'ipdReviewFlowsList', 'ipdReviewCriteriaList', 'ipdScheduleWeeklyLoad',
  // PLM Structural Drawing Packages (vector red-stamping & sign-before-download)
  ...DRAWING_PKG_ACTION_NAMES,
  // Wave 2 (Part Master Enrichment, NPI Draft EBOM, CBB Tagging, Insights Reconciler & Quality Bulk Import)
  ...WAVE2_LOGGED_IN_ACTION_NAMES,
  // Wave 3 (Workbox, Power UX, Collab-Ops, Unified Defect Bridge, Feishu Approval, BOM Substitute & Firmware BOM)
  ...WAVE3_LOGGED_IN_ACTION_NAMES,
  // Wave 3C + Wave 4 + Wave 4B (12 modules, 104 actions; ZERO public actions)
  ...WAVE4_LOGGED_IN_ACTION_NAMES,
  ...V2272_LOGGED_IN_ACTION_NAMES,
  // Wave 1B Product Workbench + SSOT Tree & Controlled Product Images (ZERO public actions)
  ...PRODUCT_WORKBENCH_ACTION_NAMES,
  // Tech Tree SSOT + CBB/TRL linkage (ZERO public actions)
  ...TECH_TREE_ACTION_NAMES,
  // Personal MCP Self-Service & Team Governance (7 loggedIn browser actions; ZERO public key actions)
  ...MCP_LOGGED_IN_ACTION_NAMES,
  // Native Test Management (15 actions; ZERO public actions, ZERO hard-delete actions)
  ...TEST_MGMT_ACTION_NAMES,
];

const TOKEN_OR_ROLE_ACTIONS = [
  'meegleWritebackClaim', 'meegleWritebackAck',
  'syncMeegle',
  'syncMeegleWorkItems',
  'syncSapPlm', 'plmComplianceSync', 'syncOrgDirectory',
  'syncRefreshQueue',
  'syncRefreshComplete',
  'hubSummary',
  // Scheduled sync token or authenticated role guarded three-way reconciler
  ...WAVE2_SCHEDULED_SYNC_ACTION_NAMES,
  // Single-endpoint Streamable HTTP MCP protocol (line-1 fail-closed Bearer guard)
  ...MCP_TOKEN_ACTION_NAMES,
];

const PUBLIC_CALLBACK_ACTIONS = [
  ...IPD_CALLBACK_ACTION_NAMES,
  ...WAVE3_CALLBACK_ACTION_NAMES,
];

async function viewerDatabase(ctx: ActionContext, db: Database) {
  const actor = await resolveTrustedAccessActor(ctx, db);
  const user = ctx.state.currentUser;
  return forProjectViewer(db, {
    userId: actor.userId,
    roles: actor.effectiveRoles,
    displayName: user?.nickname || user?.username,
    loadDisplayName: () => resolveSafeUserDisplayName(db, actor.userId),
  });
}

export class PluginRdWorkbenchServer extends Plugin {
  private readonly snapshots = new SnapshotCache();
  private readonly readCache = new RdReadCache({
    onInvalidate: (namespaces) => {
      if (namespaces.includes('projects') || namespaces.includes('ipd')) {
        this.snapshots.clear();
      }
    },
  });
  private bootstrapInFlight: Promise<void> | null = null;
  private unregisterShell?: () => void;
  private lifecycleHooksRegistered = false;
  private disabled = false;

  private registerShell(): void {
    if (!this.disabled) this.unregisterShell ??= registerRdShellDomain(this.app.resourceManager, this.db);
  }

  private async runIdempotentBootstrap(): Promise<void> {
    if (this.bootstrapInFlight) {
      return this.bootstrapInFlight;
    }
    const run = (async () => {
      await applyWave3AdditiveSchemaBootstrap(this.db, this.app.log);
      await ensureMissingNativeTablesExist(this.db, BASE_COLLECTIONS, this.app.log);
      if (isPostgresDb(this.db)) {
        await ensureComplianceSyncSchema(this.db);
        await ensureOrgDirectory(this.db);
        await ensureAccessControlTables(this.db, this.app.log);
        await ensureInsightActionsTables(this.db, this.app.log);
        await ensureGtmTables(this.db, this.app.log);
        await ensurePartSelectorSchema(this.db);
        await ensureProductWorkbenchTables(this.db, this.app.log);
        await ensureTechTreeTables(this.db, this.app.log);
        await ensureMcpTables(this.db, this.app.log);
        await ensureTestMgmtTables(this.db, this.app.log);
      }
      await applyIpdAdditiveSchemaMigration(this.db);
      await applyDrawingPkgAdditiveSchemaMigration(this.db);
      await applyWave2AdditiveSchemaBootstrap(this.db, this.app.log);
      if (isPostgresDb(this.db)) await ensureWritebackSchema(this.db);
      await ensurePlmScaleIndexes(this.db, this.app.log);
      await ensureRdPmoRoleExists(this.db, this.app.log);
      await seedWorkbenchCollections(this.db, this.app.log);
      this.readCache.clear();
      this.snapshots.clear();
    })();
    this.bootstrapInFlight = run;
    try {
      await run;
    } finally {
      if (this.bootstrapInFlight === run) {
        this.bootstrapInFlight = null;
      }
    }
  }

  async afterAdd(): Promise<void> {}

  async beforeLoad(): Promise<void> {}

  async load(): Promise<void> {
    this.disabled = false;
    // 1. Register all native NocoBase collections (visible in native Table/Kanban/Workflow/MCP)
    for (const collectionDef of RD_WORKBENCH_COLLECTIONS) {
      this.db.collection(collectionDef);
    }
    registerIpdCollections(this.db);
    registerDrawingPkgCollections(this.db);
    registerPartMasterCollections(this.db);
    this.registerShell();

    // 2. Define resourcer resource `rdWorkbench` with all IPD + Planning + PLM + Sync + Hub actions
    const createActions = (db: Database): Record<string, ActionHandler> => ({
        ...writebackActions(db),
        // ---- RD Snapshot ----
        snapshot: async (ctx, next) => {
          try {
            await projectScope(db)?.requireProject(getProjectQuery(ctx));
            const requested = getQueryString(ctx, 'view');
            const view = requested === 'projects' || requested === 'roadmap' ? requested : 'full';
            const forceRefresh = isRefreshRequested(ctx);
            sendJson(
              ctx,
              projectScope(db) ? await buildSnapshotFromDb(db, Date.now(), view) : await this.snapshots.read(
                ctx,
                view,
                () => buildSnapshotFromDb(db, Date.now(), view),
                { forceRefresh },
              ),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- Planning Center MCP Bundle ----
        planningBundle: async (ctx, next) => {
          try {
            const refreshParam = getQueryString(ctx, 'refresh');
            const forceRefresh = refreshParam === '1' || refreshParam === 'true';
            sendJson(ctx, await getPlanningBundle({ forceRefresh }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- Planning -> CBB Shelf (SAP BOM Reuse Penetration + Planning Center CBB) ----
        cbbShelf: async (ctx, next) => {
          try {
            const refreshParam = getQueryString(ctx, 'refresh');
            const forceRefresh = refreshParam === '1' || refreshParam === 'true';
            sendJson(ctx, await getCbbShelf(db, { forceRefresh }));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- Insights & Remediation Center (rd_insights_issues + live alerts) ----
        insightsList: async (ctx, next) => {
          try {
            const includeLiveParam = getQueryString(ctx, 'includeLiveAlerts');
            sendJson(
              ctx,
              await listInsightsIssues(db, {
                category: getQueryString(ctx, 'category'),
                severity: getQueryString(ctx, 'severity'),
                status: getQueryString(ctx, 'status'),
                productLine: getQueryString(ctx, 'productLine'),
                q: getQueryString(ctx, 'q'),
                includeLiveAlerts: includeLiveParam !== '0' && includeLiveParam !== 'false',
              }),
            );
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        insightsCreate: async (ctx, next) => {
          try {
            const body = getRequestBody(ctx);
            const actor = getActorFromContext(ctx);
            const issue = await createInsightIssue(db, body, actor);
            sendJson(ctx, { ok: true, issue }, 201);
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        insightsUpdate: async (ctx, next) => {
          try {
            const body = getRequestBody(ctx);
            const actor = getActorFromContext(ctx);
            const issue = await updateInsightIssue(db, body, actor);
            sendJson(ctx, { ok: true, issue });
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        systemOverview: async (ctx, next) => {
          try {
            const method = (ctx.request?.method ?? (ctx as { method?: string }).method ?? 'GET').toUpperCase();
            if (method !== 'GET') {
              sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '系统蓝图接口仅支持 GET 请求');
              await next();
              return;
            }
            const actor = await resolveTrustedAccessActor(ctx, db);
            const hasBlueprintRole =
              actor.rolesVerifiedFromDb && hasBlueprintReadRole(actor.effectiveRoles);
            if (!hasBlueprintRole) {
              sendError(ctx, 403, 'FORBIDDEN_BLUEPRINT_ROLE', '当前角色无权查看系统蓝图');
            } else {
              sendJson(ctx, { html: '<main><h1>系统蓝图</h1><p>IPD · PLM · GTM</p></main>' }, 200);
            }
          } catch (err) {
            if (err instanceof AccessControlError) {
              sendError(ctx, err.status, err.code, err.message, err.details);
            } else {
              handleActionError(ctx, err);
            }
          }
          await next();
        },

        // ---- Single-Project Refresh Queue ----
        requestRefresh: async (ctx, next) => {
          try {
            const body = getRequestBody(ctx);
            const workItemId = String(
              body.workItemId ??
                body.work_item_id ??
                getQueryString(ctx, 'workItemId') ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const actor = getActorFromContext(ctx);
            const request = await enqueueProjectRefresh(db, workItemId, actor.name);
            sendJson(ctx, { ok: true, request });
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        refreshStatus: async (ctx, next) => {
          try {
            const workItemId = String(
              getQueryString(ctx, 'workItemId') ??
                getQueryString(ctx, 'work_item_id') ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const request = await getLatestProjectRefreshStatus(db, workItemId);
            sendJson(ctx, { ok: true, workItemId, request });
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- Meegle Sync & Host Poller (guarded by rd_meegle_sync/root OR RD_SYNC_TOKEN) ----
        syncMeegle: async (ctx, next) => {
          try {
            if (!(await isAuthorizedForSync(ctx))) {
              sendError(
                ctx,
                403,
                'SYNC_FORBIDDEN',
                '需要 rd_meegle_sync/root 角色或有效 RD_SYNC_TOKEN',
              );
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await syncMeegleToDb(db, body, Date.now(), (await readSunsetState(db)).flags));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        // ---- Meegle Incremental Work-Items Sync (02/03/04+12/06+10+11; Zero-PII + Strict Token/DB-Role Auth) ----
        syncMeegleWorkItems: async (ctx, next) => {
          try {
            const method = (
              ctx.request?.method ??
              (ctx as { method?: string }).method ??
              'GET'
            ).toUpperCase();
            if (method !== 'POST') {
              sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '外部工作项同步接口仅支持 POST 请求');
              await next();
              return;
            }
            const expectedToken = (process.env.RD_SYNC_TOKEN ?? '').trim();
            const bearer = getBearerToken(ctx);
            const tokenAuthorized = Boolean(
              expectedToken && bearer && constantTimeTokenEqual(expectedToken, bearer),
            );
            if (!tokenAuthorized) {
              const trusted = await resolveTrustedAccessActor(ctx, db);
              const hasSyncRole =
                trusted.rolesVerifiedFromDb &&
                trusted.effectiveRoles.some((role) =>
                  ['admin', 'rd_builder', 'root'].includes(role),
                );
              if (!hasSyncRole) {
                sendError(
                  ctx,
                  403,
                  'SYNC_FORBIDDEN',
                  '需要有效 RD_SYNC_TOKEN 或数据库核验的 admin/rd_builder/root 角色',
                );
                await next();
                return;
              }
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await syncMeegleWorkItemsToDb(db, body, Date.now()));
          } catch (err) {
            if (err instanceof AccessControlError || err instanceof IpdOpsServiceError) {
              sendError(ctx, err.status, err.code, err.message, err.details);
            } else {
              handleActionError(ctx, err);
            }
          }
          await next();
        },

        // ---- SAP S/4HANA Cloud Read-Only Batched PLM Sync (same strict sync auth + zero-PII) ----
        syncSapPlm: async (ctx, next) => {
          try {
            if (!(await isAuthorizedForSync(ctx))) {
              sendError(
                ctx,
                403,
                'SYNC_FORBIDDEN',
                '需要 rd_meegle_sync/root 角色或有效 RD_SYNC_TOKEN',
              );
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            sendJson(ctx, await syncSapPlmBatch(db, body));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        syncOrgDirectory: async (ctx, next) => {
          try {
            if (ctx.request.method.toUpperCase() !== 'POST') {
              ctx.set?.('Allow', 'POST');
              sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '仅支持 POST');
            } else if (!(await isAuthorizedForSync(ctx))) {
              sendError(ctx, 403, 'SYNC_FORBIDDEN', '需要同步权限');
            } else {
              sendJson(ctx, await syncOrgDirectory(db, getRequestBody(ctx), ctx.state.currentUser?.id));
            }
          } catch (error) {
            if (error instanceof PlmServiceError) handleActionError(ctx, error);
            else sendError(ctx, 500, 'DIRECTORY_SYNC_FAILED', '目录同步失败');
          }
          await next();
        },

        plmComplianceSync: async (ctx, next) => {
          try {
            if (ctx.request.method.toUpperCase() !== 'POST') {
              ctx.set?.('Allow', 'POST');
              sendError(ctx, 405, 'METHOD_NOT_ALLOWED', '仅支持 POST');
            } else if (!(await isAuthorizedForSync(ctx))) {
              sendError(ctx, 403, 'SYNC_FORBIDDEN', '需要同步权限');
            } else {
              sendJson(ctx, await syncComplianceCerts(db, getRequestBody(ctx), ctx.state.currentUser?.id));
            }
          } catch (error) {
            if (error instanceof PlmServiceError) handleActionError(ctx, error);
            else sendError(ctx, 500, 'COMPLIANCE_SYNC_FAILED', '报告同步失败');
          }
          await next();
        },

        syncRefreshQueue: async (ctx, next) => {
          try {
            if (!(await isAuthorizedForSync(ctx))) {
              sendError(
                ctx,
                403,
                'SYNC_FORBIDDEN',
                '需要 rd_meegle_sync/root 角色或有效 RD_SYNC_TOKEN',
              );
              await next();
              return;
            }
            const limitRaw = getQueryString(ctx, 'limit');
            const claimRaw = getQueryString(ctx, 'claim');
            const limit = limitRaw ? Number.parseInt(limitRaw, 10) || 10 : 10;
            const claim = claimRaw !== '0' && claimRaw !== 'false';
            const jobs = await claimPendingRefreshJobs(db, limit, claim);
            sendJson(ctx, { ok: true, count: jobs.length, jobs });
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        syncRefreshComplete: async (ctx, next) => {
          try {
            if (!(await isAuthorizedForSync(ctx))) {
              sendError(
                ctx,
                403,
                'SYNC_FORBIDDEN',
                '需要 rd_meegle_sync/root 角色或有效 RD_SYNC_TOKEN',
              );
              await next();
              return;
            }
            const body = getRequestBody(ctx);
            const requestId = String(
              body.requestId ??
                body.id ??
                getQueryString(ctx, 'requestId') ??
                ctx.action?.params?.filterByTk ??
                '',
            );
            const { requestId: _r, id: _i, ...rest } = body;
            const updated = await completeRefreshJob(db, requestId, rest, Date.now(), (await readSunsetState(db)).flags);
            if (!updated) {
              sendError(ctx, 404, 'REFRESH_REQUEST_NOT_FOUND', `未找到刷新任务：${requestId}`);
            } else {
              sendJson(ctx, { ok: true, request: updated });
            }
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },

        ...catalogActions(db),
        ...createPlmCoreActions(db),
        ...createPlmVaultAndP3Actions(db),
        ...createIpdEngineActions(db),
        ...createIpdOpsActions(db, {
          createEcrHook: async ({ issue, metadata, actor, note, transaction }) => {
            const targetMaterial = (
              metadata.suggestedEcrPayload.productCode ||
              issue.projectId ||
              issue.issueCode
            ).trim();
            const evalNote = [metadata.suggestedEcrPayload.evalNote, note?.trim()]
              .filter(Boolean)
              .join(' | ')
              .slice(0, 600);
            const createdEcr = await createEcr(
              db,
              {
                title: metadata.suggestedEcrPayload.title.slice(0, 200),
                reasonType: metadata.suggestedEcrPayload.reasonType,
                targetMaterials: [targetMaterial],
                evalNote,
                submitImmediately: true,
              },
              actor,
              Date.now(),
              transaction,
            );
            return { ecrNo: createdEcr.ecrNo };
          },
        }),
        ...createOptimizationActions(db),
        ...createDrawingPkgActions(db),
        ...createWave2Actions(db),
        ...createWave3Actions(db),
        ...createWave4Actions(db),
        ...createV2272Actions(db),
        ...createProductWorkbenchActions(db),
        ...createTechTreeActions(db),
        ...createMcpActions(db, { readCache: this.readCache }),
        ...createTestMgmtActions(db),

        // ---- Strictly Zero-PII Hub Summary ----
        hubSummary: async (ctx, next) => {
          try {
            if (!(await isAuthorizedForHubSummary(ctx))) {
              sendError(
                ctx,
                401,
                'UNAUTHORIZED',
                '需要有效的 RD_HUB_SUMMARY_TOKEN 或已登录的研发工作台会话',
              );
              await next();
              return;
            }
            const [snapshot, plm] = await Promise.all([
              buildSnapshotFromDb(ctx.state.currentUser?.id ? await viewerDatabase(ctx, db) : db),
              getPlmHubSummaryCounters(db),
            ]);
            const appBaseUrl = (
              process.env.RD_APP_BASE_URL ??
              process.env.APP_PUBLIC_PATH ??
              `${getOrgConfig().defaultHostUrl}/rd-workbench`
            ).trim();
            sendJson(ctx, buildZeroPiiHubSummary(snapshot, appBaseUrl, plm));
          } catch (err) {
            handleActionError(ctx, err);
          }
          await next();
        },
    });
    const actions = createActions(this.db);
    const enabled = new Set<string>(LOGGED_IN_ACTIONS);
    const mcpDirectActions = new Set<string>(MCP_ALL_ACTION_NAMES);
    const ipdQueries = new Set(['ipdTemplates', 'ipdEmployeeDirectory', 'ipdWeeklyHistory', 'ipdProjectDetail', 'ipdTrEvaluate',
      'ipdTasksList', 'ipdIssuesList', 'ipdTimesheetList', 'ipdTimesheetSummary', 'ipdTimesheetDepartmentsList', 'ipdTimesheetMonthly', 'ipdTimesheetExport',
      'ipdRequirementsList', 'ipdRisksList', 'ipdReviewFlowsList', 'ipdReviewCriteriaList', 'ipdScheduleWeeklyLoad']);
    for (const [name, handler] of Object.entries(actions)) {
      if (!enabled.has(name)) {
        actions[name] = mcpDirectActions.has(name)
          ? handler
          : this.readCache.wrap(name, handler, this.db);
        continue;
      }
      if (name.startsWith('access') && name !== 'accessProfileMe' &&
          process.env.RD_ACCESS_ADMIN_ENABLED !== 'true') {
        delete actions[name];
        continue;
      }
      const guardedHandler = mcpDirectActions.has(name)
        ? handler
        : this.readCache.wrap(name, handler, this.db);
      actions[name] = async (ctx, next) => {
        const user = ctx.state?.currentUser;
        if (name === 'plmVaultUploadChunk' && user && !user.isGuest && !user.id) {
          return sendError(ctx, 403, 'UPLOAD_OWNER_MISMATCH', '当前账号与上传任务不匹配');
        }
        if (!user?.id || user.isGuest || !String(user.id).trim()) {
          return sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
        }
        if (name.startsWith('ipd') && !ipdQueries.has(name)) {
          const access = await requireWorkbenchWriteAccess(ctx, this.db, name);
          if (!access.ok) return;
          const assigned = await loadUserRolesFromDb(ctx, user.id);
          const verified = access.roles.filter(role => assigned.includes(role));
          if (name === 'ipdNodeUpdate') {
            ctx.state.nodeEditRole = verified.find(role => WORKBENCH_WRITE_ALLOWED_ROLES.some(r => r === role));
          }
          if (name === 'ipdProjectRematch' || name === 'ipdProjectRematchRollback') {
            ctx.state.rematchRole = ACCESS_CONTROL_ADMIN_ROLES.find(role => verified.includes(role));
            if (!ctx.state.rematchRole) return sendError(ctx, 403, 'FORBIDDEN_WRITE_ROLE', '仅管理员可重匹配或回滚项目流程');
          }
          if (name === 'ipdProjectSchedule') {
            ctx.state.scheduleRole = verified.find(role => computeWorkbenchCapabilities([role]).capabilities.canFreezeBaseline);
            if (!ctx.state.scheduleRole) return sendError(ctx, 403, 'FORBIDDEN_WRITE_ROLE', '需要项目基线管理权限');
          }
          if (!verified.length) {
            return sendError(ctx, 403, 'FORBIDDEN_WRITE_ROLE', '无法核验当前角色');
          }
        }
        // The static blueprint has its own verified role check and reads no project data.
        if (mcpDirectActions.has(name) || name === 'systemOverview') return guardedHandler(ctx, next);
        let db: Database;
        try {
          db = await viewerDatabase(ctx, this.db);
        } catch (err) {
          if (err instanceof AccessControlError) return sendError(ctx, err.status, err.code, err.message);
          throw err;
        }
        const scope = projectScope(db);
        if (!scope) return guardedHandler(ctx, next);
        // Some action families prefer ctx.db over the injected database. Keep both
        // references request-local, without changing the host's downstream context.
        const scopedContext = new Proxy(ctx, {
          get: (target, key) => key === 'db' ? db : Reflect.get(target, key),
        });
        const run = this.readCache.wrap(name, createActions(db)[name], db);
        const deny = () => sendError(ctx, 403, 'PROJECT_FORBIDDEN', '无权访问该研发项目或关联记录');
        try {
          await run(scopedContext, async () => {
            if (scope.denied) deny();
            await next();
          });
        } finally {
          if (scope.denied) deny();
        }
      };
    }
    if (Object.hasOwn(actions, 'mcp')) actions.mcp = tagMcpAction(actions.mcp);
    this.app.resourcer.define({ name: 'rdWorkbench', actions });
    this.app.acl.allow('rdWorkbench', [...enabled].filter(name => Object.hasOwn(actions, name)), 'loggedIn');
    this.app.acl.allow('rdWorkbench', [...TOKEN_OR_ROLE_ACTIONS, ...PUBLIC_CALLBACK_ACTIONS], 'public');
    // Security redline: expose governed non-sensitive collections strictly read-only
    // (`list`, `get`) for loggedIn & official MCP; NEVER grant create/update/destroy on REST.
    // Sensitive/personal/soft-deleted/audit collections (rd_ipd_timesheets, rd_saved_views,
    // rd_approval_delegations, rd_feishu_approval_cards, rd_comments, rd_workbox_audit_logs,
    // rd_escalation_logs) are excluded from loggedIn REST.
    // All writes MUST go through Zod-validated, role/SoD/lock-guarded `rdWorkbench:*` actions.
    // Native list/get bypass the custom action handlers. Scope the host query before
    // counting or paging, and never grant this optional route without middleware.
    const resourcer = this.app.resourcer;
    if (typeof resourcer.use === 'function') {
      resourcer.use(async (ctx: ActionContext, next: () => Promise<void>) => {
        const table = ctx.action?.resourceName;
        if (!projectCollection(table) || !['list', 'get'].includes(ctx.action.actionName)) return next();
        if (!ctx.state.currentUser?.id || ctx.state.currentUser.isGuest) {
          return sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
        }
        const db = await viewerDatabase(ctx, this.db);
        if (projectScope(db)) {
          const rows = await db.getCollection(table)!.model.findAll({ attributes: ['id'], raw: true });
          const ids = rows.map(row => row.id);
          const params = ctx.action.params;
          if (params.filterByTk != null && !ids.some(id => String(id) === String(params.filterByTk))) {
            return sendError(ctx, 403, 'PROJECT_FORBIDDEN', '无权访问该研发项目或关联记录');
          }
          params.filter = { $and: [params.filter ?? {}, { id: { $in: ids } }] };
        }
        await next();
      });
    }
    for (const readonlyCol of READONLY_REST_COLLECTION_NAMES) {
      if (projectCollection(readonlyCol) && typeof resourcer.use !== 'function') continue;
      if (readonlyCol !== 'rd_insights_issues' && process.env.RD_GOVERNED_READS !== 'true') continue;
      this.app.acl.allow(readonlyCol, ['list', 'get'], 'loggedIn');
    }

    // 4. Container restart / hot-upgrade hook: ensure scale indexes & idempotent upgrade seeds run on app afterStart
    if (!this.lifecycleHooksRegistered && typeof this.app.on === 'function') {
      this.lifecycleHooksRegistered = true;
      this.app.on('afterLoad', () => this.afterLoad());
      this.app.on('beforeStart', () => this.beforeStart());
      this.app.on('afterStart', async () => {
        try {
          await this.afterStart();
        } catch (err) {
          this.app.log?.warn?.(
            `[@soundworkbench/plugin-rd] afterStart bootstrap warning: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      });
    }
  }

  async install(): Promise<void> {
    await this.runIdempotentBootstrap();
  }

  private async startWorkbench(): Promise<void> {
    this.registerShell();
    await this.runIdempotentBootstrap();
    // Join the same in-flight request and TTL cache as the planning action.
    if (!this.disabled) void getPlanningBundle().catch(() => {
      this.app.log?.warn?.('研发规划预热失败，首次访问时将重新加载');
    });
  }

  async afterEnable(): Promise<void> {
    this.disabled = false;
    await this.startWorkbench();
  }

  async upgrade(): Promise<void> {
    await this.runIdempotentBootstrap();
  }

  afterLoad(): void {
    this.registerShell();
  }

  beforeStart(): void {
    this.registerShell();
  }

  async afterStart(): Promise<void> {
    if (this.disabled) return;
    await this.startWorkbench();
  }

  async afterDisable(): Promise<void> {
    this.disabled = true;
    this.readCache.clear();
    this.snapshots.clear();
    this.unregisterShell?.();
    this.unregisterShell = undefined;
  }

  async remove(): Promise<void> {}
}

export default PluginRdWorkbenchServer;
