import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginRdServer, type PolicyGateInput } from '../src/server/index';
import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { ensureQmsBridgeSchema, QMS_PRIVATE_TABLES } from '../src/server/qms-bridge/schema';
import { createWiringMockApp, createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: unknown;
    constructor(public app: { db: unknown }) { this.db = app.db; }
  },
}));
vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const pg = new PGlite();
const sql = {
  transaction: <T>(fn: (tx: Transaction) => Promise<T>) => pg.transaction(fn),
  async query(statement: string, { bind, transaction }: { bind?: unknown[]; transaction?: Transaction } = {}) {
    const result = await (transaction ?? pg).query(statement, bind);
    return [result.rows, result];
  },
};

beforeAll(async () => {
  await pg.exec('CREATE TABLE rd_plm_quality_issues(id bigserial PRIMARY KEY); INSERT INTO rd_plm_quality_issues DEFAULT VALUES');
  const db = { sequelize: sql } as unknown as Database;
  await ensureQmsBridgeSchema(db);
  await ensureQmsBridgeSchema(db);
});
beforeEach(async () => { await pg.exec('TRUNCATE rd_qms_escalation_events, rd_plm_supplier_risks'); });
afterAll(async () => { await pg.close(); });

const qe = { id: '301', roles: ['qms_qe'] };
const reader = { id: '302', roles: ['qms_viewer'] };
const engineer = { id: '303', roles: ['rd_engineer'] };
const outsider = { id: '304', roles: ['unknown_role'] };
const manager = { id: '305', roles: ['rd_pmo'] };
const closure = {
  idempotencyKey: 'close-1', issueCode: 'QI-1', capaNo: 'CA-1', source: 'customer_rma',
  closureStatus: 'verified', closureSummary: '已复验', closedAt: '2026-01-02T03:04:05.000Z', linkedEcnNo: 'EC-1',
};
const escalation = { idempotencyKey: 'es-1', issueCode: 'QI-1', targetFlow: 'capa', reason: '重复失效' };
const risk = {
  idempotencyKey: 'risk-1', supplierCode: 'SUP-1', supplierName: '测试供应商', partSapCode: 'MAT-1',
  riskLevel: 'frozen', freezePreferred: true, scarNo: 'SC-1', reason: '待整改',
};

async function fixture() {
  const db = createWiringMockDb();
  const app = { ...createWiringMockApp(db), emitAsync: vi.fn() };
  const plugin = new PluginRdServer(app as any);
  await plugin.load();
  for (const user of [qe, reader, engineer, outsider, manager]) {
    db._rolesUsers.push({ userId: user.id, roleName: user.roles[0] });
  }
  // Share rollback boundaries between the native collection fixture and the private PostgreSQL tables.
  const nativeTransaction = db.sequelize.transaction;
  Object.assign(db.sequelize, sql, {
    transaction: <T>(fn: (tx: Transaction) => Promise<T>) => nativeTransaction(() => pg.transaction(fn)),
  });
  const issues = db.getCollection('rd_plm_quality_issues').model;
  const issue = await issues.create({ issue_no: 'QI-1', title: '测试问题', project_work_item_id: '' });
  await issues.create({ issue_no: 'QI-2', title: '其他项目', project_work_item_id: 'P-2' });
  const avl = [{ vendor: 'SUP-2', role: '优选', status: 'approved' }];
  await db.getCollection('rd_plm_parts').model.create({ sap_code: 'MAT-1', name: '测试物料', avl_json: avl });

  async function call(name: string, method: string, user: typeof qe | null, values: Record<string, unknown> = {}) {
    const query = method === 'GET' ? values : {};
    const body = method === 'POST' ? values : {};
    const ctx: any = {
      db, status: 200, headers: {}, set: vi.fn(),
      state: { currentUser: user, currentRole: user?.roles[0] },
      request: { method, body, query, headers: {} },
      action: { resourceName: 'plmWorkbench', actionName: name, params: { ...query, values: body } },
    };
    await app._resources.get('plmWorkbench')![name](ctx, async () => {});
    return { status: ctx.status, body: ctx.body?.data ?? ctx.body, set: ctx.set };
  }
  return { db, app, plugin, call, issue, avl };
}

describe('QMS wave 2', () => {
  it('upgrades existing issues twice and enforces CHECKs and index lengths in PostgreSQL', async () => {
    expect((await pg.query('SELECT source FROM rd_plm_quality_issues')).rows).toEqual([{ source: 'rd_test' }]);
    await expect(pg.exec("UPDATE rd_plm_quality_issues SET source='invalid'")).rejects.toThrow(/check constraint/i);
    const insert = `INSERT INTO rd_qms_escalation_events
      (escalation_key,issue_id,issue_code,source,severity,reason,created_by,target_flow,status)
      VALUES ('k',1,'QI-1','rd_test','S1','test','1',`;
    await expect(pg.exec(insert + "'bad','synced')")).rejects.toThrow(/check constraint/i);
    await expect(pg.exec(insert + "'8d','bad')")).rejects.toThrow(/check constraint/i);
    await expect(pg.exec(`INSERT INTO rd_plm_supplier_risks
      (idempotency_key,supplier_code,supplier_name,risk_level,reason,reported_by)
      VALUES ('k','S','fixture','bad','test','1')`)).rejects.toThrow(/check constraint/i);
    const indexes = await pg.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname='public'");
    for (const row of indexes.rows) expect(Buffer.byteLength(row.indexname)).toBeLessThanOrEqual(63);
  });

  it('backfills a verified CAPA once by ID or code and keeps both closure dates aligned', async () => {
    const { db, call, issue } = await fixture();
    const result = await call('qmsCapaBackfillIssue', 'POST', qe, { ...closure, issueId: issue.id });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ ok: true, idempotent: false, issue: {
      id: issue.id, issue_code: 'QI-1', status: 'closed', source: 'customer_rma',
      linked_capa_no: 'CA-1', capa_closed_at: closure.closedAt, capa_closure_summary: closure.closureSummary,
    } });
    for (const idempotencyKey of ['close-1', 'new-key']) {
      const replay = await call('qmsCapaBackfillIssue', 'POST', qe,
        { ...closure, issueCode: undefined, issueId: String(issue.id), idempotencyKey, closureSummary: '忽略' });
      expect(replay.status).toBe(200);
      expect(replay.body).toEqual({ ...result.body, idempotent: true });
    }
    expect(db._tables.get('rd_plm_quality_issues')![0]).toMatchObject({
      closed_at: new Date(closure.closedAt), linked_ecn_no: 'EC-1', capa_idempotency_key: 'close-1',
    });
    expect(db._tables.get('rd_access_audit_logs')).toHaveLength(1);
    expect((await call('qmsCapaBackfillIssue', 'POST', qe, { ...closure, issueId: 999 })).status).toBe(400);
  });

  it('emits once after commit, pages both flows and reflects a CAPA closure', async () => {
    const { app, call } = await fixture();
    expect((await call('rdIssueEscalateToQms', 'POST', engineer, { ...escalation, issueCode: 'missing' })).status).toBe(404);
    const first = await call('rdIssueEscalateToQms', 'POST', engineer, escalation);
    expect(first.body).toEqual({ ok: true, idempotent: false, escalation: {
      escalationKey: 'es-1', issueCode: 'QI-1', source: 'rd_test', targetFlow: 'capa',
      status: 'pending_qms_sync', linkedCapaNo: null, createdAt: expect.any(String),
    } });
    for (const idempotencyKey of ['es-1', 'new-key']) {
      const replay = await call('rdIssueEscalateToQms', 'POST', engineer, { ...escalation, idempotencyKey });
      expect(replay.body).toEqual({ ...first.body, idempotent: true });
    }
    expect(app.emitAsync).toHaveBeenCalledTimes(1);
    expect(app.emitAsync).toHaveBeenCalledWith('rd.issue.escalatedToQms', expect.objectContaining(first.body.escalation));
    expect((await call('rdIssueEscalateToQms', 'POST', engineer, {
      ...escalation, targetFlow: '8d', idempotencyKey: 'es-2',
    })).body.idempotent).toBe(false);
    expect((await call('qmsCapaBackfillIssue', 'POST', qe, { ...closure, closureStatus: 'closed' })).status).toBe(200);
    const page = (await call('qmsEscalatedIssuesSince', 'GET', reader, { limit: '1' })).body;
    expect(page).toMatchObject({ count: 1, hasMore: true, items: [{
      eventType: 'rd.issue.escalatedToQms', targetFlow: 'capa', severity: 'S1严重',
      linkedCapaNo: 'CA-1', reason: escalation.reason, status: 'synced',
    }] });
    const next = (await call('qmsEscalatedIssuesSince', 'GET', reader, { since: page.nextSince })).body;
    expect(next).toMatchObject({ count: 1, hasMore: false, items: [{ targetFlow: '8d' }] });
    expect((await call('qmsEscalatedIssuesSince', 'GET', reader, { since: next.nextSince })).body.items).toEqual([]);
  });

  it('respects project membership on both issue writes and event reads', async () => {
    const { call } = await fixture();
    const body = { ...escalation, issueCode: 'QI-2' };
    expect((await call('rdIssueEscalateToQms', 'POST', engineer, body)).status).toBe(403);
    expect((await call('rdIssueEscalateToQms', 'POST', manager, body)).status).toBe(200);
    expect((await call('qmsEscalatedIssuesSince', 'GET', reader)).body.items).toEqual([]);
    expect((await call('qmsCapaBackfillIssue', 'POST', qe, { ...closure, issueCode: 'QI-2' })).status).toBe(403);
  });

  it('filters supplier warnings and adds only active matches to the profile without changing AVL', async () => {
    const { db, call, avl } = await fixture();
    const parts = db.getCollection('rd_plm_parts').model;
    const update = vi.spyOn(parts, 'update');
    const put = (body: Record<string, unknown>) => call('qmsUpsertSupplierRisk', 'POST', qe, body);
    const saved = await put(risk);
    expect(saved.body).toMatchObject({ ok: true, idempotent: false, risk: {
      supplierCode: 'SUP-1', freezePreferred: true, scarNo: 'SC-1', active: true,
    } });
    expect((await put({ ...risk, riskLevel: 'normal' })).body).toEqual({ ...saved.body, idempotent: true });
    for (const patch of [
      { idempotencyKey: 'risk-2', supplierCode: 'SUP-2', partSapCode: undefined, riskLevel: 'watch' },
      { idempotencyKey: 'risk-3', supplierCode: 'SUP-3', expiresAt: '2000-01-01T00:00:00Z' },
      { idempotencyKey: 'risk-4', partSapCode: 'MAT-2' },
    ]) expect((await put({ ...risk, ...patch })).status).toBe(200);
    const list = await call('qmsSupplierRisks', 'GET', reader, {
      supplierCode: 'SUP-1', partSapCode: 'MAT-1', riskLevel: 'frozen', activeOnly: 'true',
    });
    expect(list.body.items).toEqual([saved.body.risk]);
    const profile = await call('qmsPartSafetyProfile', 'GET', reader, { sapCode: 'MAT-1' });
    expect(profile.body).toMatchObject({ ok: true, partFound: true, isExProof: false, guardBlocked: false });
    expect(profile.body.supplierRisks.map((r: any) => r.supplierCode).sort()).toEqual(['SUP-1', 'SUP-2']);
    expect((await put({ ...risk, idempotencyKey: 'risk-5', riskLevel: 'normal', freezePreferred: false })).status).toBe(200);
    expect((await put(risk)).body.risk.active).toBe(false);
    const history = { supplierCode: 'SUP-1', partSapCode: 'MAT-1', riskLevel: 'frozen' };
    expect((await call('qmsSupplierRisks', 'GET', reader, history)).body.count).toBe(1);
    expect((await call('qmsSupplierRisks', 'GET', reader, { ...history, activeOnly: '1' })).body.count).toBe(0);
    expect(update).not.toHaveBeenCalled();
    expect(db._tables.get('rd_plm_parts')![0].avl_json).toEqual(avl);
  });

  it.each([
    ['qmsCapaBackfillIssue', 'POST', qe], ['rdIssueEscalateToQms', 'POST', engineer],
    ['qmsUpsertSupplierRisk', 'POST', qe], ['qmsEscalatedIssuesSince', 'GET', reader], ['qmsSupplierRisks', 'GET', reader],
  ] as const)('%s rejects anonymous, unauthorized and wrong-method access', async (name, method, user) => {
    const { call } = await fixture();
    expect((await call(name, method, null)).status).toBe(401);
    expect((await call(name, method, { ...outsider, roles: user.roles })).status).toBe(403);
    if (method === 'POST') expect((await call(name, method, reader)).status).toBe(403);
    const wrong = await call(name, method === 'GET' ? 'POST' : 'GET', user);
    expect(wrong.status).toBe(405);
    expect(wrong.set).toHaveBeenCalledWith('Allow', method);
  });

  it('blocks direct REST even for a privileged account', async () => {
    const { app } = await fixture();
    const middleware = app.resourcer.use.mock.calls.at(-1)![0];
    for (const resourceName of QMS_PRIVATE_TABLES) {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(resourceName);
      expect(READONLY_REST_COLLECTION_NAMES).not.toContain(resourceName);
      for (const actionName of ['list', 'get', 'create', 'update', 'destroy']) {
        const ctx = { action: { resourceName, actionName }, state: { currentUser: manager }, status: 200 };
        const next = vi.fn();
        await middleware(ctx, next);
        expect(ctx.status).toBe(403);
        expect(next).not.toHaveBeenCalled();
      }
    }
  });

  it('rejects invalid inputs before entering the transaction', async () => {
    const { call, db } = await fixture();
    for (const patch of [{ closureStatus: 'open' }, { source: 'unknown' }, { issueCode: undefined }, { closedAt: 'bad' }]) {
      expect((await call('qmsCapaBackfillIssue', 'POST', qe, { ...closure, ...patch })).status).toBe(400);
    }
    expect((await call('rdIssueEscalateToQms', 'POST', engineer, { ...escalation, targetFlow: 'bad' })).status).toBe(400);
    expect((await call('qmsUpsertSupplierRisk', 'POST', qe, { ...risk, riskLevel: 'bad' })).status).toBe(400);
    expect((await call('qmsSupplierRisks', 'GET', reader, { riskLevel: 'bad' })).status).toBe(400);
    expect((await call('qmsEscalatedIssuesSince', 'GET', reader, { since: 'bad' })).status).toBe(400);
    expect((await call('qmsEscalatedIssuesSince', 'GET', reader, { limit: '-1' })).status).toBe(400);
    expect(db._getTxCount()).toBe(0);
  });

  it('applies each registered policy before writing and fails closed on an unavailable evaluator', async () => {
    const { plugin, call, db } = await fixture();
    const gate = vi.fn((_input: PolicyGateInput) => ({ passed: false, violatedRules: ['denied'], proofHash: 'proof' }));
    const remove = plugin.registerPolicyGate(gate);
    expect((await call('qmsCapaBackfillIssue', 'POST', qe, closure)).status).toBe(422);
    expect((await call('rdIssueEscalateToQms', 'POST', engineer, escalation)).status).toBe(422);
    expect((await call('qmsUpsertSupplierRisk', 'POST', qe, risk)).status).toBe(422);
    expect(gate.mock.calls.map(([input]) => input.actionType)).toEqual([
      'rd.qms.capa_backfill_issue', 'rd.qms.escalate_issue', 'rd.qms.upsert_supplier_risk',
    ]);
    remove();
    plugin.registerPolicyGate(() => { throw new Error('unavailable'); });
    expect((await call('qmsUpsertSupplierRisk', 'POST', qe, risk)).status).toBe(503);
    expect(db._getTxCount()).toBe(0);
  });

  it('rolls back on audit failure and never emits an uncommitted event', async () => {
    const { db, app, call } = await fixture();
    vi.spyOn(db.getCollection('rd_access_audit_logs').model, 'create').mockRejectedValue(new Error('audit unavailable'));
    expect((await call('rdIssueEscalateToQms', 'POST', engineer, escalation)).status).toBe(500);
    expect((await call('qmsUpsertSupplierRisk', 'POST', qe, risk)).status).toBe(500);
    expect((await call('qmsCapaBackfillIssue', 'POST', qe, closure)).status).toBe(500);
    expect(db._tables.get('rd_plm_quality_issues')![0].status).toBe('open');
    expect((await pg.query('SELECT * FROM rd_qms_escalation_events')).rows).toHaveLength(0);
    expect((await pg.query('SELECT * FROM rd_plm_supplier_risks')).rows).toHaveLength(0);
    expect(app.emitAsync).not.toHaveBeenCalled();
  });
});
