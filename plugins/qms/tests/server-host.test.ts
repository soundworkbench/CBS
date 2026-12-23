import type { Database } from '@nocobase/database';
import type { ActionContext, ServerApplication } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import PluginQmsWorkbench from '../src/server';
import {
  platformConfigRegistry,
  serverBlueprintRegistry,
  serverMcpRegistry,
  type McpToolActor,
} from '../../workbench-shell/src/shared/server-registry';
import {
  evaluateLeafGateStatus,
  evaluateViewAndTabsCompliance,
  flattenBlueprintTree,
  summarizeBlueprintMetrics,
} from '@soundworkbench/workbench-kit/blueprint';
import { QMS_MCP_DOMAIN_COVERAGE_MANIFEST } from '../src/server/mcp/qmsMcpProvider';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

async function loadHost() {
  const grants: Record<string, { roleName: string; default?: boolean }[]> = {
    '1': [{ roleName: 'admin' }],
    '2': [{ roleName: 'member' }, { roleName: 'qms_qe', default: true }],
    '3': [{ roleName: 'member' }],
    '4': [],
  };
  const find = vi.fn(async ({ filter }: { filter: { userId: number | string } }) =>
    grants[filter.userId] ?? []);
  const db = {
    sequelize: {},
    getCollection: () => undefined,
    collection: vi.fn(),
    getRepository: (name: string) => name === 'rolesUsers' ? { find } : undefined,
  } as unknown as Database;
  const use = vi.fn<ServerApplication['resourceManager']['use']>();
  const define = vi.fn<ServerApplication['resourcer']['define']>();
  const plugin = new PluginQmsWorkbench();
  plugin.db = db;
  plugin.app = { db, resourceManager: { use }, resourcer: { define }, acl: { allow: vi.fn() } };
  await plugin.load();
  expect(use).toHaveBeenCalledWith(expect.any(Function), {
    tag: 'qms-workbench-stale-role-recovery', after: 'auth', before: 'setCurrentRole',
  });
  const [recover] = use.mock.calls[0];
  const { actions, name } = define.mock.calls[0][0];
  expect(name).toBe('qmsWorkbench');

  async function run(id: number | null, requested?: string, actionName = 'access') {
    const headers: Record<string, string> = requested ? { 'x-role': requested } : {};
    const ctx: ActionContext = {
      action: { resourceName: name, actionName },
      request: { method: 'GET', headers },
      headers,
      state: id === null ? {} : { currentUser: { id, roles: ['root'] } },
      status: 0,
      body: undefined,
    };
    await recover(ctx, async () => {
      const selected = headers['x-role'];
      if (id !== null && grants[id].length) {
        expect(grants[id].some(({ roleName }) => roleName === selected)).toBe(true);
      } else {
        expect(selected).toBeUndefined();
      }
      ctx.state.currentRole = selected;
      await actions[actionName](ctx, async () => {});
    });
    expect(ctx.withoutDataWrapping).toBe(true);
    return { status: ctx.status, body: ctx.body, role: headers['x-role'] };
  }
  return { run, recover, grants, find, plugin, use };
}

describe('QMS MCP coverage and lifecycle', () => {
  it('covers all eleven domains with exactly seventeen read tools and no write aliases', async () => {
    const { plugin } = await loadHost();
    const registry = serverMcpRegistry(plugin.app);
    const { domains, permanentlyForbidden } = QMS_MCP_DOMAIN_COVERAGE_MANIFEST;
    expect(domains).toEqual({
      dashboard: ['qms_dashboard_summary'],
      ncr: ['qms_list_ncr'],
      capa: ['qms_list_capa'],
      scar: ['qms_list_scar'],
      training: ['qms_list_training_tasks'],
      inspections: ['qms_list_inspections', 'qms_inspection_analytics'],
      rma: ['qms_list_rma', 'qms_get_rma'],
      decision_proofs: ['qms_list_decision_proofs', 'qms_verify_decision_proof'],
      supplier_quality: ['qms_list_supplier_scorecards', 'qms_list_supplier_freezes'],
      documents: ['qms_list_controlled_docs', 'qms_list_due_review_docs'],
      audits: ['qms_list_audits', 'qms_list_audit_findings'],
    });
    expect(permanentlyForbidden).toEqual(['硬删除', '防爆特采放行', '权限配置', '原件下载', '对外报告签发', '优选冻结审批裁决', 'PLM 供应风险写回', '文件签批作废', '迎审白名单修改']);
    const names = Object.values(domains).flat().sort();
    const actor: McpToolActor = {
      userId: '1', numericUserId: 1, displayName: '测试', roles: [], keyId: '', keyPrefix: '', keyName: '',
    };
    for (const role of ['root', 'admin', 'qms_admin', 'qms_engineer', 'qms_viewer', 'qms_auditor']) {
      actor.roles = ['member', role];
      const tools = registry.listToolsForActor(actor);
      expect(tools.map(t => t.name).sort()).toEqual(names);
      for (const tool of tools) {
        expect(tool).toMatchObject({ domainId: 'qms', tier: 'read', legacyAliases: [] });
        expect(registry.resolveTool(tool.name, actor).status).toBe('ok');
      }
    }
    const [previous] = registry.listToolsForActor(actor);
    for (const roles of [[], ['member'], ['qms_qe'], ['qms_qa_mgr'], ['qms_sqe'], ['qms_doc_ctrl'], ['qms_admin_extra']]) {
      actor.roles = roles;
      expect(registry.listToolsForActor(actor)).toEqual([]);
      for (const name of names) expect(registry.resolveTool(name, actor).status).toBe('denied');
    }
    await expect(previous.execute({}, { actor, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    actor.roles = ['admin'];
    await plugin.load();
    expect(registry.listToolsForActor(actor)).toHaveLength(17);
    await plugin.afterDisable();
    expect(registry.listToolsForActor(actor)).toEqual([]);
    for (const name of names) expect(registry.resolveTool(name, actor).status).toBe('not_found');
  });

  it('reads the policy for gateway requests only and keeps it apart between concurrent ones', async () => {
    const { plugin, use } = await loadHost();
    const [middleware] = use.mock.calls.find(([, options]) => options.tag === 'qms-workbench-mcp-policy')!;
    const registry = serverMcpRegistry(plugin.app);
    const actor: McpToolActor = {
      userId: '1', numericUserId: 1, displayName: '', roles: ['admin'], keyId: '', keyPrefix: '', keyName: '',
    };
    let allowedRoles: string[] = [];
    const query = vi.fn(async () => [[{ payload: { rules: [{ domain: 'qms', action: 'mcp.read', allowedRoles }] } }]]);
    plugin.db.sequelize!.query = query;
    const request = (resourceName: string, actionName: string, next: () => Promise<void>) =>
      middleware({ action: { resourceName, actionName }, state: {}, status: 0, body: undefined }, next);

    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const seen: number[] = [];
    const list = async () => { seen.push(registry.listToolsForActor(actor).length); };
    const first = request('workbenchShell', 'mcp', async () => { await gate; await list(); });
    await vi.waitFor(() => expect(query).toHaveBeenCalledOnce());
    allowedRoles = ['admin'];
    await request('workbenchShell', 'mcpCatalog', list);
    release();
    await first;
    expect(seen).toEqual([17, 0]);

    await request('workbenchShell', 'bootstrap', async () => {});
    await request('qmsWorkbench', 'mcp', async () => {});
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('QMS platform settings', () => {
  it('registers four validated settings once per load and removes them on disable', async () => {
    const { plugin } = await loadHost();
    const registry = platformConfigRegistry({ sequelize: plugin.db.sequelize! });
    const cases: Record<string, { value: Record<string, number>; valid: object[]; invalid: object[] }> = {
      rma_sla: {
        value: { exSafetyHours: 4, batchFailureHours: 24, singleUnitHours: 72, generalHours: 168 },
        valid: [{ exSafetyHours: 24 }, { generalHours: 2160 }],
        invalid: [{ exSafetyHours: 25 }, { exSafetyHours: 0 }, { exSafetyHours: 1.5 }, { generalHours: 2161 },
          { generalHours: 71 }, { generalHours: '168' }, { extra: 1 }],
      },
      scar_verification: {
        value: { targetPassLots: 3 },
        valid: [{ targetPassLots: 1 }, { targetPassLots: 20 }],
        invalid: [{ targetPassLots: 0 }, { targetPassLots: 21 }, { targetPassLots: 2.5 }, { extra: 1 }],
      },
      supplier_scorecard: {
        value: { lotPassWeight: 0.5, dppmWeight: 0.3, scarTimelyWeight: 0.2, dppmScale: 200,
          minSampleLots: 3, gradeAMin: 95, gradeBMin: 88, gradeCMin: 75 },
        valid: [{ lotPassWeight: 1, dppmWeight: 0, scarTimelyWeight: 0 }, { lotPassWeight: 0.5000005 },
          { gradeAMin: 100, gradeCMin: 0 }],
        invalid: [{ lotPassWeight: 0.6 }, { lotPassWeight: 0.8, dppmWeight: 0.3, scarTimelyWeight: -0.1 },
          { dppmScale: 0 }, { minSampleLots: 0 }, { gradeAMin: 101 }, { gradeAMin: 88 }, { gradeCMin: 88 },
          { gradeCMin: -1 }, { extra: 1 }],
      },
      inspection_rules: {
        value: { tightenWindowLots: 5, tightenFailThreshold: 2, reduceConsecutivePassLots: 10,
          minConfidenceLots: 5, docReviewAlertDays: 30, defaultDocReviewCycleDays: 365 },
        valid: [{ tightenFailThreshold: 5 }, { docReviewAlertDays: 1 }],
        invalid: [{ tightenFailThreshold: 6 }, { tightenFailThreshold: 0 }, { reduceConsecutivePassLots: 0 },
          { minConfidenceLots: 0.5 }, { docReviewAlertDays: 0 }, { defaultDocReviewCycleDays: 36501 }, { extra: 1 }],
      },
    };

    await plugin.load();
    expect(registry.list('qms').map(entry => entry.module).sort()).toEqual(Object.keys(cases).sort());
    for (const [module, { value, valid, invalid }] of Object.entries(cases)) {
      const entry = registry.get('qms', module)!;
      expect(entry.defaultValue).toEqual(value);
      expect(entry.editableRoles).toEqual(['root', 'admin', 'qms_admin']);
      expect([...entry.readRoles].sort()).toEqual(['root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe',
        'qms_doc_ctrl', 'qms_viewer', 'qms_engineer', 'qms_auditor'].sort());
      for (const change of [{}, ...valid]) expect(entry.validate({ ...value, ...change }), JSON.stringify(change)).toBe(true);
      for (const change of invalid) expect(entry.validate({ ...value, ...change }), JSON.stringify(change)).toBe(false);
      for (const other of [null, [], 'x', {}]) expect(entry.validate(other)).toBe(false);
    }

    await plugin.afterDisable();
    expect(registry.list('qms')).toEqual([]);
    expect(registry.list('platform')).toHaveLength(3);
    await plugin.load();
    expect(registry.list('qms')).toHaveLength(4);
  });

  it('serves runtime settings to every QMS reader and falls back when the database is unavailable', async () => {
    const { run } = await loadHost();
    expect(await run(null, undefined, 'runtimeSettings')).toMatchObject({ status: 401 });
    expect(await run(3, 'root', 'runtimeSettings')).toMatchObject({ role: 'member', status: 403 });
    for (const id of [1, 2]) {
      expect(await run(id, undefined, 'runtimeSettings')).toMatchObject({
        status: 200,
        body: {
          rmaSla: { exSafetyHours: 4 }, scarVerification: { targetPassLots: 3 },
          versions: { productLines: 0, rmaSla: 0, scarVerification: 0, inspectionRules: 0 },
        },
      });
    }
  });
});

describe('QMS shared system blueprint registration and lifecycle', () => {
  it('registers declarative 4-level QMS blueprint with 66 compliant leaves, 6 architecture blocks, zero needsEvidence, and unregisters on disable', async () => {
    const { plugin } = await loadHost();
    const registry = serverBlueprintRegistry(plugin.app);
    const summaries = registry.listSummaries();
    const qmsSummary = summaries.find((item) => item.id === 'qms');

    expect(qmsSummary).toBeDefined();
    expect(qmsSummary).toMatchObject({
      id: 'qms',
      name: '质量工作台',
      version: 'v2.0',
      moduleCount: 4,
      leafCount: 66,
      verifiedCount: 54,
      needsEvidenceCount: 0,
      contractsCount: 66,
      tabCompliantModules: 66,
      architectureBlocksCount: 6,
    });

    const spec = registry.get('qms');
    expect(spec).not.toBeNull();
    expect(spec!.domainNodes).toHaveLength(4);
    expect(spec!.domainRelations!.length).toBeGreaterThanOrEqual(4);

    const flat = flattenBlueprintTree(spec!.nodes);
    const allIds = flat.map((item) => item.node.id);
    expect(new Set(allIds).size).toBe(allIds.length);

    const l1Nodes = flat.filter((item) => item.depth === 0);
    const l2Nodes = flat.filter((item) => item.depth === 1);
    const l3Nodes = flat.filter((item) => item.depth === 2);
    const l4Nodes = flat.filter((item) => item.depth === 3);
    const leaves = flat.filter((item) => item.isLeaf);

    expect(l1Nodes.map((item) => item.node.id)).toEqual([
      'qms-domain-overview',
      'qms-domain-issues',
      'qms-domain-supplier',
      'qms-domain-compliance',
    ]);
    expect(l2Nodes.map((item) => item.node.id)).toEqual([
      'qms-mod-dashboard',
      'qms-mod-rma',
      'qms-mod-coq',
      'qms-mod-inspections',
      'qms-mod-ncr',
      'qms-mod-capa',
      'qms-mod-calibration',
      'qms-mod-scar',
      'qms-mod-supplier-quality',
      'qms-mod-supplier-audit',
      'qms-mod-documents',
      'qms-mod-training',
      'qms-mod-audits',
      'qms-mod-mcp',
      'qms-mod-mgmt-review',
    ]);
    expect(l3Nodes).toHaveLength(22);
    expect(l4Nodes).toHaveLength(66);
    expect(leaves).toHaveLength(66);
    expect(leaves.every((item) => item.depth === 3 && item.pathTitles.length === 4)).toBe(true);
    expect(flat.every((item) => !/^\d+\.\d+/.test(item.node.title))).toBe(true);

    for (const item of [...l2Nodes, ...l3Nodes]) {
      expect(item.isLeaf).toBe(false);
      expect(item.node.summary?.trim().length).toBeGreaterThan(0);
      expect(evaluateViewAndTabsCompliance(item.node).compliant).toBe(true);
      expect((item.node.tabs ?? []).length).toBeGreaterThan(0);
    }

    for (const item of l3Nodes) {
      expect(item.node.id).toMatch(/^qms-scene-[a-z0-9-]+$/);
      expect(item.node.children).toHaveLength(3);
    }

    const plannedIds: string[] = [];
    for (const item of leaves) {
      const leaf = item.node;
      expect(leaf.id).toMatch(/^qms-leaf-[a-z0-9-]+$/);
      const prefix = leaf.id.slice('qms-leaf-'.length);
      expect((leaf.tabs ?? []).length).toBeGreaterThan(0);

      const gate = evaluateLeafGateStatus(leaf);
      expect(gate.hasCompleteContract).toBe(true);
      expect(gate.viewAndTabsCompliant).toBe(true);
      expect(gate.benchmarkCount).toBe(4);
      expect(gate.gen3BenchmarkCount).toBe(2);
      expect(gate.benchmarkMet).toBe(true);
      expect((leaf.benchmarks ?? []).every((b) => b.id.startsWith(`${prefix}-bench-`))).toBe(true);

      if (leaf.status === 'planned') {
        plannedIds.push(leaf.id);
        expect(leaf.evidences ?? []).toHaveLength(0);
        expect(gate.effectiveStatus).toBe('planned');
      } else {
        expect(leaf.status).toBe('verified');
        expect(gate.effectiveStatus).toBe('closed');
        expect(gate.evidenceTier).toBe('L2');
        expect((leaf.evidences ?? []).every((ev) => ev.id.startsWith(`${prefix}-ev-`))).toBe(true);
      }
    }

    expect(plannedIds).toEqual([
      'qms-leaf-coq-prevention-appraisal',
      'qms-leaf-coq-failure-cost',
      'qms-leaf-coq-line-trend',
      'qms-leaf-cal-gauge-registry',
      'qms-leaf-cal-schedule-alert',
      'qms-leaf-cal-overdue-lock',
      'qms-leaf-sup-audit-onboarding',
      'qms-leaf-sup-audit-onsite',
      'qms-leaf-sup-audit-avl-sync',
      'qms-leaf-mgmt-review-minutes',
      'qms-leaf-mgmt-review-actions',
      'qms-leaf-mgmt-review-cases',
    ]);

    const metrics = summarizeBlueprintMetrics(spec!.nodes);
    expect(metrics).toMatchObject({
      totalLeaves: 66,
      closedWithEvidence: 54,
      planned: 12,
      needsEvidence: 0,
      downgradedCount: 0,
      completeContractCount: 66,
      benchmarkCoveredCount: 66,
      benchmarkFullyMetCount: 66,
      viewAndTabsCompliantCount: 66,
      l2RealDriverCount: 54,
      l0Count: 12,
    });

    await plugin.afterDisable();
    expect(registry.get('qms')).toBeNull();
    expect(registry.listSummaries().some((item) => item.id === 'qms')).toBe(false);
  });
});

describe('QMS middleware before host role selection', () => {
  it('recovers an administrator without a base or default role and respects valid selections', async () => {
    const { run } = await loadHost();
    expect(await run(1)).toMatchObject({
      role: 'admin', status: 200, body: { userId: '1', capabilities: { canManageSettings: true } },
    });
    expect(await run(2, 'retired')).toMatchObject({
      role: 'qms_qe', status: 200, body: { userId: '2', capabilities: { canManageSettings: false } },
    });
    expect(await run(2, 'member')).toMatchObject({ role: 'member', status: 200 });
  });

  it('rechecks grants after revocation and denies non-QMS members', async () => {
    const { run, grants } = await loadHost();
    expect((await run(2, 'qms_qe')).status).toBe(200);
    grants[2] = [{ roleName: 'member' }];
    expect(await run(2, 'qms_qe')).toMatchObject({ role: 'member', status: 403 });
    expect(await run(3, 'root')).toEqual({
      role: 'member', status: 403, body: { error: { code: 'FORBIDDEN', message: '当前账号无权执行该操作' } },
    });
    expect(await run(4, 'root')).toMatchObject({ role: undefined, status: 403 });
  });

  it('requires verified QMS access for the legacy system blueprint', async () => {
    const { run, grants } = await loadHost();
    expect(await run(null, undefined, 'systemBlueprint')).toMatchObject({
      status: 401, body: { error: { code: 'UNAUTHENTICATED' } },
    });
    expect(await run(3, 'root', 'systemBlueprint')).toMatchObject({
      role: 'member', status: 403, body: { error: { code: 'FORBIDDEN' } },
    });
    expect(await run(1, undefined, 'systemBlueprint')).toMatchObject({
      role: 'admin', status: 200, body: { html: expect.stringContaining('质量工作台系统蓝图') },
    });
    expect(await run(2, 'retired', 'systemBlueprint')).toMatchObject({ role: 'qms_qe', status: 200 });
    grants[2] = [{ roleName: 'member' }];
    expect(await run(2, 'qms_qe', 'systemBlueprint')).toMatchObject({ role: 'member', status: 403 });
  });

  it('leaves unrelated resources, unauthenticated requests and host-scoped roles alone', async () => {
    const { recover, find } = await loadHost();
    const currentUser = { id: 1 };
    for (const [resourceName, state, role] of [
      ['other', { currentUser }, 'old'],
      ['qmsWorkbench', {}, 'old'],
      ['qmsWorkbench', { currentUser: { id: 1, isGuest: true } }, 'old'],
      ['qmsWorkbench', { currentUser, authTokenRole: 'member' }, 'old'],
      ['qmsWorkbench', { currentUser, isApiKey: true }, 'old'],
      ['qmsWorkbench', { currentUser, attachRoles: [{ name: 'attached' }] }, 'attached'],
      ['qmsWorkbench', { currentUser }, '__union__'],
      ['qmsWorkbench', { currentUser }, 'anonymous'],
    ] as const) {
      const headers = { 'x-role': role };
      const next = vi.fn(async () => {});
      await recover({ action: { resourceName }, headers, state, status: 0, body: undefined }, next);
      expect(next).toHaveBeenCalledOnce();
      expect(headers['x-role']).toBe(role);
    }
    expect(find).not.toHaveBeenCalled();
  });
});
