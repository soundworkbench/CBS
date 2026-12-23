import type { ActionContext, Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import { LEAD_STAGES, type LeadMetadataResponse, type LeadScoreGrade, type LeadStage, type LeadViewMode } from '../shared/leads';
import { isCrmRole } from '../shared/roles';
import { CrmHttpError, previewAs, type ActorReader, type CrmActor } from './access';
import { CRM_LEAD_COLLECTIONS } from './leads-schema';
import type { LeadService } from './leads-service';
import { CRM_COLLECTIONS } from './schema';

export const RESOURCE = 'crmWorkbench';
export const LEAD_RESOURCE = 'crmLeads';

const privateTables = new Set([
  ...CRM_COLLECTIONS.map(table => table.name),
  ...CRM_LEAD_COLLECTIONS.map(table => table.name),
]);

export const guardResources: Handler = async (ctx, next) => {
  const resource = ctx.action?.resourceName ?? '';
  const internal = resource.split('.').some(part => privateTables.has(part));
  if (internal || resource === RESOURCE || resource === LEAD_RESOURCE) {
    if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
    if (internal) ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

async function resolveSessionActor(ctx: ActionContext, read: ActorReader): Promise<CrmActor> {
  const subject = ctx.state.currentUser?.id;
  if (subject === undefined || subject === null || String(subject).trim() === '') {
    ctx.throw(401, 'CRM_UNAUTHENTICATED');
  }
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (isApiKey || !activeRole || activeRole === 'anonymous') ctx.throw(403, 'CRM_ACCESS_DENIED');
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole)
    : [activeRole].filter(isCrmRole);
  const actor = await read(subject, roles);
  actor.impersonating = ctx.state.impersonating === true;
  return actor;
}

function readBodyObject(ctx: ActionContext): Record<string, unknown> {
  const reqBody = (ctx.request as { method: string; body?: unknown }).body;
  const actionValues = (ctx.action as { params?: { values?: unknown } } | undefined)?.params?.values;
  const raw = reqBody ?? actionValues ?? {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    ctx.throw(400, 'INVALID_PAYLOAD');
  }
  return raw as Record<string, unknown>;
}

function mapActionError(ctx: ActionContext, error: unknown): never {
  if (error instanceof CrmHttpError) ctx.throw(error.status, error.code);
  throw error;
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
    try {
      const actor = await resolveSessionActor(ctx, read);
      const effective = preview ? await previewAs(actor, query.previewUserId, read) : actor;
      ctx.body = {
        roles: effective.roles,
        readOnly: effective.impersonating || effective.roles.every(r => r === 'crm_viewer'),
        productLines: effective.productLines,
      };
    } catch (error) {
      mapActionError(ctx, error);
    }
    return next();
  };
}

function getAction(read: ActorReader, run: (actor: CrmActor, ctx: ActionContext) => Promise<unknown>): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== 'GET') ctx.throw(405, 'METHOD_NOT_ALLOWED');
    try {
      const actor = await resolveSessionActor(ctx, read);
      ctx.body = await run(actor, ctx);
    } catch (error) {
      mapActionError(ctx, error);
    }
    return next();
  };
}

function postAction(
  read: ActorReader,
  run: (actor: CrmActor, body: Record<string, unknown>, ctx: ActionContext) => Promise<unknown>,
): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.state.impersonating) ctx.throw(403, 'IMPERSONATE_READONLY');
    if (ctx.request.method !== 'POST') ctx.throw(405, 'METHOD_NOT_ALLOWED');
    try {
      const actor = await resolveSessionActor(ctx, read);
      const body = readBodyObject(ctx);
      ctx.body = await run(actor, body, ctx);
    } catch (error) {
      mapActionError(ctx, error);
    }
    return next();
  };
}

export function leadActions(read: ActorReader, leads: LeadService): Record<string, Handler> {
  return {
    meta: getAction(read, async (actor): Promise<LeadMetadataResponse> => ({
      roles: actor.roles,
      readOnly: actor.impersonating || actor.roles.every(r => r === 'crm_viewer'),
      productLines: actor.productLines,
      region: actor.region,
      department: actor.department,
      team: actor.team,
      stages: LEAD_STAGES,
    })),
    list: getAction(read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      return leads.listLeads(actor, {
        view: q.view === 'personal' ? 'personal' : 'management',
        stage: typeof q.stage === 'string' && LEAD_STAGES.includes(q.stage as LeadStage) ? (q.stage as LeadStage) : undefined,
        grade: typeof q.grade === 'string' && ['S', 'A', 'B', 'C'].includes(q.grade) ? (q.grade as LeadScoreGrade) : undefined,
        sourceChannel: typeof q.sourceChannel === 'string' ? q.sourceChannel : undefined,
        search: typeof q.search === 'string' ? q.search : undefined,
        limit: q.limit != null ? Number(q.limit) : undefined,
        offset: q.offset != null ? Number(q.offset) : undefined,
      });
    }),
    board: getAction(read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      return leads.stageBoard(actor, {
        view: (q.view === 'personal' ? 'personal' : 'management') as LeadViewMode,
      });
    }),
    analytics: getAction(read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      return leads.analyticsDrilldown(actor, {
        view: (q.view === 'personal' ? 'personal' : 'management') as LeadViewMode,
        stage: typeof q.stage === 'string' && LEAD_STAGES.includes(q.stage as LeadStage) ? (q.stage as LeadStage) : undefined,
        overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === true,
      });
    }),
    create: postAction(read, (actor, body) => leads.createLead(actor, body as unknown as Parameters<LeadService['createLead']>[1])),
    asrExtract: postAction(read, (actor, body) => leads.asrExtract(actor, body as unknown as Parameters<LeadService['asrExtract']>[1])),
    callbackMerge: postAction(read, (actor, body) => leads.callbackMerge(actor, body as unknown as Parameters<LeadService['callbackMerge']>[1])),
    multimodalCapture: postAction(read, (actor, body) => leads.multimodalCapture(actor, body as unknown as Parameters<LeadService['multimodalCapture']>[1])),
    registryVerify: postAction(read, (actor, body) => leads.registryVerify(actor, body as unknown as Parameters<LeadService['registryVerify']>[1])),
    fourSourceDedup: postAction(read, (actor, body) => leads.fourSourceDedup(actor, body as unknown as Parameters<LeadService['fourSourceDedup']>[1])),
    explainableScore: postAction(read, (actor, body) => leads.explainableScore(actor, body as unknown as Parameters<LeadService['explainableScore']>[1])),
    proxyOwnerRoute: postAction(read, (actor, body) => leads.proxyOwnerRoute(actor, body as unknown as Parameters<LeadService['proxyOwnerRoute']>[1])),
    marketConfirm: postAction(read, (actor, body) => leads.marketConfirm(actor, body as unknown as Parameters<LeadService['marketConfirm']>[1])),
    leaderReassign: postAction(read, (actor, body) => leads.leaderReassign(actor, body as unknown as Parameters<LeadService['leaderReassign']>[1])),
    advanceStage: postAction(read, (actor, body) => leads.advanceStage(actor, body as unknown as Parameters<LeadService['advanceStage']>[1])),
    convertToDeal: postAction(read, (actor, body) => leads.convertToDeal(actor, body as unknown as Parameters<LeadService['convertToDeal']>[1])),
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
