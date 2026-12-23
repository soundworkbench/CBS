import { Plugin } from '@nocobase/server';
import { recoverStaleRoleHeader } from '../../../workbench-shell/src/server/roles';
import {
  serverBlueprintRegistry, serverMcpRegistry, serverNotifications, serverWorkbenchRegistry,
} from '../../../workbench-shell/src/shared/server-registry';
import { CRM_WORKBENCH_REGISTRATION } from '../shared/shell-domain';
import { CRM_BLUEPRINT_SPEC } from './blueprint';
import { createActorReader, readGrants, userId } from './access';
import {
  accessAction,
  CRM_WORKBENCH_ACTIONS,
  crmMcpProvider,
  guardResources,
  leadActions,
  RESOURCE,
} from './actions';
import { createDbLeaderResolver, createDbOwnerScopeResolver, createSequelizeSqlAdapter } from './lead-db';
import { CRM_LEAD_COLLECTIONS, ensureLeadSchema } from './lead-schema';
import { createLeadService } from './lead-service';
import { CRM_COLLECTIONS, ensureCrmSchema } from './schema';

export { CRM_BLUEPRINT_SPEC };
export { requireApproval, requireRecordAccess, requireWritable } from './access';
export { CRM_LEAD_COLLECTIONS, ensureLeadSchema } from './lead-schema';
export { createLeadService } from './lead-service';

export default class CrmServer extends Plugin {
  private readonly cleanup: Array<() => void> = [];

  async beforeLoad() {
    for (const table of [...CRM_COLLECTIONS, ...CRM_LEAD_COLLECTIONS]) {
      if (!this.db.getCollection(table.name)) this.db.collection(table);
    }
  }

  async load() {
    await ensureCrmSchema(this.db);
    await ensureLeadSchema(this.db);
    const lookup = serverNotifications(this.app);
    const read = createActorReader(this.db, id => lookup.resolveUserChannelIdentity(id, 'feishu'));
    const leads = createLeadService({
      sql: createSequelizeSqlAdapter(this.db),
      leaderResolver: createDbLeaderResolver(this.db),
      ownerScopeResolver: createDbOwnerScopeResolver(this.db),
    });
    this.app.acl.use(guardResources);
    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === RESOURCE) {
        await recoverStaleRoleHeader(ctx, id => readGrants(this.db, userId(id)));
      }
      return next();
    }, { tag: 'crm-role-recovery', after: 'auth', before: 'setCurrentRole' });
    this.app.resourceManager.define({
      name: RESOURCE,
      only: [...CRM_WORKBENCH_ACTIONS],
      actions: {
        access: accessAction(read),
        ...leadActions(read, leads),
      },
    });
    this.app.acl.allow(RESOURCE, [...CRM_WORKBENCH_ACTIONS], 'loggedIn');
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
