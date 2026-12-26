import type { Handler } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { notificationBindings, type UserChannelIdentity } from '../../workbench-shell/src/shared/server-registry';
import { seedDealSettings } from '../src/server/deal-settings';
import CrmServer from '../src/server/index';
import { DEFAULT_DEAL_SETTINGS } from '../src/shared/deal-domain';
import { dealFixture, httpContext, policyRules } from './deal-fixture';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

it('seeds forecast odds on startup, repairs a missing current row and preserves admin changes', async () => {
  const f = await dealFixture();
  const plugin = new CrmServer();
  const actions: Record<string, Handler> = {};
  plugin.db = f.db;
  plugin.app = {
    use() {}, acl: { use() {}, allow() {} },
    resourceManager: {
      use() {},
      define(resource) {
        if (resource.name === 'crmWorkbench') Object.assign(actions, resource.actions);
      },
    },
  };
  const bindings = notificationBindings(plugin.app);
  bindings.service = {
    upsertUserChannelIdentity: vi.fn(), resolveEffectiveApprover: vi.fn(),
    send: vi.fn(), dispatchDue: vi.fn(), handleApproval: vi.fn(),
    async resolveUserChannelIdentity(id): Promise<UserChannelIdentity> {
      return { userId: String(id), channel: 'feishu', externalIdType: 'union_id',
        externalId: ['on', 'member-' + id].join('_'), source: 'users' };
    },
  };
  const current = () => f.config.get('crm', 'deal_settings');
  const history = () => f.config.history('crm', 'deal_settings');
  const forecast = async () => {
    const ctx = httpContext('GET', 4);
    await actions.dealForecast(ctx, async () => {});
    return ctx.body;
  };

  try {
    await f.reset();
    f.state.tables.roles = [];
    await f.pg.exec('DELETE FROM wb_platform_configs');
    await plugin.load();
    expect(await current()).toEqual({ source: 'db', version: 1, value: DEFAULT_DEAL_SETTINGS });
    expect(await history()).toMatchObject([{ version: 1, payload: DEFAULT_DEAL_SETTINGS }]);

    await f.configure('platform', 'rbac_policies', { rules: policyRules() });
    await f.deal(4, { amount: 1000 });
    await f.pg.exec("DELETE FROM wb_platform_configs WHERE namespace='crm' AND module='deal_settings'");
    await plugin.load();
    expect(await current()).toEqual({ source: 'db', version: 2, value: DEFAULT_DEAL_SETTINGS });
    expect(await history()).toMatchObject([{ version: 2 }, { version: 1 }]);
    expect(await forecast()).toMatchObject({
      warning: null, invalidStages: [], periods: [{ amount: '1000.00', weightedAmount: '100.00' }],
    });

    const custom = { ...DEFAULT_DEAL_SETTINGS,
      stageProbabilities: { ...DEFAULT_DEAL_SETTINGS.stageProbabilities, discovery: 40 } };
    await f.config.change({ namespace: 'crm', module: 'deal_settings', expectedVersion: 2,
      actor: { userId: '1', roles: ['crm_admin'] }, operation: 'change', payload: custom });
    await plugin.load();
    expect(await current()).toEqual({ source: 'db', version: 3, value: custom });
    expect(await history()).toHaveLength(3);
    expect(await forecast()).toMatchObject({ warning: null, periods: [{ weightedAmount: '400.00' }] });

    await f.pg.exec("DELETE FROM wb_platform_configs WHERE namespace='crm' AND module='deal_settings'");
    await Promise.all([seedDealSettings(f.db), seedDealSettings(f.db)]);
    expect(await current()).toEqual({ source: 'db', version: 4, value: DEFAULT_DEAL_SETTINGS });
    expect(await history()).toHaveLength(4);
  } finally {
    await plugin.afterDisable();
    await f.pg.close();
  }
}, 30_000);
