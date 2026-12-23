import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  analyzePartChangeImpact,
  createEcnImpactActions,
  ECN_IMPACT_ACTION_NAMES,
  ECN_IMPACT_COLLECTION_NAMES,
  ECN_IMPACT_COLLECTIONS,
  ECN_IMPACT_DDL_STATEMENTS,
  ECN_IMPACT_RESTRICTED_REST_COLLECTION_NAMES,
  ensureEcnImpactTables,
  runMassReplacePreview,
  upsertEcnDisposition,
} from '../src/server/ecn-impact/index';
import { BOM_SUBSTITUTE_COLLECTIONS } from '../src/server/bom-substitute/collections';
import { DRAFT_EBOM_COLLECTIONS } from '../src/server/draft-ebom/collections';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createMockDb(
  options: {
    dialect?: 'postgres' | 'sqlite';
    omitRolesUsersCollection?: boolean;
    useUsersRepoFallback?: boolean;
  } = {},
) {
  const collections = new Map<string, any>();
  let tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown; where?: Record<string, any> }> = [];
  const findAllCalls: Array<{ table: string; where: Record<string, any> | undefined }> = [];
  let autoId = 1;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        findAllCalls.push({ table: name, where: structuredClone(opts.where) });
        if (opts.lock) {
          lockCalls.push({
            table: name,
            op: 'findAll',
            lock: opts.lock,
            where: structuredClone(opts.where),
          });
        }
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        if (opts.lock) {
          lockCalls.push({
            table: name,
            op: 'findOne',
            lock: opts.lock,
            where: structuredClone(opts.where),
          });
        }
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T08:00:00.000Z');
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count += 1;
          }
        }
        return [count];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = getRows();
        const remaining = rows.filter((r) => !matchesWhere(r, opts.where));
        const removed = rows.length - remaining.length;
        tables.set(name, remaining);
        return removed;
      },
    };
  }

  for (const col of [
    ...ECN_IMPACT_COLLECTIONS,
    ...BOM_SUBSTITUTE_COLLECTIONS,
    ...DRAFT_EBOM_COLLECTIONS,
  ]) {
    const name = String((col as any).name);
    collections.set(name, { name, model: makeModel(name) });
  }
  for (const existingName of [
    'rd_plm_parts',
    'rd_plm_bom_rows',
    'rd_plm_compliance_certs',
    'rd_plm_ecns',
    'rd_plm_ecrs',
    'rd_projects',
    'rolesUsers',
    'users',
  ]) {
    collections.set(existingName, { name: existingName, model: makeModel(existingName) });
  }

  return {
    get tables() {
      return tables;
    },
    executedSql,
    lockCalls,
    findAllCalls,
    getCollection(name: string) {
      if (
        name === 'rolesUsers' &&
        (options.omitRolesUsersCollection || options.useUsersRepoFallback)
      ) {
        return undefined;
      }
      return collections.get(name);
    },
    collection(def: any) {
      collections.set(def.name, { name: def.name, model: makeModel(def.name) });
    },
    getRepository(name: string) {
      if (name === 'rolesUsers' && options.useUsersRepoFallback) return null;
      const col = collections.get(name);
      if (!col) return null;
      return {
        find: (opts: { filter?: Record<string, any> } = {}) =>
          col.model.findAll({ where: opts.filter }),
        findOne: (opts: { filter?: Record<string, any>; filterByTk?: any } = {}) =>
          col.model.findOne({
            where: opts.filter ?? (opts.filterByTk !== undefined ? { id: opts.filterByTk } : {}),
          }),
      };
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        const tx = { LOCK: { UPDATE: 'UPDATE' } };
        try {
          return await fn(tx);
        } catch (err) {
          tables = snapshot;
          throw err;
        }
      },
    },
    seed(tableName: string, rows: Array<Record<string, any>>) {
      const existing = tables.get(tableName) ?? [];
      for (const r of rows) {
        existing.push({ id: r.id ?? autoId++, ...structuredClone(r) });
      }
      tables.set(tableName, existing);
    },
  };
}

function makeCtx(params: {
  user?: Record<string, any> | null;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
  currentRole?: string;
}) {
  return {
    state: {
      currentUser: params.user ?? undefined,
      currentRole: params.currentRole,
    },
    headers: params.headers ?? {},
    request: {
      headers: params.headers ?? {},
      query: params.query ?? {},
      body: params.body ?? {},
    },
    action: { params: {} },
    status: 200,
    body: undefined as any,
  };
}

describe('ECN Impact DDL, Foreign Keys & Collections (P1-8)', () => {
  it('exports collections, restricted REST list, idempotent <=60B indexes, and BIGINT FK constraints + backfill', async () => {
    expect(ECN_IMPACT_COLLECTION_NAMES).toEqual([
      'rd_plm_ecn_dispositions',
      'rd_plm_mass_replace_jobs',
    ]);
    expect(ECN_IMPACT_RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_plm_ecn_dispositions',
      'rd_plm_mass_replace_jobs',
    ]);
    expect(ECN_IMPACT_ACTION_NAMES).toHaveLength(7);

    for (const col of ECN_IMPACT_COLLECTIONS) {
      for (const idx of ((col as any).indexes ?? []) as Array<{ name?: string }>) {
        if (idx.name) expect(Buffer.byteLength(idx.name, 'utf8')).toBeLessThanOrEqual(60);
      }
    }

    const ddlJoined = ECN_IMPACT_DDL_STATEMENTS.join('\n');
    expect(ddlJoined).toContain(
      'CONSTRAINT "fk_rd_ecn_disp_ecn_id" FOREIGN KEY ("ecn_id") REFERENCES "rd_plm_ecns" ("id")',
    );
    expect(ddlJoined).toContain(
      'CONSTRAINT "fk_rd_mass_repl_actor_uid" FOREIGN KEY ("actor_user_id") REFERENCES "users" ("id")',
    );
    expect(ddlJoined).toContain("pg_constraint WHERE conname = 'fk_rd_ecn_disp_ecn_id'");
    expect(ddlJoined).toContain("pg_constraint WHERE conname = 'fk_rd_mass_repl_actor_uid'");
    for (const m of ddlJoined.matchAll(/(?:INDEX IF NOT EXISTS|CONSTRAINT) "([^"]+)"/g)) {
      expect(Buffer.byteLength(m[1]!, 'utf8')).toBeLessThanOrEqual(60);
    }

    const pgDb = createMockDb({ dialect: 'postgres' });
    const res = await ensureEcnImpactTables(pgDb as any);
    expect(res.executed).toBe(ECN_IMPACT_DDL_STATEMENTS.length);

    const sqliteDb = createMockDb({ dialect: 'sqlite' });
    expect((await ensureEcnImpactTables(sqliteDb as any)).executed).toBe(0);
  });
});

describe('DB-Backed Fail-Closed Auth, RBAC & Zero Runtime PII (P1-5, P1-9)', () => {
  it('returns 401 when unauthenticated and rejects X-Role spoofing, rd_engineer, and root-only on executeMassReplace', async () => {
    const db = createMockDb();
    db.seed('rolesUsers', [
      { userId: 101, roleName: 'viewer' },
      { userId: 102, roleName: 'rd_engineer' },
      { userId: 103, roleName: 'plm_admin' },
      { userId: 104, roleName: 'root' },
    ]);
    db.seed('rd_plm_parts', [
      { sap_code: '7004136', name: '电阻 10K', product_type: '7004' },
      { sap_code: '7004137', name: '电阻 10K 替代', product_type: '7004' },
      { sap_code: '7001136', name: 'DEMO5106 标准款', product_type: 'FERT' },
    ]);

    const actions = createEcnImpactActions({ db: db as any });

    for (const actionName of ECN_IMPACT_ACTION_NAMES) {
      const unauthCtx = makeCtx({ user: null });
      await actions[actionName]!(unauthCtx as any, async () => {});
      expect(unauthCtx.status).toBe(401);
    }

    const viewerCtx = makeCtx({
      user: { id: 101, nickname: '真实昵称甲' },
      headers: { 'x-role': 'admin' },
      currentRole: 'admin',
      body: {
        ecn_no: 'ECN-2026-001',
        affected_part_sap_code: '7004136',
        affected_parent_sap_code: '7001136',
      },
    });
    await actions.ecnDispositionUpsert!(viewerCtx as any, async () => {});
    expect(viewerCtx.status).toBe(403);

    const rootOnlyCtx = makeCtx({
      user: { id: 104, nickname: '超级账户原名' },
      body: { old_sap_code: '7004136', new_sap_code: '7004137', target_parents: ['7001136'] },
    });
    await actions.ecnMassReplaceExecute!(rootOnlyCtx as any, async () => {});
    expect(rootOnlyCtx.status).toBe(403);
    expect(rootOnlyCtx.body.code).toBe('FORBIDDEN');

    const adminCtx = makeCtx({
      user: { id: 103, nickname: '个人真实姓名', username: 'personal_acct_103' },
      body: { old_sap_code: '7004136', new_sap_code: '7004137', target_parents: ['7001136'] },
    });
    await actions.ecnMassReplaceExecute!(adminCtx as any, async () => {});
    expect(adminCtx.status).toBe(201);
    expect(adminCtx.body.data.status).toBe('executed');
    expect(adminCtx.body.data.job.actor_user_id).toBe(103);
    expect(adminCtx.body.data.job.actor_name).toBe('PLM管理员');
    expect(adminCtx.body.data.job.actor_name).not.toContain('个人真实姓名');
  });

  it('supports rolesUsers repo fallback and users repo appends fallback', async () => {
    const dbRepo = createMockDb({ omitRolesUsersCollection: true });
    dbRepo.seed('rolesUsers', [{ userId: 201, roleName: 'rd_builder' }]);
    const actionsRepo = createEcnImpactActions(dbRepo as any);
    const ctx1 = makeCtx({
      user: { id: 201, nickname: '原始昵称乙' },
      body: { old_sap_code: '7004136', new_sap_code: '7004137', target_parents: ['7001136'] },
    });
    await actionsRepo.ecnMassReplaceExecute!(ctx1 as any, async () => {});
    expect(ctx1.status).toBe(201);
    expect(ctx1.body.data.job.actor_name).toBe('研发配置员');

    const dbUsers = createMockDb({ useUsersRepoFallback: true });
    dbUsers.seed('users', [{ id: 202, nickname: '原始昵称丙', roles: [{ name: 'admin' }] }]);
    const actionsUsers = createEcnImpactActions(dbUsers as any);
    const ctx2 = makeCtx({
      user: { id: 202, nickname: '原始昵称丙' },
      body: { old_sap_code: '7004136', new_sap_code: '7004137', target_parents: ['7001136'] },
    });
    await actionsUsers.ecnMassReplaceExecute!(ctx2 as any, async () => {});
    expect(ctx2.status).toBe(201);
    expect(ctx2.body.data.job.actor_name).toBe('PLM管理员');
  });
});

describe('8-Level Where-Used Penetration, Truncation Signaling & 7001 Classification (P1-7)', () => {
  it('projects current controlled documents and quantity-only inventory for the root and its ancestors', async () => {
    const db = createMockDb();
    db.collection({ name: 'rd_plm_files' });
    db.seed('rd_plm_bom_rows', [
      { parent_material: '7006-L1', child_material: '7004-R0', qty: 2, data_source: 'sap_live' },
    ]);
    db.seed('rd_plm_parts', [{ sap_code: '7004-R0', unit: '件' }, { sap_code: '7006-L1', unit: '件' }]);
    const file = { sap_code: '7004-R0', lifecycle: '已发布', file_category: 'pdf_2d', version: 'A.1',
      storage_key: '/private/mock', file_name: 'internal.pdf', uploaded_by: '内部上传人', is_latest: true };
    db.seed('rd_plm_files', [
      { ...file, file_id: 'DOC-A' }, { ...file, file_id: 'DOC-B', sap_code: '7006-L1' },
      { ...file, file_id: 'DOC-C', lifecycle: '已作废' }, { ...file, file_id: 'DOC-D', lifecycle: 'WIP' },
      { ...file, file_id: 'DOC-E', is_latest: false }, { ...file, file_id: 'DOC-F', sap_code: 'OTHER' },
      { ...file, file_id: 'DOC-G', superseded_by_file_id: 'DOC-A' },
    ]);
    const query = vi.spyOn(db.sequelize, 'query').mockResolvedValue([[
      { sap_code: '7004-R0', total_stock_qty: '12.5', unit_cost: 45 },
      { sap_code: '7006-L1', total_stock_qty: '7', stock_value: 100 },
    ], {}]);
    const transaction = {};
    const result = await analyzePartChangeImpact(db as any, { part_sap_code: '7004-R0' }, { transaction });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('SELECT sap_code, total_stock_qty FROM rd_plm_part_inventory'),
      { bind: [['7004-R0', '7006-L1']], transaction });
    expect(result.affected_files).toEqual([
      { file_id: 'DOC-A', sap_code: '7004-R0', file_category: 'pdf_2d', version: 'A.1' },
      { file_id: 'DOC-B', sap_code: '7006-L1', file_category: 'pdf_2d', version: 'A.1' },
    ]);
    expect(result.affected_inventory).toEqual([
      { sap_code: '7004-R0', stockQty: 12.5, unit: '件' }, { sap_code: '7006-L1', stockQty: 7, unit: '件' },
    ]);
    expect(result.summary).toMatchObject({ file_count: 2, stockQty: 19.5 });
    expect(JSON.stringify(result)).not.toMatch(/private|internal\.pdf|内部上传人|unit_cost|stock_value/);
  });

  it('penetrates 8 levels with cycle guard, classifies only FERT as finished goods, and reports truncation cleanly', async () => {
    const db = createMockDb();
    db.seed('rd_plm_bom_rows', [
      { parent_material: '7006-L1', child_material: '7004-R0', qty: 2, data_source: 'sap_live' },
      { parent_material: '7006-L2', child_material: '7006-L1', qty: 2, data_source: 'sap_live' },
      { parent_material: '7006-L3', child_material: '7006-L2', qty: 1, data_source: 'sap_live' },
      { parent_material: '7004-R0', child_material: '7006-L3', qty: 1, data_source: 'sap_live' },
      { parent_material: '7006-L4', child_material: '7006-L3', qty: 1, data_source: 'sap_live' },
      { parent_material: '7006-L5', child_material: '7006-L4', qty: 1, data_source: 'sap_live' },
      { parent_material: '7006-L6', child_material: '7006-L5', qty: 1, data_source: 'sap_live' },
      { parent_material: '7006-L7', child_material: '7006-L6', qty: 3, data_source: 'sap_live' },
      {
        parent_material: '7001008259',
        child_material: '7006-L7',
        qty: 1,
        data_source: 'sap_live',
        feishu_proj_id: 'PROJ-5106',
      },
      { parent_material: '7006-ORPHAN', child_material: '7004-R0', qty: 1, data_source: 'sap_live' },
    ]);
    db.seed('rd_plm_parts', [
      { sap_code: '7004-R0', name: '贴片电阻 10K', tool: 'Cadence', category: '器件', product_type: '7004' },
      { sap_code: '7006-ORPHAN', name: '孤立半成品板卡', product_type: '7006' },
      { sap_code: '7001008259', name: 'DEMO5106 防爆测试设备', product_type: 'FERT' },
    ]);
    db.seed('rd_projects', [
      { work_item_id: 'PROJ-5106', name: 'DEMO5106 本安项目', stage: '验证', status: 'open', is_key_project: true },
    ]);

    const res = await analyzePartChangeImpact(db as any, { part_sap_code: '7004-R0' });
    expect(res.truncated).toBe(false);
    expect(res.reached_depth).toBe(8);
    expect(res.cycle_detected).toBe(true);
    expect(res.affected_finished_products.map((p) => p.sap_code)).toEqual(['7001008259']);
    expect(res.affected_finished_products[0]!.per_unit_qty).toBe(12);
    const orphan = res.affected_assemblies.find((a) => a.sap_code === '7006-ORPHAN');
    expect(orphan?.is_top_level).toBe(true);
    expect(orphan?.is_finished_product).toBe(false);

    db.seed('rd_plm_bom_rows', [
      { parent_material: '7001-L9-KIT', child_material: '7001008259', qty: 1, data_source: 'sap_live' },
    ]);
    const truncRes = await analyzePartChangeImpact(db as any, { part_sap_code: '7004-R0' });
    expect(truncRes.truncated).toBe(true);
    expect(truncRes.truncation_reasons).toContain('depth_limit_reached');

    await expect(
      runMassReplacePreview(
        db as any,
        { old_sap_code: '7004-R0', new_sap_code: '7004-NEW' },
        { userId: '1', name: 'ignored' },
        ['plm_admin'],
      ),
    ).rejects.toMatchObject({ status: 409, code: 'IMPACT_ANALYSIS_TRUNCATED' });
  });
});

describe('4-Quadrant Dispositions (Ex Mandatory Note, CAS Lock, ecn_id Integrity, Zero PII)', () => {
  it('validates ecn_id <-> ecn_no consistency (P1-8), clears stale ecn_id on update, enforces Ex mandatory notes and CAS', async () => {
    const db = createMockDb();
    db.seed('rd_plm_ecns', [
      { id: 88, ecn_no: 'ECN-2026-0088', status: '评审中' },
      { id: 89, ecn_no: 'ECN-2026-0089', status: '评审中' },
    ]);
    db.seed('rd_plm_compliance_certs', [
      { cert_no: 'CNEx25.7788X', cert_type: '防爆Ex', material: '7001-EX', status: 'valid' },
    ]);

    await expect(
      upsertEcnDisposition(
        db as any,
        {
          ecn_id: 89,
          ecn_no: 'ECN-2026-0088',
          affected_part_sap_code: '7004-OLD',
          affected_parent_sap_code: '7001-EX',
          wip_action: 'rework',
          stock_action: 'freeze',
        },
        { userId: '10', name: '员工真实姓名' },
        ['rd_engineer'],
      ),
    ).rejects.toMatchObject({ status: 400, code: 'ECN_ID_NO_MISMATCH' });

    await expect(
      upsertEcnDisposition(
        db as any,
        {
          ecn_id: 9999,
          ecn_no: 'ECN-2026-0088',
          affected_part_sap_code: '7004-OLD',
          affected_parent_sap_code: '7001-EX',
          wip_action: 'rework',
          stock_action: 'freeze',
        },
        { userId: '10', name: '员工真实姓名' },
        ['rd_engineer'],
      ),
    ).rejects.toMatchObject({ status: 404, code: 'ECN_NOT_FOUND' });

    await expect(
      upsertEcnDisposition(
        db as any,
        {
          ecn_id: 88,
          ecn_no: 'ECN-2026-0088',
          affected_part_sap_code: '7004-OLD',
          affected_parent_sap_code: '7001-EX',
          wip_action: 'use_as_is',
          notes: '',
        },
        { userId: '10', name: '员工真实姓名' },
        ['rd_engineer'],
      ),
    ).rejects.toMatchObject({ status: 400, code: 'EX_DISPOSITION_NOTE_REQUIRED' });

    const created = await upsertEcnDisposition(
      db as any,
      {
        ecn_id: 88,
        ecn_no: 'ECN-2026-0088',
        affected_part_sap_code: '7004-OLD',
        affected_parent_sap_code: '7001-EX',
        wip_action: 'use_as_is',
        stock_action: 'freeze',
        notes: '安规实验室复测通过，本安限流特性未变化',
      },
      { userId: '10', name: '员工真实姓名' },
      ['rd_engineer'],
    );
    expect(created.disposition.ecn_id).toBe(88);
    expect(created.disposition.updated_by_name).toBe('研发工程师');

    const updatedWithNewEcn = await upsertEcnDisposition(
      db as any,
      {
        id: created.disposition.id,
        ecn_no: 'ECN-UNREGISTERED-999',
        affected_part_sap_code: '7004-OLD',
        affected_parent_sap_code: '7001-EX',
        wip_action: 'rework',
        stock_action: 'freeze',
        status: 'confirmed',
        expected_lock_version: 1,
      },
      { userId: '11', name: 'ignored' },
      ['plm_admin'],
    );
    expect(updatedWithNewEcn.disposition.ecn_no).toBe('ECN-UNREGISTERED-999');
    expect(updatedWithNewEcn.disposition.ecn_id).toBeNull();

    await expect(
      upsertEcnDisposition(
        db as any,
        {
          id: created.disposition.id,
          ecn_no: 'ECN-UNREGISTERED-999',
          affected_part_sap_code: '7004-OLD',
          affected_parent_sap_code: '7001-EX',
          wip_action: 'scrap',
          stock_action: 'freeze',
          expected_lock_version: 1,
        },
        { userId: '11', name: 'ignored' },
        ['plm_admin'],
      ),
    ).rejects.toMatchObject({ status: 409, code: 'OPTIMISTIC_LOCK_CONFLICT' });
  });
});
