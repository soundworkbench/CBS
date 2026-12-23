import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { expect, it, vi } from 'vitest';
import { complaintKeys } from '../src/shared/ipd-ops/complaints';
import { complaintDdl } from '../src/server/ipd-ops/complaint-schema';
import { softDeleteDdl } from '../src/server/ipd-ops/soft-delete-schema';
import { Complaints } from '../src/server/ipd-ops/complaints';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { complaintActor, createComplaintActions } from '../src/server/ipd-ops/complaint-actions';
import { registerReadAccess, viewerDatabase } from '../src/server/plugin-access';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

const admin = { userId: '1', admin: true, writer: true };
const member = { userId: '2', admin: false, writer: true };
const assignments: Record<string, string[]> = {
  1: ['admin'], 2: ['rd_member'], 3: ['rd_member'], 4: ['rd_meegle_sync'], 5: ['rd_viewer'],
  6: ['rd_viewer', 'rd_meegle_sync'],
};
const roles = { model: { findAll: async ({ where }: any) =>
  (assignments[where.userId] ?? []).map(roleName => ({ roleName })) } };
const fields = {
  ...Object.fromEntries(complaintKeys.map(k => [k, ''])), title: '样例故障', status: 'open', projectId: 'DEMO',
  productLine: '声像噪声', customerAlias: '样例甲', severity: 'S1',
};
const input = { fields, ownerUserId: '2', collaborators: ['3'], customFields: { arrayModel: '阵列甲' } };
const ref = { tableKey: 'demo', recordId: 'case1' };

it('derives authority from host membership, never from asserted admin roles', async () => {
  const db = { getCollection: () => roles } as any;
  const ctx = { state: { currentUser: { id: 2, roles: ['admin'] } }, headers: {} } as any;
  expect(await complaintActor(ctx, db)).toEqual({ ...member, sync: false });
  ctx.state.currentUser.id = 4;
  expect(await complaintActor(ctx, db)).toEqual({ userId: '4', writer: false, admin: false, sync: true });
  ctx.state.currentUser.id = 99;
  await expect(complaintActor(ctx, db)).rejects.toMatchObject({ status: 403 });
});

it('admits a sync-only account through host middleware for just the six complaint sync actions', async () => {
  const use = vi.fn();
  registerReadAccess({ db: { getCollection: () => roles }, app: { resourcer: { use }, acl: { allow: vi.fn() } } } as any);
  const middleware = use.mock.calls[0][0];
  for (const actionName of ['complaintInbound', 'complaintDequeue', 'complaintConfirm',
    'complaintConfigure', 'complaintScan', 'complaintGet', 'complaintSave', 'complaintRule', 'ipdIssuesList']) {
    const ctx: any = { state: { currentUser: { id: 4 } }, action: { resourceName: 'plmWorkbench', actionName } };
    const next = vi.fn();
    await middleware(ctx, next);
    const allowed = ['complaintInbound', 'complaintDequeue', 'complaintConfirm',
      'complaintGet', 'complaintRule', 'complaintScan'].includes(actionName);
    expect(next, actionName).toHaveBeenCalledTimes(allowed ? 1 : 0);
    if (!allowed) expect(ctx.status, actionName).toBe(403);
  }
});

type Run = <T>(actor: typeof admin, fn: (c: Complaints) => Promise<T>, host?: boolean) => Promise<T>;
type Transaction = <T>(fn: (db: Database, tx: unknown) => Promise<T>) => Promise<T>;

async function withComplaints(test: (pg: PGlite, run: Run, transaction: Transaction) => Promise<void>) {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE rd_ipd_issues(id serial PRIMARY KEY, source_type text, issue_code text,
      title text, severity text, status text, root_cause text, repro_steps text, product_code text,
      project_id text, owner_name text, source_system text, lock_version int, synced_at timestamptz)`);
    for (const ddl of [...softDeleteDdl, ...complaintDdl]) await pg.query(ddl);
    const transaction: Transaction = fn => {
      return pg.transaction(async tx => {
        const query = async (sql: string, bind: unknown[] = []) => (await tx.query(sql, bind)).rows;
        const values = (data: any) => Object.values(data).map(v => typeof v === 'object' ? JSON.stringify(v) : v);
        const bindKeys = (data: any, offset = 0) => Object.keys(data).map((k, i) => k + '=$' + (i + offset + 1));
        const model = {
          findOne: async ({ where }: any) => (await query('SELECT * FROM rd_ipd_issues WHERE ' +
            bindKeys(where).join(' AND ') + ' FOR UPDATE', values(where)))[0],
          findAll: async ({ where }: any) => query('SELECT * FROM rd_ipd_issues WHERE ' +
            bindKeys(where).join(' AND ') + ' ORDER BY id DESC', values(where)),
          create: async (data: any) => (await query('INSERT INTO rd_ipd_issues (' + Object.keys(data).join(',') +
            ') VALUES (' + Object.keys(data).map((_, i) => '$' + (i + 1)).join(',') + ') RETURNING *', values(data)))[0],
          update: async (data: any, { where }: any) => [(await query('UPDATE rd_ipd_issues SET ' +
            bindKeys(data).join(',') + ' WHERE ' + bindKeys(where, Object.keys(data).length).join(' AND ') +
            ' RETURNING id', [...values(data), ...values(where)])).length],
        };
        const db = {
          getCollection: (name: string) => name === 'rolesUsers' ? roles : name === 'rd_ipd_issues' ? { model } : undefined,
          sequelize: {
            query: async (sql: string, { bind }: any) => [await query(sql, bind)],
            transaction: (callback: (t: unknown) => Promise<unknown>) => callback(tx),
          },
        };
        return fn(db as any, tx);
      });
    };
    const run: Run = (actor, fn, host = true) => transaction((db, tx) => fn(new Complaints(db, tx, actor, host)));
    await test(pg, run, transaction);
  } finally {
    await pg.close();
  }
}

it('syncs across projects with a worker lease while keeping human and machine actions separate', async () => {
  await withComplaints(async (pg, run, transaction) => {
    const call = (id: number | null, name: string, body: unknown = {}, host = true) => transaction(async db => {
      const ctx: any = { state: { currentUser: id ? { id } : undefined }, request: { method: 'POST', body } };
      const scoped = id === 4 ? await viewerDatabase(ctx, db) : db;
      const actions = createComplaintActions(scoped, (_, err) => { throw err; }, host);
      await actions[name](ctx, async () => {});
      return ctx.body.data;
    });
    const remote = { ...input, ...ref, revision: 1 };
    expect(await call(4, 'complaintInbound', remote)).toEqual({ id: 1, stale: false });
    const edit = { ...input, fields: { ...fields, title: '本地修改' }, id: 1, lockVersion: 1 };
    expect(await call(2, 'complaintSave', edit)).toMatchObject({ canEdit: true });
    await expect(call(4, 'complaintDequeue')).rejects.toMatchObject({ status: 409 });
    const config = await run(admin, c => c.policy());
    await call(1, 'complaintConfigure', { ...config, writeback: true });
    await expect(call(4, 'complaintDequeue', {}, false)).rejects.toMatchObject({ status: 409 });
    const [claim] = (await call(4, 'complaintDequeue')).items;
    expect(claim).toMatchObject({ id: 1, operation: 'update', changed: ['title'] });
    const receipt = { id: 1, claimId: claim.claimId, ...ref, revision: 2 };
    await expect(call(6, 'complaintConfirm', receipt)).rejects.toMatchObject({ status: 409 });
    expect(await call(4, 'complaintConfirm', receipt)).toEqual({ ok: true, pending: false });
    expect((await pg.query("SELECT event FROM rd_complaint_audit WHERE actor='4' ORDER BY id")).rows)
      .toEqual([{ event: 'inbound' }, { event: 'claim' }, { event: 'confirm' }]);

    expect(await call(4, 'complaintGet', { id: 1 })).toMatchObject({ issue: { id: 1 }, canEdit: false });
    expect(await call(4, 'complaintRule')).toMatchObject({ writeback: true, version: 1 });
    expect(await call(4, 'complaintScan')).toMatchObject({ dryRun: true, cards: [{ id: 1, ownerUserId: '2' }] });

    const human = { complaintConfigure: config, complaintSave: input };
    const machine = { complaintInbound: remote, complaintDequeue: {}, complaintConfirm: receipt,
      complaintRule: {}, complaintScan: {} };
    for (const [name, body] of Object.entries(human)) {
      await expect(call(4, name, body), name).rejects.toMatchObject({ status: 403 });
    }
    for (const [name, body] of Object.entries(machine)) {
      for (const id of [2, 5]) await expect(call(id, name, body), name).rejects.toMatchObject({ status: 403 });
    }
    for (const [name, body] of Object.entries({ ...human, ...machine, complaintGet: { id: 1 } })) {
      await expect(call(null, name, body), name).rejects.toMatchObject({ status: 401 });
    }
    for (const id of [5, 6]) {
      expect(await call(id, 'complaintGet', { id: 1 })).toMatchObject({ canEdit: false });
      await expect(call(id, 'complaintSave', input)).rejects.toMatchObject({ status: 403 });
    }
  });
});

it('lets inbound sync default the owner to its own account only', async () => {
  await withComplaints(async (pg, run, transaction) => {
    const call = (id: number, name: string, body: unknown) => transaction(async db => {
      const ctx: any = { state: { currentUser: { id } }, request: { method: 'POST', body } };
      const scoped = id === 4 ? await viewerDatabase(ctx, db) : db;
      await createComplaintActions(scoped, (_, err) => { throw err; }, true)[name](ctx, async () => {});
      return ctx.body.data;
    });
    const remote = { ...input, ...ref, revision: 1, ownerUserId: '4' };
    expect(await call(4, 'complaintInbound', remote)).toEqual({ id: 1, stale: false });
    expect(await call(4, 'complaintInbound', { ...remote, revision: 2 })).toEqual({ id: 1, stale: false });
    expect(await call(4, 'complaintGet', { id: 1 })).toMatchObject({ ownerUserId: '4', canEdit: false });

    const other = { ...remote, recordId: 'case2' };
    const rejected = [
      { ownerUserId: '5' }, { ownerUserId: '99' }, { ownerUserId: '6' },
      { ownerUserId: '2', collaborators: ['4'] }, { collaborators: ['4'] },
      { collaborators: ['5'] }, { collaborators: ['99'] },
    ];
    for (const patch of rejected) {
      await expect(call(4, 'complaintInbound', { ...other, ...patch }), JSON.stringify(patch))
        .rejects.toMatchObject({ status: 400 });
    }
    // Another caller cannot assign the sync account, whether inbound or through a local save.
    await expect(call(1, 'complaintInbound', other)).rejects.toMatchObject({ status: 400 });
    for (const id of [1, 2]) {
      await expect(call(id, 'complaintSave', { ...input, ownerUserId: '4' })).rejects.toMatchObject({ status: 400 });
    }
    await expect(run({ userId: '4', admin: false, writer: true, sync: true } as typeof admin,
      c => c.save({ ...input, ownerUserId: '4' }))).rejects.toMatchObject({ status: 400 });
    expect((await pg.query('SELECT id FROM rd_ipd_issues')).rows).toEqual([{ id: 1 }]);
  });
});

it('defers inbound before create confirmation and replays against the original complaint', async () => {
  await withComplaints(async (pg, run) => {
    await run(member, c => c.save(input));
    const { issue } = await run(member, c => c.get({ id: 1 }));
    const remote = { ...input, ...ref, revision: 1 };
    const otherLine = { ...remote, fields: { ...fields, productLine: '电声' } };
    // A returned local code protects the row even before dequeue and across routes.
    expect(await run(admin, c => c.save({ ...otherLine, complaint_code: issue.issueCode }, true)))
      .toEqual({ deferred: true });
    await run(admin, async c => c.configure({ ...await c.policy(), writeback: true }));
    const [claim] = (await run(admin, c => c.dequeue({}))).items;
    expect(claim).toMatchObject({ id: 1, operation: 'create', tableKey: null });
    expect(await run(admin, c => c.save(remote, true))).toEqual({ deferred: true });
    expect((await pg.query('SELECT id,external_record_id FROM rd_ipd_issues')).rows)
      .toEqual([{ id: 1, external_record_id: null }]);
    expect(await run(admin, c => c.confirm({ id: 1, claimId: claim.claimId, ...ref, revision: 1 })))
      .toEqual({ ok: true, pending: false });
    expect(await run(admin, c => c.save(remote, true))).toEqual({ id: 1, stale: true });
    expect(await run(admin, c => c.save({ ...remote, revision: 2 }, true))).toEqual({ id: 1, stale: false });
    expect((await pg.query('SELECT id,external_table_key,external_record_id FROM rd_ipd_issues')).rows)
      .toEqual([{ id: 1, external_table_key: ref.tableKey, external_record_id: ref.recordId }]);
  });
});

it('protects the leased route through expiry without blocking other lines or bound records', async () => {
  await withComplaints(async (pg, run) => {
    const remote = { ...input, ...ref, revision: 1 };
    await run(admin, c => c.save(remote, true));
    await run(member, c => c.save(input));
    await run(admin, async c => c.configure({ ...await c.policy(), writeback: true }));
    const [claim] = (await run(admin, c => c.dequeue({}))).items;
    await run(member, c => c.save({ ...input, id: 2, lockVersion: 1, fields: { ...fields, productLine: '电声' } }));
    await pg.query("UPDATE rd_complaint_claims SET expires_at=now()-interval '1 second' WHERE issue_id=2");
    const early = { ...remote, recordId: 'case2' };
    expect(await run(admin, c => c.save(early, true))).toEqual({ deferred: true });
    expect(await run(admin, c => c.save({ ...remote, revision: 2 }, true))).toEqual({ id: 1, stale: false });
    expect(await run(admin, c => c.save({ ...remote, recordId: 'case3',
      fields: { ...fields, productLine: '数采传感' } }, true))).toEqual({ id: 3, stale: false });
    const [retry] = (await run(admin, c => c.dequeue({}))).items;
    expect(retry.idempotencyKey).toBe(claim.idempotencyKey);
    expect(await run(admin, c => c.confirm({ id: 2, claimId: retry.claimId,
      tableKey: early.tableKey, recordId: early.recordId, revision: 1 }))).toEqual({ ok: true, pending: true });
    expect(await run(admin, c => c.save(early, true))).toEqual({ id: 2, stale: true });
  });
});

it('persists 8D, isolates editors, merges per field, leases changes and scans once per day', async () => {
  expect(complaintKeys).toHaveLength(22);
  await withComplaints(async (pg, run) => {
    await expect(run(member, c => c.save({ ...input, collaborators: ['99'] }))).rejects.toThrow('有效');
    await expect(run(member, c => c.save({ ...input, customFields: { phone: 'x' } }))).rejects.toThrow('敏感');
    await expect(run(member, c => c.save({ ...input, operation: 'delete' }))).rejects.toThrow();
    await expect(run(member, c => c.save(input, true))).rejects.toMatchObject({ status: 403 });
    const saved = await run(member, c => c.save(input));
    expect(saved).toMatchObject({ issue: { id: 1, lockVersion: 1 }, fields, canEdit: true });
    const edit = { ...input, id: 1, lockVersion: 1, fields: { ...fields, rootCause: '本地原因' }, collaborators: [] };
    await expect(run({ ...member, userId: '3' }, c => c.save(edit))).rejects.toMatchObject({ status: 403 });
    await expect(run(admin, c => c.dequeue({}))).rejects.toThrow('开关');
    const config = await run(admin, c => c.policy());
    expect(config).toEqual({ enabled: false, dryRun: true, hour: 9, writeback: false, version: 0 });
    const preview = await run(admin, c => c.scan({ dryRun: false }));
    expect(preview).toMatchObject({ dryRun: true, cards: [{ customer: '样＊＊＊', href: '/plm/issues?tab=complaints&complaintId=1' }] });
    expect(JSON.stringify(preview)).not.toContain(fields.customerAlias);
    const settings = { ...config, enabled: true, dryRun: false, writeback: true };
    await run(admin, c => c.configure(settings));
    await expect(run(admin, c => c.configure(settings))).rejects.toMatchObject({ status: 409 });
    await expect(run(admin, c => c.dequeue({}), false)).rejects.toThrow('开关');
    const first = (await run(admin, c => c.dequeue({}))).items[0];
    expect(first.operation).toBe('create');
    expect((await run(admin, c => c.dequeue({}))).items).toEqual([]);
    await run(member, c => c.save(edit));
    await expect(run(member, c => c.save(edit))).rejects.toMatchObject({ status: 409 });
    const receipt = { id: 1, claimId: first.claimId, ...ref, revision: 1 };
    expect(await run(admin, c => c.confirm(receipt))).toEqual({ ok: true, pending: true });
    await expect(run(admin, c => c.confirm(receipt))).rejects.toMatchObject({ status: 409 });
    const remote = { ...input, ...ref, revision: 2, fields: { ...fields, title: '新标题', rootCause: '外部原因' } };
    await run(admin, c => c.save(remote, true));
    expect(await run(admin, c => c.save(remote, true))).toEqual({ id: 1, stale: true });
    const second = (await run(admin, c => c.dequeue({}))).items[0];
    expect(second).toMatchObject({ operation: 'update', changed: ['collaborators', 'rootCause'],
      collaborators: [], fields: { title: '新标题', rootCause: '本地原因' } });
    await run(admin, c => c.confirm({ ...receipt, claimId: second.claimId, revision: 3 }));
    expect((await run(admin, c => c.dequeue({}))).items).toHaveLength(0);
    const scan = () => run(admin, c => c.scan({ dryRun: false }, new Date('2026-01-01T02:00:00Z')));
    expect((await scan()).cards).toHaveLength(1);
    expect((await scan()).cards).toHaveLength(0);
    const nextDay = (time: string) => run(admin, c => c.scan({ dryRun: false }, new Date('2026-01-02T' + time + '+08:00')));
    expect((await nextDay('09:29:59')).cards).toHaveLength(0);
    expect((await nextDay('09:30:00')).cards).toHaveLength(1);
    expect((await nextDay('09:30:01')).cards).toHaveLength(0);
    await run(admin, c => c.save({ ...remote, revision: 4, fields: { ...remote.fields, status: 'closed' } }, true));
    expect((await run(admin, c => c.scan({}))).cards).toHaveLength(0);

    // Bidirectional sync recovery when external advances while a writeback lease is held:
    // 1. Create a second record linked at external revision 1.
    const linked = await run(admin, c => c.save({ ...input, tableKey: 'demo', recordId: 'case2', revision: 1 }, true));
    expect(linked).toEqual({ id: 2, stale: false });
    const beforeEdit = await run(member, c => c.get({ id: 2 }));
    await run(member, c => c.save({
      ...input, id: 2, lockVersion: beforeEdit.issue.lockVersion,
      fields: { ...fields, rootCause: '本地新根因' },
    }));
    const leased1 = (await run(admin, c => c.dequeue({}))).items[0];
    expect(leased1).toMatchObject({ id: 2, operation: 'update', baseRevision: 1 });
    // Active lease blocks inbound update with 409.
    const remoteV2 = {
      ...input, tableKey: 'demo', recordId: 'case2', revision: 2,
      fields: { ...fields, title: '外部版本二标题', rootCause: '外部旧根因' },
    };
    await expect(run(admin, c => c.save(remoteV2, true))).rejects.toMatchObject({ status: 409 });
    // Expiring lease without inbound revision advance still reuses the same idempotencyKey on retry.
    await pg.query("UPDATE rd_complaint_claims SET expires_at = now() - interval '1 second' WHERE issue_id = 2");
    const retried = (await run(admin, c => c.dequeue({}))).items[0];
    expect(retried.idempotencyKey).toBe(leased1.idempotencyKey);
    expect(retried.baseRevision).toBe(1);
    // Once lease expires, inbound revision 2 succeeds, clears the expired lease, and preserves local edits.
    await pg.query("UPDATE rd_complaint_claims SET expires_at = now() - interval '1 second' WHERE issue_id = 2");
    expect(await run(admin, c => c.save(remoteV2, true))).toEqual({ id: 2, stale: false });
    expect((await pg.query('SELECT * FROM rd_complaint_claims WHERE issue_id = 2')).rows).toHaveLength(0);
    // Next dequeue rebuilds a fresh snapshot at baseRevision 2 with merged remote + local fields.
    const leased2 = (await run(admin, c => c.dequeue({}))).items[0];
    expect(leased2).toMatchObject({
      id: 2, operation: 'update', baseRevision: 2, changed: ['rootCause'],
      fields: { title: '外部版本二标题', rootCause: '本地新根因' },
    });
    expect(leased2.idempotencyKey).not.toBe(leased1.idempotencyKey);
    expect(await run(admin, c => c.confirm({
      id: 2, claimId: leased2.claimId, tableKey: 'demo', recordId: 'case2', revision: 3,
    }))).toEqual({ ok: true, pending: false });
    expect((await run(admin, c => c.dequeue({}))).items).toHaveLength(0);

    await expect(pg.exec('DELETE FROM rd_complaint_audit')).rejects.toThrow('immutable');
    expect((await pg.query('SELECT * FROM rd_complaint_audit')).rows.length).toBeGreaterThan(8);
  });
});

it('filters the complaint action by normalized single and multiple lines before counting and masks list data', async () => {
  const base = { source_type: 'customer_complaint', source_system: 'native', severity: 'S1', status: 'open',
    customer_alias: '样例甲', collaborators: ['3'], owner_name: '成员 #2', reported_on: '2026-01-02',
    custom_fields: { productModel: '样机甲', faultCategory: '信号异常', other: '扩展备注' } };
  const rows = [
    { ...base, id: 1, product_line: '电声异响' },
    { ...base, id: 2, product_line: '声像噪声', custom_fields: { sourceStatus: '暂时关闭' } },
    { ...base, id: 3, product_line: '数采传感' },
    { ...base, id: 4, product_line: '电声', source_system: 'meegle' },
  ];
  const actions = createIpdOpsActions({ getCollection: () => ({ model: { findAll: async () => rows } }) } as any);
  const list = async (query: Record<string, string>) => {
    const ctx: any = { request: { query: { sourceType: 'customer_complaint', ...query } } };
    await actions.ipdIssuesList(ctx, async () => {});
    return ctx.body.data;
  };
  const single = await list({ productLine: '电声' });
  expect(single).toMatchObject({ total: 1, items: [{ id: 1, productLine: '电声', productModel: '样机甲',
    faultCategory: '信号异常', maskedCustomer: '样＊＊＊', ownerName: '成员 #2', collaborators: ['3'], reportedOn: '2026-01-02' }] });
  expect(JSON.stringify(single)).not.toContain(base.customer_alias);
  expect(JSON.stringify(single)).not.toContain('扩展备注');
  expect(await list({ productLine: ' 电声异响 , 声像噪声, ' })).toMatchObject({
    total: 2, openCount: 1, criticalOpenCount: 1, countsBySource: { customer_complaint: 2 },
    countsBySeverity: { S1: 2 }, items: [{ id: 1 }, { id: 2, temporarilyClosed: true }],
  });
  expect(await list({})).toMatchObject({ total: 3 });
  expect(await list({ sourceSystem: 'meegle' })).toMatchObject({ total: 1, items: [{ id: 4 }] });
});

it('accepts historical closures and scans only active native complaints on Beijing weekdays', async () => {
  await withComplaints(async (pg, run) => {
    const remote = { ...input, ...ref, revision: 1, fields: { ...fields, productLine: '电声异响' } };
    await run(admin, c => c.save(remote, true));
    expect((await run(member, c => c.get({ id: 1 }))).fields.productLine).toBe('电声');
    await run(member, c => c.save(input));
    await expect(run(member, c => c.save({ ...input, id: 2, lockVersion: 1,
      fields: { ...fields, status: 'closed' } }))).rejects.toThrow('根因');
    for (const status of ['closed', '暂时关闭']) {
      await run(admin, c => c.save({ ...remote, recordId: status === 'closed' ? 'old' : 'held',
        fields: { ...fields, status, rootCause: undefined } }, true));
    }
    await run(admin, c => c.save({ ...remote, recordId: 'paused', customFields: { sourceStatus: '暂时关闭' } }, true));
    await pg.exec("INSERT INTO rd_ipd_issues(source_type,source_system,status) VALUES('customer_complaint','meegle','open')");
    await run(admin, async c => c.configure({ ...await c.policy(), enabled: true, dryRun: false, hour: 0 }));
    const scan = (iso: string, dryRun = false) => run(admin, c => c.scan({ dryRun }, new Date(iso)));
    for (const iso of ['2026-01-02T16:00:00Z', '2026-01-04T15:59:59Z']) {
      expect(await scan(iso)).toEqual({ dryRun: false, skippedWeekend: true, cards: [] });
      expect(await scan(iso, true)).toMatchObject({ dryRun: true, cards: [{ id: 2 }, { id: 1 }] });
    }
    expect((await pg.query('SELECT last_day FROM rd_complaint_policy')).rows).toEqual([{ last_day: null }]);
    expect(await scan('2026-01-04T16:30:00Z')).toMatchObject({ dryRun: false, cards: [{ id: 2 }, { id: 1 }] });
    expect((await scan('2026-01-04T16:31:00Z')).cards).toHaveLength(0);
  });
});

it('clears reverted collaborator edits against inbound and acknowledged snapshots, preserving other edits', async () => {
  await withComplaints(async (pg, run) => {
    const remote = { ...input, ...ref, revision: 1 };
    await run(admin, c => c.save(remote, true));
    await run(admin, async c => c.configure({ ...await c.policy(), writeback: true }));
    const edit = (lockVersion: number, collaborators: string[], title = fields.title) =>
      run(member, c => c.save({ ...input, id: 1, lockVersion, collaborators, fields: { ...fields, title } }));
    const dirty = async () => (await pg.query('SELECT local_edited_fields FROM rd_ipd_issues')).rows;
    await edit(1, []);
    expect(await dirty()).toEqual([{ local_edited_fields: ['collaborators'] }]);
    await edit(2, ['3']);
    expect(await dirty()).toEqual([{ local_edited_fields: [] }]);
    expect((await run(admin, c => c.dequeue({}))).items).toEqual([]);
    await edit(3, [], '本地修改');
    await run(admin, c => c.save({ ...remote, revision: 2, collaborators: [] }, true));
    expect(await dirty()).toEqual([{ local_edited_fields: ['title'] }]);
    await edit(5, ['1'], '本地修改');
    const [claim] = (await run(admin, c => c.dequeue({}))).items;
    await edit(6, [], '本地修改');
    expect(await run(admin, c => c.confirm({ ...ref, id: 1, claimId: claim.claimId, revision: 3 })))
      .toEqual({ ok: true, pending: true });
    expect(await dirty()).toEqual([{ local_edited_fields: ['collaborators'] }]);
    await edit(8, ['1'], '本地修改');
    expect((await run(admin, c => c.dequeue({}))).items).toEqual([]);
  });
});

it('orders the complete filtered ledger before paging by closure, report day, creation time and id', async () => {
  const base = { source_type: 'customer_complaint', source_system: 'native', severity: 'S1', status: 'open',
    project_id: 'DEMO', product_line: '电声异响', reported_on: '2026-01-02', created_at: '2026-01-03T10:00:00Z' };
  const rows = [
    { ...base, id: 99, source_system: 'meegle' },
    { ...base, id: 98, project_id: 'OTHER' },
    { ...base, id: 97, source_type: 'software_bug' },
    { ...base, id: 9, status: 'closed', reported_on: '2026-01-09' },
    { ...base, id: 8, reported_on: '', created_at: '2026-02-01T10:00:00Z' },
    { ...base, id: 7, custom_fields: { sourceStatus: '暂时关闭' }, reported_on: '2026-01-10' },
    { ...base, id: 6, status: 'temporarily_closed', reported_on: '2026-01-09', created_at: '2026-01-03T11:00:00Z' },
    { ...base, id: 5, status: '已关闭' },
    { ...base, id: 4, status: 'fixing' },
    { ...base, id: 3 },
    { ...base, id: 2, created_at: '2026-01-03T11:00:00Z' },
    { ...base, id: 1, reported_on: '2026-01-03' },
  ];
  const actions = createIpdOpsActions({ getCollection: () => ({ model: { findAll: async () => rows } }) } as any);
  const ids = [];
  for (const page of ['1', '2', '3']) {
    const ctx: any = { request: { query: {
      sourceType: 'customer_complaint', page, pageSize: '3', productLine: '电声',
      complaintSelection: JSON.stringify({ projects: ['DEMO'], statuses: [], severities: ['S0', 'S1'] }),
    } } };
    await actions.ipdIssuesList(ctx, async () => {});
    const result = ctx.body.data;
    expect(result).toMatchObject({ total: 9, openCount: 5, criticalOpenCount: 5,
      complaintFacets: { projects: { DEMO: 9, OTHER: 1 }, lines: { 电声: 10 } } });
    expect(result.items).toHaveLength(3);
    ids.push(...result.items.map((row: { id: number }) => row.id));
  }
  expect(ids).toEqual([1, 2, 4, 3, 8, 7, 6, 9, 5]);
});

it('keeps ordered internal follow-ups separate from workbench permissions, masks aliases and clears empty snapshots', async () => {
  await withComplaints(async (pg, run) => {
    const remote = { ...input, ...ref, fields: { ...fields, team: '质量部' } };
    const sync = (revision: number, followUpNames?: unknown) =>
      run(admin, c => c.save({ ...remote, revision, followUpNames }, true));
    const get = () => run(member, c => c.get({ id: 1 }));
    await sync(1, [' 示例甲 ']);
    expect((await get()).issue).toMatchObject({ ownerName: '示例甲', followUpNames: ['示例甲'] });
    const names = ['示例乙', '示例甲', '示例丙'];
    await sync(2, names);
    await pg.query("UPDATE rd_ipd_issues SET owner_name='质量工程师' WHERE id=1");
    const detail = await get();
    expect(detail).toMatchObject({
      issue: { ownerName: names[0], followUpNames: names, maskedCustomer: '样＊＊＊' },
      fields: { customerAlias: '样＊＊＊' }, ownerUserId: '2', collaborators: ['3'], canEdit: true,
    });
    expect(JSON.stringify(detail)).not.toContain(fields.customerAlias);
    expect((await run({ ...member, userId: '3' }, c => c.get({ id: 1 }))).canEdit).toBe(false);
    const rows = (await pg.query('SELECT * FROM rd_ipd_issues')).rows;
    const actions = createIpdOpsActions({ getCollection: () => ({ model: { findAll: async () => rows } }) } as any);
    const ctx: any = { request: { query: { sourceType: 'customer_complaint', q: '示例乙' } } };
    await actions.ipdIssuesList(ctx, async () => {});
    expect(ctx.body.data.items).toMatchObject([{ ownerName: names[0], followUpNames: names, maskedCustomer: '样＊＊＊' }]);
    expect(JSON.stringify(ctx.body)).not.toMatch(/质量工程师|样例甲/);
    const edit = { ...input, id: 1, lockVersion: detail.issue.lockVersion, fields: { ...detail.fields, rootCause: '示例原因' } };
    await expect(run(member, c => c.save({ ...edit, followUpNames: names }))).rejects.toThrow();
    await run(member, c => c.save(edit));
    expect((await get()).issue.followUpNames).toEqual(names);
    await run(admin, async c => c.configure({ ...await c.policy(), writeback: true }));
    const [claim] = (await run(admin, c => c.dequeue({}))).items;
    expect(claim).toMatchObject({ changed: ['rootCause'], fields: { customerAlias: fields.customerAlias } });
    expect(JSON.stringify(claim)).not.toContain(names[0]);
    await run(admin, c => c.confirm({ ...ref, id: 1, claimId: claim.claimId, revision: 3 }));
    await sync(4, []);
    await sync(2, names);
    expect((await get()).issue).toMatchObject({ ownerName: '', followUpNames: [] });
    await sync(5);
    expect((await get()).issue).toMatchObject({ ownerName: '', followUpNames: [] });
    for (const bad of ['质量部', '硬件工程师', '示＊＊＊', '13' + '0'.repeat(9), 'x@example.com',
      'ou_' + 'x'.repeat(16), { name: '示例甲', open_id: 'x' }]) {
      await expect(sync(6, ['示例甲', bad])).rejects.toThrow();
    }
    expect((await get()).issue.followUpNames).toEqual([]);
  });
});

it('idempotently backfills empty follow_up_names on same-revision inbound without overwriting local 8D fields', async () => {
  await withComplaints(async (pg, run) => {
    const remote = { ...input, ...ref, revision: 1 };
    expect(await run(admin, c => c.save(remote, true))).toEqual({ id: 1, stale: false });
    // Simulate legacy pre-upgrade row with NULL follow_up_names and local 8D edits.
    await pg.query('UPDATE rd_ipd_issues SET follow_up_names=NULL WHERE id=1');
    const localEdit = {
      ...input, id: 1, lockVersion: 1,
      fields: {
        ...fields,
        status: 'fixing',
        containment: '本地遏制措施',
        rootCause: '本地根因分析',
        correctiveAction: '本地纠正对策',
        closure: '本地结案备注',
      },
      customFields: { arrayModel: '本地阵列型号' },
    };
    await run(member, c => c.save(localEdit));

    // Same revision without followUpNames (omitted / null / empty array) stays stale and does not mutate.
    const lockBefore = (await run(member, c => c.get({ id: 1 }))).issue.lockVersion;
    expect(await run(admin, c => c.save(remote, true))).toEqual({ id: 1, stale: true });
    expect(await run(admin, c => c.save({ ...remote, followUpNames: null }, true))).toEqual({ id: 1, stale: true });
    expect(await run(admin, c => c.save({ ...remote, followUpNames: [] }, true))).toEqual({ id: 1, stale: true });
    expect((await run(member, c => c.get({ id: 1 }))).issue.lockVersion).toBe(lockBefore);

    // Same revision with valid non-empty followUpNames backfills only follow_up_names and preserves all 8D fields.
    const backfillPayload = {
      ...remote,
      fields: {
        ...fields,
        status: 'open',
        title: '外部试图覆盖标题',
        containment: '外部遏制',
        rootCause: '外部根因',
        correctiveAction: '外部对策',
        closure: '外部备注',
      },
      customFields: { arrayModel: '外部阵列' },
      followUpNames: [' 示例甲 ', '示例乙'],
    };
    expect(await run(admin, c => c.save(backfillPayload, true))).toEqual({ id: 1, stale: false });
    const afterBackfill = await run(member, c => c.get({ id: 1 }));
    expect(afterBackfill.issue).toMatchObject({ ownerName: '示例甲', followUpNames: ['示例甲', '示例乙'] });
    expect(afterBackfill.fields).toMatchObject({
      title: fields.title,
      status: 'fixing',
      containment: '本地遏制措施',
      rootCause: '本地根因分析',
      correctiveAction: '本地纠正对策',
      closure: '本地结案备注',
    });
    expect(afterBackfill.customFields).toEqual({ arrayModel: '本地阵列型号' });

    // Replaying same revision once follow_up_names is non-empty returns stale and stays strictly idempotent.
    const lockAfter = afterBackfill.issue.lockVersion;
    expect(await run(admin, c => c.save({ ...backfillPayload, followUpNames: ['示例丙'] }, true)))
      .toEqual({ id: 1, stale: true });
    const afterReplay = await run(member, c => c.get({ id: 1 }));
    expect(afterReplay.issue.followUpNames).toEqual(['示例甲', '示例乙']);
    expect(afterReplay.issue.lockVersion).toBe(lockAfter);

    // Also verify backfill works when existing follow_up_names is an empty JSON array [].
    const remote2 = { ...input, tableKey: 'demo', recordId: 'case2', revision: 3 };
    expect(await run(admin, c => c.save({ ...remote2, followUpNames: [] }, true))).toEqual({ id: 2, stale: false });
    expect(await run(admin, c => c.save({ ...remote2, followUpNames: ['示例丁'] }, true))).toEqual({ id: 2, stale: false });
    expect((await run(member, c => c.get({ id: 2 }))).issue.followUpNames).toEqual(['示例丁']);
    expect(await run(admin, c => c.save({ ...remote2, followUpNames: ['示例戊'] }, true))).toEqual({ id: 2, stale: true });
    expect((await run(member, c => c.get({ id: 2 }))).issue.followUpNames).toEqual(['示例丁']);
  });
});
