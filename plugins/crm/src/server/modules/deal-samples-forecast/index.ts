import type { ActionContext, Handler, Plugin } from '@nocobase/server';
import { activeRoleScope } from '../../../../../workbench-shell/src/server/roles';
import {
  serverAttachments, serverMcpRegistry, type McpToolProvider,
} from '../../../../../workbench-shell/src/shared/server-registry';
import { isCrmRole } from '../../../shared/roles';
import { CrmDenied, previewAs, userId, type ActorReader, type CrmActor } from '../../access';
import { createAccountStore } from '../../account-store';
import type { DealService } from '../../deal-service';
import { LeadError } from '../../lead-input';
import { assertNoContactData, createMcpPolicyRuntime } from '../../mcp/mcp-policy';
import { sampleAccess } from './access';
import { registerConfig } from './config';
import { createForecast } from './forecast';
import { createReminders } from './reminders';
import { createSamples, reportDomain } from './samples';
import { ensureSamples } from './schema';

export const guardSamples: Handler = async (ctx, next) => {
  if (ctx.action?.resourceName?.split('.').includes('crm_deal_samples')) {
    if (!ctx.state.currentUser?.id) ctx.throw(401, 'UNAUTHENTICATED');
    ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

export async function prepare({ db, app }: Pick<Plugin, 'app' | 'db'>, read: ActorReader, deals: DealService,
  actions: Record<string, Handler>, clock = () => new Date()) {
  const store = createAccountStore(db);
  await ensureSamples(store);
  const access = sampleAccess(db, read, store);
  const samples = createSamples(store, access, clock);
  const charts = createForecast(store, deals);
  const reminders = createReminders(app, store, access, clock);
  const attachments = serverAttachments(app);
  app.acl.use(guardSamples);

  function endpoint(method: 'GET' | 'POST', run: (actor: CrmActor, raw: unknown) => Promise<unknown>): Handler {
    return async (ctx, next) => {
      ctx.set('Cache-Control', 'no-store');
      const id = ctx.state.currentUser?.id;
      if (!id) ctx.throw(401, 'UNAUTHENTICATED');
      if (ctx.request.method !== method) ctx.throw(405, 'METHOD_NOT_ALLOWED');
      try {
        const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
        if (isApiKey || !activeRole || activeRole === 'anonymous') throw new CrmDenied();
        const roles = activeRole === '__union__' && Array.isArray(activeRoles)
          ? activeRoles.filter(isCrmRole) : [activeRole].filter(isCrmRole);
        let actor = await access.member(userId(id), roles);
        actor.impersonating = !!ctx.state.impersonating;
        const { previewUserId, ...query } = ctx.query ?? {};
        if (previewUserId !== undefined) actor = await previewAs(actor, previewUserId, read);
        const write = method === 'POST';
        const scoped = await access.authorize(actor, write);
        const action = ctx.action as ActionContext['action'] & { params?: { values?: unknown } };
        const input = write ? action?.params?.values ?? (ctx.request as { body?: unknown }).body : query;
        ctx.body = await run(scoped, input);
      } catch (error) {
        if (error instanceof LeadError || error instanceof CrmDenied) ctx.throw(error.status, error.code);
        throw error;
      }
      return next();
    };
  }

  // Once committed, a near-due loan gets an immediate check. The recurring monitor
  // recovers failed checks without turning a committed registration into a failed request.
  async function checkNow(sampleId: string) {
    try { await reminders.sweep(sampleId); }
    catch { console.warn('[crm] sample reminder check deferred'); }
  }

  const handlers: Record<string, Handler> = {
    listDealSamples: endpoint('GET', samples.list),
    createDealSample: endpoint('POST', async (actor, input) => {
      const sample = await samples.create(actor, input);
      if (sample.kind === 'loan') await checkNow(sample.id);
      return { sample };
    }),
    demonstrateDealSample: endpoint('POST', (actor, input) => samples.change(actor, input, 'demonstrate')),
    rescheduleDealSample: endpoint('POST', async (actor, input) => {
      const result = await samples.change(actor, input, 'reschedule');
      await checkNow(result.sample.id);
      return result;
    }),
    bindDealSampleReport: endpoint('POST', (actor, input) => samples.change(actor, input, 'bind')),
    returnDealSample: endpoint('POST', (actor, input) => samples.change(actor, input, 'return')),
    dealForecast: endpoint('GET', charts.forecast),
    listDeals: endpoint('GET', charts.list),
    dealBoard: endpoint('GET', charts.board),
  };
  Object.assign(actions, handlers);

  const runtime = createMcpPolicyRuntime({ db, read });
  const provider: McpToolProvider = {
    domainId: 'crm', namespacePrefixes: ['crm_'], canAccess: actor => actor.roles.some(isCrmRole),
    tools: [
      { name: 'crm_list_deal_samples', description: '查询商机样机脱敏摘要',
        properties: { dealId: { type: 'string' } }, required: ['dealId'] },
      { name: 'crm_deal_forecast', description: '按当前商机范围查询漏斗和加权预测',
        properties: Object.fromEntries([...deals.query.filters, 'unit', 'period', 'reachedStage'].map(key => [key, { type: 'string' }])),
        required: [] },
    ].map(({ name, description, properties, required }) => ({
      name, description, tier: 'read',
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
      async execute(args, { actor }) {
        assertNoContactData(args);
        if (!await runtime.canDiscoverTool('crm_list_deals', actor)) throw new CrmDenied();
        const scoped = await access.authorize(await access.member(actor.userId, actor.roles), false, undefined, true);
        return name === 'crm_list_deal_samples' ? samples.list(scoped, args, true) : charts.forecast(scoped, args);
      },
    })),
  };

  return {
    handlers, reminders,
    register() {
      const cleanup = [
        registerConfig(db), attachments.registerDomain(reportDomain, samples.attachmentPolicy),
        reminders.register(), serverMcpRegistry(app).register(provider),
      ];
      // Share the existing five-minute monitor, including its reload/stop lifecycle.
      const deliver = deals.blockers.deliverWaiting;
      deals.blockers.deliverWaiting = async () => {
        const counts = await deliver();
        try {
          const result = await reminders.sweep();
          counts.sent += result.sent;
          counts.failed += result.failed;
        } catch { counts.failed++; }
        return counts;
      };
      return () => {
        deals.blockers.deliverWaiting = deliver;
        for (const remove of cleanup) remove();
      };
    },
  };
}
