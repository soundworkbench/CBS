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
  db._tables.set('rd_business_cases', [{ id: 7, lock_version: 1, status: 'under_review' }]);
  db._tables.set('rd_projects', [{ id: 1, work_item_id: projectId, source: 'native' }]);
  db._tables.set('rd_workflow_nodes', [
    { id: 1, project_work_item_id: projectId, node_key: 'task', owner_role: 'PMO', lock_version: 1 },
    { id: 2, project_work_item_id: projectId, node_key: 'gate', node_type: 'gate', lock_version: 1 },
  ]);
  db._tables.set('rd_plm_ecrs', [{ ecr_no: 'ECR-1', status: 'evaluating', applicant_user_id: '72' }]);
  db._tables.set('rd_plm_ecns', [{ ecn_no: 'ECN-1', status: '草稿' }]);
  const audit = db._tables.get('rd_access_audit_logs')!;
  const businessRows = () => structuredClone([...db._tables].filter(([name]) => name !== 'rd_access_audit_logs'));
  return { db, app, plugin, audit, businessRows };
}

describe('policy gate at the registered resource', () => {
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
