import { Plugin } from '@nocobase/server';
import { recoverStaleRoleHeader } from '../../../workbench-shell/src/server/roles';
import {
  serverBlueprintRegistry, serverNotifications, serverWorkbenchRegistry,
} from '../../../workbench-shell/src/shared/server-registry';
import { CRM_WORKBENCH_REGISTRATION } from '../shared/shell-domain';
import { CRM_BLUEPRINT_SPEC } from './blueprint';
import { createActorReader, createColleagueReader, readGrants, userId } from './access';
import { createUnionReader, createUnionResolver } from './account-people';
import { createAccountService } from './account-service';
import {
  accessAction, accountActions, dealActions, guardResources, leadActions, partnerUiActions, poolActions, RESOURCE,
} from './actions';
import { registerCrmMcp } from './mcp/register-crm-mcp';
import { createDealMonitor } from './deal-monitor';
import { createDealService } from './deal-service';
import { registerDealSettings, seedDealSettings } from './deal-settings';
import { createLeadService } from './lead-service';
import { registerLeadChannels, registerLeadSla } from './lead-settings';
import { createLeadSlaMonitor } from './lead-sla';
import { createPoolMonitor } from './pool-monitor';
import { createPoolService } from './pool-service';
import { registerPoolPolicy } from './pool-settings';
import { seedCrmRbac } from './rbac-seed';
import {
  ACCOUNT_COLLECTIONS, CRM_COLLECTIONS, DEAL_COLLECTIONS, ensureCrmSchema, LEAD_COLLECTIONS, PARTNER_COLLECTIONS, POOL_COLLECTIONS,
  verifyAccountSchema, verifyDealSchema, verifyLeadSchema, verifyPartnerSchema, verifyPoolSchema,
} from './schema';
import { createHmacProvider, createNonceStore } from './workpartner-auth';
import { createPartnerBridge } from './workpartner-http';
import { createPartnerService } from './workpartner-service';
import { registerQuotes, upgradeQuotes } from './modules/quotes';
import { todayFocusActions } from './modules/today-focus/today-focus-actions';

export { CRM_BLUEPRINT_SPEC };
export { requireApproval, requireRecordAccess, requireWritable } from './access';

interface Monitor { start(): void; stop(): void }
interface HostEvents {
  name?: string;
  on?(event: string, listener: () => void): unknown;
  off?(event: string, listener: () => void): unknown;
}

// The host hands every plugin instance its own proxy of the application and may replace the resource manager on a reload,
// so neither identifies the application. Its name does, and globalThis also covers a second copy of this module.
const monitorKey = Symbol.for('soundworkbench.crm.monitors');
const runtime = globalThis as typeof globalThis & { [monitorKey]?: Map<string, () => void> };
const activeMonitors = runtime[monitorKey] ??= new Map<string, () => void>();
const appName = (app: HostEvents) => app.name ?? 'main';

const releaseMonitors = (app: HostEvents) => activeMonitors.get(appName(app))?.();

function runMonitors(app: HostEvents, monitors: Monitor[]) {
  releaseMonitors(app);
  const name = appName(app);
  const start = () => {
    // Another instance may have taken over since this one was stopped.
    if (activeMonitors.has(name)) return;
    activeMonitors.set(name, release);
    for (const monitor of monitors) monitor.start();
  };
  const stop = () => {
    for (const monitor of monitors) monitor.stop();
    if (activeMonitors.get(name) === release) activeMonitors.delete(name);
  };
  const release = () => {
    stop();
    app.off?.('beforeStop', stop);
    app.off?.('afterStart', start);
  };
  // An application that is stopped and started again without a reload keeps its plugin instances.
  app.on?.('beforeStop', stop);
  app.on?.('afterStart', start);
  start();
  return release;
}

export default class CrmServer extends Plugin {
  async upgrade() { await upgradeQuotes(this.db); }
  private readonly cleanup: Array<() => void> = [];

  async beforeLoad() {
    for (const table of [...CRM_COLLECTIONS, ...LEAD_COLLECTIONS, ...ACCOUNT_COLLECTIONS, ...DEAL_COLLECTIONS, ...POOL_COLLECTIONS,
      ...PARTNER_COLLECTIONS]) {
      if (!this.db.getCollection(table.name)) this.db.collection(table);
    }
  }

  async load() {
    // Timers of an earlier load would keep working on a database that is closed by now.
    releaseMonitors(this.app as HostEvents);
    await ensureCrmSchema(this.db);
    await verifyLeadSchema(this.db);
    await verifyAccountSchema(this.db);
    await verifyDealSchema(this.db);
    await verifyPoolSchema(this.db);
    await verifyPartnerSchema(this.db);
    await seedCrmRbac(this.db);
    await seedDealSettings(this.db);
    const lookup = serverNotifications(this.app);
    const identity = (id: string) => lookup.resolveUserChannelIdentity(id, 'feishu');
    const read = createActorReader(this.db, identity);
    const colleague = createColleagueReader(this.db, identity);
    const unionId = createUnionReader(this.db, identity);
    const notify: typeof lookup.send = message => lookup.send(message);
    const accounts = createAccountService(this.db, read, { unionId, notify });
    const deals = createDealService(this.db, read, {
      unionId, notify, colleague, effective: id => lookup.resolveEffectiveApprover(id, 'crm'),
    });
    const leads = createLeadService(this.db, read, {
      bindAccount: accounts.bindAccount, dedupSources: { accounts: accounts.matchPhone }, prepareDeal: deals.prepareConversion,
    });
    const pool = createPoolService(this.db, read, { notify });
    const partner = createPartnerService(this.db, read);
    const nonces = createNonceStore(this.db);
    // The signature covers the raw body, so the bridge has to run before anything reads it.
    this.app.use(createPartnerBridge(partner, createHmacProvider(nonces), createUnionResolver(this.db, unionId)), {
      tag: 'crm-work-partner', before: ['logger', 'bodyParser', 'dataWrapping'],
    });
    this.app.acl.use(guardResources);
    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === RESOURCE) {
        await recoverStaleRoleHeader(ctx, id => readGrants(this.db, userId(id)));
      }
      return next();
    }, { tag: 'crm-role-recovery', after: 'auth', before: 'setCurrentRole' });
    const actions = {
      access: accessAction(read), ...leadActions(read, leads, deals.canConvert), ...accountActions(read, accounts),
      ...dealActions(read, colleague, deals), ...poolActions(read, pool), ...partnerUiActions(read, partner, accounts),
      ...todayFocusActions(this.db, read),
    };
    const registerGovernance = await (await import('./modules/account-governance')).install(this.db, this.app.acl, actions, accounts, deals, read, unionId);
    const samples = await (await import('./modules/deal-samples-forecast')).prepare(this, read, deals, actions);
    this.app.resourceManager.define({ name: RESOURCE, only: Object.keys(actions), actions });
    this.app.acl.allow(RESOURCE, Object.keys(actions), 'loggedIn');
    this.unregister();
    this.cleanup.push(await registerQuotes(this, read));
    this.cleanup.push(registerGovernance());
    this.cleanup.push(samples.register());
    this.cleanup.push(serverWorkbenchRegistry(this.app).register(CRM_WORKBENCH_REGISTRATION));
    this.cleanup.push(serverBlueprintRegistry(this.app).register(CRM_BLUEPRINT_SPEC));
    this.cleanup.push(registerCrmMcp(this.app, { db: this.db, read, partner }));
    this.cleanup.push(registerLeadSla(this.db), registerLeadChannels(this.db), registerDealSettings(this.db), registerPoolPolicy(this.db));
    this.cleanup.push(runMonitors(this.app as HostEvents, [
      createLeadSlaMonitor(this.db, read, { notify }), createDealMonitor(this.db, read, deals, { notify }),
      createPoolMonitor(this.db, read, pool, { notify }), nonces,
    ]));
  }

  private unregister() {
    for (const remove of this.cleanup.splice(0)) remove();
  }

  async afterDisable() {
    // The host may call this on a fresh instance that never loaded.
    releaseMonitors(this.app as HostEvents);
    this.unregister();
  }
}
