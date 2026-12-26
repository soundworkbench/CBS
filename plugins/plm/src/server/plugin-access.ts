import { PILOT_SHORTAGE_ACTION_NAMES } from './doc-rma-pilot/pilot-action-names';
import { planChangeActions } from './plan-change/actions';
import { ACCESS_CONTROL_ACTION_NAMES } from './access-control/actions';
import { PART_SELECTOR_ACTION_NAMES } from './part-selector/actions';
import { anonymousBomReader } from './plm-access';
import { PRE_RESEARCH_ACTION_NAMES } from './pre-research/actions';
import { PRE_RESEARCH_TABLES } from './db/ddl';
import { configActions } from './admin-config/actions';
import { hasRdAccount, isSignoffSession, personalActions } from './plm/signoff-access';
import { reminderActions } from './plm/signoff-actions';
import { MCP_READONLY_CONFIG_TABLES } from './admin-config/collections';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { forProjectViewer, projectScope, projectCollection } from './project-scope';
import { resolveSafeUserDisplayName } from './mcp/key-service';
import type { Plugin } from '@nocobase/server';
import { resolveTrustedAccessActor } from './access-control/auth-resolver';
import { AccessControlError } from './access-control/errors';
import { isPersonalReviewRequest, sendError } from './auth-helpers';
import { READONLY_REST_COLLECTION_NAMES } from './collections';
import { complaintActions, complaintSyncActions } from './ipd-ops/complaint-actions';
import { DRAWING_PKG_ACTION_NAMES } from './plugin-drawing-pkg-actions';
import { IPD_CALLBACK_ACTION_NAMES, IPD_LOGGED_IN_ACTION_NAMES } from './plugin-ipd-actions';
import { OPTIMIZATION_ACTIONS } from './plm-optimization/actions';
import { BATCH_SPEC_ACTIONS, PART_GOVERNANCE_ACTIONS } from './plm-media/actions';
import { WAVE2_LOGGED_IN_ACTION_NAMES, WAVE2_SCHEDULED_SYNC_ACTION_NAMES } from './plugin-wave2-actions';
import { WAVE3_CALLBACK_ACTION_NAMES, WAVE3_LOGGED_IN_ACTION_NAMES } from './plugin-wave3-actions';
import { V2272_LOGGED_IN_ACTION_NAMES, WAVE4_LOGGED_IN_ACTION_NAMES } from './plugin-wave4-actions';
import { PRODUCT_WORKBENCH_ACTION_NAMES } from './product-workbench/actions';
import { TECH_TREE_ACTION_NAMES } from './tech-tree/actions';
import { MCP_LOGGED_IN_ACTION_NAMES, MCP_TOKEN_ACTION_NAMES } from './mcp';
import { ALL_TEST_MGMT_ACTION_NAMES } from './test-mgmt/actions';
import { GIT_VAULT_ACTION_NAMES } from './git-vault/actions';
import { GIT_VAULT_COLLECTION_NAMES } from './git-vault/collections';
import { QMS_PRIVATE_TABLES } from './qms-bridge/schema';
import { QMS_BRIDGE_ACTION_NAMES, QMS_BRIDGE_READ_ROLES } from './qms-bridge';
import { SAP_RECTIFICATION_ACTION_NAMES } from '../shared/plm/sap-rectification';
import { queryCanonicalDbRoles } from './access-control/auth-resolver';

export const PROJECT_DELETION_ACTIONS = [
  'ipdProjectDelete', 'ipdProjectBatchDelete', 'ipdProjectRestore', 'ipdProjectRecycleBinList',
];

export const WORKBENCH_RESOURCE = 'plmWorkbench';
// Compatibility alias for at least seven days after release (keep until 2026-12-31 or later) for schedulers, scripts and cached clients.
export const LEGACY_WORKBENCH_RESOURCE = 'rdWorkbench';
export const WORKBENCH_RESOURCES = [WORKBENCH_RESOURCE, LEGACY_WORKBENCH_RESOURCE] as const;

const qmsBridgeActionSet = new Set<string>(QMS_BRIDGE_ACTION_NAMES);
const qmsBridgeRoleSet = new Set<string>(QMS_BRIDGE_READ_ROLES);

async function hasQmsBridgeAccount(ctx: ActionContext, db: Database): Promise<boolean> {
  const id = String(ctx.state?.currentUser?.id ?? '').trim();
  if (!id || ctx.state.currentUser?.isGuest || ctx.state.feishuOidcSignoff) return false;
  const result = await queryCanonicalDbRoles(db, id, ctx);
  return result.verifiedFromDb && !result.dbQueryFailed && result.roles.some(role => qmsBridgeRoleSet.has(role));
}

async function hasMeegleSyncAccount(ctx: ActionContext, db: Database): Promise<boolean> {
  const id = String(ctx.state?.currentUser?.id ?? '').trim();
  if (!id || ctx.state.currentUser?.isGuest || ctx.state.feishuOidcSignoff) return false;
  const result = await queryCanonicalDbRoles(db, id, ctx);
  return result.verifiedFromDb && !result.dbQueryFailed && result.roles.includes('rd_meegle_sync');
}

export const STATIC_BLUEPRINT_ACTIONS: readonly string[] = ['systemOverview', 'systemBlueprint', 'blueprintMedia'];

export const standupWritePolicies = new Map<string, 'ipd.write' | 'mcp.governance'>([
  ['ipdStandupFocusSave', 'mcp.governance'], ['ipdStandupScopeSave', 'mcp.governance'],
  ['ipdStandupItemMark', 'ipd.write'], ['ipdStandupItemQuickUpdate', 'ipd.write'],
  ['ipdStandupActionCreate', 'ipd.write'],
]);

export const LOGGED_IN_ACTIONS = [
  ...personalActions, ...reminderActions,
  ...configActions,
  ...PRE_RESEARCH_ACTION_NAMES,
  ...complaintActions,
  'meegleWritebackStatus', 'meegleWritebackToggle',
  'engineeringCatalog', 'snapshot', 'planningBundle', 'cbbShelf',
  'insightsList', 'insightsCreate', 'insightsUpdate',
  'systemOverview', 'requestRefresh', 'refreshStatus',
  'plmPartsCatalogTree', 'plmPartsUnifiedQuery',
  'plmOverview', 'plmParts', 'plmPartDetail', 'plmCreatePart', 'plmUpdatePart', 'plmWhereUsed',
  'plmBomSearch', 'plmBomCatalogTree', 'plmBom', 'plmBomDiff', 'plmBomLinkedDocs', 'plmEcns', 'plmCreateEcn', 'plmTransitionEcn',
  'plmBomRefDesBatchUpdate',
  ...PART_GOVERNANCE_ACTIONS,
  ...BATCH_SPEC_ACTIONS,
  ...OPTIMIZATION_ACTIONS,
  ...SAP_RECTIFICATION_ACTION_NAMES,
  'plmCadLock', 'plmSapSync',
  // P2 + P3 PLM Governance, Electronic Vault, Quality, Compliance & CAD Bridge actions
  'plmPartSimilar', 'plmPartRequests', 'plmPartRequestCreate', 'plmPartRequestReview',
  'plmBaselines', 'plmBaselineFreeze', 'plmBaselineDiff',
  'plmEmployeeDirectory', 'plmEcrs', 'plmEcrCreate', 'plmEcrUpdate', 'plmEcrTransition', 'plmEcrNodeSignoff', 'plmEcrNotifyPreview',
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
  'ipdIssuesList', 'ipdIssuesCreate', 'ipdIssuesUpdate', 'ipdIssuesDelete', ...PROJECT_DELETION_ACTIONS, 'ipdIssuesTransition', 'ipdIssuesEscalateEcr',
  'ipdTimesheetList', 'ipdTimesheetCreate', 'ipdTimesheetUpdate', 'ipdTimesheetDelete', 'ipdTimesheetSummary',
  'ipdTimesheetDepartmentsList', 'ipdTimesheetMonthly', 'ipdTimesheetExport', 'ipdTimesheetRemind',
  'ipdRequirementsList', 'ipdRequirementsCreate', 'ipdRequirementsUpdate', 'ipdRequirementsDelete',
  'ipdRisksList', 'ipdRisksCreate', 'ipdRisksUpdate', 'ipdRisksDelete', 'ipdRiskConvertToTask',
  'ipdWorkItemLinks', 'ipdWorkItemCloseCheck', 'ipdWorkItemHistory', 'ipdIssueDueRemindersRun',
  'ipdTaskDeriveIssue', 'ipdRiskDeriveIssue', 'ipdIssueDeriveRisk', 'ipdWorkItemDeriveTask',
  'ipdReviewFlowsList', 'ipdReviewCriteriaList', 'ipdScheduleWeeklyLoad', 'ipdRdDashboard',
  'ipdStandupBoardGet', ...standupWritePolicies.keys(),
  // PLM Structural Drawing Packages (vector red-stamping & sign-before-download)
  ...DRAWING_PKG_ACTION_NAMES,
  // Wave 2 (Part Master Enrichment, NPI Draft EBOM, CBB Tagging, Insights Reconciler & Quality Bulk Import)
  ...WAVE2_LOGGED_IN_ACTION_NAMES,
  // Wave 3 (Workbox, Power UX, Collab-Ops, Unified Defect Bridge, Feishu Approval, BOM Substitute & Firmware BOM)
  ...WAVE3_LOGGED_IN_ACTION_NAMES,
  // Wave 3C + Wave 4 + Wave 4B (12 modules, ZERO public actions)
  ...WAVE4_LOGGED_IN_ACTION_NAMES,
  'businessCasesTransition',
  ...V2272_LOGGED_IN_ACTION_NAMES,
  // Wave 1B Product Workbench + SSOT Tree & Controlled Product Images (ZERO public actions)
  ...PRODUCT_WORKBENCH_ACTION_NAMES,
  // Tech Tree SSOT + CBB/TRL linkage (ZERO public actions)
  ...TECH_TREE_ACTION_NAMES,
  // Personal MCP Self-Service & Team Governance (7 loggedIn browser actions; ZERO public key actions)
  ...MCP_LOGGED_IN_ACTION_NAMES,
  // Native Test Management (21 actions; ZERO public actions, ZERO hard-delete actions)
  ...ALL_TEST_MGMT_ACTION_NAMES,
  // QMS Bridge actions (strict RBAC + policy gate + audit; ZERO public actions)
  ...QMS_BRIDGE_ACTION_NAMES,
  // PLM Headless Bare Git+LFS Controlled Vault (11 actions; ZERO public actions)
  ...GIT_VAULT_ACTION_NAMES,
];

export const TOKEN_OR_ROLE_ACTIONS = [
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

export const PUBLIC_CALLBACK_ACTIONS = [
  ...IPD_CALLBACK_ACTION_NAMES,
  ...WAVE3_CALLBACK_ACTION_NAMES,
];

// Only handlers with configurable role checks need a policy snapshot. In particular, static
// blueprints and unrelated cached summaries must never depend on the platform config table.
export const PLM_POLICY_ACTIONS: ReadonlySet<string> = new Set([
  ...PILOT_SHORTAGE_ACTION_NAMES,
  ...planChangeActions,
  ...ACCESS_CONTROL_ACTION_NAMES,
  ...configActions, ...complaintActions, ...reminderActions, ...PART_SELECTOR_ACTION_NAMES,
  ...GIT_VAULT_ACTION_NAMES, ...QMS_BRIDGE_ACTION_NAMES, ...BATCH_SPEC_ACTIONS, ...ALL_TEST_MGMT_ACTION_NAMES,
  'mcpKeysList', 'mcpAdminKeysList', 'mcpAdminKeyRevoke', 'mcpAdminAuditList',
  ...TOKEN_OR_ROLE_ACTIONS, ...PUBLIC_CALLBACK_ACTIONS,
  'engineeringCatalog', 'meegleWritebackStatus', 'meegleWritebackToggle', 'syncSapInventory',
  'capacityBudgetUpsert', 'scheduleBaselineFreeze', 'bomReuseSnapshotSave', 'techTrlCreate', 'techTrlUpdate', 'techTrlDelete',
  'draftBomsCreate', 'draftBomsUpdate', 'draftBomsDelete', 'draftBomsFreeze', 'draftBomsImportCsv',
  'draftBomRowsCreate', 'draftBomRowsUpdate', 'draftBomRowsDelete', 'draftBomRowsReorder',
  'cbbTagMaterial', 'cbbBatchTagMaterials', 'plmComplianceBulkImport', 'plmAvlBulkImport',
  'commentsList', 'commentsDelete', 'escalationScanRun', 'unifiedDefectSync', 'feishuApprovalDispatch',
  'feishuSunsetControls', 'feishuSunsetUpdate', 'feishuSunsetReadiness',
  'plmEcrUpdate', 'plmEcrTransition', 'workboxSummary', 'commandPaletteSearch',
  'ipdNodeUpdate', 'ipdDeliverableBind', 'ipdPreReviewToggle', 'ipdFormalReviewStart', 'ipdFormalReviewSubmit',
  'ipdFormalReviewGet', 'ipdProjectTeamSave', 'ipdTrDecide', 'ipdFeishuCardSend',
  'ipdProjectRematch', 'ipdProjectRematchRollback', 'ipdReviewRolePolicySave', 'ipdReviewRolePolicyGet',
  'ipdTasksDelete', 'ipdIssuesDelete', ...PROJECT_DELETION_ACTIONS, 'ipdTasksCreate', 'ipdTasksUpdate',
  'ipdIssuesCreate', 'ipdIssuesUpdate', 'ipdIssuesTransition', 'ipdWorkItemHistory', 'ipdIssueDueRemindersRun',
  'ipdTimesheetList', 'ipdTimesheetCreate', 'ipdTimesheetUpdate', 'ipdTimesheetDelete', 'ipdTimesheetSummary',
  'ipdTimesheetMonthly', 'ipdTimesheetExport', 'ipdTimesheetRemind',
  'ipdRequirementsList', 'ipdRequirementsCreate', 'ipdRequirementsUpdate', 'ipdRequirementsDelete',
  'ipdRisksList', 'ipdRisksCreate', 'ipdRisksUpdate', 'ipdRisksDelete', 'ipdRiskConvertToTask',
  'ipdReviewFlowsList', 'ipdReviewCriteriaList', 'ipdScheduleWeeklyLoad', 'ipdRdDashboard',
  'ipdStandupBoardGet', ...standupWritePolicies.keys(),
]);

export async function viewerDatabase(ctx: ActionContext, db: Database, ipdNode = false) {
  const actor = await resolveTrustedAccessActor(ctx, db, ipdNode);
  const user = ctx.state.currentUser;
  return forProjectViewer(db, {
    userId: actor.userId,
    roles: actor.effectiveRoles,
    tenantId: String(ctx.state.tenantId ?? ''),
    displayName: user?.nickname || user?.username,
    loadDisplayName: () => resolveSafeUserDisplayName(db, actor.userId),
  });
}

export function registerReadAccess(plugin: Plugin) {
  // Security redline: expose governed non-sensitive collections strictly read-only
  // (`list`, `get`) for loggedIn & official MCP; NEVER grant create/update/destroy on REST.
  // Sensitive/personal/soft-deleted/audit collections (rd_ipd_timesheets, rd_saved_views,
  // rd_approval_delegations, rd_feishu_approval_cards, rd_comments, rd_workbox_audit_logs,
  // rd_escalation_logs) are excluded from loggedIn REST.
  // All writes MUST go through Zod-validated, role/SoD/lock-guarded `plmWorkbench:*` actions.
  // Native list/get bypass the custom action handlers. Scope the host query before
  // counting or paging, and never grant this optional route without middleware.
  const resourcer = plugin.app.resourcer;
  if (typeof resourcer.use === 'function') {
    resourcer.use(async (ctx: ActionContext, next: () => Promise<void>) => {
      const table = ctx.action?.resourceName;
      if (table === 'rd_ipd_formal_review_rounds' || table === 'rd_ipd_formal_review_items') {
        return sendError(ctx, 403, 'FORBIDDEN', '请通过正式评审动作访问');
      }
      if (table === 'rd_plan_change_requests') {
        return sendError(ctx, 403, 'FORBIDDEN', '请通过计划变更动作访问');
      }
      if (table === 'rd_ipd_project_team_members') {
        return sendError(ctx, 403, 'FORBIDDEN', '请通过项目团队动作访问');
      }
      if (Object.values(PRE_RESEARCH_TABLES).includes(table)) {
        return sendError(ctx, 403, 'FORBIDDEN', '无权访问');
      }
      if (QMS_PRIVATE_TABLES.includes(table)) {
        return sendError(ctx, 403, 'FORBIDDEN', '请通过 QMS 桥接动作访问');
      }
      if (MCP_READONLY_CONFIG_TABLES.includes(table)) {
        let actor;
        try {
          actor = await resolveTrustedAccessActor(ctx, plugin.db);
        } catch (error) {
          if (error instanceof AccessControlError && error.status === 401) {
            return sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
          }
        }
        if (!ctx.state.feishuOidcSignoff && actor?.rolesVerifiedFromDb && actor.effectiveRoles.includes('mcp_readonly') &&
            ['list', 'get'].includes(ctx.action.actionName)) return next();
        return sendError(ctx, 403, 'FORBIDDEN', '请通过配置中心访问');
      }
      // The blueprint handler authenticates guests and verifies its own DB role allowlist.
      const action = ctx.action?.actionName;
      const isWorkbench = (WORKBENCH_RESOURCES as readonly string[]).includes(table);
      if (isWorkbench && action === 'plmBomCatalogTree' && anonymousBomReader(ctx)) {
        return sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
      }
      const isQmsBridgeAction = isWorkbench && typeof action === 'string' && qmsBridgeActionSet.has(action);
      const needsAccount = table?.startsWith('rd_') || (isWorkbench &&
        !STATIC_BLUEPRINT_ACTIONS.includes(action) && action !== 'preResearchAccess' && LOGGED_IN_ACTIONS.includes(action) &&
        !personalActions.has(action) && !isPersonalReviewRequest(action, ctx));
      if (ctx.state?.currentUser?.id && needsAccount) {
        const allowed = isQmsBridgeAction
          ? await hasQmsBridgeAccount(ctx, plugin.db)
          : await hasRdAccount(ctx, plugin.db, isWorkbench ? action : undefined) ||
            (isWorkbench && (action === 'meegleWritebackStatus' || complaintSyncActions.includes(action))
              && await hasMeegleSyncAccount(ctx, plugin.db));
        if (!allowed) return sendError(ctx, 403, 'FORBIDDEN', '无研发工作台访问权限');
      }
      if (ctx.state?.currentUser?.id && table === 'workbenchShell' && action === 'search' && await isSignoffSession(ctx, plugin.db)) {
        return sendError(ctx, 403, 'FORBIDDEN', '无研发工作台访问权限');
      }
      if (!projectCollection(table) || !['list', 'get'].includes(ctx.action.actionName)) return next();
      if (!ctx.state.currentUser?.id || ctx.state.currentUser.isGuest) {
        return sendError(ctx, 401, 'UNAUTHENTICATED', '请先登录');
      }
      if (['rd_projects', 'rd_workflow_nodes', 'rd_ipd_tasks', 'rd_ipd_issues', 'rd_ipd_risks', 'rd_test_cases'].includes(table)) {
        const params = ctx.action.params;
        params.filter = { $and: [params.filter ?? {}, { deleted_at: { $is: null } }] };
      }
      const db = await viewerDatabase(ctx, plugin.db);
      if (table === 'rd_test_plan_runs') {
        const cases = await db.getCollection('rd_test_cases')!.model.findAll({
          attributes: ['id'], where: { deleted_at: null }, raw: true,
        });
        const params = ctx.action.params;
        params.filter = { $and: [params.filter ?? {}, { case_id: { $in: cases.map(c => c.id) } }] };
      }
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
    // The host may not have loaded the role yet. Only expose reads behind the DB check above.
    const reader = plugin.app.acl.getRole?.('mcp_readonly');
    for (const table of MCP_READONLY_CONFIG_TABLES) {
      plugin.app.acl.allow(table, ['list', 'get'], 'loggedIn');
      for (const action of ['list', 'get']) reader?.grantAction?.(table + ':' + action, {});
    }
    for (const table of GIT_VAULT_COLLECTION_NAMES) {
      for (const action of ['list', 'get']) reader?.grantAction?.(table + ':' + action, {});
    }
  }
  for (const readonlyCol of READONLY_REST_COLLECTION_NAMES) {
    if (projectCollection(readonlyCol) && typeof resourcer.use !== 'function') continue;
    if (readonlyCol !== 'rd_insights_issues' && process.env.RD_GOVERNED_READS !== 'true') continue;
    plugin.app.acl.allow(readonlyCol, ['list', 'get'], 'loggedIn');
  }

}
