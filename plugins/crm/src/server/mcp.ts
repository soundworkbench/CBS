import { serverBlueprintRegistry, type McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { entryRoles } from '../shared/roles';
import { authorizeCrm } from './auth';
import type { CrmApp, CrmDatabase } from './host';

export function crmBlueprintProvider(app: CrmApp, db: CrmDatabase): McpToolProvider {
  return {
    domainId: 'crm', namespacePrefixes: ['crm_'],
    canAccess: actor => actor.roles.some(role => entryRoles.includes(role)),
    tools: [{
      name: 'crm_blueprint_summary', description: '读取销售工作台系统蓝图的规划与验证统计', tier: 'read',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async execute(args, { actor, signal }) {
        if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) {
          throw new Error('Invalid arguments');
        }
        signal.throwIfAborted();
        await authorizeCrm(db, {
          currentUser: { id: actor.userId }, currentRole: '__union__', currentRoles: actor.roles,
        }, { action: 'enter' });
        signal.throwIfAborted();
        return serverBlueprintRegistry(app).listSummaries().find(item => item.id === 'crm');
      },
    }],
  };
}
