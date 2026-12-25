import type { ActionContext, Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope, resolveGrantedRoles } from '../../../workbench-shell/src/server/roles';
import { isCrmRole, isReadOnlyCrmRole } from '../shared/roles';
import { CrmDenied, previewAs, userId, type ActorReader, type ColleagueReader, type CrmActor } from './access';
import type { Colleague } from './deal-blockers';
import { dealTools } from './deal-mcp';
import type { DealService } from './deal-service';
import { LeadError } from './lead-input';
import type { AccountService } from './account-service';
import type { LeadService } from './lead-service';
import { poolTools } from './pool-mcp';
import type { PoolService } from './pool-service';
import { PoolBlocked } from './pool-store';
import {
  ACCOUNT_COLLECTIONS, CRM_COLLECTIONS, DEAL_COLLECTIONS, LEAD_COLLECTIONS, PARTNER_COLLECTIONS, POOL_COLLECTIONS,
} from './schema';
import { partnerTools } from './workpartner-mcp';
import type { PartnerService } from './workpartner-service';

export const RESOURCE = 'crmWorkbench';
export { action, currentActor, queryOf, bodyOf };
const privateTables = new Set([...CRM_COLLECTIONS, ...LEAD_COLLECTIONS, ...ACCOUNT_COLLECTIONS, ...DEAL_COLLECTIONS,
  ...POOL_COLLECTIONS, ...PARTNER_COLLECTIONS].map(table => table.name));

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

// A task may belong to somebody without any sales role. The session decides which of the live roles count.
async function currentColleague(ctx: ActionContext, read: ColleagueReader): Promise<Colleague> {
  requireLogin(ctx);
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (isApiKey || Object.hasOwn(ctx.query ?? {}, 'previewUserId')) throw new CrmDenied();
  const id = userId(ctx.state.currentUser?.id);
  const roles = resolveGrantedRoles(activeRole, activeRoles, await read(id) ?? []);
  if (!roles.length) throw new CrmDenied();
  return { id, roles, impersonating: ctx.state.impersonating === true };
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
      if (error instanceof PoolBlocked) {
        // The sentence is meant for the member. The code and the details travel with it for the page.
        const fail = ctx.throw as (this: ActionContext, status: number, message: string, more: object) => never;
        fail.call(ctx, error.status, error.message, { code: error.code, detail: error.detail });
      }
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
    return { roles, productLines, readOnly: impersonating || roles.every(isReadOnlyCrmRole) };
  });
}

const READS = ['leadGet', 'leadAssignees','leadList', 'leadAnalytics', 'stageBoard'] as const;
const WRITES = ['prefillLeadFromMedia', 'suggestLead', 'createLead', 'updateLead', 'asrExtract', 'multimodalCapture', 'callbackMerge',
  'registryVerify', 'dedupCheck', 'scoreLead', 'routeLead', 'marketConfirm', 'leaderReassign', 'advanceStage', 'convertToDeal',
  'softDeleteLead', 'softDeleteLeads'] as const;

const ACCOUNT_READS = ['listAccounts', 'getAccount', 'accountTree', 'listContacts'] as const;
// The duplicate check carries a phone number and the reveal writes an audit entry, so neither is a GET.
const ACCOUNT_WRITES = ['checkAccountDedup', 'createAccount', 'updateAccount', 'createContact', 'updateContact',
  'revealContact', 'setCollaborator', 'removeCollaborator', 'linkPartner', 'previewMergeAccounts', 'mergeAccounts',
  'batchTransferAccounts', 'exportAccounts'] as const;

const DEAL_READS = ['dealMetadata', 'listDeals', 'dealBoard', 'getDeal', 'searchDeals', 'timeline'] as const;
const DEAL_WRITES = ['createDeal', 'updateDeal', 'markDeal', 'setDealItems', 'setDealContacts', 'updateMilestone', 'advanceDeal',
  'reopenDeal', 'starDeal', 'addTimelineNote', 'createBlocker', 'nudgeBlocker'] as const;

const POOL_READS = ['poolMetadata', 'listPool', 'getPoolAccount', 'poolReminders', 'poolAssignees', 'poolInsights', 'listPoolEvents',
  'getPoolPolicy'] as const;
const POOL_WRITES = ['claimPoolAccount', 'returnToPool', 'forcePoolEntry', 'assignPoolAccount', 'updatePoolPolicy',
  'rollbackPoolPolicy'] as const;

const queryOf = (ctx: ActionContext) => {
  const { previewUserId: _preview, ...input } = ctx.query ?? {};
  return input;
};
const bodyOf = (ctx: ActionContext) => {
  const { params } = (ctx.action ?? {}) as { params?: { values?: unknown } };
  return params?.values ?? (ctx.request as { body?: unknown }).body;
};

export function leadActions(read: ActorReader, service: LeadService,
  canConvert?: (actor: CrmActor) => Promise<boolean>): Record<string, Handler> {
  return {
    leadMetadata: action('GET', async ctx => {
      if (Object.keys(queryOf(ctx)).length) throw new LeadError(400, 'INVALID_QUERY');
      const actor = await currentActor(ctx, read);
      const metadata = await service.metadata(actor);
      const { capabilities } = metadata;
      const convertToDeal = capabilities.convertToDeal && (!canConvert || await canConvert(actor));
      return { ...metadata, capabilities: { ...capabilities, convertToDeal } };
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

export function dealActions(read: ActorReader, colleague: ColleagueReader,
  { actions }: Pick<DealService, 'actions'>): Record<string, Handler> {
  return {
    ...Object.fromEntries(DEAL_READS.map(name => [name, action('GET', async ctx =>
      actions[name](await currentActor(ctx, read), queryOf(ctx)))])),
    ...Object.fromEntries(DEAL_WRITES.map(name => [name, action('POST', async ctx =>
      actions[name](await currentActor(ctx, read), bodyOf(ctx)))])),
    myBlockers: action('GET', async ctx => actions.myBlockers(await currentColleague(ctx, colleague), queryOf(ctx))),
    resolveBlocker: action('POST', async ctx => actions.resolveBlocker(await currentColleague(ctx, colleague), bodyOf(ctx))),
  };
}

export function poolActions(read: ActorReader, { actions }: Pick<PoolService, 'actions'>): Record<string, Handler> {
  return {
    ...Object.fromEntries(POOL_READS.map(name => [name, action('GET', async ctx =>
      actions[name](await currentActor(ctx, read), queryOf(ctx)))])),
    ...Object.fromEntries(POOL_WRITES.map(name => [name, action('POST', async ctx =>
      actions[name](await currentActor(ctx, read), bodyOf(ctx)))])),
  };
}

export function partnerUiActions(
  read: ActorReader,
  partner: PartnerService,
  accounts: Pick<AccountService, 'askAccountAi'>,
): Record<string, Handler> {
  return {
    askAccountAi: action('POST', async ctx =>
      accounts.askAccountAi(await currentActor(ctx, read), bodyOf(ctx))),
    undoPartnerFollowup: action('POST', async ctx => {
      const actor = await currentActor(ctx, read);
      const raw = bodyOf(ctx);
      const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      return partner.undo(
        { userId: actor.id, roles: actor.roles, clientId: 'workbench-ui' },
        { followup_id: input.followupId ?? input.followup_id },
      );
    }),
  };
}

export function crmMcpProvider(read: ActorReader, deals?: Pick<DealService, 'actions' | 'settings'>,
  pool?: Pick<PoolService, 'actions' | 'authorize'>, partner?: PartnerService): McpToolProvider {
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
    }, ...(deals ? dealTools(read, deals) : []), ...(pool ? poolTools(read, pool) : []),
    ...(partner ? partnerTools(partner) : [])],
  };
}
