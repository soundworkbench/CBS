import { Plugin } from '@nocobase/server';
import { serverWorkbenchRegistry } from '../../../workbench-shell/src/shared/server-registry';
import {
  createQmsPendingCountAdapter,
  createQmsSearchAdapter,
  registerQmsNavigation,
} from '../shared/shell-domain';
import {
  attachQmsAuditImmutabilityHooks,
  ensureQmsTables,
  registerQmsCollections,
} from './access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from './actions';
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
  requireQmsRole,
  resolveTrustedQmsActor,
} from './access-control';
export { buildDefaultQmsBlueprintHtml, resolveQmsBlueprintHtml, setQmsBlueprintProvider } from './blueprint';
export { createQmsActions, createQmsRestGuardMiddleware } from './actions';
export {
  closeCapaRecord,
  createCapaRecord,
  createNcrRecord,
  escalateNcrToCapaRecord,
  getCapaDetail,
  getNcrDetail,
  getQmsDashboardSummary,
  getQmsPendingSummary,
  listCapaRecords,
  listNcrRecords,
  searchQmsRecords,
  submitMrbReviewRecord,
  updateCapaRecord,
  updateNcrRecord,
  voidNcrRecord,
} from './qms-service';

export default class PluginQmsWorkbench extends Plugin {
  private unregisterShell?: () => void;

  async beforeLoad() {
    registerQmsCollections(this.db);
  }

  async load() {
    registerQmsCollections(this.db);
    attachQmsAuditImmutabilityHooks(this.db);
    await ensureQmsTables(this.db, this.app?.log);

    const actions = createQmsActions(this.db);
    this.app.resourcer.define({
      name: 'qmsWorkbench',
      actions,
    });
    this.app.acl.allow('qmsWorkbench', Object.keys(actions), 'loggedIn');

    if (typeof this.app.resourcer.use === 'function') {
      this.app.resourcer.use(createQmsRestGuardMiddleware(this.db));
    }

    this.unregisterShell?.();
    this.unregisterShell = registerQmsNavigation(serverWorkbenchRegistry(this.app), {
      searchAdapter: createQmsSearchAdapter({
        extraProvider: (query, signal) => searchQmsRecords(this.db, query, signal),
      }),
      pendingCountAdapter: createQmsPendingCountAdapter({
        fetcher: () => getQmsPendingSummary(this.db),
      }),
    });
  }

  async afterDisable() {
    this.unregisterShell?.();
    this.unregisterShell = undefined;
  }
}
