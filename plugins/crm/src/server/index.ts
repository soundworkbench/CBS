import { Plugin } from '@nocobase/server';
import { serverBlueprintRegistry, serverMcpRegistry, serverWorkbenchRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { recoverStaleRoleHeader } from '../../../workbench-shell/src/server/roles';
import { crmRegistration } from '../shared/shell-domain';
import { authorizeCrm, readGrants } from './auth';
import { buildCrmBlueprintSpec } from './blueprint';
import { crmBlueprintProvider } from './mcp';
import { upgradeCrm } from './schema';

export default class PluginCrm extends Plugin {
  private unregisterMcp?: () => void;
  private unregisterShell?: () => void;
  private unregisterBlueprint?: () => void;

  async install() { await this.upgrade(); }
  async upgrade() { await upgradeCrm(this.db); }

  async load() {
    const { app, db } = this;
    const name = 'crmWorkbench';
    app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === name && !ctx.state.currentUser?.isGuest) {
        await recoverStaleRoleHeader(ctx, id => readGrants(db, id));
      }
      await next();
    }, { tag: 'crm-role-recovery', after: 'auth', before: 'setCurrentRole' });

    app.resourceManager.define({
      name, actions: {
        async access(ctx) {
          await authorizeCrm(db, ctx.state, { action: 'enter' });
          ctx.set('Cache-Control', 'private, no-store');
          ctx.withoutDataWrapping = true;
          ctx.body = { data: { canAccess: true } };
        },
      },
    });
    app.acl.allow(name, ['access'], 'loggedIn');
    this.unregisterMcp?.();
    this.unregisterShell?.();
    this.unregisterBlueprint?.();
    this.unregisterShell = serverWorkbenchRegistry(app).register(crmRegistration);
    this.unregisterBlueprint = serverBlueprintRegistry(app).register(buildCrmBlueprintSpec());
    this.unregisterMcp = serverMcpRegistry(app).register(crmBlueprintProvider(app, db));
  }

  async afterDisable() {
    this.unregisterMcp?.();
    this.unregisterShell?.();
    this.unregisterBlueprint?.();
    this.unregisterMcp = this.unregisterShell = this.unregisterBlueprint = undefined;
  }
}
