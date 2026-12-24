import type { Database } from '@nocobase/database';
import type { Application } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { computeMcpCapabilitiesFromRoles, hasMcpReadRole } from '../src/server/mcp/auth-guard';
import { getMcpToolByName, isToolAllowedForContext } from '../src/server/mcp/tools';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { PLM_POLICY_ACTIONS, STATIC_BLUEPRINT_ACTIONS } from '../src/server/plugin-access';
import { allProjects } from '../src/server/project-scope';
import { canPlmAction, plmRoles, withPlmPolicy } from '../src/server/rbac-policy';
import { createWiringMockApp, createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
vi.mock('@nocobase/server', () => ({
  Plugin: class {
    constructor(public app: Application) {}
    get db() { return this.app.db; }
  },
}));

function store(payload: unknown) {
  const query = vi.fn(async () => payload === undefined ? [[], {}] : [[{ payload }], {}]);
  return { db: { sequelize: { query } } as unknown as Database, query };
}

const rule = (action: string, allowedRoles: string[], domain = 'rd') => ({ domain, action, allowedRoles });

describe('PLM platform access policies', () => {
  it('preserves separate default privileges, including legacy project labels and dedicated MCP roles', async () => {
    const { db, query } = store(undefined);
    await withPlmPolicy(db, () => {
      expect(canPlmAction('access.admin', ['root'])).toBe(false);
      expect(canPlmAction('access.admin', ['rd_builder'])).toBe(true);
      expect(canPlmAction('ipd.node.write', ['rd_line_owner'])).toBe(true);
      expect(canPlmAction('ipd.gate.approve', ['rd_line_owner', 'root'])).toBe(false);
      expect(canPlmAction('ipd.gate.approve', ['TR评审专家'])).toBe(true);
      expect(canPlmAction('ipd.node.reopen', ['项目经理'])).toBe(true);
      expect(canPlmAction('ipd.node.privileged', ['项目经理'])).toBe(false);
      expect(hasMcpReadRole(['planning_reader'])).toBe(false);
      for (const role of ['rd_ipd_agent', 'rd_line_owner']) {
        expect(computeMcpCapabilitiesFromRoles([role], true)).toMatchObject({ canRead: true, canWrite: false });
      }
    });
    expect(query).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledWith(expect.stringMatching(/wb_platform_configs.*'platform'.*'rbac_policies'/));
  });

  it('replaces only matching rules and keeps empty grants closed', async () => {
    const { db } = store(JSON.stringify({ rules: [
      rule('capacity.write', ['local_editor']), rule('mcp.read', ['rd_pmo']),
      rule('access.admin', []), rule('ipd.write', [], 'planning'),
    ] }));
    await withPlmPolicy(db, () => {
      expect(canPlmAction('capacity.write', ['admin'])).toBe(false);
      expect(canPlmAction('capacity.write', ['旧岗位', 'local_editor', 'local_editor'])).toBe(true);
      expect(canPlmAction('capacity.write', ['Local_Editor'])).toBe(false);
      expect(plmRoles('access.admin')).toEqual([]);
      expect(canPlmAction('access.admin', ['admin'])).toBe(false);
      expect(canPlmAction('ipd.write', ['rd_member'])).toBe(true);
      expect(hasMcpReadRole(['rd_member'])).toBe(false);
      expect(hasMcpReadRole(['rd_pmo'])).toBe(true);
      expect(computeMcpCapabilitiesFromRoles(['rd_pmo'], false).canRead).toBe(false);
      expect(allProjects({ userId: '7', roles: ['local_editor'] })).toBe(false);
    });
    expect(canPlmAction('capacity.write', ['admin'])).toBe(true);
  });

  it('isolates simultaneous requests across asynchronous service calls', async () => {
    const check = (role: string) => withPlmPolicy(store({ rules: [rule('vault.publish', [role])] }).db, async () => {
      await Promise.resolve();
      return canPlmAction('vault.publish', ['doc_control']);
    });
    expect(await Promise.all([check('admin'), check('doc_control')])).toEqual([false, true]);
  });

  it('denies malformed or unavailable policies and distinguishes a missing shell table', async () => {
    for (const bad of [null, { rules: [rule('mcp.read', ['guest'])] },
      { rules: [rule('mcp.read', []), rule('mcp.read', ['admin'])] }]) {
      await withPlmPolicy(store(bad).db, () => {
        expect(hasMcpReadRole(['admin'])).toBe(false);
        expect(plmRoles('access.admin')).toEqual([]);
      });
    }
    const { db, query } = store(undefined);
    query.mockRejectedValueOnce(new Error('lookup unavailable'));
    expect(await withPlmPolicy(db, () => canPlmAction('access.admin', ['admin']))).toBe(false);
    query.mockRejectedValueOnce({ original: { code: '42P01' } });
    expect(await withPlmPolicy(db, () => canPlmAction('access.admin', ['admin']))).toBe(true);
  });

  it('keeps defaults on hosts without SQL while roles outside the grant stay denied', async () => {
    const db = { sequelize: { getDialect: () => 'sqlite' } } as unknown as Database;
    await withPlmPolicy(db, () => {
      expect(canPlmAction('ipd.write', ['rd_member'])).toBe(true);
      expect(canPlmAction('ipd.write', ['rd_viewer'])).toBe(false);
      expect(canPlmAction('ipd.write', [])).toBe(false);
    });
    expect(await withPlmPolicy({} as Database, () => canPlmAction('ipd.write', ['admin']))).toBe(false);
  });

  it('keeps dedicated MCP writes when general write grants are overridden', async () => {
    const allowed = (name: string, role: string) => {
      const tool = getMcpToolByName(name);
      if (!tool) throw new Error(name);
      return isToolAllowedForContext(tool, {
        userId: '7', roles: [role], ...computeMcpCapabilitiesFromRoles([role], true),
      }).allowed;
    };
    await withPlmPolicy(store({ rules: [rule('mcp.write', ['rd_pmo'])] }).db, () => {
      for (const role of ['rd_ipd_agent', 'rd_line_owner']) {
        expect(allowed('ipd_deliverable_upsert', role)).toBe(true);
        expect(allowed('ipd_review_findings_submit', role)).toBe(true);
        expect(allowed('ipd_project_update', role)).toBe(false);
      }
      expect(allowed('ipd_node_update', 'rd_line_owner')).toBe(true);
      expect(allowed('ipd_node_update', 'rd_ipd_agent')).toBe(false);
      for (const role of ['rd_member', 'rd_viewer', 'admin']) {
        expect(allowed('ipd_deliverable_upsert', role)).toBe(false);
      }
      expect(allowed('ipd_deliverable_upsert', 'rd_pmo')).toBe(true);
    });
    await withPlmPolicy(store({ rules: [rule('mcp.write', ['rd_pmo']), rule('mcp.deliverable', ['rd_pmo'])] }).db, () => {
      expect(allowed('ipd_deliverable_upsert', 'rd_ipd_agent')).toBe(false);
    });
  });

  it('loads the policy for every action that checks sunset or power administration', () => {
    for (const name of ['feishuSunsetControls', 'feishuSunsetUpdate', 'feishuSunsetReadiness',
      'ipdTimesheetMonthly', 'ipdTimesheetExport', 'ipdTimesheetRemind', 'commandPaletteSearch',
      'plmEcrReminderSettings', 'plmEcrReminderConfigure', 'plmEcrReminderRun']) {
      expect(PLM_POLICY_ACTIONS.has(name)).toBe(true);
    }
  });

  it('applies separate read, risk and general write overrides to linked work items', async () => {
    const reads = ['ipdWorkItemLinks', 'ipdWorkItemCloseCheck'];
    const db = createWiringMockDb();
    const app = { ...createWiringMockApp(db), resourceManager: {} };
    const plugin = new PluginRdWorkbenchServer(app);
    await plugin.load();
    let rules: ReturnType<typeof rule>[] = [];
    const original = db.sequelize.query;
    Object.assign(db.sequelize, { query: async (sql: string, options?: { bind?: unknown[] }) =>
      sql.includes('rbac_policies') ? [[{ payload: { rules } }], {}] : original(sql, options) });
    // Incomplete input gets 400 only after the role check has passed.
    const status = async (name: string, body = {}) =>
      (await app.invokeAction(name, reads.includes(name) ? {} : { method: 'POST', body })).status;
    const statuses = async () => ({
      reads: [await status('ipdWorkItemLinks'), await status('ipdWorkItemCloseCheck')],
      risk: [await status('ipdRiskDeriveIssue'), await status('ipdIssueDeriveRisk'),
        await status('ipdWorkItemDeriveTask', { sourceType: 'risk' })],
      general: [await status('ipdTaskDeriveIssue'), await status('ipdWorkItemDeriveTask', { sourceType: 'issue' })],
    });
    expect(await statuses()).toEqual({ reads: [400, 400], risk: [400, 400, 400], general: [400, 400] });
    rules = [rule('ipd.read', [])];
    expect(await statuses()).toEqual({ reads: [403, 403], risk: [400, 400, 400], general: [400, 400] });
    rules = [rule('ipd.write', [])];
    expect(await statuses()).toEqual({ reads: [400, 400], risk: [403, 403, 403], general: [400, 400] });
    rules = [rule('workbench.write', [])];
    expect(await statuses()).toEqual({ reads: [400, 400], risk: [400, 400, 400], general: [403, 403] });
    await plugin.afterDisable();
  });

  it('rechecks policy before serving a warm read and skips unrelated actions', async () => {
    const db = createWiringMockDb();
    const app = { ...createWiringMockApp(db), resourceManager: {} };
    const plugin = new PluginRdWorkbenchServer(app);
    await plugin.load();
    let rules: ReturnType<typeof rule>[] = [];
    const query = vi.fn(async () => [[{ payload: { rules } }], {}]);
    const original = db.sequelize.query;
    Object.assign(db.sequelize, { query: (sql: string, options?: { bind?: unknown[] }) =>
      sql.includes('rbac_policies') ? query() : original(sql, options) });
    for (const name of [...STATIC_BLUEPRINT_ACTIONS, 'bizOverviewSummary', 'dataGapRegistryList']) {
      expect(PLM_POLICY_ACTIONS.has(name)).toBe(false);
    }
    await app.invokeAction('systemOverview');
    await app.invokeAction('bizOverviewSummary');
    expect((await app.invokeAction('ipdRisksList', { user: null })).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    expect((await app.invokeAction('ipdRisksList')).status).toBe(200);
    rules = [rule('ipd.read', [])];
    expect((await app.invokeAction('ipdRisksList')).status).toBe(403);
    rules = [rule('ipd.read', ['rd_pmo'])];
    expect((await app.invokeAction('ipdRisksList')).status).toBe(200);
    expect(query).toHaveBeenCalledTimes(3);
    await plugin.afterDisable();
  });
});
