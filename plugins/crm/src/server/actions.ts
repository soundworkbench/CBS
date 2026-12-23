import type { ActionContext, Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import { isValidLeadStatus, type LeadStatus, type ScoreGrade } from '../shared/leads';
import { isCrmRole } from '../shared/roles';
import { CrmDenied, previewAs, type ActorReader, type CrmActor } from './access';
import { CrmLeadError, type LeadPersonaView } from './leads-scope';
import type { LeadService } from './leads-service';
import { CRM_COLLECTIONS } from './schema';

export const RESOURCE = 'crmWorkbench';
export const LEADS_RESOURCE = 'crmLeads';
const privateTables = new Set(CRM_COLLECTIONS.map(table => table.name));

export const guardResources: Handler = async (ctx, next) => {
  const resource = ctx.action?.resourceName ?? '';
  const internal = resource.split('.').some(part => privateTables.has(part));
  if (internal || resource === RESOURCE || resource === LEADS_RESOURCE) {
    if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
    if (internal) ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

async function resolveHttpActor(ctx: ActionContext, read: ActorReader): Promise<CrmActor> {
  if (!ctx.state.currentUser || ctx.state.currentUser.id === undefined || ctx.state.currentUser.id === null) {
    ctx.throw(401, 'CRM_UNAUTHORIZED');
  }
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (isApiKey || !activeRole || activeRole === 'anonymous') ctx.throw(403, 'CRM_ACCESS_DENIED');
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole) : [activeRole].filter(isCrmRole);
  try {
    const actor = await read(ctx.state.currentUser.id, roles);
    actor.impersonating = ctx.state.impersonating === true;
    return actor;
  } catch (error) {
    if (error instanceof CrmDenied) ctx.throw(error.status, error.code);
    throw error;
  }
}

function handleActionError(ctx: ActionContext, error: unknown): never {
  if (error instanceof CrmDenied) ctx.throw(error.status, error.code);
  if (error instanceof CrmLeadError) ctx.throw(error.status, error.code);
  throw error;
}

function bodyObject(ctx: ActionContext): Record<string, unknown> {
  const raw = ctx.request.body;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    ctx.throw(400, 'INVALID_BODY');
  }
  return raw as Record<string, unknown>;
}

function readQueryString(query: Record<string, unknown>, key: string): string | undefined {
  const value = query[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseView(raw: string | undefined): LeadPersonaView | undefined {
  if (raw === 'personal' || raw === 'team' || raw === 'management') return raw;
  return undefined;
}

function parseScoreGrade(raw: string | undefined): ScoreGrade | undefined {
  if (raw === 'S' || raw === 'A' || raw === 'B' || raw === 'C') return raw;
  return undefined;
}

function parseStatus(raw: string | undefined): LeadStatus | undefined {
  return isValidLeadStatus(raw) ? raw : undefined;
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
    const actor = await resolveHttpActor(ctx, read);
    try {
      const effective = preview ? await previewAs(actor, query.previewUserId, read) : actor;
      ctx.body = {
        roles: effective.roles,
        readOnly: effective.impersonating || effective.roles.every(r => r === 'crm_viewer'),
        productLines: [...effective.productLines],
      };
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };
}

function getAction(read: ActorReader, run: (actor: CrmActor, ctx: ActionContext) => Promise<unknown>): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== 'GET') {
      if (ctx.state.impersonating) ctx.throw(403, 'IMPERSONATE_READONLY');
      ctx.throw(405, 'METHOD_NOT_ALLOWED');
    }
    const actor = await resolveHttpActor(ctx, read);
    try {
      ctx.body = await run(actor, ctx);
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };
}

function postAction(read: ActorReader, run: (actor: CrmActor, body: Record<string, unknown>) => Promise<unknown>): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.state.impersonating) ctx.throw(403, 'IMPERSONATE_READONLY');
    if (ctx.request.method !== 'POST') ctx.throw(405, 'METHOD_NOT_ALLOWED');
    const actor = await resolveHttpActor(ctx, read);
    const body = bodyObject(ctx);
    try {
      ctx.body = await run(actor, body);
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };
}

export function createLeadActions(read: ActorReader, service: LeadService): Record<string, Handler> {
  return {
    meta: getAction(read, async actor => service.getLeadMeta(actor)),
    list: getAction(read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      return service.listLeads(actor, {
        view: parseView(readQueryString(q, 'view')),
        status: parseStatus(readQueryString(q, 'status')),
        productLine: readQueryString(q, 'productLine'),
        regionCode: readQueryString(q, 'regionCode'),
        overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === true,
      });
    }),
    get: getAction(read, async (actor, ctx) => {
      const leadId = readQueryString(ctx.query ?? {}, 'id') ?? readQueryString(ctx.query ?? {}, 'leadId');
      if (!leadId) return ctx.throw(400, 'MISSING_LEAD_ID');
      return service.getLead(actor, leadId);
    }),
    board: getAction(read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      return service.getStageBoard(actor, {
        view: parseView(readQueryString(q, 'view')),
        productLine: readQueryString(q, 'productLine'),
        regionCode: readQueryString(q, 'regionCode'),
      });
    }),
    analytics: getAction(read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      return service.analyticsDrilldown(actor, {
        view: parseView(readQueryString(q, 'view')),
        status: parseStatus(readQueryString(q, 'status')),
        productLine: readQueryString(q, 'productLine'),
        regionCode: readQueryString(q, 'regionCode'),
        scoreGrade: parseScoreGrade(readQueryString(q, 'scoreGrade')),
        overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === true,
      });
    }),
    search: getAction(read, async (actor, ctx) => {
      const q = readQueryString(ctx.query ?? {}, 'q') ?? '';
      return { items: await service.searchLeads(actor, q) };
    }),
    asrExtract: postAction(read, (actor, body) =>
      service.asrExtract(actor, body as Parameters<LeadService['asrExtract']>[1]),
    ),
    callbackMerge: postAction(read, (actor, body) =>
      service.callbackMerge(actor, body as Parameters<LeadService['callbackMerge']>[1]),
    ),
    multimodalCapture: postAction(read, (actor, body) =>
      service.multimodalCapture(actor, body as Parameters<LeadService['multimodalCapture']>[1]),
    ),
    registryVerify: postAction(read, (actor, body) =>
      service.registryVerify(actor, body as Parameters<LeadService['registryVerify']>[1]),
    ),
    dedup: postAction(read, (actor, body) =>
      service.fourSourceDedup(actor, body as Parameters<LeadService['fourSourceDedup']>[1]),
    ),
    score: postAction(read, (actor, body) =>
      service.explainableScore(actor, body as Parameters<LeadService['explainableScore']>[1]),
    ),
    route: postAction(read, (actor, body) =>
      service.proxyOwnerRoute(actor, body as Parameters<LeadService['proxyOwnerRoute']>[1]),
    ),
    marketConfirm: postAction(read, (actor, body) =>
      service.marketConfirm(actor, body as Parameters<LeadService['marketConfirm']>[1]),
    ),
    leaderReassign: postAction(read, (actor, body) =>
      service.leaderReassign(actor, body as Parameters<LeadService['leaderReassign']>[1]),
    ),
    advanceStage: postAction(read, (actor, body) =>
      service.advanceStage(actor, body as Parameters<LeadService['advanceStage']>[1]),
    ),
    convertToDeal: postAction(read, (actor, body) =>
      service.convertToDeal(actor, body as Parameters<LeadService['convertToDeal']>[1]),
    ),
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
