import type { Database } from '@nocobase/database';
import { Plugin, type ActionContext } from '@nocobase/server';
import { activeRoleScope, type RoleState } from '../../../workbench-shell/src/server/roles';
import {
  serverBlueprintRegistry,
  serverMcpRegistry,
  serverWorkbenchRegistry,
} from '../../../workbench-shell/src/shared/server-registry';
import { QMS_BLUEPRINT_SPEC } from '../shared/blueprint';
import {
  createQmsPendingCountAdapter,
  createQmsSearchAdapter,
  registerQmsNavigation,
} from '../shared/shell-domain';
import {
  attachQmsAuditImmutabilityHooks,
  ensureQmsTables,
  registerQmsCollections,
  toPlainRow,
} from './access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from './actions';
import { createQmsMcpPolicyMiddleware, createQmsMcpProvider } from './mcp/qmsMcpProvider';
import { registerQmsPlatformSettings } from './platform-settings';
import { hostPlmBridge } from './plm-bridge';
import { DOC_RELEASED, publishPlmRelease } from './plm-bridge/training';
import { getQmsPendingSummary, searchQmsRecords } from './qms-service';

export {
  MAX_PG_IDENTIFIER_BYTES,
  QMS_AUDIT_CONSTRAINT_NAMES,
  QMS_AUDIT_DDL_STATEMENTS,
  QMS_AUDIT_INDEX_NAMES,
  QMS_AUDIT_TRIGGER_NAMES,
  QMS_CORE_COLLECTIONS,
  QMS_CORE_CONSTRAINT_NAMES,
  QMS_CORE_INDEX_NAMES,
  QMS_RESTRICTED_REST_COLLECTIONS,
  QmsAccessError,
  appendQmsAuditLog,
  attachQmsAuditImmutabilityHooks,
  buildAllQmsDdlStatements,
  buildQmsAuditDdlStatements,
  buildQmsCoreDdlStatements,
  ensureQmsTables,
  listQmsAuditLogs,
  qmsAuditLogsCollection,
  queryCanonicalDbRoles,
  registerQmsCollections,
  rejectQmsAuditMutation,
  requireQmsAction,
  requireQmsRole,
  resolveTrustedQmsActor,
} from './access-control';
export { buildDefaultQmsBlueprintHtml, resolveQmsBlueprintHtml, setQmsBlueprintProvider } from './blueprint';
export { QMS_BLUEPRINT_SPEC } from '../shared/blueprint';
export { canonicalizeJson, computeProofSha256, verifyProofRecord } from './services/decisionProof';
export { createQmsActions, createQmsRestGuardMiddleware } from './actions';
export {
  cancelScarRecord,
  closeCapaRecord,
  closeScarRecord,
  createCapaRecord,
  createNcrRecord,
  createScarRecord,
  escalateNcrToCapaRecord,
  exportTrainingEvidence,
  getCapaDetail,
  getNcrDetail,
  getQmsDashboardSummary,
  getQmsPendingSummary,
  getScarDetail,
  getTrainingMatrix,
  issueScarRecord,
  listCapaRecords,
  listNcrRecords,
  listScarRecords,
  listTrainingSubscriptions,
  listTrainingTasks,
  publishTrainingDoc,
  recordScarLotResult,
  recordSupplierReplyRecord,
  reviewScarRecord,
  searchQmsRecords,
  signTrainingTask,
  submitMrbReviewRecord,
  updateCapaRecord,
  updateNcrRecord,
  upsertTrainingSubscription,
  voidNcrRecord,
} from './qms-service';

async function recoverQmsRoleHeader(ctx: ActionContext, db: Database) {
  const headers = ctx.headers ?? ctx.request?.headers;
  const state = ctx.state as RoleState & { currentUser?: { id?: unknown; isGuest?: boolean } };
  const user = state?.currentUser;
  const userId = user?.id;
  const requested = headers?.['x-role'];
  if (!headers || user?.isGuest || (typeof userId !== 'string' && typeof userId !== 'number') ||
      !String(userId).trim() || /^(anonymous|guest)$/i.test(String(userId).trim()) ||
      activeRoleScope(state).isApiKey ||
      requested === 'anonymous' || requested === '__union__' ||
      state?.attachRoles?.some(({ name }) => name === requested)) return;

  // Only repair host role selection. QMS actions independently verify database membership.
  let rows: unknown[];
  try {
    const repo = db.getRepository?.('rolesUsers');
    rows = repo
      ? await repo.find({ filter: { userId }, fields: ['roleName', 'default'], raw: true })
      : await db.getCollection('rolesUsers')?.model.findAll({ where: { userId } }) ?? [];
  } catch {
    // Leave the host's checks intact when the grant lookup is unavailable.
    return;
  }
  const grants = rows.map(toPlainRow).filter(
    (row): row is { roleName: string; default?: boolean } =>
      typeof row.roleName === 'string' && !!row.roleName.trim(),
  );
  if (grants.some(({ roleName }) => roleName === requested)) return;
  const fallback = grants.find((grant) => grant.default === true) ?? grants[0];
  if (fallback) headers['x-role'] = fallback.roleName;
  else delete headers['x-role'];
}

export default class PluginQmsWorkbench extends Plugin {
  private unregisterShell?: () => void;
  private unregisterMcp?: () => void;
  private unregisterBlueprint?: () => void;
  private unregisterSettings?: () => void;

  private readonly onDocReleased = async (payload: unknown) => {
    try {
      await publishPlmRelease(this.db, payload);
    } catch {
      this.app.log?.warn?.('PLM 图档派发失败，请从培训签收页补拉');
    }
  };

  async beforeLoad() {
    registerQmsCollections(this.db);
  }

  async load() {
    registerQmsCollections(this.db);
    attachQmsAuditImmutabilityHooks(this.db);
    await ensureQmsTables(this.db, this.app?.log);

    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === 'qmsWorkbench') await recoverQmsRoleHeader(ctx, this.db);
      return next();
    }, { tag: 'qms-workbench-stale-role-recovery', after: 'auth', before: 'setCurrentRole' });
    this.app.resourceManager.use(createQmsMcpPolicyMiddleware(this.db),
      { tag: 'qms-workbench-mcp-policy', after: 'auth', before: 'setCurrentRole' });

    this.app.off?.(DOC_RELEASED, this.onDocReleased);
    this.app.on?.(DOC_RELEASED, this.onDocReleased);
    const actions = createQmsActions(this.db, ctx => hostPlmBridge(this.app, ctx));
    this.app.resourcer.define({
      name: 'qmsWorkbench',
      actions,
    });
    this.app.acl.allow('qmsWorkbench', Object.keys(actions), 'loggedIn');

    if (typeof this.app.resourcer.use === 'function') {
      this.app.resourcer.use(createQmsRestGuardMiddleware(this.db));
    }

    this.unregisterSettings?.();
    this.unregisterSettings = registerQmsPlatformSettings(this.db);
    this.unregisterShell?.();
    this.unregisterShell = registerQmsNavigation(serverWorkbenchRegistry(this.app), {
      searchAdapter: createQmsSearchAdapter({
        extraProvider: (query, signal) => searchQmsRecords(this.db, query, signal),
      }),
      pendingCountAdapter: createQmsPendingCountAdapter({
        fetcher: (actor) => getQmsPendingSummary(this.db, actor?.userId),
      }),
    });
    this.unregisterMcp?.();
    this.unregisterMcp = serverMcpRegistry(this.app).register(createQmsMcpProvider(this.db));
    this.unregisterBlueprint?.();
    this.unregisterBlueprint = serverBlueprintRegistry(this.app).register(QMS_BLUEPRINT_SPEC);
  }

  async afterDisable() {
    this.unregisterSettings?.();
    this.unregisterSettings = undefined;
    this.unregisterBlueprint?.();
    this.unregisterBlueprint = undefined;
    this.unregisterMcp?.();
    this.unregisterMcp = undefined;
    this.app.off?.(DOC_RELEASED, this.onDocReleased);
    this.unregisterShell?.();
    this.unregisterShell = undefined;
  }
}
