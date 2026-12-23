import type { ActionContext, Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import {
  LEAD_STATUSES,
  LEAD_VIEWS,
  SCORE_GRADES,
  type LeadMetadataResponse,
  type LeadStatus,
  type LeadView,
  type ScoreGrade,
} from '../shared/leads';
import { isCrmRole } from '../shared/roles';
import { CrmDenied, previewAs, type ActorReader, type CrmActor } from './access';
import { CRM_LEAD_COLLECTIONS } from './lead-schema';
import { CrmHttpError, type LeadQueryFilter, type LeadService } from './lead-service';
import { CRM_COLLECTIONS } from './schema';

export const RESOURCE = 'crmWorkbench';
export const LEADS_RESOURCE = 'crmLeads';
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

async function authenticateActor(
  ctx: ActionContext,
  read: ActorReader,
  expectedMethod: 'GET' | 'POST',
): Promise<CrmActor> {
  ctx.set('Cache-Control', 'no-store');
  if (ctx.request.method !== expectedMethod) {
    if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
    ctx.throw(405, 'METHOD_NOT_ALLOWED');
  }
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (!isApiKey && (ctx.state.currentUser?.id == null || activeRole === 'anonymous')) {
    ctx.throw(401, 'UNAUTHENTICATED');
  }
  if (isApiKey || !activeRole) ctx.throw(403, 'CRM_ACCESS_DENIED');
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole)
    : [activeRole].filter(isCrmRole);
  const actor = await read(ctx.state.currentUser?.id, roles);
  actor.impersonating = ctx.state.impersonating === true;
  return actor;
}

function handleActionError(ctx: ActionContext, error: unknown): never {
  if (error instanceof CrmDenied) ctx.throw(error.status, error.code);
  if (error instanceof CrmHttpError) ctx.throw(error.status, error.code);
  throw error;
}

function readBodyObject(ctx: ActionContext): Record<string, unknown> {
  const reqBody = (ctx.request as { body?: unknown }).body;
  const candidate = reqBody ?? (ctx.action as { params?: { values?: unknown } } | undefined)?.params?.values;
  if (candidate == null) return {};
  if (typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new CrmHttpError(400, 'INVALID_BODY');
  }
  return candidate as Record<string, unknown>;
}

function parseLeadFilter(query: Record<string, unknown> = {}): LeadQueryFilter {
  const filter: LeadQueryFilter = {};
  if (typeof query.view === 'string' && query.view) {
    if (!(LEAD_VIEWS as readonly string[]).includes(query.view)) throw new CrmHttpError(400, 'INVALID_VIEW');
    filter.view = query.view as LeadView;
  }
  if (typeof query.status === 'string' && query.status) {
    if (!(LEAD_STATUSES as readonly string[]).includes(query.status)) throw new CrmHttpError(400, 'INVALID_STATUS');
    filter.status = query.status as LeadStatus;
  }
  if (typeof query.grade === 'string' && query.grade) {
    if (!(SCORE_GRADES as readonly string[]).includes(query.grade)) throw new CrmHttpError(400, 'INVALID_GRADE');
    filter.grade = query.grade as ScoreGrade;
  }
  if (typeof query.productLine === 'string' && query.productLine.trim()) {
    filter.productLine = query.productLine.trim();
  }
  if (typeof query.regionCode === 'string' && query.regionCode.trim()) {
    filter.regionCode = query.regionCode.trim();
  }
  if (query.overdueOnly === 'true' || query.overdueOnly === true) {
    filter.overdueOnly = true;
  }
  if (typeof query.search === 'string' && query.search.trim()) {
    filter.search = query.search.trim();
  }
  return filter;
}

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
    if (!isApiKey && (ctx.state.currentUser?.id == null || activeRole === 'anonymous')) {
      ctx.throw(401, 'UNAUTHENTICATED');
    }
    if (isApiKey || !activeRole) ctx.throw(403, 'CRM_ACCESS_DENIED');
    const roles = activeRole === '__union__' && Array.isArray(activeRoles)
      ? activeRoles.filter(isCrmRole)
      : [activeRole].filter(isCrmRole);
    try {
      const actor = await read(ctx.state.currentUser?.id, roles);
      actor.impersonating = ctx.state.impersonating === true;
      const effective = preview ? await previewAs(actor, query.previewUserId, read) : actor;
      ctx.body = {
        roles: effective.roles,
        readOnly: effective.impersonating || effective.roles.every(r => r === 'crm_viewer'),
        productLines: effective.productLines,
      };
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };
}

export function createLeadActions(read: ActorReader, service: LeadService): Record<string, Handler> {
  const wrap = (
    method: 'GET' | 'POST',
    run: (actor: CrmActor, ctx: ActionContext) => Promise<unknown>,
  ): Handler => async (ctx, next) => {
    try {
      const actor = await authenticateActor(ctx, read, method);
      ctx.body = await run(actor, ctx);
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };

  return {
    metadata: wrap('GET', async (actor): Promise<LeadMetadataResponse> => ({
      roles: actor.roles,
      readOnly: actor.impersonating || actor.roles.every(r => r === 'crm_viewer'),
      productLines: actor.productLines,
      region: actor.region,
      department: actor.department,
      team: actor.team,
      statuses: LEAD_STATUSES,
      grades: SCORE_GRADES,
    })),
    list: wrap('GET', async (actor, ctx) => service.listLeads(actor, parseLeadFilter(ctx.query))),
    get: wrap('GET', async (actor, ctx) => service.getLead(actor, ctx.query?.leadId as string)),
    board: wrap('GET', async (actor, ctx) => service.getBoard(actor, parseLeadFilter(ctx.query))),
    analytics: wrap('GET', async (actor, ctx) => service.getAnalytics(actor, parseLeadFilter(ctx.query))),
    asrExtract: wrap('POST', async (actor, ctx) => service.asrExtract(actor, readBodyObject(ctx) as never)),
    callbackMerge: wrap('POST', async (actor, ctx) => service.callbackMerge(actor, readBodyObject(ctx) as never)),
    multimodalCapture: wrap('POST', async (actor, ctx) => service.multimodalCapture(actor, readBodyObject(ctx) as never)),
    registryVerify: wrap('POST', async (actor, ctx) => service.registryVerify(actor, readBodyObject(ctx) as never)),
    dedupCheck: wrap('POST', async (actor, ctx) => service.fourSourceDedup(actor, readBodyObject(ctx) as never)),
    score: wrap('POST', async (actor, ctx) => service.recalculateScore(actor, readBodyObject(ctx) as never)),
    route: wrap('POST', async (actor, ctx) => service.routeLead(actor, readBodyObject(ctx) as never)),
    marketConfirm: wrap('POST', async (actor, ctx) => service.marketConfirm(actor, readBodyObject(ctx) as never)),
    leaderReassign: wrap('POST', async (actor, ctx) => service.leaderReassign(actor, readBodyObject(ctx) as never)),
    advanceStage: wrap('POST', async (actor, ctx) => service.advanceStage(actor, readBodyObject(ctx) as never)),
    convertToDeal: wrap('POST', async (actor, ctx) => service.convertToDeal(actor, readBodyObject(ctx) as never)),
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
