import { PGlite, type Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { DEFAULT_PILOT_FIELD_POLICY } from '../src/shared/doc-rma-pilot/field-policy';
import { createDocRmaPilotActions, ensureDocRmaPilotTables } from '../src/server/doc-rma-pilot';
import { PILOT_SHORTAGE_ACTION_NAMES } from '../src/server/doc-rma-pilot/pilot-action-names';
import { registerWorkItemNotices } from '../src/server/ipd-ops/work-item-notices';
import { PLM_POLICY_ACTIONS } from '../src/server/plugin-access';
import { CACHED_READ_ACTION_SPECS, WRITE_INVALIDATION_NAMESPACES } from '../src/server/read-cache';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

type Row = Record<string, any>;
const pg = new PGlite();
const assignments = ['rd_pmc', 'rd_buyer', 'rd_production_mgr', 'rd_pm', 'rd_viewer', 'rd_eng_supervisor']
  .map((roleName, index) => ({ roleName, userId: String(index + 1) }));
const locks: Row[] = [];
const relations: Row[] = [];
const parts: Row[] = [];
function collection(rows: Row[]) {
  return { findAll: async ({ where = {} }: Row = {}) => rows.filter(row =>
    Object.entries(where).every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value)) };
}

const audit = vi.fn(async (row: Row, { transaction }: Row) =>
  transaction.query('INSERT INTO test_audit VALUES ($1)', [JSON.stringify(row)]));
const models: Row = {
  rolesUsers: collection(assignments),
  rd_plm_ex_guard_locks: collection(locks),
  rd_plm_parts: collection(parts),
  rd_plm_bom_substitutes: collection(relations),
  rd_plm_bom_rows: collection([]),
  rd_plm_compliance_certs: collection([]),
  rd_access_audit_logs: { create: audit },
  rd_ipd_issues: {
    findAll: async ({ transaction }: Row) => (await transaction.query('SELECT entry FROM test_issue')).rows.map((r: Row) => r.entry),
    create: async (row: Row, { transaction }: Row) => {
      const result = await transaction.query('INSERT INTO test_issue(entry) VALUES ($1) RETURNING id', [JSON.stringify(row)]);
      return { id: result.rows[0].id, ...row };
    },
  },
  rd_pilot_batches: {
    findAll: async () => (await pg.query('SELECT * FROM rd_pilot_batches ORDER BY id')).rows,
    findOne: async ({ where, transaction, lock }: Row) => (await (transaction ?? pg).query(
      'SELECT * FROM rd_pilot_batches WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [where.id])).rows[0],
    update: async (values: Row, { transaction, where }: Row) => [(await transaction.query(
      'UPDATE rd_pilot_batches SET lock_version=$3 WHERE id=$1 AND lock_version=$2 AND voided_at IS NULL',
      [where.id, where.lock_version, values.lock_version])).affectedRows],
  },
};
const db: any = {
  getCollection: (name: string) => models[name] && { model: models[name] },
  sequelize: {
    getDialect: () => 'postgres',
    transaction: (fn: (tx: Transaction) => Promise<unknown>) => pg.transaction(fn),
    query: async (sql: string, options: Row = {}) => [(await (options.transaction ?? pg).query(sql, options.bind)).rows, {}],
  },
};
const actions = createDocRmaPilotActions(db);
const app = { resourceManager: {} };
const send = vi.fn().mockResolvedValue({ status: 'sent' });
const unregister = registerWorkItemNotices(app, db);
const seed = { pilot_batch_id: 1, expected_lock_version: 1, material_sap_code: 'PART-A',
  required_qty: 40, shortage_qty: 11, is_blocking: true };
const target = { pilot_batch_id: 1, id: 1, expected_lock_version: 2 };
const write = 'pilotBatchShortageUpsert';
const apply = 'pilotBatchShortageApplySubstitute';
const urge = 'pilotBatchShortageUrge';
const issue = 'pilotBatchShortageToIssue';

async function invoke(name: keyof typeof actions, values: Row = {}, user = 1,
  method = name.endsWith('List') || name.endsWith('Substitutes') ? 'GET' : 'POST') {
  const ctx: any = { db, state: { currentUser: { id: user, nickname: '试制成员', roles: ['root'] } },
    request: { method, headers: {}, body: values, query: values }, status: 200 };
  await actions[name](ctx, async () => {});
  return { status: ctx.status, code: ctx.body.code, data: ctx.body.data };
}
const list = () => invoke('pilotBatchShortageList', { pilotBatchId: '1' }, 2);
const candidates = () => invoke('pilotBatchShortageSubstitutes', { pilotBatchId: '1', shortageId: '1' });

beforeAll(async () => {
  notificationBindings(app).service = { send } as any;
  await ensureDocRmaPilotTables(db);
  await ensureDocRmaPilotTables(db);
  await pg.exec(`CREATE TABLE test_audit(entry jsonb);
    CREATE TABLE test_issue(id serial primary key, entry jsonb);
    CREATE TABLE wb_platform_configs(namespace text, module text, payload jsonb);
    CREATE TABLE rd_plm_parts(id integer);
    CREATE TABLE rd_plm_bom_rows(id integer);
    CREATE TABLE rd_plm_compliance_certs(id integer);
    CREATE TABLE rd_plm_ex_guard_locks(id integer);`);
});
beforeEach(async () => {
  await pg.exec(`TRUNCATE rd_pilot_batches, test_audit, test_issue, wb_platform_configs RESTART IDENTITY CASCADE;
    INSERT INTO rd_pilot_batches(batch_code,product_sap_code,planned_qty) VALUES
      ('DEMO-1','DEMO',10), ('DEMO-2','OTHER',8);`);
  locks.length = parts.length = relations.length = 0;
  send.mockClear();
  audit.mockClear();
});
afterAll(async () => {
  unregister();
  await pg.close();
});

describe('试制缺料跟踪', () => {
  it('六个动作经策略和读缓存控制，私有明细建索引并级联删除', async () => {
    expect(PILOT_SHORTAGE_ACTION_NAMES).toHaveLength(6);
    for (const name of PILOT_SHORTAGE_ACTION_NAMES) {
      expect(PLM_POLICY_ACTIONS.has(name)).toBe(true);
      const namespaces = CACHED_READ_ACTION_SPECS[name]?.namespaces ?? WRITE_INVALIDATION_NAMESPACES[name];
      expect(namespaces).toContain('plm');
    }
    expect((await pg.query("SELECT indexname FROM pg_indexes WHERE indexname='idx_rd_pilot_shortages_batch'")).rows).toHaveLength(1);
    expect((await invoke(write, seed, 1, 'GET')).status).toBe(405);
    expect((await invoke(write, seed)).status).toBe(201);
    await pg.exec('DELETE FROM rd_pilot_batches WHERE id=1');
    expect((await pg.query('SELECT id FROM rd_pilot_batch_shortages')).rows).toHaveLength(0);
  });

  it('按字段实际变化鉴权，采购只能跟进，禁止越权、跨批次与过期版本', async () => {
    expect((await invoke(write, seed, 2)).status).toBe(403);
    expect((await invoke(write, { ...seed, po_number: 'PO-01' }, 3)).status).toBe(403);
    expect((await invoke(write, seed, 3)).data).toMatchObject({ lock_version: 2, id: 1, supply_status: 'pending_po' });
    for (const patch of [{ required_qty: 41 }, { shortage_qty: 2 }, { material_sap_code: 'PART-X' }, { is_blocking: false }]) {
      expect((await invoke(write, { ...target, ...patch }, 2)).status).toBe(403);
    }
    expect((await invoke(write, { ...target, pilot_batch_id: 2, expected_lock_version: 1 }, 2)).status).toBe(404);
    expect((await invoke(write, { ...target, supply_status: 'substituted' }, 2)).status).toBe(400);
    expect((await invoke(write, { ...seed, ...target, po_number: 'PO-01', eta_date: '2020-02-01',
      supply_status: 'in_transit', follow_up_notes: '已发货' }, 2)).data).toMatchObject({ po_number: 'PO-01', lock_version: 3 });
    expect((await invoke(write, { ...target, shortage_qty: 2 })).code).toBe('OPTIMISTIC_LOCK_CONFLICT');
    expect((await list()).data.rows[0]).toMatchObject({ is_overdue: true, days_overdue: expect.any(Number),
      ex_proof_locked: false, shortage_qty: 11, follow_up_notes: '已发货' });
    expect((await list()).data.rows[0].days_overdue).toBeGreaterThan(0);
    expect(audit).toHaveBeenCalledTimes(2);
  });

  it('拒绝无效数量、个人信息与敏感业务文本，作废后全部写入关闭', async () => {
    const contact = 'sample' + String.fromCharCode(64) + 'invalid.test';
    for (const patch of [{ shortage_qty: 44 }, { shortage_qty: -1 }, { required_qty: false }, { eta_date: '2026-02-30' },
      { material_spec: contact }, { po_number: contact }, { follow_up_notes: '采购单价 20' }, { material_name: contact }]) {
      expect((await invoke(write, { ...seed, ...patch })).status).toBe(400);
    }
    await invoke(write, seed);
    expect((await invoke(urge, { ...target, note: contact })).status).toBe(400);
    expect((await invoke(apply, { ...target, substitute_sap_code: 'ALT', substitute_note: contact })).status).toBe(400);
    await pg.exec('UPDATE rd_pilot_batches SET voided_at=NOW() WHERE id=1');
    for (const name of [write, urge, issue, apply] as const) {
      expect((await invoke(name, name === apply ? { ...target, substitute_sap_code: 'ALT' } : target)).code)
        .toBe('PILOT_BATCH_VOIDED');
    }
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it('聚合未解除的缺口和可齐套数，排除已到货及作废批次', async () => {
    await invoke(write, { ...seed, eta_date: '2020-01-01' });
    await invoke(write, { ...seed, expected_lock_version: 2, material_sap_code: 'PART-B',
      shortage_qty: 1, is_blocking: false, eta_date: '2099-01-01' });
    await invoke(write, { ...seed, pilot_batch_id: 2 });
    await pg.exec('UPDATE rd_pilot_batches SET voided_at=NOW() WHERE id=2');
    const result = (await invoke('pilotBatchList', { include_voided: '1' })).data;
    expect(result.summary.blockingShortageBatchCount).toBe(1);
    expect(result.rows[0]).toMatchObject({ shortage_status: 'blocking_shortage', shortage_count: 2,
      blocking_shortage_count: 1, overdue_shortage_count: 1, latest_eta_date: '2099-01-01', kitable_qty: 7 });
    expect(result.rows[1]).toMatchObject({ shortage_count: 0, kitable_qty: 0 });
    await invoke(write, { ...target, expected_lock_version: 3, supply_status: 'arrived' }, 2);
    expect((await invoke('pilotBatchList')).data.rows[0]).toMatchObject({
      shortage_status: 'partial_shortage', shortage_count: 1, overdue_shortage_count: 0, kitable_qty: 9 });
    expect((await list()).data.rows[0]).toMatchObject({ is_overdue: false, days_overdue: 0 });
  });

  it('仅返回适用且已批准的脱敏候选，提交时重新校验防爆锁和有效性', async () => {
    parts.push({ sap_code: 'PART-A', avl_json: [
      { role: '备', status: 'approved', mpn: 'MPN-2', vendor: '隐藏供应商' },
      { role: '备', status: 'pending', mpn: 'MPN-3' },
    ] }, { sap_code: 'ALT', name: '备用件', cost: 123 }, { sap_code: 'OTHER-ALT', name: '其他件' });
    const relation = { primary_sap_code: 'PART-A', scope: 'local_row', parent_sap_code: 'DEMO',
      substitute_sap_code: 'ALT', status: 'active', reason: '隐藏备注' };
    relations.push(relation, { ...relation, parent_sap_code: 'OTHER', substitute_sap_code: 'OTHER-ALT' });
    await invoke(write, seed);
    expect((await candidates()).data.rows).toEqual([
      { source: 'bom', substitute_sap_code: 'ALT', substitute_name: '备用件' },
      { source: 'avl', substitute_sap_code: 'PART-A', substitute_name: 'MPN-2' },
    ]);
    const input = { ...target, substitute_sap_code: 'ALT', substitute_note: '已确认' };
    expect((await invoke(apply, input, 2)).status).toBe(403);
    locks.push({ id: 8, status: 'locked', part_sap_code: 'PART-A', parent_sap_code: 'DEMO' });
    expect((await list()).data.rows[0].ex_proof_locked).toBe(true);
    expect((await candidates()).data.ex_proof_locked).toBe(true);
    expect(await invoke(apply, input)).toMatchObject({ status: 409, code: 'EX_PROOF_SUBSTITUTE_BLOCKED' });
    locks.length = 0;
    relation.status = 'retired';
    expect((await invoke(apply, input)).code).toBe('SUBSTITUTE_NOT_APPROVED');
    relation.status = 'active';
    expect((await invoke(apply, { ...input, substitute_name: '客户端伪造' })).data)
      .toMatchObject({ supply_status: 'substituted', substitute_name: '备用件', substitute_note: '已确认' });
    expect((await invoke('pilotBatchList')).data.rows[0]).toMatchObject({ shortage_status: 'kitted', kitable_qty: 10 });
  });

  it('同料号二供必须精确匹配批准的备选型号，不能用任意名称绕过审批', async () => {
    parts.push({ sap_code: 'PART-A', avl_json: [{ role: '备', status: 'approved', mpn: 'MPN-2' }] });
    await invoke(write, seed);
    const input = { ...target, substitute_sap_code: 'PART-A' };
    expect((await invoke(apply, { ...input, substitute_name: 'OTHER' })).code).toBe('SUBSTITUTE_NOT_APPROVED');
    expect((await invoke(apply, { ...input, substitute_name: 'MPN-2' })).data)
      .toMatchObject({ supply_status: 'substituted', substitute_name: 'MPN-2', substitute_sap_code: 'PART-A' });
  });

  it('审计失败事务回滚，提交后只向跟进岗位发站内催办，开启开关后同步飞书', async () => {
    await invoke(write, seed);
    expect((await invoke(urge, target, 2)).status).toBe(403);
    audit.mockRejectedValueOnce(new Error('模拟审计回滚'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await invoke(urge, target, 4)).status).toBe(500);
    } finally {
      log.mockRestore();
    }
    expect(send).not.toHaveBeenCalled();
    expect((await list()).data).toMatchObject({ lock_version: 2, rows: [{ urge_count: 0 }] });
    const first = await invoke(urge, { ...target, note: '加急确认' }, 4);
    expect(first.data).toMatchObject({ urge_count: 1, last_urge_note: '加急确认', delivery: { inbox: 2, feishu: 0 } });
    expect(send.mock.calls.map(([message]) => message.channel)).toEqual(['inbox', 'inbox']);
    await pg.query("INSERT INTO wb_platform_configs VALUES ('plm','pilot_field_policy',$1)",
      [JSON.stringify({ ...DEFAULT_PILOT_FIELD_POLICY, shortageFeishuNotifyEnabled: true })]);
    const second = await invoke(urge, { ...target, expected_lock_version: 3, note: '再确认' }, 6);
    expect(second.data).toMatchObject({ urge_count: 2, last_urged_by_name: '试制成员',
      urge_history_json: [{ note: '加急确认' }, { note: '再确认' }], delivery: { inbox: 2, feishu: 2 } });
    expect(new Set(send.mock.calls.map(([message]) => message.dedupeKey)).size).toBe(6);
    expect(JSON.stringify(send.mock.calls)).not.toContain('加急确认');
  });

  it('关联唯一试制问题并原子回写引用，禁止重复创建', async () => {
    await invoke(write, seed);
    expect((await invoke(issue, target, 2)).status).toBe(403);
    expect((await invoke(issue, target, 4)).data.linked_issue_id).toBe(1);
    expect((await invoke(issue, { ...target, expected_lock_version: 3 })).code).toBe('SHORTAGE_ALREADY_LINKED');
    expect((await pg.query('SELECT entry FROM test_issue')).rows).toMatchObject([{ entry: {
      pilot_batch_id: 1, product_code: 'DEMO', title: expect.stringContaining('PART-A'),
      repro_steps: expect.stringContaining('缺口 11'), source_system: 'native',
    } }]);
    expect((await list()).data.rows[0].linked_issue_id).toBe(1);
  });
});
