import { Plugin } from '@nocobase/server';
import { recoverStaleRoleHeader } from '../../../workbench-shell/src/server/roles';
import {
  serverBlueprintRegistry, serverMcpRegistry, serverNotifications, serverWorkbenchRegistry,
} from '../../../workbench-shell/src/shared/server-registry';
import { CRM_WORKBENCH_REGISTRATION } from '../shared/shell-domain';
import { CRM_BLUEPRINT_SPEC } from './blueprint';
import { createActorReader, readGrants, userId } from './access';
import { createUnionReader } from './account-people';
import { createAccountService } from './account-service';
import { accessAction, accountActions, crmMcpProvider, guardResources, leadActions, RESOURCE } from './actions';
import { createLeadService } from './lead-service';
import { registerLeadSla } from './lead-settings';
import { createLeadSlaMonitor } from './lead-sla';
import {
  ACCOUNT_COLLECTIONS, CRM_COLLECTIONS, ensureCrmSchema, LEAD_COLLECTIONS, verifyAccountSchema, verifyLeadSchema,
} from './schema';

export { CRM_BLUEPRINT_SPEC };
export { requireApproval, requireRecordAccess, requireWritable } from './access';

export default class CrmServer extends Plugin {
  private readonly cleanup: Array<() => void> = [];

  async beforeLoad() {
    for (const table of [...CRM_COLLECTIONS, ...LEAD_COLLECTIONS, ...ACCOUNT_COLLECTIONS]) {
      if (!this.db.getCollection(table.name)) this.db.collection(table);
    }
  }

  async load() {
    await ensureCrmSchema(this.db);
    await verifyLeadSchema(this.db);
    await verifyAccountSchema(this.db);
    const lookup = serverNotifications(this.app);
    const identity = (id: string) => lookup.resolveUserChannelIdentity(id, 'feishu');
    const read = createActorReader(this.db, identity);
    const accounts = createAccountService(this.db, read, {
      unionId: createUnionReader(this.db, identity), notify: message => lookup.send(message),
    });
    const leads = createLeadService(this.db, read, {
      bindAccount: accounts.bindAccount, dedupSources: { accounts: accounts.matchPhone },
    });
    this.app.acl.use(guardResources);
    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === RESOURCE) {
        await recoverStaleRoleHeader(ctx, id => readGrants(this.db, userId(id)));
      }
      return next();
    }, { tag: 'crm-role-recovery', after: 'auth', before: 'setCurrentRole' });
    const actions = { access: accessAction(read), ...leadActions(read, leads), ...accountActions(read, accounts) };
    this.app.resourceManager.define({ name: RESOURCE, only: Object.keys(actions), actions });
    this.app.acl.allow(RESOURCE, Object.keys(actions), 'loggedIn');
    this.unregister();
    this.cleanup.push(serverWorkbenchRegistry(this.app).register(CRM_WORKBENCH_REGISTRATION));
    this.cleanup.push(serverBlueprintRegistry(this.app).register(CRM_BLUEPRINT_SPEC));
    this.cleanup.push(serverMcpRegistry(this.app).register(crmMcpProvider(read)));
    this.cleanup.push(registerLeadSla(this.db));
    const monitor = createLeadSlaMonitor(this.db, read, { notify: message => lookup.send(message) });
    this.cleanup.push(() => monitor.stop());
    monitor.start();
  }

  private unregister() {
    for (const remove of this.cleanup.splice(0)) remove();
  }

  async afterDisable() {
    this.unregister();
  }
}
