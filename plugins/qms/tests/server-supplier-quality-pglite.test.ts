import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext, ServerApplication } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { buildAllQmsDdlStatements } from '../src/server/access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from '../src/server/actions';
import { createQmsMcpProvider } from '../src/server/mcp/qmsMcpProvider';
import { hostPlmBridge, type PlmBridge } from '../src/server/plm-bridge';
import { verifyProofRecord } from '../src/server/services/decisionProof';
import type { QmsDecisionProof, QmsSupplierFreeze, QmsSupplierScorecard } from '../src/shared/types';

const pg = new PGlite();
const grants = ['root', 'admin', 'qms_admin', 'qms_engineer', 'qms_viewer', 'qms_auditor', 'member'];
const db = {
  getCollection: (name: string) => name === 'rolesUsers' ? {
    model: { findAll: async ({ where }: { where: { userId: number } }) => [{ roleName: grants[where.userId - 1] }] },
  } : undefined,
  sequelize: {
    query: async (sql: string, opts: { bind: unknown[]; transaction?: Pick<PGlite, 'query'> }) => {
      const result = await (opts.transaction ?? pg).query(sql, opts.bind);
      return [result.rows, result];
    },
    transaction: <T>(callback: (tx: unknown) => Promise<T>) => pg.transaction(callback),
  },
} as unknown as Database;

vi.setConfig({ testTimeout: 20_000 });
type Params = Record<string, unknown>;
type Freeze = { item: QmsSupplierFreeze };
type Cards = { items: QmsSupplierScorecard[]; total: number };
const periodKey = '2024-12';
const request = {
  supplierCode: 'V-1', supplierName: '供应商甲', partSapCode: 'P-1', targetRiskLevel: 'frozen',
  freezePreferred: true, reason: '测试风险说明',
};
const risk = { id: '42', supplierCode: request.supplierCode, partSapCode: request.partSapCode, riskLevel: 'frozen' };
const bridge = vi.fn<PlmBridge>(async name => {
  if (name === 'qmsUpsertSupplierRisk') return { ok: true, risk };
  if (name === 'qmsSupplierRisks') return { ok: true, items: [risk] };
  throw new Error('unexpected action');
});
const actions = createQmsActions(db, () => bridge);

async function call<T = unknown>(name: keyof typeof actions, params: Params = {}, expected = 200, user = 3, api = actions) {
  const ctx: ActionContext = {
    state: user ? { currentUser: { id: user, roles: ['root'], displayName: '操作员' + user } } : {},
    action: { resourceName: 'qmsWorkbench', actionName: name },
    request: /^(list|get|verify)/.test(name) ? { method: 'GET', query: params } : { method: 'POST', body: params },
    status: 0, body: undefined,
  };
  await api[name](ctx, async () => {});
  expect(ctx.status, name + ' ' + JSON.stringify(ctx.body)).toBe(expected);
  expect(ctx.withoutDataWrapping).toBe(true);
  return ctx.body as T;
}

const ddl = buildAllQmsDdlStatements().join(';\n');
let schema = 0;
beforeEach(async () => {
  bridge.mockClear();
  const name = 'supplier_' + ++schema;
  await pg.exec('CREATE SCHEMA ' + name + '; SET search_path TO ' + name + ';' + ddl);
}, 20_000);
afterAll(async () => { await pg.close(); }, 20_000);

async function lots(name: string, count: number, passed = count, defects = 0, stage = 'iqc', at = '2024-12-01T00:00:00Z') {
  await pg.query(`INSERT INTO qms_inspections
    (inspection_code,stage,part_code,part_name,lot_no,supplier_name,product_line,sample_qty,defect_qty,
     defect_category,measurements_json,verdict,rule_mode,ex_proof,inspector_name,inspected_at)
    SELECT concat($1::text,$2::text,$3::text,n),$2,'P-1','组件',n::text,$1,'other',1000,
      CASE WHEN n>$4 THEN $5::int ELSE 0 END,'','[]',CASE WHEN n<=$4 THEN 'pass'
      WHEN $5::int>0 THEN 'fail' ELSE 'conditional' END,'normal',false,'检验员',$3::text::timestamptz
    FROM generate_series(1,$6::int) n`, [name, stage, at, passed, defects, count]);
}

async function scar(name: string, status: string, code: string, closedAt: string | null = null) {
  await pg.query(`INSERT INTO qms_scar
    (scar_code,supplier_code,supplier_name,status,issued_at,due_at,closed_at)
    VALUES ($1,'V-1',$2,$3,'2024-12-01T00:00:00Z','2024-12-10T00:00:00Z',$4)`, [code, name, status, closedAt]);
}

async function create(extra: Params = {}, user = 4) {
  return (await call<Freeze>('createSupplierFreeze', { ...request, ...extra }, 201, user)).item;
}

describe('supplier quality', () => {
  it('checks live grants, separates approval, and blocks all native REST access', async () => {
    await pg.exec(ddl);
    const guard = createQmsRestGuardMiddleware(db);
    const next = vi.fn(async () => {});
    for (const resourceName of ['qms_supplier_scorecards', 'qms_supplier_freezes']) {
      const indexes = await pg.query<{ indexname: string }>(
        'SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND tablename=$1', [resourceName]);
      expect(indexes.rows.length).toBeGreaterThan(2);
      for (const index of indexes.rows) expect(Buffer.byteLength(index.indexname)).toBeLessThanOrEqual(55);
      for (const actionName of ['list', 'get', 'create', 'update', 'destroy']) {
        const ctx: ActionContext = {
          action: { resourceName, actionName }, state: { currentUser: { id: 1 } }, status: 0, body: undefined,
        };
        await guard(ctx, next);
        expect(ctx.status).toBe(403);
      }
    }
    expect(next).not.toHaveBeenCalled();
    await lots('甲', 3);
    for (let user = 0; user <= grants.length; user++) {
      const read = !user ? 401 : user > 6 ? 403 : 200;
      const write = !user ? 401 : user > 4 ? 403 : 200;
      await call('computeSupplierScorecards', { periodKey }, write, user);
      for (const name of ['listSupplierScorecards', 'listSupplierFreezes', 'listPlmSupplierRisks'] as const) {
        await call(name, {}, read, user);
      }
      await call('getSupplierScorecard', { id: 1 }, read, user);
      await call('createSupplierFreeze', request, write === 200 ? 201 : write, user);
      const { id, rowVersion } = await create();
      await call('decideSupplierFreeze', { id, rowVersion, decision: 'rejected' }, !user ? 401 : user > 3 ? 403 : 200, user);
    }
    grants[3] = 'member';
    try { await call('listSupplierScorecards', {}, 403, 4); } finally { grants[3] = 'qms_engineer'; }
  });

  it('scores only in-period IQC and SCARs, handles sparse data and audits each recomputation', async () => {
    await call('computeSupplierScorecards', { periodKey: '2024-Q5' }, 400);
    expect(await call('computeSupplierScorecards', { periodKey })).toMatchObject({ items: [], total: 0 });
    await lots('A', 10, 9);
    await lots('B', 10, 8, 5);
    await lots('C', 10, 5);
    await lots('D', 3, 2, 90);
    await lots('late', 3);
    await lots('small', 2);
    await lots('small', 2, 2, 0, 'oqc');
    await lots('small', 1, 1, 0, 'iqc', '2024-11-30T00:00:00Z');
    await lots('small', 1, 1, 0, 'iqc', '2025-01-01T00:00:00Z');
    await lots('', 3);
    await scar('B', 'closed', 'B1', '2024-12-10T00:00:00Z');
    await scar('B', 'cancelled', 'B2');
    await scar('late', 'issued', 'L1');
    await scar('late', 'closed', 'L2', '2024-12-09T00:00:00Z');
    await scar('small', 'issued', 'S1');
    await scar('only', 'closed', 'O1', '2024-12-11T00:00:00Z');
    const { items, total } = await call<Cards>('computeSupplierScorecards', { periodKey, computedBy: 'fake' });
    expect(total).toBe(7);
    const cards = Object.fromEntries(items.map(item => [item.supplierName, item]));
    expect(cards.A).toMatchObject({ grade: 'A', compositeScore: 95, scarOnTimeRatePct: null, trustLevel: 'certified_rule' });
    expect(cards.B).toMatchObject({ grade: 'B', compositeScore: 88.5, lotCount: 10, passedLotCount: 8, lotPassRatePct: 80,
      sampleQty: 10000, defectQty: 10, dppm: 1000, scarTotal: 1, scarOnTimeRatePct: 100, supplierCode: 'V-1' });
    expect(cards.C).toMatchObject({ grade: 'C', compositeScore: 75 });
    expect(cards.D.grade).toBe('D');
    expect(cards.D.compositeScore).toBeCloseTo(100 / 3 + 20);
    expect(cards.late).toMatchObject({ grade: 'D', compositeScore: 90, scarTotal: 2, scarOnTimeCount: 1, scarOnTimeRatePct: 50 });
    expect(cards.only).toMatchObject({ lotCount: 0, dppm: null, compositeScore: null, scarOnTimeRatePct: 0 });
    expect(cards.small).toMatchObject({ grade: 'insufficient_sample', lotCount: 2, trustLevel: 'empirical_estimate',
      computedBy: '操作员3', rowVersion: 1 });
    const { id, scorecardCode } = cards.small;
    expect(scorecardCode).toMatch(/^SSC-202412-\d{4}$/);
    await lots('small', 1, 1, 0, 'iqc', '2024-12-02T00:00:00Z');
    const result = await call<Cards>('computeSupplierScorecards', { periodKey, supplierName: 'small' });
    expect(result.items).toMatchObject([{ id, scorecardCode, lotCount: 3, rowVersion: 2, grade: 'D', trustLevel: 'certified_rule' }]);
    expect(await call('getSupplierScorecard', { scorecardCode })).toEqual({ item: result.items[0] });
    expect(await call('listSupplierScorecards', { periodKey, grade: 'B' })).toMatchObject({ items: [cards.B], total: 1 });
    expect(await call('computeSupplierScorecards', { periodKey: '2024-Q4', supplierName: 'small' }))
      .toMatchObject({ items: [{ lotCount: 4, rowVersion: 1 }] });
    const logs = await pg.query('SELECT after_json FROM qms_audit_logs WHERE entity_id=$1 ORDER BY id', [scorecardCode]);
    expect(logs.rows).toMatchObject([{ after_json: { rowVersion: 1 } }, { after_json: { rowVersion: 2 } }]);
  });

  it('locks pending decisions, issues one verifiable proof and posts only the governed PLM payload', async () => {
    await lots(request.supplierName, 3);
    await scar(request.supplierName, 'issued', 'R1');
    const { items: [card] } = await call<Cards>('computeSupplierScorecards', { periodKey });
    await call('createSupplierFreeze', { ...request, scorecardId: card.id, supplierCode: 'other' }, 400);
    const item = await create({ scorecardId: card.id, requestedBy: 'fake', status: 'approved' });
    expect(item).toMatchObject({ status: 'pending', requestedBy: '操作员4', plmSyncStatus: 'pending', rowVersion: 1 });
    expect(item).not.toHaveProperty('requesterKey');
    const decision = { id: item.id, decision: 'approved', rowVersion: 1, approvedBy: 'fake' };
    await call('decideSupplierFreeze', decision, 403, 4);
    await call('decideSupplierFreeze', { ...decision, rowVersion: 2 }, 409);
    await call('decideSupplierFreeze', { ...decision, rowVersion: undefined }, 400);
    expect(bridge).not.toHaveBeenCalled();

    const execute = vi.fn(async (ctx: ActionContext) => { ctx.body = { data: { ok: true, risk } }; });
    const getAction = vi.fn(() => ({ clone: () => ({ mergeParams: vi.fn(), setContext: vi.fn(), execute }) }));
    const app = { resourceManager: { getAction } } as unknown as ServerApplication;
    const api = createQmsActions(db, ctx => hostPlmBridge(app, ctx));
    const { item: approved } = await call<Freeze>('decideSupplierFreeze', decision, 200, 3, api);
    expect(approved).toMatchObject({ status: 'approved', approvedBy: '操作员3', plmSyncStatus: 'synced',
      plmRiskId: 42, rowVersion: 2, proofId: expect.any(Number), proofCode: expect.any(String) });
    expect(getAction).toHaveBeenCalledWith('plmWorkbench', 'qmsUpsertSupplierRisk');
    expect(execute.mock.calls[0][0].request?.method).toBe('POST');
    expect(execute.mock.calls[0][0].request?.body).toEqual({
      idempotencyKey: item.freezeCode, supplierCode: 'V-1', supplierName: request.supplierName, partSapCode: 'P-1',
      riskLevel: 'frozen', freezePreferred: true, reason: request.reason,
    });
    await call('decideSupplierFreeze', decision, 409, 3, api);
    await call('decideSupplierFreeze', { ...decision, rowVersion: 2 }, 409, 3, api);
    expect(execute).toHaveBeenCalledTimes(1);
    const { item: proof } = await call<{ item: QmsDecisionProof }>('getDecisionProof', { id: approved.proofId });
    expect(proof).toMatchObject({ proofCode: approved.proofCode, decisionType: 'supplier_freeze',
      trustLevel: 'constitutional_proven', subjectId: item.id, subjectCode: item.freezeCode, issuedBy: '操作员3' });
    expect(verifyProofRecord(proof).valid).toBe(true);
    expect(await call('verifyDecisionProof', { proofCode: proof.proofCode })).toMatchObject({ valid: true });
    await expect(pg.exec('DELETE FROM qms_decision_proofs')).rejects.toThrow(/append-only/);
    expect(await call('getSupplierScorecard', { id: card.id })).toMatchObject({ item: { plmRiskLevel: 'frozen' } });
    expect(await call('listSupplierFreezes', { status: 'approved' })).toMatchObject({ items: [approved] });
    expect(await call('listPlmSupplierRisks', { supplierCode: 'V-1', activeOnly: true }))
      .toMatchObject({ items: [{ id: 42, riskLevel: 'frozen' }], degraded: false });
    expect(bridge).toHaveBeenCalledWith('qmsSupplierRisks', { supplierCode: 'V-1', activeOnly: 'true' });
  });

  it('denies self-approval, leaves rejected requests local and preserves approved proofs when PLM is offline', async () => {
    const { id, rowVersion } = await create({ targetRiskLevel: 'watch', freezePreferred: false }, 3);
    await call('decideSupplierFreeze', { id, rowVersion, decision: 'approved' }, 403, 3);
    expect(await call('decideSupplierFreeze', { id, rowVersion, decision: 'rejected' }, 200, 2))
      .toMatchObject({ item: { status: 'rejected', proofId: null } });
    expect(bridge).not.toHaveBeenCalled();
    const offline = createQmsActions(db, () => async () => { throw new Error('unavailable'); });
    const pending = await create();
    const { item } = await call<Freeze>('decideSupplierFreeze',
      { id: pending.id, rowVersion: pending.rowVersion, decision: 'approved' }, 200, 1, offline);
    expect(item).toMatchObject({ status: 'approved', plmSyncStatus: 'deferred', plmRiskId: null });
    expect(await call('verifyDecisionProof', { id: item.proofId })).toMatchObject({ valid: true });
    expect(await call('listPlmSupplierRisks', {}, 200, 5, offline)).toEqual({ items: [], degraded: true });
    expect(await call('listPlmSupplierRisks', {}, 200, 6, createQmsActions(db))).toEqual({ items: [], degraded: true });
  });

  it('rolls back proof and decision together before remote delivery if auditing fails', async () => {
    const { id, rowVersion } = await create();
    await pg.exec("ALTER TABLE qms_audit_logs ADD CONSTRAINT reject_decision CHECK (after_json->>'status' <> 'approved')");
    await call('decideSupplierFreeze', { id, rowVersion, decision: 'approved' }, 500);
    expect(bridge).not.toHaveBeenCalled();
    expect((await pg.query('SELECT * FROM qms_decision_proofs')).rows).toEqual([]);
    expect(await call('listSupplierFreezes')).toMatchObject({ items: [{ id, status: 'pending', rowVersion }] });
  });

  it('checks both MCP tools at resolution and execution and projects only read metadata', async () => {
    await lots(request.supplierName, 1);
    const { items: [card] } = await call<Cards>('computeSupplierScorecards', { periodKey });
    const freeze = await create({ scorecardId: card.id });
    const registry = serverMcpRegistry({ resourceManager: {} });
    const unregister = registry.register(createQmsMcpProvider(db));
    const actor: McpToolActor = {
      userId: '6', numericUserId: 6, displayName: '审计', roles: ['qms_auditor'], keyId: '', keyPrefix: '', keyName: '',
    };
    const member = { ...actor, roles: ['member'] };
    const signal = new AbortController().signal;
    for (const name of ['qms_list_supplier_scorecards', 'qms_list_supplier_freezes']) {
      const resolved = registry.resolveTool(name, actor);
      if (resolved.status !== 'ok') throw new Error(resolved.status);
      expect(resolved.tool.tier).toBe('read');
      expect(registry.resolveTool(name, member).status).toBe('denied');
      await expect(resolved.tool.execute({}, { actor: member, signal })).rejects.toMatchObject({ status: 403 });
      await expect(resolved.tool.execute({ decision: 'approved' }, { actor, signal })).rejects.toThrow();
      const result = await resolved.tool.execute({}, { actor, signal });
      expect(result).toMatchObject({ items: [name.endsWith('scorecards')
        ? { id: card.id, grade: card.grade } : { id: freeze.id, status: freeze.status, scorecardId: card.id }] });
      expect(JSON.stringify(result)).not.toMatch(/supplierName|reason|requesterKey|snapshotJson|操作员|供应商甲/);
    }
    unregister();
  });
});
