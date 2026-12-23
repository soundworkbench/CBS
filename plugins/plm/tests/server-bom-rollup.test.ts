import { sample } from './fixtures/engineering-sample';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  BOM_ROLLUP_ACTION_NAMES,
  BOM_ROLLUP_COLLECTION_NAMES,
  BOM_ROLLUP_COLLECTIONS,
  BOM_ROLLUP_DDL_STATEMENTS,
  BOM_ROLLUP_RESTRICTED_REST_COLLECTION_NAMES,
  createBomRollupActions,
  ensureBomRollupTables,
  registerBomRollupCollections,
} from '../src/server/bom-rollup/index';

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
    rolesSource?: 'model' | 'repo' | 'users';
    omitCollections?: string[];
  } = {},
) {
  const collections = new Map<string, any>();
  let tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const findAllCalls: Array<{ table: string; where: Record<string, any> | undefined }> = [];
  let autoId = 1;
  let txCount = 0;
  const rolesSource = options.rolesSource ?? 'model';
  const omitSet = new Set(options.omitCollections ?? []);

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
        const sourceMap = (opts.transaction as any)?.mvccSnapshot ?? tables;
        const rows = sourceMap.get(name) ?? [];
        return rows.filter((r: any) => matchesWhere(r, opts.where)).map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const useLive = Boolean(opts.lock);
        const sourceMap =
          !useLive && (opts.transaction as any)?.mvccSnapshot
            ? (opts.transaction as any).mvccSnapshot
            : tables;
        const rows = sourceMap.get(name) ?? [];
        const found = rows.find((r: any) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>, opts: Record<string, any> = {}) {
        const now = new Date('2026-12-10T08:00:00.000Z');
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        if (opts.transaction) (opts.transaction as any).wrote = true;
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
        if (count > 0 && opts.transaction) (opts.transaction as any).wrote = true;
        return [count];
      },
    };
  }

  for (const col of BOM_ROLLUP_COLLECTIONS) {
    const name = String((col as any).name);
    if (!omitSet.has(name)) collections.set(name, { name, model: makeModel(name) });
  }
  for (const existingName of [
    'rd_plm_parts',
    'rd_plm_bom_headers',
    'rd_plm_bom_rows',
    'rd_plm_ex_guard_locks',
    'rd_plm_bom_substitutes',
    'rd_plm_ecrs',
    'rolesUsers',
    'users',
  ]) {
    if (!omitSet.has(existingName)) {
      collections.set(existingName, { name: existingName, model: makeModel(existingName) });
    }
  }

  const db = {
    get tables() {
      return tables;
    },
    executedSql,
    findAllCalls,
    get txCount() {
      return txCount;
    },
    getCollection(name: string) {
      if (name === 'rolesUsers' && rolesSource !== 'model') return undefined;
      return collections.get(name);
    },
    collection(def: any) {
      collections.set(def.name, { name: def.name, model: makeModel(def.name) });
    },
    getRepository(name: string) {
      if (name === 'rolesUsers' && rolesSource === 'users') return null;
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
      async query(sql: string, opts?: { transaction?: any }) {
        executedSql.push(sql);
        if (sql.includes('REPEATABLE READ') && opts?.transaction) {
          opts.transaction.mvccSnapshot = structuredClone(tables);
        }
        return [[]];
      },
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        txCount += 1;
        const rollbackSnapshot = structuredClone(tables);
        const tx: Record<string, any> = { LOCK: { UPDATE: 'UPDATE' }, wrote: false };
        try {
          return await fn(tx);
        } catch (err) {
          if (tx.wrote) {
            tables = rollbackSnapshot;
          }
          throw err;
        }
      },
    },
  };

  return db;
}

function createActionCtx(
  db: any,
  opts: {
    userId?: string | number | null;
    nickname?: string;
    username?: string;
    email?: string;
    headerRole?: string;
    stateCurrentRole?: string;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
): any {
  return {
    db,
    state: {
      currentUser:
        opts.userId !== undefined && opts.userId !== null
          ? { id: opts.userId, nickname: opts.nickname, username: opts.username, email: opts.email }
          : undefined,
      currentRole: opts.stateCurrentRole,
    },
    headers: opts.headerRole ? { 'x-role': opts.headerRole } : {},
    request: {
      method: 'POST',
      headers: opts.headerRole ? { 'x-role': opts.headerRole } : {},
      query: opts.query ?? {},
      body: opts.body ?? {},
    },
    action: { params: { ...(opts.query ?? {}), values: opts.body } },
    status: 200,
    body: undefined as any,
    withoutDataWrapping: false,
  };
}

async function seedRoles(db: any, userId: number, roleNames: string[]) {
  const rows = db.tables.get('rolesUsers') ?? [];
  db.tables.set('rolesUsers', rows);
  for (const roleName of roleNames) rows.push({ userId, roleName });
  const users = db.tables.get('users') ?? [];
  db.tables.set('users', users);
  users.push({ id: userId, roles: roleNames.map((name) => ({ name })) });
}

describe('PLM BOM Cost Rollup & Risk Heatmap Server', () => {
  it('defines idempotent PostgreSQL DDL with approved source table, finite CHECK constraints, and index names <= 60 bytes', async () => {
    expect(BOM_ROLLUP_COLLECTION_NAMES).toEqual([
      'rd_plm_part_target_costs',
      'rd_plm_bom_cost_targets',
      'rd_plm_cost_source_approvals',
    ]);
    expect(BOM_ROLLUP_RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_plm_part_target_costs',
      'rd_plm_bom_cost_targets',
      'rd_plm_cost_source_approvals',
    ]);
    expect(BOM_ROLLUP_ACTION_NAMES).toHaveLength(6);

    for (const col of BOM_ROLLUP_COLLECTIONS) {
      for (const idx of (col as any).indexes ?? []) {
        expect(Buffer.byteLength(idx.name, 'utf8')).toBeLessThanOrEqual(60);
      }
    }
    const ddlCombined = BOM_ROLLUP_DDL_STATEMENTS.join('\n');
    expect(ddlCombined).toContain(`<> 'NaN'::double precision`);
    expect(ddlCombined).toContain(`rd_plm_cost_source_approvals`);

    const pgDb = createMockDb({ dialect: 'postgres' });
    const res1 = await ensureBomRollupTables(pgDb as any);
    const res2 = await ensureBomRollupTables(pgDb as any);
    expect(res1.executed).toBe(BOM_ROLLUP_DDL_STATEMENTS.length);
    expect(res2.executed).toBe(BOM_ROLLUP_DDL_STATEMENTS.length);

    const sqliteDb = createMockDb({ dialect: 'sqlite' });
    expect((await ensureBomRollupTables(sqliteDb as any)).executed).toBe(0);

    registerBomRollupCollections(pgDb as any);
    expect(pgDb.getCollection('rd_plm_cost_source_approvals')).toBeDefined();
  });

  it('enforces server file size budget (< 600 lines per file)', () => {
    const serverDir = path.resolve(__dirname, '../src/server/bom-rollup');
    const files = fs.readdirSync(serverDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(6);
    for (const file of files) {
      const lines = fs.readFileSync(path.join(serverDir, file), 'utf8').split(/\r?\n/).length;
      expect(lines, `${file} exceeds 600-line ceiling`).toBeLessThan(600);
    }
  });

  it('enforces fail-closed 401 when unauthenticated across all 6 endpoints', async () => {
    const db = createMockDb();
    const actions = createBomRollupActions(db as any);

    for (const actionName of BOM_ROLLUP_ACTION_NAMES) {
      const ctx = createActionCtx(db, {
        userId: null,
        query: { product_sap_code: sample.costProduct },
        body: { product_sap_code: sample.costProduct, sap_code: sample.costPart, target_unit_cost_cny: 10 },
      });
      await actions[actionName]!(ctx, async () => {});
      expect(ctx.status, `${actionName} must return 401`).toBe(401);
      expect(ctx.body.code).toBe('UNAUTHENTICATED');
    }
  });

  it('[P0-1 Approved Source Verification & Zero-PII] rejects unregistered/pending/wrong-scope/mismatched-amount sources and accepts only server-verified approved sources', async () => {
    const db = createMockDb({ rolesSource: 'users' });
    await seedRoles(db, 301, ['plm_admin']);
    const actions = createBomRollupActions(db as any);

    // 1. No corresponding row in rd_plm_cost_source_approvals -> BOTH write endpoints reject with 400!
    const unregPart = createActionCtx(db, {
      userId: 301,
      body: {
        sap_code: sample.costPart,
        target_unit_cost_cny: 42.5,
        cost_tier: 'medium',
        source_basis: 'engineering_estimate',
        basis_ref: 'EST-2026-999',
        confirm_non_procurement: true,
      },
    });
    await actions.partTargetCostUpsert!(unregPart, async () => {});
    expect(unregPart.status).toBe(400);
    expect(unregPart.body.code).toBe('UNVERIFIED_COST_SOURCE');

    const unregBom = createActionCtx(db, {
      userId: 301,
      body: {
        product_sap_code: sample.costProduct,
        target_bom_cost_cny: 1800,
        source_basis: 'target_budget',
        basis_ref: 'BUDGET-2026-999',
        confirm_non_procurement: true,
      },
    });
    await actions.bomCostTargetUpsert!(unregBom, async () => {});
    expect(unregBom.status).toBe(400);
    expect(unregBom.body.code).toBe('UNVERIFIED_COST_SOURCE');
    expect(db.tables.get('rd_plm_part_target_costs') ?? []).toHaveLength(0);
    expect(db.tables.get('rd_plm_bom_cost_targets') ?? []).toHaveLength(0);

    // Seed approval records (pending, wrong part, and valid approved)
    db.tables.set('rd_plm_cost_source_approvals', [
      { id: 1, basis_ref: 'EST-2026-PEND', target_type: 'part', sap_code: sample.costPart, source_basis: 'engineering_estimate', approved_cost_cny: 42.5, status: 'pending' },
      { id: 2, basis_ref: 'EST-2026-OTHER', target_type: 'part', sap_code: sample.secondaryCostPart, source_basis: 'engineering_estimate', approved_cost_cny: 42.5, status: 'approved' },
      { id: 3, basis_ref: 'EST-2026-001', target_type: 'part', sap_code: sample.costPart, source_basis: 'engineering_estimate', approved_cost_cny: 42.5, status: 'approved' },
      { id: 4, basis_ref: 'BUDGET-2026-001', target_type: 'bom', sap_code: sample.costProduct, source_basis: 'target_budget', approved_cost_cny: 1800, status: 'approved' },
    ]);

    // Pending approval -> 400
    const pendCtx = createActionCtx(db, {
      userId: 301,
      body: {
        sap_code: sample.costPart,
        target_unit_cost_cny: 42.5,
        cost_tier: 'medium',
        source_basis: 'engineering_estimate',
        basis_ref: 'EST-2026-PEND',
        confirm_non_procurement: true,
      },
    });
    await actions.partTargetCostUpsert!(pendCtx, async () => {});
    expect(pendCtx.status).toBe(400);
    expect(pendCtx.body.code).toBe('COST_SOURCE_NOT_APPROVED');

    // Cross-part approval reuse -> 400
    const crossPartCtx = createActionCtx(db, {
      userId: 301,
      body: {
        sap_code: sample.costPart,
        target_unit_cost_cny: 42.5,
        cost_tier: 'medium',
        source_basis: 'engineering_estimate',
        basis_ref: 'EST-2026-OTHER',
        confirm_non_procurement: true,
      },
    });
    await actions.partTargetCostUpsert!(crossPartCtx, async () => {});
    expect(crossPartCtx.status).toBe(400);
    expect(crossPartCtx.body.code).toBe('COST_SOURCE_SCOPE_MISMATCH');

    // Amount tampered (submitted 99 instead of approved 42.5) -> 400
    const tamperedAmtCtx = createActionCtx(db, {
      userId: 301,
      body: {
        sap_code: sample.costPart,
        target_unit_cost_cny: 99,
        cost_tier: 'high',
        source_basis: 'engineering_estimate',
        basis_ref: 'EST-2026-001',
        confirm_non_procurement: true,
      },
    });
    await actions.partTargetCostUpsert!(tamperedAmtCtx, async () => {});
    expect(tamperedAmtCtx.status).toBe(400);
    expect(tamperedAmtCtx.body.code).toBe('COST_SOURCE_AMOUNT_MISMATCH');

    // Procurement note blocked even with valid approval -> 400
    const badNoteCtx = createActionCtx(db, {
      userId: 301,
      body: {
        sap_code: sample.costPart,
        target_unit_cost_cny: 42.5,
        cost_tier: 'medium',
        source_basis: 'engineering_estimate',
        basis_ref: 'EST-2026-001',
        confirm_non_procurement: true,
        notes: '采购价 42.5 元',
      },
    });
    await actions.partTargetCostUpsert!(badNoteCtx, async () => {});
    expect(badNoteCtx.status).toBe(400);
    expect(badNoteCtx.body.code).toBe('CONFIDENTIAL_COST_FORBIDDEN');

    // Valid server-verified approved part & BOM writes succeed with canonical role title (zero personal PII)
    const okPart = createActionCtx(db, {
      userId: 301,
      nickname: 'Alice Chen',
      body: {
        sap_code: sample.costPart,
        target_unit_cost_cny: 42.5,
        cost_tier: 'medium',
        source_basis: 'engineering_estimate',
        basis_ref: 'EST-2026-001',
        confirm_non_procurement: true,
        notes: '经TR2工程估算评审脱敏参考',
      },
    });
    await actions.partTargetCostUpsert!(okPart, async () => {});
    expect(okPart.status).toBe(201);
    expect(okPart.body.data.record.updated_by_name).toBe('PLM管理员');

    const okBom = createActionCtx(db, {
      userId: 301,
      nickname: 'Alice Chen',
      body: {
        product_sap_code: sample.costProduct,
        target_bom_cost_cny: 1800,
        source_basis: 'target_budget',
        basis_ref: 'BUDGET-2026-001',
        confirm_non_procurement: true,
      },
    });
    await actions.bomCostTargetUpsert!(okBom, async () => {});
    expect(okBom.status).toBe(201);
    expect(okBom.body.data.record.updated_by_name).toBe('PLM管理员');
  });

  it('[P0-2 & P0-3 Unified Ordinary Member Redaction] strips ALL exact CNY amounts across rollup, snapshots, bomCostTargetsList, and overlapping BOM versions', async () => {
    const db = createMockDb();
    await seedRoles(db, 101, ['rd_engineer']);
    await seedRoles(db, 102, ['plm_admin']);
    const actions = createBomRollupActions(db as any);

    db.tables.set('rd_plm_parts', [
      { sap_code: sample.singleProduct, name: '单料测试整机' },
      { sap_code: sample.diffProduct, name: '跨版本差分测试整机' },
      { sap_code: 'P1', name: '器件1' },
      { sap_code: 'P2', name: '器件2' },
      { sap_code: 'P3', name: '器件3' },
    ]);
    db.tables.set('rd_plm_bom_headers', [
      { bom_key: 'DIFF_V1', material: sample.diffProduct, plant: '1000', bom_no: '01', base_qty: 1 },
      { bom_key: 'DIFF_V2', material: sample.diffProduct, plant: '1000', bom_no: '02', base_qty: 1 },
    ]);
    db.tables.set('rd_plm_bom_rows', [
      // 1-part BOM (for snapshot redaction test)
      { id: 1, parent_material: sample.singleProduct, child_material: 'P1', qty: 2, unit: '件', seq: 1 },
      // Two 3-part BOM versions differing ONLY by qty of P1 (2 vs 3 -> diff would equal 150 CNY if totals leaked!)
      { id: 10, bom_key: 'DIFF_V1', parent_material: sample.diffProduct, child_material: 'P1', qty: 2, unit: '件', seq: 1 },
      { id: 11, bom_key: 'DIFF_V1', parent_material: sample.diffProduct, child_material: 'P2', qty: 1, unit: '件', seq: 2 },
      { id: 12, bom_key: 'DIFF_V1', parent_material: sample.diffProduct, child_material: 'P3', qty: 4, unit: '件', seq: 3 },
      { id: 20, bom_key: 'DIFF_V2', parent_material: sample.diffProduct, child_material: 'P1', qty: 3, unit: '件', seq: 1 },
      { id: 21, bom_key: 'DIFF_V2', parent_material: sample.diffProduct, child_material: 'P2', qty: 1, unit: '件', seq: 2 },
      { id: 22, bom_key: 'DIFF_V2', parent_material: sample.diffProduct, child_material: 'P3', qty: 4, unit: '件', seq: 3 },
    ]);
    db.tables.set('rd_plm_part_target_costs', [
      { id: 1, sap_code: 'P1', target_unit_cost_cny: 150, cost_tier: 'key_component', source_basis: 'target_budget', basis_ref: 'EST-2026-001', effective_year: 2026, notes: '内部备注', lock_version: 1, updated_by_name: 'PLM管理员' },
      { id: 2, sap_code: 'P2', target_unit_cost_cny: 100, cost_tier: 'high', source_basis: 'engineering_estimate', basis_ref: 'EST-2026-002', effective_year: 2026, notes: null, lock_version: 1, updated_by_name: 'PLM管理员' },
      { id: 3, sap_code: 'P3', target_unit_cost_cny: 25, cost_tier: 'low', source_basis: 'market_public', basis_ref: 'PUB-2026-003', effective_year: 2026, notes: null, lock_version: 1, updated_by_name: 'PLM管理员' },
    ]);

    // Admin saves snapshot of 1-part BOM (last_rollup_cost_cny = 300 stored in DB)
    const adminSnap = createActionCtx(db, { userId: 102, body: { product_sap_code: sample.singleProduct } });
    await actions.bomRollupSnapshotSave!(adminSnap, async () => {});
    expect(adminSnap.status).toBe(200);
    expect(adminSnap.body.data.target_record.last_rollup_cost_cny).toBe(300);

    // P0-2: Ordinary member reads 7001-ONE via bomRollupCalculate AND bomCostTargetsList -> ZERO exact CNY!
    const ordOneCalc = createActionCtx(db, { userId: 101, query: { product_sap_code: sample.singleProduct } });
    await actions.bomRollupCalculate!(ordOneCalc, async () => {});
    expect(ordOneCalc.status).toBe(200);
    expect(ordOneCalc.body.data.summary.rolled_up_target_cost_cny).toBeNull();
    expect(ordOneCalc.body.data.summary.target_bom_cost_cny).toBeNull();
    expect(ordOneCalc.body.data.summary.cost_redacted_reason).toBe('role_restricted_exact_cost');
    expect(ordOneCalc.body.data.target_record.last_rollup_cost_cny).toBeNull();
    expect(ordOneCalc.body.data.target_record.target_bom_cost_cny).toBeNull();

    const ordTargetsList = createActionCtx(db, { userId: 101 });
    await actions.bomCostTargetsList!(ordTargetsList, async () => {});
    expect(ordTargetsList.status).toBe(200);
    expect(ordTargetsList.body.data.items[0].last_rollup_cost_cny).toBeNull();
    expect(ordTargetsList.body.data.items[0].target_bom_cost_cny).toBeNull();

    // P0-3: Cross-BOM-version differential attack by ordinary member (DIFF_V1 vs DIFF_V2) -> BOTH return null totals & shares!
    const ordV1 = createActionCtx(db, { userId: 101, query: { product_sap_code: sample.diffProduct, bom_key: 'DIFF_V1' } });
    const ordV2 = createActionCtx(db, { userId: 101, query: { product_sap_code: sample.diffProduct, bom_key: 'DIFF_V2' } });
    await actions.bomRollupCalculate!(ordV1, async () => {});
    await actions.bomRollupCalculate!(ordV2, async () => {});
    expect(ordV1.body.data.summary.rolled_up_target_cost_cny).toBeNull();
    expect(ordV2.body.data.summary.rolled_up_target_cost_cny).toBeNull();
    expect(ordV1.body.data.heatmap_items.every((i: any) => i.target_unit_cost_cny === null && i.extended_cost_cny === null && i.cost_share_pct === null && i.notes === null)).toBe(true);
    expect(ordV2.body.data.top_cost_contributors.every((i: any) => i.target_unit_cost_cny === null && i.extended_cost_cny === null && i.cost_share_pct === null)).toBe(true);

    // Admin still sees exact numbers across both versions & target list
    const adminV1 = createActionCtx(db, { userId: 102, query: { product_sap_code: sample.diffProduct, bom_key: 'DIFF_V1' } });
    const adminList = createActionCtx(db, { userId: 102 });
    await actions.bomRollupCalculate!(adminV1, async () => {});
    await actions.bomCostTargetsList!(adminList, async () => {});
    expect(adminV1.body.data.summary.rolled_up_target_cost_cny).toBe(500);
    expect(adminList.body.data.items[0].last_rollup_cost_cny).toBe(300);
  });

  it('[P1-2 ECR Scope & Fail-Closed] rejects unrelated approved ECRs and fails closed when rd_plm_ecrs is unavailable', async () => {
    const db = createMockDb();
    await seedRoles(db, 401, ['plm_admin']);
    const actions = createBomRollupActions(db as any);

    db.tables.set('rd_plm_parts', [
      { sap_code: sample.exProduct, name: '防爆整机', compliance_tags_json: ['Ex'] },
      { sap_code: 'PART-EX-1', name: '防爆关键电阻', avl_json: [{ vendor: 'V1', status: 'approved' }] },
      { sap_code: 'PART-EX-2', name: '防爆关键电容', avl_json: [{ vendor: 'V1', status: 'approved' }] },
      { sap_code: 'SUB-1', name: '合规替代1' },
      { sap_code: 'SUB-2', name: '合规替代2' },
    ]);
    db.tables.set('rd_plm_bom_rows', [
      { id: 10, parent_material: sample.exProduct, child_material: 'PART-EX-1', qty: 1, unit: '颗', seq: 1 },
      { id: 11, parent_material: sample.exProduct, child_material: 'PART-EX-2', qty: 1, unit: '颗', seq: 2 },
    ]);
    db.tables.set('rd_plm_ex_guard_locks', [
      { id: 1, parent_sap_code: sample.exProduct, part_sap_code: 'PART-EX-1', guard_type: 'ex_proof_cdf', allow_substitute_with_ecr: true, status: 'locked' },
      { id: 2, parent_sap_code: sample.exProduct, part_sap_code: 'PART-EX-2', guard_type: 'ex_proof_cdf', allow_substitute_with_ecr: true, status: 'locked' },
    ]);
    db.tables.set('rd_plm_bom_substitutes', [
      { id: 1, scope: 'local_row', parent_sap_code: sample.exProduct, bom_row_id: 10, primary_sap_code: 'PART-EX-1', substitute_sap_code: 'SUB-1', approval_ecr_no: 'ECR-UNRELATED', status: 'active' },
      { id: 2, scope: 'local_row', parent_sap_code: sample.exProduct, bom_row_id: 11, primary_sap_code: 'PART-EX-2', substitute_sap_code: 'SUB-2', approval_ecr_no: 'ECR-SCOPED-OK', status: 'active' },
    ]);
    db.tables.set('rd_plm_ecrs', [
      { id: 1, ecr_no: 'ECR-UNRELATED', status: 'approved', target_materials_json: ['OTHER-PART'], affected_products_json: ['OTHER-PROD'] },
      { id: 2, ecr_no: 'ECR-SCOPED-OK', status: 'approved', target_materials_json: ['PART-EX-2'], affected_products_json: [sample.exProduct] },
    ]);

    const ctx = createActionCtx(db, { userId: 401, query: { product_sap_code: sample.exProduct } });
    await actions.bomRollupCalculate!(ctx, async () => {});
    const byCode = new Map<string, any>(ctx.body.data.heatmap_items.map((i: any) => [i.sap_code, i]));
    expect(byCode.get('PART-EX-1').is_single_source).toBe(true);
    expect(byCode.get('PART-EX-2').is_single_source).toBe(false);

    // Missing rd_plm_ecrs table -> fail-closed
    const dbNoEcr = createMockDb({ omitCollections: ['rd_plm_ecrs'] });
    await seedRoles(dbNoEcr, 401, ['plm_admin']);
    dbNoEcr.tables.set('rd_plm_parts', structuredClone(db.tables.get('rd_plm_parts')!));
    dbNoEcr.tables.set('rd_plm_bom_rows', structuredClone(db.tables.get('rd_plm_bom_rows')!));
    dbNoEcr.tables.set('rd_plm_ex_guard_locks', structuredClone(db.tables.get('rd_plm_ex_guard_locks')!));
    dbNoEcr.tables.set('rd_plm_bom_substitutes', structuredClone(db.tables.get('rd_plm_bom_substitutes')!));

    const noEcrCtx = createActionCtx(dbNoEcr, { userId: 401, query: { product_sap_code: sample.exProduct } });
    await createBomRollupActions(dbNoEcr as any).bomRollupCalculate!(noEcrCtx, async () => {});
    const noEcrByCode = new Map<string, any>(noEcrCtx.body.data.heatmap_items.map((i: any) => [i.sap_code, i]));
    expect(noEcrByCode.get('PART-EX-2').is_single_source).toBe(true);
  });

  it('[P1-3 SAP Header Selection] strictly honors explicit bom_key with 0 rows and binds child plant to selected root header', async () => {
    const db = createMockDb();
    await seedRoles(db, 402, ['plm_admin']);
    const actions = createBomRollupActions(db as any);

    db.tables.set('rd_plm_parts', [
      { sap_code: sample.plantProduct, name: '多工厂整机' },
      { sap_code: 'SUB-A', name: '子组件A' },
      { sap_code: 'PART-PLANT-1000', name: 'A厂器件' },
      { sap_code: 'PART-PLANT-2000', name: 'B厂器件' },
    ]);
    db.tables.set('rd_plm_bom_headers', [
      { bom_key: 'ROOT_A_EMPTY', material: sample.plantProduct, plant: '1000', bom_no: '02', base_qty: 1 },
      { bom_key: 'ROOT_A_ACTIVE', material: sample.plantProduct, plant: '1000', bom_no: '01', base_qty: 1 },
      { bom_key: 'SUB_1000', material: 'SUB-A', plant: '1000', bom_no: '01', base_qty: 1 },
      { bom_key: 'SUB_2000', material: 'SUB-A', plant: '2000', bom_no: '01', base_qty: 1 },
    ]);
    db.tables.set('rd_plm_bom_rows', [
      { id: 1, bom_key: 'ROOT_A_ACTIVE', parent_material: sample.plantProduct, child_material: 'SUB-A', qty: 1, unit: '套', seq: 1 },
      { id: 2, bom_key: 'SUB_1000', parent_material: 'SUB-A', child_material: 'PART-PLANT-1000', qty: 1, unit: '件', seq: 1 },
      { id: 3, bom_key: 'SUB_2000', parent_material: 'SUB-A', child_material: 'PART-PLANT-2000', qty: 1, unit: '件', seq: 1 },
    ]);

    const emptyHeaderCtx = createActionCtx(db, {
      userId: 402,
      query: { product_sap_code: sample.plantProduct, bom_key: 'ROOT_A_EMPTY' },
    });
    await actions.bomRollupCalculate!(emptyHeaderCtx, async () => {});
    expect(emptyHeaderCtx.body.data.summary.bom_status).toBe('empty_bom');
    expect(emptyHeaderCtx.body.data.heatmap_items).toHaveLength(0);

    const conflictPlantCtx = createActionCtx(db, {
      userId: 402,
      query: { product_sap_code: sample.plantProduct, bom_key: 'ROOT_A_ACTIVE', plant: '2000' },
    });
    await actions.bomRollupCalculate!(conflictPlantCtx, async () => {});
    expect(conflictPlantCtx.body.data.summary.selected_plant).toBe('1000');
    expect(conflictPlantCtx.body.data.heatmap_items.map((i: any) => i.sap_code)).toEqual([
      'PART-PLANT-1000',
    ]);
  });

  it('[P1-5 & P1-6 Snapshots, CAS & PG 40001] blocks incomplete snapshots, requires version on updates, and maps PG 40001 to HTTP 409', async () => {
    const db = createMockDb({ dialect: 'postgres' });
    await seedRoles(db, 404, ['plm_admin']);
    const actions = createBomRollupActions(db as any);

    // Self-loop only -> cycle_detected & 400 on snapshot
    db.tables.set('rd_plm_parts', [
      { sap_code: sample.cycleProduct, name: '自环整机' },
      { sap_code: sample.snapshotProduct, name: '快照整机' },
      { sap_code: 'P-1', name: '料1' },
    ]);
    db.tables.set('rd_plm_bom_rows', [
      { id: 1, parent_material: sample.cycleProduct, child_material: sample.cycleProduct, qty: 1, unit: '件', seq: 1 },
      { id: 2, parent_material: sample.snapshotProduct, child_material: 'P-1', qty: 2, unit: '件', seq: 1 },
    ]);
    db.tables.set('rd_plm_part_target_costs', [
      { id: 1, sap_code: 'P-1', target_unit_cost_cny: 50, cost_tier: 'medium', source_basis: 'engineering_estimate', basis_ref: 'EST-2026-001', effective_year: 2026, lock_version: 1, updated_by_name: 'PLM管理员' },
    ]);

    const selfSnap = createActionCtx(db, { userId: 404, body: { product_sap_code: sample.cycleProduct } });
    await actions.bomRollupSnapshotSave!(selfSnap, async () => {});
    expect(selfSnap.status).toBe(400);
    expect(selfSnap.body.code).toBe('INCOMPLETE_BOM_SNAPSHOT_FORBIDDEN');

    // Valid snapshot -> REPEATABLE READ + lock_version=1
    const firstSnap = createActionCtx(db, { userId: 404, body: { product_sap_code: sample.snapshotProduct } });
    await actions.bomRollupSnapshotSave!(firstSnap, async () => {});
    expect(firstSnap.status).toBe(200);
    expect(db.executedSql.some((s) => s.includes('REPEATABLE READ'))).toBe(true);

    // Missing expected_lock_version on update -> 409
    const missingVer = createActionCtx(db, { userId: 404, body: { product_sap_code: sample.snapshotProduct } });
    await actions.bomRollupSnapshotSave!(missingVer, async () => {});
    expect(missingVer.status).toBe(409);
    expect(missingVer.body.code).toBe('OPTIMISTIC_LOCK_VERSION_REQUIRED');

    // Concurrent race -> [200, 409]
    const raceA = createActionCtx(db, { userId: 404, body: { product_sap_code: sample.snapshotProduct, expected_lock_version: 1 } });
    const raceB = createActionCtx(db, { userId: 404, body: { product_sap_code: sample.snapshotProduct, expected_lock_version: 1 } });
    await Promise.all([
      actions.bomRollupSnapshotSave!(raceA, async () => {}),
      actions.bomRollupSnapshotSave!(raceB, async () => {}),
    ]);
    expect([raceA.status, raceB.status].sort((a, b) => a - b)).toEqual([200, 409]);

    // PostgreSQL SQLSTATE 40001 serialization conflict -> HTTP 409 (not 500!)
    const origTx = db.sequelize.transaction;
    db.sequelize.transaction = async () => {
      const err: any = new Error('could not serialize access due to concurrent update');
      err.parent = { code: '40001' };
      throw err;
    };
    const pg40001Ctx = createActionCtx(db, { userId: 404, body: { product_sap_code: sample.snapshotProduct, expected_lock_version: 2 } });
    await actions.bomRollupSnapshotSave!(pg40001Ctx, async () => {});
    expect(pg40001Ctx.status).toBe(409);
    expect(pg40001Ctx.body.code).toBe('CONCURRENT_SERIALIZATION_CONFLICT');
    db.sequelize.transaction = origTx;
  });

  it('nets signed quantities through subassemblies and refuses negative cost snapshots', async () => {
    const db = createMockDb();
    await seedRoles(db, 406, ['plm_admin']);
    const actions = createBomRollupActions(db as any);
    const root = sample.precisionProduct;
    db.tables.set('rd_plm_bom_headers', [{ bom_key: 'SIGNED', material: root, base_qty: 2 }]);
    const rows = [
      { id: 1, bom_key: 'SIGNED', parent_material: root, child_material: 'SUB', qty: 4 },
      { id: 2, parent_material: 'SUB', child_material: 'BYPRODUCT', qty: -0.75 },
      { id: 3, bom_key: 'SIGNED', parent_material: root, child_material: 'BYPRODUCT', qty: 1 },
      { id: 4, bom_key: 'SIGNED', parent_material: root, child_material: 'PART', qty: 2 },
      { id: 5, bom_key: 'SIGNED', parent_material: root, child_material: 'INVALID', qty: -Infinity },
      { id: 6, bom_key: 'SIGNED', parent_material: root, child_material: 'ZERO', qty: 0 },
    ];
    db.tables.set('rd_plm_bom_rows', rows);
    db.tables.set('rd_plm_part_target_costs', [
      { sap_code: 'BYPRODUCT', target_unit_cost_cny: 3 },
      { sap_code: 'PART', target_unit_cost_cny: 10 },
    ]);
    const context = () => createActionCtx(db, { userId: 406, query: { product_sap_code: root } });
    const calc = context();
    await actions.bomRollupCalculate!(calc, async () => {});
    expect(calc.status).toBe(200);
    expect(calc.body.data.summary).toMatchObject({ unique_leaf_parts: 2, rolled_up_target_cost_cny: 7 });
    expect(calc.body.data.heatmap_items).toContainEqual(expect.objectContaining({
      sap_code: 'BYPRODUCT', total_qty_per_unit: -1, extended_cost_cny: -3,
    }));
    expect(calc.body.data.sub_assemblies[0].rolled_up_cost_cny).toBe(-4.5);
    rows[3]!.qty = 0;
    const negative = context();
    await actions.bomRollupCalculate!(negative, async () => {});
    expect(negative.body.data.summary.rolled_up_target_cost_cny).toBe(-3);
    const save = context();
    await actions.bomRollupSnapshotSave!(save, async () => {});
    expect(save.status).toBe(400);
    expect(save.body.code).toBe('NEGATIVE_ROLLUP_COST');
    expect(db.tables.get('rd_plm_bom_cost_targets') ?? []).toHaveLength(0);
  });

  it('[P1-3 & P1-4] preserves precision on 0.000001 x 0.4 x 1,000,000 with header base_qty and treats NaN/Infinity as missing while preserving legitimate 0', async () => {
    const db = createMockDb();
    await seedRoles(db, 405, ['plm_admin']);
    const actions = createBomRollupActions(db as any);

    db.tables.set('rd_plm_parts', [
      { sap_code: sample.precisionProduct, name: '高精度整机' },
      { sap_code: 'PREC-LEAF', name: '微量原料' },
      { sap_code: 'ZERO-LEAF', name: '零元辅料' },
      { sap_code: 'NAN-LEAF', name: '异常NaN件' },
    ]);
    db.tables.set('rd_plm_bom_headers', [
      { bom_key: 'Z_1000', material: sample.precisionProduct, plant: '1000', bom_no: '01', base_qty: 1000 },
    ]);
    db.tables.set('rd_plm_bom_rows', [
      { id: 1, bom_key: 'Z_1000', parent_material: sample.precisionProduct, child_material: 'SUB-1', qty: 0.001, unit: '套', seq: 1 },
      { id: 2, bom_key: 'Z_1000', parent_material: sample.precisionProduct, child_material: 'ZERO-LEAF', qty: 1000, unit: '件', seq: 2 },
      { id: 3, bom_key: 'Z_1000', parent_material: sample.precisionProduct, child_material: 'NAN-LEAF', qty: 1000, unit: '件', seq: 3 },
      { id: 4, parent_material: 'SUB-1', child_material: 'SUB-2', qty: 0.4, unit: '组', seq: 1 },
      { id: 5, parent_material: 'SUB-2', child_material: 'PREC-LEAF', qty: 1_000_000, unit: '克', seq: 1 },
    ]);
    db.tables.set('rd_plm_part_target_costs', [
      { id: 1, sap_code: 'PREC-LEAF', target_unit_cost_cny: 100, cost_tier: 'medium', source_basis: 'engineering_estimate', basis_ref: 'EST-2026-001', effective_year: 2026, lock_version: 1, updated_by_name: 'PLM管理员' },
      { id: 2, sap_code: 'ZERO-LEAF', target_unit_cost_cny: 0, cost_tier: 'low', source_basis: 'engineering_estimate', basis_ref: 'EST-2026-002', effective_year: 2026, lock_version: 1, updated_by_name: 'PLM管理员' },
      { id: 3, sap_code: 'NAN-LEAF', target_unit_cost_cny: Number.NaN, cost_tier: 'low', source_basis: 'engineering_estimate', basis_ref: 'EST-2026-003', effective_year: 2026, lock_version: 1, updated_by_name: 'PLM管理员' },
    ]);

    const ctx = createActionCtx(db, { userId: 405, query: { product_sap_code: sample.precisionProduct } });
    await actions.bomRollupCalculate!(ctx, async () => {});
    expect(ctx.status).toBe(200);
    const s = ctx.body.data.summary;
    expect(s.rolled_up_target_cost_cny).toBe(40);
    expect(s.costed_leaf_parts).toBe(2);
    expect(s.missing_cost_count).toBe(1);
    expect(s.invalid_cost_codes).toEqual(['NAN-LEAF']);
  });
});
