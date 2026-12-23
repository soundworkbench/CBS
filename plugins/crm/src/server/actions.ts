import type { ActionContext, Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import { isCrmRole } from '../shared/roles';
import { CrmDenied, previewAs, type ActorReader, type CrmActor } from './access';
import { LeadError } from './lead-input';
import type { AccountService } from './account-service';
import type { LeadService } from './lead-service';
import { ACCOUNT_COLLECTIONS, CRM_COLLECTIONS, LEAD_COLLECTIONS } from './schema';

export const RESOURCE = 'crmWorkbench';
const privateTables = new Set([...CRM_COLLECTIONS, ...LEAD_COLLECTIONS, ...ACCOUNT_COLLECTIONS].map(table => table.name));

export const guardResources: Handler = async (ctx, next) => {
  const resource = ctx.action?.resourceName ?? '';
  const internal = resource.split('.').some(part => privateTables.has(part));
  if (internal || resource === RESOURCE) {
    requireLogin(ctx);
    if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
    if (internal) ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

function requireLogin(ctx: ActionContext) {
  const id = ctx.state.currentUser?.id;
  if (id === undefined || id === null || id === '') ctx.throw(401, 'UNAUTHENTICATED');
}

async function currentActor(ctx: ActionContext, read: ActorReader): Promise<CrmActor> {
  requireLogin(ctx);
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (isApiKey || !activeRole || activeRole === 'anonymous') throw new CrmDenied();
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole) : [activeRole].filter(isCrmRole);
  const actor = await read(ctx.state.currentUser?.id, roles);
  actor.impersonating = ctx.state.impersonating === true;
  const query = ctx.query ?? {};
  return Object.hasOwn(query, 'previewUserId') ? previewAs(actor, query.previewUserId, read) : actor;
}

function action(method: 'GET' | 'POST', run: (ctx: ActionContext) => Promise<unknown>): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== 'GET' || method !== 'GET') {
      if (Object.hasOwn(ctx.query ?? {}, 'previewUserId') || ctx.state.impersonating) ctx.throw(403, 'IMPERSONATE_READONLY');
    }
    if (ctx.request.method !== method) ctx.throw(405, 'METHOD_NOT_ALLOWED');
    try {
      ctx.body = await run(ctx);
    } catch (error) {
      if (error instanceof CrmDenied || error instanceof LeadError) ctx.throw(error.status, error.code);
      throw error;
    }
    return next();
  };
}

export function accessAction(read: ActorReader): Handler {
  return action('GET', async ctx => {
    if (Object.keys(ctx.query ?? {}).some(key => key !== 'previewUserId')) throw new LeadError(400, 'INVALID_QUERY');
    const { roles, productLines, impersonating } = await currentActor(ctx, read);
    return { roles, productLines, readOnly: impersonating || roles.every(role => role === 'crm_viewer') };
  });
}

const READS = ['leadGet', 'leadList', 'leadAnalytics', 'stageBoard'] as const;
const WRITES = ['suggestLead', 'createLead', 'updateLead', 'asrExtract', 'multimodalCapture', 'callbackMerge',
  'registryVerify', 'dedupCheck', 'scoreLead', 'routeLead', 'marketConfirm', 'leaderReassign', 'advanceStage', 'convertToDeal',
  'softDeleteLead', 'softDeleteLeads'] as const;

const ACCOUNT_READS = ['listAccounts', 'getAccount', 'accountTree', 'listContacts'] as const;
// The duplicate check carries a phone number and the reveal writes an audit entry, so neither is a GET.
const ACCOUNT_WRITES = ['checkAccountDedup', 'createAccount', 'updateAccount', 'createContact', 'updateContact',
  'revealContact', 'setCollaborator', 'removeCollaborator', 'linkPartner', 'previewMergeAccounts', 'mergeAccounts',
  'batchTransferAccounts', 'exportAccounts'] as const;

const queryOf = (ctx: ActionContext) => {
  const { previewUserId: _preview, ...input } = ctx.query ?? {};
  return input;
};
const bodyOf = (ctx: ActionContext) => {
  const { params } = (ctx.action ?? {}) as { params?: { values?: unknown } };
  return params?.values ?? (ctx.request as { body?: unknown }).body;
};

export function leadActions(read: ActorReader, service: LeadService): Record<string, Handler> {
  return {
    leadMetadata: action('GET', async ctx => {
      if (Object.keys(queryOf(ctx)).length) throw new LeadError(400, 'INVALID_QUERY');
      return service.metadata(await currentActor(ctx, read));
    }),
    ...Object.fromEntries(READS.map(name => [name, action('GET', async ctx =>
      service[name](await currentActor(ctx, read), queryOf(ctx)))])),
    ...Object.fromEntries(WRITES.map(name => [name, action('POST', async ctx =>
      service[name](await currentActor(ctx, read), bodyOf(ctx)))])),
  };
}

export function accountActions(read: ActorReader, service: AccountService): Record<string, Handler> {
  return {
    ...Object.fromEntries(ACCOUNT_READS.map(name => [name, action('GET', async ctx =>
      service[name](await currentActor(ctx, read), queryOf(ctx)))])),
    ...Object.fromEntries(ACCOUNT_WRITES.map(name => [name, action('POST', async ctx =>
      service[name](await currentActor(ctx, read), bodyOf(ctx)))])),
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
