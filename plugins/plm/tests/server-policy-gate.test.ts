import { describe, expect, it, vi } from 'vitest';
import {
  PluginRdServer, RdPolicyGateRegistry, type PolicyGateInput, type PolicyGateResult,
} from '../src/server/index';
import { createWiringMockApp, createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: unknown;
    constructor(public app: { db: unknown }) { this.db = app.db; }
  },
}));
vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const allow = { passed: true, violatedRules: [], proofHash: 'proof-1' };
const deny = { passed: false, violatedRules: ['rule-1'], proofHash: 'proof-2', summary: 'Denied' };
const admin = { id: '71', roles: ['admin'] };
const projectId = 'NAT-101';
const financialRow = {
  project_code: 'P-7', product_line: 'Line A', scenario: 'base', discount_rate_pct: 8,
  rd_capex_k: 3, rd_opex_k: 2, gross_margin_pct: 40, npv_k: 2.41, irr_pct: 60, payback_months: 7.5,
  yearly_plan_json: [{ year: 1, units: 1000, asp: 20, unitCost: 12, opexK: 0, revenueK: 20 }],
};
const financialSummary = {
  recordId: 7, projectCode: 'P-7', productLine: 'Line A', scenario: 'base',
  currentStatus: 'under_review', lockVersion: 1, grossMarginPct: 40,
  revenueTotal: 20, rdInvestment: 5, npv: 2.41, irr: 60, paybackMonths: 7.5,
};
const forged = {
  action: 'freeze', recordId: 123, currentStatus: 'forged', targetStatus: 'forged',
  persisted: { status: 'forged' }, productLine: 'forged', projectCode: 'forged', lockVersion: 9,
  verdict: 'forged', changeNo: 'forged', priority: 'forged', riskLevel: 'forged', affectedPartsCount: 9,
};
const cases = [
  {
    name: 'businessCasesTransition', actionType: 'rd.business_case.transition',
    entityType: 'business_case', entityId: '7',
    request: { user: admin, body: { id: 7, lock_version: 1 } },
  },
  {
    name: 'ipdNodeUpdate', actionType: 'rd.ipd.node_update',
    entityType: 'rd_project', entityId: projectId,
    request: { body: { projectId, nodeKey: 'task', plannedEnd: '2027-01-15', expectedLockVersion: 1 } },
  },
  {
    name: 'ipdTrEvaluate', actionType: 'rd.ipd.tr_evaluate',
    entityType: 'rd_project', entityId: projectId,
    request: { query: { projectId, nodeKey: 'gate' } },
  },
  {
    name: 'plmEcrTransition', actionType: 'rd.plm.ecr_transition',
    entityType: 'hardware_baseline', entityId: 'ECR-1',
    request: { body: { ecrNo: 'ECR-1', action: 'approve' } },
  },
  {
    name: 'plmTransitionEcn', actionType: 'rd.plm.ecn_transition',
    entityType: 'hardware_baseline', entityId: 'ECN-1',
    request: { body: { id: 'ECN-1', action: 'submit' } },
  },
];

async function fixture() {
  const db = createWiringMockDb();
  const app = createWiringMockApp(db);
  const plugin = new PluginRdServer(app as any);
  await plugin.load();
  db._rolesUsers.push({ userId: admin.id, roleName: 'admin' });
  db._tables.set('rd_business_cases', [{ id: 7, lock_version: 1, status: 'under_review', ...financialRow }]);
  db._tables.set('rd_projects', [{
    id: 1, work_item_id: projectId, source: 'native', planning_product_code: 'P-7', line_name: 'Line A',
  }]);
  db._tables.set('rd_workflow_nodes', [
    { id: 1, project_work_item_id: projectId, node_key: 'task', owner_role: 'PMO', lock_version: 1,
      stage_key: 'dev', status: 'in_progress' },
    { id: 2, project_work_item_id: projectId, node_key: 'gate', node_type: 'gate', lock_version: 1,
      stage_key: 'test', status: 'pre_review' },
  ]);
  db._tables.set('rd_plm_ecrs', [{ ecr_no: 'ECR-1', status: 'evaluating', applicant_user_id: '72' }]);
  db._tables.set('rd_plm_ecns', [{ ecn_no: 'ECN-1', status: '草稿' }]);
  const audit = db._tables.get('rd_access_audit_logs')!;
  const businessRows = () => structuredClone([...db._tables].filter(([name]) => name !== 'rd_access_audit_logs'));
  return { db, app, plugin, audit, businessRows };
}

describe('policy gate at the registered resource', () => {
  it('denies a status-only request using the stored commercial baseline before writing', async () => {
    const { app, plugin, db, businessRows } = await fixture();
    const initial = businessRows();
    const evaluator = vi.fn(({ payload }: PolicyGateInput) =>
      payload.grossMarginPct === financialRow.gross_margin_pct && payload.productLine === financialRow.product_line
        ? deny : allow);
    plugin.registerPolicyGate(evaluator);
    const result = await app.invokeAction('businessCaseUpdate', {
      user: admin, body: { id: 7, lock_version: 1, status: 'approved' },
    });
    expect(result).toMatchObject({ status: 422, body: { code: 'POLICY_GATE_DENIED' } });
    expect(evaluator.mock.calls[0][0].payload).toMatchObject({
      ...financialSummary, action: 'transition', entityType: 'business_case', targetStatus: 'approved',
      persisted: financialSummary,
    });
    expect(db._getTxCount()).toBe(0);
    expect(businessRows()).toEqual(initial);
  });

  it('freezes only stored metrics and keeps structured extensions separate from trusted fields', async () => {
    const { app, plugin } = await fixture();
    const evaluator = vi.fn((_input: PolicyGateInput) => deny);
    plugin.registerPolicyGate(evaluator);
    const extension = { items: ['sample'] };
    const result = await app.invokeAction('businessCaseFreeze', {
      user: admin, body: {
        ...forged, action: 'update', id: 7, lock_version: 1, extension, grossMarginPct: 1,
        npv_k: 0, rd_capex_k: 0, product_line: 'forged', scenario: 'bear',
      },
    });
    expect(result.status).toBe(422);
    const payload = evaluator.mock.calls[0][0].payload;
    expect(payload).toMatchObject({
      ...financialSummary, action: 'freeze', targetStatus: 'baseline_frozen', extension, persisted: financialSummary,
    });
    expect(payload).not.toHaveProperty('npv_k');
    expect(payload).not.toHaveProperty('rd_capex_k');
  });

  it('previews the same financial values as the locked write without a status change', async () => {
    const { app, plugin, db } = await fixture();
    const evaluator = vi.fn((_input: PolicyGateInput) => allow);
    plugin.registerPolicyGate(evaluator);
    const result = await app.invokeAction('businessCaseUpdate', {
      user: admin, body: {
        ...forged, id: 7, lock_version: 1, product_line: ' Line B ', rd_capex_k: '0',
        yearly_plan_json: [{ year: 1, units: 1000, asp: 12, unitCost: 9, opexK: 1, revenueK: 99 }],
        gross_margin_pct: 99, npv: 99, irr: 99, paybackMonths: 99,
      },
    });
    expect(result.status).toBe(200);
    const saved = db._tables.get('rd_business_cases')![0];
    expect(evaluator.mock.calls[0][0].payload).toMatchObject({
      action: 'update', recordId: 7, currentStatus: 'under_review', targetStatus: 'under_review', lockVersion: 1,
      productLine: 'Line B', grossMarginPct: 25, rdInvestment: 2, revenueTotal: 12,
      npv: saved.npv_k, irr: saved.irr_pct, paybackMonths: saved.payback_months, persisted: financialSummary,
    });
    expect(saved).toMatchObject({ gross_margin_pct: 25, lock_version: 2, product_line: 'Line B' });
  });

  it.each(['rd_capex_k', 'rd_opex_k', 'discount_rate_pct', 'npv_k', 'gross_margin_pct', 'irr_pct', 'payback_months'])(
    'gates a single %s input and protects derived values', async field => {
      const { app, plugin, db } = await fixture();
      const evaluator = vi.fn((_input: PolicyGateInput) => deny);
      plugin.registerPolicyGate(evaluator);
      expect((await app.invokeAction('businessCaseUpdate', {
        user: admin, body: { id: 7, lock_version: 1, [field]: 0 },
      })).status).toBe(422);
      expect(evaluator.mock.calls[0][0].payload).toMatchObject({
        action: 'update', persisted: financialSummary, grossMarginPct: 40,
      });
      expect(db._getTxCount()).toBe(0);
    },
  );

  it('resolves nodes by project and key, including TR decisions by node id', async () => {
    const { db, plugin, app } = await fixture();
    db._tables.get('rd_workflow_nodes')!.unshift({
      id: 3, project_work_item_id: 'other', node_key: 'task', status: 'other',
    });
    const evaluator = vi.fn((_input: PolicyGateInput) => deny);
    plugin.registerPolicyGate(evaluator);
    const common = { projectId, projectCode: 'P-7', productLine: 'Line A', lockVersion: 1 };
    const task = { ...common, stageKey: 'dev', nodeKey: 'task', currentStatus: 'in_progress' };
    const gate = { ...common, stageKey: 'test', nodeKey: 'gate', currentStatus: 'pre_review' };
    expect((await app.invokeAction('ipdNodeUpdate', {
      body: { ...forged, projectId, nodeKey: 'task', expectedLockVersion: 1, status: 'done' },
    })).status).toBe(422);
    expect((await app.invokeAction('ipdTrEvaluate', {
      query: { projectId, nodeKey: 'gate', currentStatus: 'forged', persisted: 'forged' },
    })).status).toBe(422);
    expect((await app.invokeAction('ipdTrDecide', {
      body: { ...forged, projectId, nodeKey: '2', decision: 'reject', expectedLockVersion: 1 },
    })).status).toBe(422);
    expect(evaluator.mock.calls.map(([input]) => input.payload)).toMatchObject([
      { ...task, targetStatus: 'done', persisted: task, verdict: null },
      { ...gate, targetStatus: 'pre_review', persisted: gate, verdict: null },
      { ...gate, targetStatus: 'blocked', persisted: gate, verdict: 'reject' },
    ]);
    expect(db._getTxCount()).toBe(0);
  });

  it('uses stored change details and the lifecycle transition tables', async () => {
    const { db, app, plugin } = await fixture();
    Object.assign(db._tables.get('rd_plm_ecrs')![0], {
      target_materials_json: ['part-a', 'part-b'], priority: 'normal', risk_level: 'review',
    });
    db._tables.get('rd_plm_ecns')![0].changes_json = [{ sap: 'part-a' }];
    const evaluator = vi.fn((_input: PolicyGateInput) => deny);
    plugin.registerPolicyGate(evaluator);
    for (const { name, request } of cases.slice(3)) {
      expect((await app.invokeAction(name, { body: { ...forged, ...request.body } })).status).toBe(422);
    }
    const ecr = { changeNo: 'ECR-1', currentStatus: 'evaluating', priority: 'normal', riskLevel: 'review', affectedPartsCount: 2 };
    const ecn = { changeNo: 'ECN-1', currentStatus: '草稿', priority: null, riskLevel: null, affectedPartsCount: 1 };
    expect(evaluator.mock.calls.map(([input]) => input.payload)).toMatchObject([
      { ...ecr, targetStatus: 'approved', persisted: ecr },
      { ...ecn, targetStatus: '评审中', persisted: ecn },
    ]);
    expect(db._getTxCount()).toBe(0);
  });

  it('distinguishes missing data from a failed database read', async () => {
    const { db, app, plugin } = await fixture();
    const evaluator = vi.fn((_input: PolicyGateInput) => deny);
    plugin.registerPolicyGate(evaluator);
    vi.spyOn(db.getCollection('rd_business_cases').model, 'findOne')
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce({ original: { code: '42P01' } })
      .mockRejectedValueOnce(new Error('read failed'));
    const request = { user: admin, body: { ...forged, id: 7, lock_version: 1, status: 'draft', grossMarginPct: 99 } };
    for (const status of [422, 422, 503]) {
      expect((await app.invokeAction('businessCaseUpdate', request)).status).toBe(status);
    }
    expect(evaluator).toHaveBeenCalledTimes(2);
    for (const [input] of evaluator.mock.calls) {
      expect(input.payload).toMatchObject({
        recordId: 7, action: 'transition', currentStatus: null, targetStatus: 'draft',
        persisted: null, grossMarginPct: null, productLine: null,
      });
    }
    expect(db._getTxCount()).toBe(0);
  });

  it('adds no policy lookups after unregistering', async () => {
    const { db, app, plugin } = await fixture();
    const remove = plugin.registerPolicyGate(() => deny);
    remove();
    const tables = ['rd_business_cases', 'rd_projects', 'rd_workflow_nodes', 'rd_plm_ecrs', 'rd_plm_ecns'];
    const reads = tables.map(name => vi.spyOn(db.getCollection(name).model, 'findOne'));
    for (const { name, request } of cases) {
      expect((await app.invokeAction(name, request)).status).toBe(200);
    }
    // Freeze and node update each re-read their locked row after writing.
    // TR reads the project and node once, and each change locks one row.
    expect(reads.map(read => read.mock.calls.length)).toEqual([2, 2, 3, 1, 1]);
  });

  it.each([false, true])('preserves successful operations with registration = %s', async enabled => {
    const { db, app, plugin, audit } = await fixture();
    const evaluate = vi.spyOn(plugin.policyGate, 'evaluate');
    const collections = vi.spyOn(db, 'getCollection');
    if (enabled) plugin.registerPolicyGate(async () => allow);
    for (const { name, request } of cases) {
      const response = await app.invokeAction(name, request);
      expect(response.status, name + JSON.stringify(response.body)).toBe(200);
    }
    expect(db._tables.get('rd_business_cases')![0].status).toBe('baseline_frozen');
    expect(db._tables.get('rd_workflow_nodes')![0].lock_version).toBe(2);
    expect(db._tables.get('rd_plm_ecrs')![0].status).toBe('approved');
    expect(db._tables.get('rd_plm_ecns')![0].status).toBe('评审中');
    expect(evaluate).toHaveBeenCalledTimes(enabled ? cases.length : 0);
    expect(collections.mock.calls.filter(([name]) => name === 'rd_access_audit_logs'))
      .toHaveLength(enabled ? cases.length : 0);
    expect(audit.map(row => row.after_json)).toEqual(enabled
      ? cases.map(({ actionType, entityType, entityId }) => ({ actionType, entityType, entityId, ...allow }))
      : []);
  });

  it.each(cases)('blocks $name before business writes and audits the proof', async test => {
    const { db, app, plugin, audit, businessRows } = await fixture();
    const initial = businessRows();
    const evaluator = vi.fn((_input: PolicyGateInput) => deny);
    plugin.registerPolicyGate(evaluator);
    const { name, request, ...target } = test;
    const response = await app.invokeAction(name, request);
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      error: { code: 'POLICY_GATE_DENIED' }, code: 'POLICY_GATE_DENIED',
      violatedRules: deny.violatedRules, proofHash: deny.proofHash, summary: deny.summary,
    });
    expect(evaluator).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      ...target, actor: request.user ?? { id: 'u-pmo-1', roles: ['rd_pmo'] },
      payload: expect.objectContaining(request.query ?? request.body),
    }));
    expect(db._getTxCount()).toBe(0);
    expect(businessRows()).toEqual(initial);
    expect(audit.map(row => row.after_json)).toEqual([{
      ...target, passed: false, violatedRules: deny.violatedRules, proofHash: deny.proofHash,
    }]);
  });

  it('covers the existing freeze, status change and TR decision actions', async () => {
    const { app, db, plugin } = await fixture();
    plugin.registerPolicyGate(() => deny);
    expect((await app.invokeAction('businessCaseFreeze', cases[0].request)).status).toBe(422);
    expect((await app.invokeAction('businessCaseUpdate', {
      user: admin, body: { id: 7, status: 'draft', lock_version: 1 },
    })).status).toBe(422);
    expect((await app.invokeAction('ipdTrDecide', {
      body: { projectId, nodeKey: 'gate', decision: 'approve', expectedLockVersion: 1 },
    })).status).toBe(422);
    expect(db._getTxCount()).toBe(0);
  });

  it('authenticates and checks write access before evaluation', async () => {
    const { app, db, plugin, audit } = await fixture();
    const evaluator = vi.fn(() => allow);
    plugin.registerPolicyGate(evaluator);
    for (const { name, request } of cases) {
      expect((await app.invokeAction(name, { ...request, user: null })).status).toBe(401);
    }
    const viewer = { id: '74', roles: ['rd_viewer'] };
    db._rolesUsers.push({ userId: viewer.id, roleName: 'rd_viewer' });
    for (const { name, request } of cases.filter(c => c.name !== 'ipdTrEvaluate')) {
      expect((await app.invokeAction(name, { ...request, user: viewer })).status).toBe(403);
    }
    expect(evaluator).not.toHaveBeenCalled();
    expect(audit).toEqual([]);
  });

  it.each([
    () => { throw new Error('private error'); },
    async () => ({ ...allow, proofHash: 'bad hash' }),
    async () => { throw new Error('private error'); },
  ])('fails closed on evaluator errors or invalid results', async evaluator => {
    const { app, plugin, db, businessRows } = await fixture();
    const initial = businessRows();
    plugin.registerPolicyGate(evaluator);
    for (const { name, request } of cases) {
      const result = await app.invokeAction(name, request);
      expect(result.status).toBe(503);
      expect(result.body.code).toBe('POLICY_GATE_UNAVAILABLE');
      expect(JSON.stringify(result.body)).not.toContain('private error');
    }
    expect(db._getTxCount()).toBe(0);
    expect(businessRows()).toEqual(initial);
  });

  it('bounds evaluation time without starting a transaction', async () => {
    const { app, plugin, db } = await fixture();
    plugin.registerPolicyGate(() => new Promise<PolicyGateResult>(() => {}));
    vi.useFakeTimers();
    try {
      const pending = app.invokeAction(cases[0].name, cases[0].request);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pending).toMatchObject({ status: 503, body: { code: 'POLICY_GATE_UNAVAILABLE' } });
      expect(db._getTxCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('isolates instances, tolerates audit failure and restores defaults after unregister', async () => {
    const { db, app, plugin } = await fixture();
    vi.spyOn(db.getCollection('rd_access_audit_logs').model, 'create').mockRejectedValue(new Error());
    const remove = plugin.registerPolicyGate(() => deny);
    expect((await fixture()).plugin.policyGate.enabled).toBe(false);
    expect((await app.invokeAction(cases[0].name, cases[0].request)).status).toBe(422);
    remove();
    expect((await app.invokeAction(cases[0].name, cases[0].request)).status).toBe(200);
    plugin.registerPolicyGate(() => allow);
    expect((await app.invokeAction(cases[3].name, cases[3].request)).status).toBe(200);
  });
});

describe('RdPolicyGateRegistry', () => {
  const input: PolicyGateInput = {
    actionType: 'a', entityType: 'item', entityId: '1', actor: admin, payload: { nested: { value: 1 } },
  };

  it('isolates input, merges proofs and prevents stale unregister callbacks', async () => {
    const gate = new RdPolicyGateRegistry();
    expect(await gate.evaluate(input)).toBeNull();
    const first = (copy: PolicyGateInput) => {
      (copy.payload.nested as { value: number }).value = 2;
      return { ...allow, violatedRules: ['rule-1', 'rule-2'] };
    };
    const remove = gate.register(first);
    expect(() => gate.register(first)).toThrow();
    remove();
    const removeAgain = gate.register(first);
    remove();
    const second = vi.fn(async (_copy: PolicyGateInput) => deny);
    const stop = gate.register(second);
    const merged = await gate.evaluate(input);
    expect(input.payload.nested).toEqual({ value: 1 });
    expect(second).toHaveBeenCalledWith(input);
    expect(merged).toEqual({
      passed: false, violatedRules: ['rule-1', 'rule-2'], summary: deny.summary,
      proofHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(await gate.evaluate(input)).toEqual(merged);
    removeAgain();
    expect(await gate.evaluate(input)).toEqual(deny);
    stop();
    expect(gate.enabled).toBe(false);
  });

  it.each([
    { passed: 1 }, { violatedRules: [''] }, { violatedRules: ['x'.repeat(181)] },
    { violatedRules: Array(101).fill('x') }, { violatedRules: [1] }, { proofHash: '' },
    { proofHash: 'x'.repeat(257) }, { proofHash: 'x\ny' }, { summary: 3 }, { extra: true },
  ])('rejects malformed evaluator results %#', async invalid => {
    const gate = new RdPolicyGateRegistry();
    gate.register(() => ({ ...allow, ...invalid }) as PolicyGateResult);
    await expect(gate.evaluate(input)).rejects.toMatchObject({ status: 503, code: 'POLICY_GATE_UNAVAILABLE' });
  });
});
