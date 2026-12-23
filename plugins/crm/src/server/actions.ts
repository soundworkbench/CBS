import type { ActionContext, Handler } from '@nocobase/server';
import type { McpToolProvider } from '../../../workbench-shell/src/shared/server-registry';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import { isCrmRole } from '../shared/roles';
import { CrmDenied, previewAs, type ActorReader, type CrmActor } from './access';
import { CRM_LEAD_COLLECTIONS } from './lead-schema';
import {
  CrmLeadError,
  type AdvanceStageInput,
  type AnalyticsDrilldownInput,
  type AsrExtractInput,
  type CallbackMergeInput,
  type ConvertToDealInput,
  type ExplainableScoreInput,
  type FourSourceDedupInput,
  type LeaderReassignInput,
  type LeadService,
  type MarketConfirmInput,
  type MultimodalCaptureInput,
  type ProxyOwnerRouteInput,
  type RegistryVerifyInput,
} from './lead-service';
import { CRM_COLLECTIONS } from './schema';

export const RESOURCE = 'crmWorkbench';
const privateTables = new Set([
  ...CRM_COLLECTIONS.map(table => table.name),
  ...CRM_LEAD_COLLECTIONS.map(table => table.name),
]);

export const CRM_WORKBENCH_ACTIONS = [
  'access',
  'leadMeta',
  'leadAnalytics',
  'leadStageBoard',
  'leadDetail',
  'asrExtract',
  'callbackMerge',
  'multimodalCapture',
  'registryVerify',
  'dedupCheck',
  'scoreLead',
  'routeLead',
  'marketConfirm',
  'leaderReassign',
  'advanceStage',
  'convertToDeal',
] as const;

export const guardResources: Handler = async (ctx, next) => {
  const resource = ctx.action?.resourceName ?? '';
  const internal = resource.split('.').some(part => privateTables.has(part));
  if (internal || resource === RESOURCE) {
    if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
    if (internal) ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

async function resolveContextActor(ctx: ActionContext, read: ActorReader): Promise<CrmActor> {
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (!ctx.state.currentUser?.id || activeRole === 'anonymous') {
    ctx.throw(401, 'CRM_UNAUTHENTICATED');
  }
  if (isApiKey || !activeRole) ctx.throw(403, 'CRM_ACCESS_DENIED');
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole) : [activeRole].filter(isCrmRole);
  const actor = await read(ctx.state.currentUser.id, roles);
  actor.impersonating = ctx.state.impersonating === true;
  return actor;
}

function getRequestBody(ctx: ActionContext): Record<string, unknown> {
  const raw = (ctx.request as { body?: unknown }).body ?? (ctx as { action?: { params?: { values?: unknown } } }).action?.params?.values;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function handleActionError(ctx: ActionContext, error: unknown): never {
  if (error instanceof CrmDenied || error instanceof CrmLeadError) {
    ctx.throw(error.status, error.code);
  }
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
      const actor = await resolveContextActor(ctx, read);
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

function makeAction(
  method: 'GET' | 'POST',
  read: ActorReader,
  run: (actor: CrmActor, ctx: ActionContext) => Promise<unknown>,
): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== method) {
      if (ctx.state.impersonating && ctx.request.method !== 'GET') ctx.throw(403, 'IMPERSONATE_READONLY');
      ctx.throw(405, 'METHOD_NOT_ALLOWED');
    }
    try {
      const actor = await resolveContextActor(ctx, read);
      if (method === 'POST' && actor.impersonating) ctx.throw(403, 'IMPERSONATE_READONLY');
      ctx.body = await run(actor, ctx);
    } catch (error) {
      handleActionError(ctx, error);
    }
    return next();
  };
}

export function leadActions(read: ActorReader, service: LeadService): Record<string, Handler> {
  return {
    leadMeta: makeAction('GET', read, async actor => service.getLeadMetadata(actor)),
    leadAnalytics: makeAction('GET', read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      const input: AnalyticsDrilldownInput = {
        view: q.view === 'mine' ? 'mine' : q.view === 'managed' ? 'managed' : undefined,
        status: typeof q.status === 'string' ? q.status as AnalyticsDrilldownInput['status'] : undefined,
        stage: typeof q.stage === 'string' ? q.stage as AnalyticsDrilldownInput['stage'] : undefined,
        grade: typeof q.grade === 'string' ? q.grade as AnalyticsDrilldownInput['grade'] : undefined,
        productLine: typeof q.productLine === 'string' ? q.productLine : undefined,
        regionCode: typeof q.regionCode === 'string' ? q.regionCode : undefined,
        overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === true,
      };
      return service.analyticsDrilldown(actor, input);
    }),
    leadStageBoard: makeAction('GET', read, async (actor, ctx) => {
      const q = ctx.query ?? {};
      return service.getStageBoard(actor, { view: q.view === 'mine' ? 'mine' : 'managed' });
    }),
    leadDetail: makeAction('GET', read, async (actor, ctx) => {
      const leadId = ctx.query?.leadId;
      if (typeof leadId !== 'string' && typeof leadId !== 'number') ctx.throw(400, 'LEAD_ID_REQUIRED');
      return service.getLeadDetail(actor, String(leadId));
    }),
    asrExtract: makeAction('POST', read, (actor, ctx) =>
      service.asrExtract(actor, getRequestBody(ctx) as unknown as AsrExtractInput)),
    callbackMerge: makeAction('POST', read, (actor, ctx) =>
      service.callbackMerge(actor, getRequestBody(ctx) as unknown as CallbackMergeInput)),
    multimodalCapture: makeAction('POST', read, (actor, ctx) =>
      service.multimodalCapture(actor, getRequestBody(ctx) as unknown as MultimodalCaptureInput)),
    registryVerify: makeAction('POST', read, (actor, ctx) =>
      service.registryVerify(actor, getRequestBody(ctx) as unknown as RegistryVerifyInput)),
    dedupCheck: makeAction('POST', read, (actor, ctx) =>
      service.fourSourceDedup(actor, getRequestBody(ctx) as unknown as FourSourceDedupInput)),
    scoreLead: makeAction('POST', read, (actor, ctx) =>
      service.explainableScore(actor, getRequestBody(ctx) as unknown as ExplainableScoreInput)),
    routeLead: makeAction('POST', read, (actor, ctx) =>
      service.proxyOwnerRoute(actor, getRequestBody(ctx) as unknown as ProxyOwnerRouteInput)),
    marketConfirm: makeAction('POST', read, (actor, ctx) =>
      service.marketConfirm(actor, getRequestBody(ctx) as unknown as MarketConfirmInput)),
    leaderReassign: makeAction('POST', read, (actor, ctx) =>
      service.leaderReassign(actor, getRequestBody(ctx) as unknown as LeaderReassignInput)),
    advanceStage: makeAction('POST', read, (actor, ctx) =>
      service.advanceStage(actor, getRequestBody(ctx) as unknown as AdvanceStageInput)),
    convertToDeal: makeAction('POST', read, (actor, ctx) =>
      service.convertToDeal(actor, getRequestBody(ctx) as unknown as ConvertToDealInput)),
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
