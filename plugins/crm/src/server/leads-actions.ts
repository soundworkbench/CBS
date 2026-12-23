import type { ActionContext, Handler } from '@nocobase/server';
import { activeRoleScope } from '../../../workbench-shell/src/server/roles';
import { isCrmRole } from '../shared/roles';
import type { LeadStage, LeadStatus } from '../shared/leads';
import { CrmDenied, type ActorReader, type CrmActor } from './access';
import { CrmLeadError, type CrmLeadsService } from './leads-service';

export const LEADS_RESOURCE = 'crmLeads';

async function resolveAuthenticatedActor(ctx: ActionContext, read: ActorReader): Promise<CrmActor> {
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
  if (!ctx.state.currentUser?.id || activeRole === 'anonymous') {
    ctx.throw(401, 'CRM_AUTH_REQUIRED');
  }
  if (isApiKey || !activeRole) {
    ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  const roles = activeRole === '__union__' && Array.isArray(activeRoles)
    ? activeRoles.filter(isCrmRole)
    : [activeRole].filter(isCrmRole);
  const actor = await read(ctx.state.currentUser.id, roles);
  actor.impersonating = ctx.state.impersonating === true;
  return actor;
}

function wrapLeadAction(
  read: ActorReader,
  method: 'GET' | 'POST',
  run: (actor: CrmActor, ctx: ActionContext) => Promise<unknown>,
): Handler {
  return async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    if (ctx.request.method !== method) {
      if (ctx.state.impersonating && ctx.request.method !== 'GET') {
        ctx.throw(403, 'IMPERSONATE_READONLY');
      }
      ctx.throw(405, 'METHOD_NOT_ALLOWED');
    }
    if (method === 'POST' && ctx.state.impersonating) {
      ctx.throw(403, 'IMPERSONATE_READONLY');
    }
    try {
      const actor = await resolveAuthenticatedActor(ctx, read);
      ctx.body = await run(actor, ctx);
    } catch (error) {
      if (error instanceof CrmDenied) ctx.throw(error.status, error.code);
      if (error instanceof CrmLeadError) ctx.throw(error.status, error.code);
      throw error;
    }
    return next();
  };
}

function bodyOf(ctx: ActionContext): Record<string, unknown> {
  return (ctx.request.body && typeof ctx.request.body === 'object' ? ctx.request.body : {}) as Record<string, unknown>;
}

export function createLeadsActions(read: ActorReader, service: CrmLeadsService): Record<string, Handler> {
  return {
    list: wrapLeadAction(read, 'GET', async (actor, ctx) => {
      const q = ctx.query ?? {};
      return service.listLeads(actor, {
        status: typeof q.status === 'string' ? (q.status as LeadStatus | 'all') : undefined,
        stage: typeof q.stage === 'string' ? (q.stage as LeadStage | 'all') : undefined,
        search: typeof q.search === 'string' ? q.search : undefined,
        ownerId: typeof q.ownerId === 'string' ? q.ownerId : undefined,
        overdueOnly: q.overdueOnly === 'true' || q.overdueOnly === true,
        overdueBucket: q.overdueBucket === 'gt_48h' || q.overdueBucket === 'gt_72h' ? q.overdueBucket : undefined,
        mineOnly: q.mineOnly === 'true' || q.mineOnly === true,
      });
    }),

    get: wrapLeadAction(read, 'GET', async (actor, ctx) => {
      const id = String(ctx.query?.id ?? '').trim();
      if (!id) throw new CrmLeadError(400, 'INVALID_LEAD_ID');
      return service.getLeadDetail(actor, id);
    }),

    dedup: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.fourSourceDedup(actor, {
        phone: typeof body.phone === 'string' ? body.phone : null,
        companyName: typeof body.companyName === 'string' ? body.companyName : null,
      });
    }),

    create: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.createLead(actor, {
        leadCode: typeof body.leadCode === 'string' ? body.leadCode : undefined,
        phone: typeof body.phone === 'string' ? body.phone : null,
        companyName: typeof body.companyName === 'string' ? body.companyName : '',
        companyVerified: body.companyVerified === true,
        terminalCompany: typeof body.terminalCompany === 'string' ? body.terminalCompany : null,
        callerCompany: typeof body.callerCompany === 'string' ? body.callerCompany : null,
        isChannelProxy: body.isChannelProxy === true,
        brandOrModelSpecified: body.brandOrModelSpecified === true,
        contactName: typeof body.contactName === 'string' ? body.contactName : null,
        requirement: typeof body.requirement === 'string' ? body.requirement : null,
        productLine: typeof body.productLine === 'string' ? body.productLine : (actor.productLines[0] ?? ''),
        modelHint: typeof body.modelHint === 'string' ? body.modelHint : null,
        regionCode: typeof body.regionCode === 'string' ? body.regionCode : undefined,
        department: typeof body.department === 'string' ? body.department : undefined,
        teamId: typeof body.teamId === 'string' ? body.teamId : undefined,
        source: typeof body.source === 'string' ? body.source : undefined,
        fieldSources: (body.fieldSources && typeof body.fieldSources === 'object'
          ? body.fieldSources as Record<string, string> : undefined),
        nextAction: typeof body.nextAction === 'string' ? body.nextAction : null,
        nextActionAt: typeof body.nextActionAt === 'string' ? body.nextActionAt : null,
        eventKey: typeof body.eventKey === 'string' ? body.eventKey : undefined,
      });
    }),

    asrExtract: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.asrExtract(actor, {
        recordingId: String(body.recordingId ?? ''),
        audioUrl: String(body.audioUrl ?? ''),
        leadId: body.leadId ? String(body.leadId) : undefined,
      });
    }),

    callbackMerge: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.callbackMerge(actor, {
        leadId: String(body.leadId ?? ''),
        eventKey: typeof body.eventKey === 'string' ? body.eventKey : undefined,
        recordingId: typeof body.recordingId === 'string' ? body.recordingId : null,
        companyName: typeof body.companyName === 'string' ? body.companyName : null,
        contactName: typeof body.contactName === 'string' ? body.contactName : null,
        requirement: typeof body.requirement === 'string' ? body.requirement : null,
        modelHint: typeof body.modelHint === 'string' ? body.modelHint : null,
        ownerId: typeof body.ownerId === 'string' ? body.ownerId : null,
      });
    }),

    multimodalCapture: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.multimodalCapture(actor, {
        channel: body.channel === 'work_partner_bridge' ? 'work_partner_bridge' : 'inline_upload',
        attachments: Array.isArray(body.attachments) ? body.attachments as Array<{
          id?: string; name: string; mimeType: string; sizeBytes: number; url?: string;
        }> : [],
        extractedFields: (body.extractedFields && typeof body.extractedFields === 'object'
          ? body.extractedFields as Record<string, string> : {}),
      });
    }),

    registryVerify: wrapLeadAction(read, 'POST', async (_actor, ctx) => {
      const body = bodyOf(ctx);
      return service.registryVerify(String(body.companyName ?? ''));
    }),

    marketConfirm: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.marketConfirm(actor, {
        leadId: String(body.leadId ?? ''),
        decision: body.decision === 'archive' ? 'archive' : 'confirm',
        leaderId: typeof body.leaderId === 'string' ? body.leaderId : null,
        companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
        eventKey: typeof body.eventKey === 'string' ? body.eventKey : undefined,
      });
    }),

    bulkMarketConfirm: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      const leadIds = Array.isArray(body.leadIds) ? body.leadIds.map(String) : [];
      return service.bulkMarketConfirm(actor, {
        leadIds,
        decision: body.decision === 'archive' ? 'archive' : 'confirm',
        reason: typeof body.reason === 'string' ? body.reason : undefined,
      });
    }),

    leaderReassign: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.leaderReassign(actor, {
        leadId: String(body.leadId ?? ''),
        targetOwnerId: String(body.targetOwnerId ?? ''),
        version: Number(body.version ?? 0),
        eventKey: String(body.eventKey ?? ''),
        channel: body.channel === 'im_card' ? 'im_card' : 'web',
        reason: typeof body.reason === 'string' ? body.reason : undefined,
      });
    }),

    updateStage: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.updateStage(actor, {
        leadId: String(body.leadId ?? ''),
        stage: String(body.stage ?? '') as LeadStage,
        version: Number(body.version ?? 0),
        nextAction: body.nextAction === undefined ? undefined : (body.nextAction == null ? null : String(body.nextAction)),
      });
    }),

    convertToDeal: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.convertToDeal(actor, {
        leadId: String(body.leadId ?? ''),
        version: Number(body.version ?? 0),
        eventKey: typeof body.eventKey === 'string' ? body.eventKey : undefined,
      });
    }),

    watchdogRemind: wrapLeadAction(read, 'POST', async (actor, ctx) => {
      const body = bodyOf(ctx);
      return service.triggerOverdueWatchdog(actor, typeof body.windowKey === 'string' ? body.windowKey : '48h');
    }),

    search: wrapLeadAction(read, 'GET', async (actor, ctx) => {
      return { items: await service.searchLeadsMasked(actor, String(ctx.query?.q ?? '')) };
    }),
  };
}
