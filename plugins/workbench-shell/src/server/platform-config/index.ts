import { z } from 'zod';
import type { Handler, HostApp } from '../index';
import { createMcpKeys, McpError, type McpDatabase } from '../mcp-keys';
import { changeInput, configFilter, configKey, ConfigError, createPlatformConfigService, requireAccess, rollbackInput } from './service';
import { registerPlatformCollections } from './store';

export { createPlatformConfigService, ConfigError } from './service';
export { platformTables, syncPlatformConfigs } from './store';
export { platformConfigRegistry } from '../../shared/server-registry';

const names = ['platformConfigRuntime', 'platformConfigList', 'platformConfigChange',
  'platformConfigHistory', 'platformConfigRollback'] as const;

export function registerPlatformConfigs(app: HostApp, db: McpDatabase) {
  registerPlatformCollections(db);
  const keys = createMcpKeys(db);
  const action = (name: typeof names[number]): Handler => async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    const state = ctx.state;
    if (!state || state.currentUser?.id == null) return ctx.throw(401, 'Sign in to continue');
    const userId = String(state.currentUser.id);
    const write = name === 'platformConfigChange' || name === 'platformConfigRollback';
    if (ctx.request.method !== (write ? 'POST' : 'GET')) return ctx.throw(405, 'Method not allowed');
    if (write && (state.readOnly || state.isReadOnly || state.perspective || state.isPerspective || state.impersonatedBy)) {
      return ctx.throw(403, 'Read-only session');
    }
    const run = async (tx?: object) => {
      const actor = await keys.identity(userId, state, tx);
      const service = createPlatformConfigService(db, tx);
      const query = ctx.query ?? {};
      if (name === 'platformConfigList') return service.list(configFilter.parse(query).namespace, actor);
      if (write) {
        const input = ctx.action?.params?.values ?? ctx.request.body;
        return name === 'platformConfigChange'
          ? service.change({ ...changeInput.parse(input), actor, operation: 'change' })
          : service.rollback({ ...rollbackInput.parse(input), actor });
      }
      const { namespace, module } = configKey.parse(query);
      const history = name === 'platformConfigHistory';
      requireAccess(service.definition(namespace, module), actor, history);
      return history ? service.history(namespace, module) : service.get(namespace, module);
    };
    try {
      ctx.withoutDataWrapping = true;
      ctx.body = { data: write ? await db.sequelize.transaction(run) : await run() };
    } catch (error) {
      if (error instanceof z.ZodError) return ctx.throw(400, 'Invalid platform config input');
      if (error instanceof ConfigError || error instanceof McpError) return ctx.throw(error.status, error.message);
      throw error;
    }
    return next();
  };
  app.acl.allow('workbenchShell', [...names], 'loggedIn');
  return Object.fromEntries(names.map(name => [name, action(name)]));
}
