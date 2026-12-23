import type { Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import { isCrmRole } from '../shared/roles';
import { CrmDenied, previewAs, type ActorReader } from './access';
import { CRM_LEAD_COLLECTIONS } from './leads-schema';
import { LEADS_RESOURCE } from './leads-actions';
import { CRM_COLLECTIONS } from './schema';

export const RESOURCE = 'crmWorkbench';
const privateTables = new Set([
  ...CRM_COLLECTIONS.map(table => table.name),
  ...CRM_LEAD_COLLECTIONS.map(table => table.name),
]);

export const guardResources: Handler = async (ctx, next) => {
  const resource = ctx.action?.resourceName ?? '';
  const internal = resource.split('.').some(part => privateTables.has(part));
  if (internal || resource === RESOURCE || resource === LEADS_RESOURCE) {
    if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
    if (internal) ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

export function accessAction(read: ActorReader): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    const query = ctx.query ?? {};
    const preview = Object.hasOwn(query, 'previewUserId');
    if (ctx.request.method !== 'GET') {
      if (preview || ctx.state.impersonating) ctx.throw(403, 'IMPERSONATE_READONLY');
      ctx.throw(405, 'METHOD_NOT_ALLOWED');
    }
    if (Object.keys(query).some(key => key !== 'previewUserId')) ctx.throw(400, 'INVALID_QUERY');
    const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
    if (isApiKey || !activeRole || activeRole === 'anonymous') ctx.throw(403, 'CRM_ACCESS_DENIED');
    const roles = activeRole === '__union__' && Array.isArray(activeRoles)
      ? activeRoles.filter(isCrmRole) : [activeRole].filter(isCrmRole);
    try {
      const actor = await read(ctx.state.currentUser?.id, roles);
      actor.impersonating = ctx.state.impersonating === true;
      const effective = preview ? await previewAs(actor, query.previewUserId, read) : actor;
      ctx.body = { roles: effective.roles, readOnly: effective.impersonating || effective.roles.every(r => r === 'crm_viewer') };
    } catch (error) {
      if (error instanceof CrmDenied) ctx.throw(error.status, error.code);
      throw error;
    }
    return next();
  };
}

export function crmMcpProvider(read: ActorReader): McpToolProvider {
  return {
    domainId: 'crm', namespacePrefixes: ['crm_'],
    canAccess: actor => actor.roles.some(isCrmRole),
    tools: [{
      name: 'crm_my_access', tier: 'read', description: '查看自己的销售工作台角色',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async execute(args, { actor }) {
        if (Object.keys(args).length) throw new Error('INVALID_ARGUMENTS');
        const { roles } = await read(actor.userId, actor.roles);
        return { roles };
      },
    }],
  };
}
