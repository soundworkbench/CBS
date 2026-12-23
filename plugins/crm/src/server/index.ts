import { Plugin } from '@nocobase/server';
import { recoverStaleRoleHeader } from '../../../workbench-shell/src/server/roles';
import {
  serverBlueprintRegistry, serverMcpRegistry, serverNotifications, serverWorkbenchRegistry,
} from '../../../workbench-shell/src/shared/server-registry';
import { CRM_WORKBENCH_REGISTRATION } from '../shared/shell-domain';
import { CRM_BLUEPRINT_SPEC } from './blueprint';
import { createActorReader, readGrants, userId } from './access';
import {
  accessAction, crmMcpProvider, guardResources, LEAD_RESOURCE, leadActions, RESOURCE,
} from './actions';
import { CRM_LEAD_COLLECTIONS, ensureLeadSchema } from './leads-schema';
import { createLeadService } from './leads-service';
import { CRM_COLLECTIONS, ensureCrmSchema } from './schema';

export { CRM_BLUEPRINT_SPEC };
export {
  buildLeadScopeWhere, canAccessRecord, CrmDenied, CrmHttpError,
  requireApproval, requireCreateScope, requireRecordAccess, requireWritable,
} from './access';
export { CRM_LEAD_COLLECTIONS, CRM_LEAD_INDEX_NAMES, buildLeadDdlStatements, ensureLeadSchema } from './leads-schema';
export { createLeadService } from './leads-service';

export default class CrmServer extends Plugin {
  private readonly cleanup: Array<() => void> = [];

  async beforeLoad() {
    for (const table of [...CRM_COLLECTIONS, ...CRM_LEAD_COLLECTIONS]) {
      if (!this.db.getCollection(table.name)) this.db.collection(table);
    }
  }

  async upgrade() {
    await ensureCrmSchema(this.db);
    await ensureLeadSchema(this.db);
  }

  async load() {
    await ensureCrmSchema(this.db);
    await ensureLeadSchema(this.db);
    const lookup = serverNotifications(this.app);
    const read = createActorReader(this.db, id => lookup.resolveUserChannelIdentity(id, 'feishu'));
    const leads = createLeadService({ db: this.db });
    const leadHandlers = leadActions(read, leads);

    this.app.acl.use(guardResources);
    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === RESOURCE || ctx.action?.resourceName === LEAD_RESOURCE) {
        await recoverStaleRoleHeader(ctx, id => readGrants(this.db, userId(id)));
      }
      return next();
    }, { tag: 'crm-role-recovery', after: 'auth', before: 'setCurrentRole' });
    this.app.resourceManager.define({ name: RESOURCE, only: ['access'], actions: { access: accessAction(read) } });
    this.app.acl.allow(RESOURCE, ['access'], 'loggedIn');
    this.app.resourceManager.define({
      name: LEAD_RESOURCE,
      only: Object.keys(leadHandlers),
      actions: leadHandlers,
    });
    this.app.acl.allow(LEAD_RESOURCE, Object.keys(leadHandlers), 'loggedIn');
    this.unregister();
    this.cleanup.push(serverWorkbenchRegistry(this.app).register(CRM_WORKBENCH_REGISTRATION));
    this.cleanup.push(serverBlueprintRegistry(this.app).register(CRM_BLUEPRINT_SPEC));
    this.cleanup.push(serverMcpRegistry(this.app).register(crmMcpProvider(read)));
  }

  private unregister() {
    for (const remove of this.cleanup.splice(0)) remove();
  }

  async afterDisable() {
    this.unregister();
  }
}
