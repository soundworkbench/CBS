import type { ActionContext, Handler } from '@nocobase/server';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import { isCrmRole } from '../shared/roles';
import type { LeadStage, LeadStatus } from '../shared/leads';
import { CrmDenied, type ActorReader, type CrmActor } from './access';
import { CrmLeadError, type LeadService } from './leads-service';

export const LEADS_RESOURCE = 'crmLeads';

async function resolveActorFailClosed(
  ctx: ActionContext,
  read: ActorReader,
  timeoutMs = 3000,
): Promise<CrmActor> {
  if (ctx.state.currentUser?.id == null || ctx.state.currentUser.id === '') {
    ctx.throw(401, 'CRM_UNAUTHENTICATED');
  }
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (isApiKey || !activeRole || activeRole === 'anonymous') {
    ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole)
    : [activeRole].filter(isCrmRole);
  if (!roles.length) {
    ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  try {
    const actor = await Promise.race([
      read(ctx.state.currentUser.id, roles),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new CrmDenied('CRM_AUTH_TIMEOUT')), timeoutMs);
      }),
    ]);
    actor.impersonating = ctx.state.impersonating === true;
    return actor;
  } catch (error) {
    if (error instanceof CrmDenied) ctx.throw(error.status, error.code);
    ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
}

function getBody(ctx: ActionContext): Record<string, unknown> {
  const raw = ctx.request.body ?? ctx.action?.params?.values ?? {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function wrapAction(
  read: ActorReader,
  method: 'GET' | 'POST',
  fn: (actor: CrmActor, ctx: ActionContext) => Promise<unknown>,
  authTimeoutMs = 3000,
): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== method) {
      if (ctx.state.impersonating && ctx.request.method !== 'GET') {
        ctx.throw(403, 'IMPERSONATE_READONLY');
      }
      ctx.throw(405, 'METHOD_NOT_ALLOWED');
    }
    if (method !== 'GET' && ctx.state.impersonating) {
      ctx.throw(403, 'IMPERSONATE_READONLY');
    }
    const actor = await resolveActorFailClosed(ctx, read, authTimeoutMs);
    try {
      ctx.body = await fn(actor, ctx);
    } catch (error) {
      if (error instanceof CrmDenied) ctx.throw(error.status, error.code);
      if (error instanceof CrmLeadError) ctx.throw(error.status, error.code);
      throw error;
    }
    return next();
  };
}

export function createLeadActions(
  read: ActorReader,
  service: LeadService,
  options: { authTimeoutMs?: number } = {},
): Record<string, Handler> {
  const timeout = options.authTimeoutMs ?? 3000;
  return {
    list: wrapAction(read, 'GET', async (actor, ctx) => {
      const q = ctx.query ?? {};
      const items = await service.listLeads(actor, {
        status: typeof q.status === 'string' && q.status ? q.status as LeadStatus : undefined,
        stage: typeof q.stage === 'string' && q.stage ? q.stage as LeadStage : undefined,
        regionCode: typeof q.regionCode === 'string' && q.regionCode ? q.regionCode : undefined,
        overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === '1',
        search: typeof q.search === 'string' ? q.search : undefined,
      });
      return { items, actor: { id: actor.id, roles: actor.roles, region: actor.region, productLines: actor.productLines, readOnly: actor.impersonating || actor.roles.every(r => r === 'crm_viewer') } };
    }, timeout),

    get: wrapAction(read, 'GET', async (actor, ctx) => {
      const id = String(ctx.query?.id ?? ctx.action?.params?.filterByTk ?? '');
      if (!id) throw new CrmLeadError(400, 'MISSING_LEAD_ID');
      return service.getLead(actor, id);
    }, timeout),

    search: wrapAction(read, 'GET', async (actor, ctx) => {
      const query = typeof ctx.query?.q === 'string' ? ctx.query.q : '';
      return { items: await service.searchDesensitized(actor, query) };
    }, timeout),

    dedup: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.dedupFourSources(actor, {
        phone: typeof body.phone === 'string' ? body.phone : null,
        companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
      });
    }, timeout),

    registryVerify: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.registryVerify(actor, String(body.companyName ?? ''));
    }, timeout),

    asrExtract: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.asrExtract(actor, {
        recordingId: String(body.recordingId ?? ''),
        audioUrl: typeof body.audioUrl === 'string' ? body.audioUrl : undefined,
        timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
      });
    }, timeout),

    multimodalValidate: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.validateMultimodalCapture(actor, {
        source: body.source === 'partner_bridge' ? 'partner_bridge' : 'ocr_card',
        contactName: typeof body.contactName === 'string' ? body.contactName : undefined,
        phone: typeof body.phone === 'string' ? body.phone : undefined,
        terminalCompany: typeof body.terminalCompany === 'string' ? body.terminalCompany : undefined,
        callerCompany: typeof body.callerCompany === 'string' ? body.callerCompany : undefined,
        requirementSummary: typeof body.requirementSummary === 'string' ? body.requirementSummary : undefined,
        modelInterest: typeof body.modelInterest === 'string' ? body.modelInterest : undefined,
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
      });
    }, timeout),

    create: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.createLead(actor, body as Parameters<LeadService['createLead']>[1]);
    }, timeout),

    callbackMerge: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.callbackMerge(actor, {
        leadId: String(body.leadId ?? ''),
        phone: String(body.phone ?? ''),
        recordingId: typeof body.recordingId === 'string' ? body.recordingId : undefined,
        eventKey: String(body.eventKey ?? ''),
        summary: typeof body.summary === 'string' ? body.summary : undefined,
        terminalCompany: typeof body.terminalCompany === 'string' ? body.terminalCompany : undefined,
        modelInterest: typeof body.modelInterest === 'string' ? body.modelInterest : undefined,
        contactName: typeof body.contactName === 'string' ? body.contactName : undefined,
        callbackAt: typeof body.callbackAt === 'string' ? body.callbackAt : undefined,
      });
    }, timeout),

    marketConfirm: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.marketConfirm(actor, {
        leadId: String(body.leadId ?? ''),
        version: Number(body.version),
        eventKey: String(body.eventKey ?? ''),
        leaderId: typeof body.leaderId === 'string' ? body.leaderId : undefined,
      });
    }, timeout),

    marketArchive: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.marketArchive(actor, {
        leadId: String(body.leadId ?? ''),
        version: Number(body.version),
        eventKey: String(body.eventKey ?? ''),
        reason: String(body.reason ?? ''),
      });
    }, timeout),

    leaderReassign: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.leaderReassign(actor, {
        leadId: String(body.leadId ?? ''),
        version: Number(body.version),
        eventKey: String(body.eventKey ?? ''),
        targetOwnerId: String(body.targetOwnerId ?? ''),
        followerId: typeof body.followerId === 'string' ? body.followerId : undefined,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        channel: body.channel === 'im_card_notifier' ? 'im_card_notifier' : 'web',
      });
    }, timeout),

    moveStage: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.moveStage(actor, {
        leadId: String(body.leadId ?? ''),
        version: Number(body.version),
        stage: String(body.stage ?? '') as LeadStage,
        nextAction: typeof body.nextAction === 'string' ? body.nextAction : undefined,
      });
    }, timeout),

    convert: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.convertToDeal(actor, {
        leadId: String(body.leadId ?? ''),
        version: Number(body.version),
        eventKey: String(body.eventKey ?? ''),
      });
    }, timeout),

    drilldown: wrapAction(read, 'GET', async actor => service.getDrilldownSummary(actor), timeout),

    remind: wrapAction(read, 'POST', async (actor, ctx) => {
      const body = getBody(ctx);
      return service.sendOverdueReminder(actor, String(body.leadId ?? ''));
    }, timeout),
  };
}
