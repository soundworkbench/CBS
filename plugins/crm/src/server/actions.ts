import type { ActionContext, Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import type { LeadGrade, LeadStatus } from '../shared/leads';
import { isCrmRole } from '../shared/roles';
import { CrmDenied, previewAs, type ActorReader, type CrmActor } from './access';
import { CRM_LEAD_COLLECTIONS } from './leads-schema';
import type { LeadService } from './leads-service';
import { CRM_COLLECTIONS } from './schema';
import { CrmServiceError } from './sql';

export const RESOURCE = 'crmWorkbench';
const privateTables = new Set([
  ...CRM_COLLECTIONS.map(table => table.name),
  ...CRM_LEAD_COLLECTIONS.map(table => table.name),
]);

export const guardResources: Handler = async (ctx, next) => {
  const resource = ctx.action?.resourceName ?? '';
  const internal = resource.split('.').some(part => privateTables.has(part));
  if (internal || resource === RESOURCE) {
    if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
    if (internal) ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

async function resolveActor(ctx: ActionContext, read: ActorReader): Promise<CrmActor> {
  if (ctx.state.currentUser?.id === undefined || ctx.state.currentUser?.id === null) {
    ctx.throw(401, 'UNAUTHORIZED');
  }
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (isApiKey || !activeRole || activeRole === 'anonymous') {
    ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole)
    : [activeRole].filter(isCrmRole);
  const actor = await read(ctx.state.currentUser.id, roles);
  actor.impersonating = ctx.state.impersonating === true;
  return actor;
}

function handleActionError(ctx: ActionContext, error: unknown): never {
  if (error instanceof CrmDenied || error instanceof CrmServiceError) {
    ctx.throw(error.status, error.code);
  }
  throw error;
}

function readJsonBody(ctx: ActionContext): Record<string, unknown> {
  const raw = (ctx.request as { method: string; body?: unknown }).body;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    ctx.throw(400, 'INVALID_BODY');
  }
  return raw as Record<string, unknown>;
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
      const actor = await resolveActor(ctx, read);
      const effective = preview ? await previewAs(actor, query.previewUserId, read) : actor;
      ctx.body = {
        roles: effective.roles,
        productLines: effective.productLines,
        readOnly: effective.impersonating || effective.roles.every(r => r === 'crm_viewer'),
      };
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };
}

function getAction(read: ActorReader, run: (actor: CrmActor, query: Record<string, unknown>) => Promise<unknown>): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== 'GET') ctx.throw(405, 'METHOD_NOT_ALLOWED');
    try {
      const actor = await resolveActor(ctx, read);
      ctx.body = await run(actor, ctx.query ?? {});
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
    const body = readJsonBody(ctx);
    try {
      const actor = await resolveActor(ctx, read);
      ctx.body = await run(actor, body);
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };
}

function parseView(raw: unknown): 'personal' | 'management' {
  return raw === 'personal' ? 'personal' : 'management';
}

export function createLeadActions(read: ActorReader, leads: LeadService): Record<string, Handler> {
  return {
    leadMetadata: getAction(read, async actor => leads.getLeadMetadata(actor)),
    listLeads: getAction(read, (actor, q) => leads.listLeads(actor, {
      view: parseView(q.view),
      status: typeof q.status === 'string' && q.status ? q.status as LeadStatus : undefined,
      grade: typeof q.grade === 'string' && q.grade ? q.grade as LeadGrade : undefined,
      overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === true,
      keyword: typeof q.keyword === 'string' ? q.keyword : undefined,
    })),
    analyticsDrilldown: getAction(read, (actor, q) => leads.analyticsDrilldown(actor, {
      view: parseView(q.view),
      status: typeof q.status === 'string' && q.status ? q.status as LeadStatus : undefined,
      grade: typeof q.grade === 'string' && q.grade ? q.grade as LeadGrade : undefined,
      overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === true,
    })),
    stageBoard: getAction(read, (actor, q) => leads.getStageBoard(actor, {
      view: parseView(q.view),
      grade: typeof q.grade === 'string' && q.grade ? q.grade as LeadGrade : undefined,
    })),
    createLead: postAction(read, (actor, b) => leads.createLead(actor, b as Parameters<LeadService['createLead']>[1])),
    asrExtract: postAction(read, (actor, b) => leads.asrExtract(actor, b as Parameters<LeadService['asrExtract']>[1])),
    callbackMerge: postAction(read, (actor, b) => leads.callbackMerge(actor, b as Parameters<LeadService['callbackMerge']>[1])),
    multimodalCapture: postAction(read, (actor, b) => leads.multimodalCapture(actor, b as Parameters<LeadService['multimodalCapture']>[1])),
    registryVerify: postAction(read, (actor, b) => leads.registryVerify(actor, b as Parameters<LeadService['registryVerify']>[1])),
    fourSourceDedup: postAction(read, (actor, b) => leads.fourSourceDedup(actor, b as Parameters<LeadService['fourSourceDedup']>[1])),
    scoreLead: postAction(read, (actor, b) => leads.scoreLead(actor, b as Parameters<LeadService['scoreLead']>[1])),
    routeLead: postAction(read, (actor, b) => leads.routeLead(actor, b as Parameters<LeadService['routeLead']>[1])),
    marketConfirm: postAction(read, (actor, b) => leads.marketConfirm(actor, b as Parameters<LeadService['marketConfirm']>[1])),
    leaderReassign: postAction(read, (actor, b) => leads.leaderReassign(actor, b as Parameters<LeadService['leaderReassign']>[1])),
    advanceStage: postAction(read, (actor, b) => leads.advanceStage(actor, b as Parameters<LeadService['advanceStage']>[1])),
    convertToDeal: postAction(read, (actor, b) => leads.convertToDeal(actor, b as Parameters<LeadService['convertToDeal']>[1])),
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
