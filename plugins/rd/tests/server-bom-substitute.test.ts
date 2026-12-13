import { sample } from './fixtures/engineering-sample';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  BOM_SUBSTITUTE_ACTION_NAMES,
  BOM_SUBSTITUTE_COLLECTION_NAMES,
  BOM_SUBSTITUTE_COLLECTIONS,
  BOM_SUBSTITUTE_DDL_STATEMENTS,
  createBomSubstituteActions,
  ensureBomSubstituteTables,
  hasExComplianceSignal,
  isActiveExComplianceCert,
} from '../src/server/bom-substitute/index';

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

/**
 * Stateful in-memory DB mock with genuine transaction rollback support,
 * `FOR UPDATE` lock recording, and `rolesUsers` canonical RBAC lookup.
 */
function createMockDb(options: { dialect?: 'postgres' | 'sqlite' } = {}) {
  const collections = new Map<string, any>();
  let tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  const findAllCalls: Array<{ table: string; where: Record<string, any> | undefined }> = [];
  let autoId = 1;
  let txCount = 0;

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
        if (opts.lock) lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T06:00:00.000Z');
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

  for (const col of BOM_SUBSTITUTE_COLLECTIONS) {
    const name = String((col as any).name);
    collections.set(name, { name, model: makeModel(name) });
  }
  for (const existingName of [
    'rd_plm_parts',
    'rd_plm_bom_rows',
    'rd_plm_compliance_certs',
    'rd_plm_ecrs',
    'rolesUsers',
  ]) {
    collections.set(existingName, { name: existingName, model: makeModel(existingName) });
  }

  const db = {
    get tables() {
      return tables;
    },
    executedSql,
    lockCalls,
    findAllCalls,
    get txCount() {
      return txCount;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    collection(def: any) {
      collections.set(def.name, { name: def.name, model: makeModel(def.name) });
    },
    getRepository(name: string) {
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
        return [[]];
      },
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        txCount += 1;
        const snapshot = structuredClone(tables);
        const tx = { LOCK: { UPDATE: 'UPDATE' } };
        try {
          return await fn(tx);
        } catch (err) {
          // Real transactional rollback semantics!
          tables = snapshot;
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
) {
  const ctx: any = {
    db,
    state: {
      currentUser:
        opts.userId !== undefined && opts.userId !== null
          ? {
              id: opts.userId,
              nickname: opts.nickname,
              username: opts.username,
              email: opts.email,
            }
          : undefined,
      currentRole: opts.stateCurrentRole,
    },
    headers: opts.headerRole ? { 'x-role': opts.headerRole } : {},
    request: {
      headers: opts.headerRole ? { 'x-role': opts.headerRole } : {},
      query: opts.query ?? {},
      body: opts.body ?? {},
    },
    action: {
      params: {
        ...(opts.query ?? {}),
        values: opts.body,
      },
    },
    status: 200,
    body: undefined,
    withoutDataWrapping: false,
  };
  return ctx;
}

async function seedRoles(db: any, entries: Array<{ userId: string | number; roleName: string }>) {
  const model = db.getCollection('rolesUsers').model;
  for (const e of entries) {
    await model.create(e);
  }
}

describe('BOM Substitute & Ex-Proof Guard — DDL, Collections & Pure Rules', () => {
  it('defines 3 collections with every index name strictly <= 60 bytes and idempotent PG DDL', async () => {
    expect(BOM_SUBSTITUTE_COLLECTION_NAMES).toEqual([
      'rd_plm_bom_substitutes',
      'rd_plm_ex_guard_locks',
      'rd_plm_substitute_audits',
    ]);
    expect(BOM_SUBSTITUTE_ACTION_NAMES).toEqual([
      'bomSubstitutesList',
      'bomSubstituteAdd',
      'bomSubstituteUpdate',
      'bomSubstituteRemove',
      'exGuardLocksList',
      'exGuardLockUpsert',
      'bomSubstituteAuditsList',
    ]);

    for (const col of BOM_SUBSTITUTE_COLLECTIONS) {
      for (const idx of (col as any).indexes ?? []) {
        if (idx.name) {
          expect(Buffer.byteLength(idx.name, 'utf8')).toBeLessThanOrEqual(60);
        }
      }
    }

    const indexNameMatches = BOM_SUBSTITUTE_DDL_STATEMENTS.flatMap((sql) =>
      Array.from(sql.matchAll(/INDEX IF NOT EXISTS\s+"([^"]+)"/gi), (m) => m[1]!),
    );
    expect(indexNameMatches.length).toBeGreaterThanOrEqual(8);
    for (const idxName of indexNameMatches) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }

    const pgDb = createMockDb({ dialect: 'postgres' });
    const res = await ensureBomSubstituteTables(pgDb as any);
    expect(res.executed).toBe(BOM_SUBSTITUTE_DDL_STATEMENTS.length);
    expect(pgDb.executedSql).toHaveLength(BOM_SUBSTITUTE_DDL_STATEMENTS.length);

    const sqliteDb = createMockDb({ dialect: 'sqlite' });
    const skipped = await ensureBomSubstituteTables(sqliteDb as any);
    expect(skipped.executed).toBe(0);
  });

  it('detects Ex compliance signals accurately without false positives', () => {
    expect(
      hasExComplianceSignal({ name: sample.substituteExLabel, compliance_tags_json: ['RoHS'] })
        .matched,
    ).toBe(true);
    expect(
      hasExComplianceSignal({ name: '限流电阻', compliance_tags_json: ['ATEX', 'IECEx'] }).matched,
    ).toBe(true);
    expect(
      hasExComplianceSignal({ name: '电源隔离模块', compliance_tags_json: ['Ex'] }).matched,
    ).toBe(true);
    expect(
      hasExComplianceSignal({ name: 'Flexible External Cable', compliance_tags_json: ['RoHS', 'CE'] })
        .matched,
    ).toBe(false);

    expect(isActiveExComplianceCert({ cert_type: '防爆Ex', status: 'valid' })).toBe(true);
    expect(isActiveExComplianceCert({ cert_type: '防爆Ex', status: 'expired' })).toBe(false);
    expect(isActiveExComplianceCert({ cert_type: 'CE', status: 'valid' })).toBe(false);
  });
});

describe('BOM Substitute & Ex-Proof Guard — Fail-Closed 401/RBAC Auth', () => {
  it('returns 401 UNAUTHENTICATED for anonymous calls across all 7 actions', async () => {
    const db = createMockDb();
    const actions = createBomSubstituteActions({ db: db as any });

    for (const actionName of BOM_SUBSTITUTE_ACTION_NAMES) {
      const ctx = createActionCtx(db, { userId: null });
      await actions[actionName]!(ctx, async () => {});
      expect(ctx.status, `${actionName} must reject anonymous with 401`).toBe(401);
      expect(ctx.body?.code).toBe('UNAUTHENTICATED');
    }
  });

  it('blocks member from configuring/releasing Ex locks with 403 even when spoofing X-Role: admin', async () => {
    const db = createMockDb();
    await seedRoles(db, [
      { userId: '101', roleName: 'member' },
      { userId: '102', roleName: 'rd_engineer' },
      { userId: '201', roleName: 'plm_admin' },
    ]);
    const actions = createBomSubstituteActions({ db: db as any });

    // Member attempting to spoof X-Role: admin and state.currentRole: admin
    const spoofCtx = createActionCtx(db, {
      userId: '101',
      nickname: '普通成员',
      headerRole: 'admin',
      stateCurrentRole: 'admin',
      body: {
        part_sap_code: sample.sourcePart,
        parent_sap_code: sample.certifiedProduct,
        guard_type: 'ex_proof_cdf',
        status: 'released',
      },
    });
    await actions.exGuardLockUpsert!(spoofCtx, async () => {});
    expect(spoofCtx.status).toBe(403);
    expect(spoofCtx.body?.code).toBe('FORBIDDEN');

    // rd_engineer also cannot release Ex lock (restricted to rd_builder/admin/plm_admin)
    const engCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        part_sap_code: sample.sourcePart,
        status: 'released',
      },
    });
    await actions.exGuardLockUpsert!(engCtx, async () => {});
    expect(engCtx.status).toBe(403);

    // plm_admin in DB succeeds and records audit
    const adminCtx = createActionCtx(db, {
      userId: '201',
      nickname: '安规工程师',
      body: {
        part_sap_code: sample.sourcePart,
        parent_sap_code: sample.certifiedProduct,
        guard_type: 'ex_proof_cdf',
        cert_no: 'CNEx24.1892X',
        allow_substitute_with_ecr: false,
        reason: '本安限流关键件',
        status: 'locked',
      },
    });
    await actions.exGuardLockUpsert!(adminCtx, async () => {});
    expect(adminCtx.status).toBe(201);
    expect(adminCtx.body?.data?.lock?.status).toBe('locked');
    expect(db.tables.get('rd_plm_substitute_audits')).toHaveLength(1);
    expect(db.tables.get('rd_plm_substitute_audits')![0]?.action).toBe('lock_created');
  });
});

describe('BOM Substitute & Ex-Proof Guard — Ex Interception, ECR Approval & Rollback-Safe Audit', () => {
  it('blocks Ex-locked part without ECR with 409 EX_PROOF_SUBSTITUTION_BLOCKED and persists audit outside rollback', async () => {
    const db = createMockDb();
    await seedRoles(db, [
      { userId: '201', roleName: 'plm_admin' },
      { userId: '102', roleName: 'rd_engineer' },
    ]);
    await db.getCollection('rd_plm_ex_guard_locks').model.create({
      parent_sap_code: sample.certifiedProduct,
      part_sap_code: sample.sourcePart,
      guard_type: 'ex_proof_cdf',
      cert_no: 'CNEx24.1892X',
      allow_substitute_with_ecr: false,
      reason: '本安限流电阻禁止任何替换',
      status: 'locked',
      lock_version: 1,
      created_by_name: '安规工程师',
    });
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-0099',
      title: '防爆替代特批',
      target_materials_json: [sample.sourcePart],
      affected_products_json: [sample.certifiedProduct],
      status: 'approved',
    });

    const actions = createBomSubstituteActions({ db: db as any });

    // Even with an approved ECR, allow_substitute_with_ecr === false MUST strictly block
    const blockCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.certifiedProduct,
        bom_row_id: 501,
        primary_sap_code: sample.sourcePart,
        substitute_sap_code: sample.alternatePart,
        approval_ecr_no: 'ECR-2026-0099',
      },
    });
    await actions.bomSubstituteAdd!(blockCtx, async () => {});

    expect(blockCtx.status).toBe(409);
    expect(blockCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');
    expect(db.tables.get('rd_plm_bom_substitutes') ?? []).toHaveLength(0);

    // Crucial: blocked audit MUST survive the rolled-back mutation transaction!
    const audits = db.tables.get('rd_plm_substitute_audits') ?? [];
    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('blocked_by_ex_guard');
    expect(audits[0]?.result).toBe('blocked');
    expect(audits[0]?.actor_user_id).toBe(102);
    expect(audits[0]?.primary_sap_code).toBe(sample.sourcePart);
    expect(audits[0]?.substitute_sap_code).toBe(sample.alternatePart);
  });

  it('triggers auto-fallback Ex guard from rd_plm_parts tags & rd_plm_compliance_certs, and allows with verified approved ECR', async () => {
    const db = createMockDb();
    await seedRoles(db, [{ userId: '102', roleName: 'rd_engineer' }]);

    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.certifiedProduct,
      name: sample.substituteExLabel,
      compliance_tags_json: ['Ex', 'ATEX'],
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.globalPart,
      name: '本安稳压二极管',
      compliance_tags_json: ['RoHS'],
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.localPart,
      name: '替代稳压二极管',
      compliance_tags_json: ['RoHS'],
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_compliance_certs').model.create({
      cert_no: 'IECEx-2026-011',
      cert_type: '防爆Ex',
      material: sample.globalPart,
      safety_critical: true,
      status: 'valid',
    });
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-DRAFT',
      title: '草稿未批变更',
      status: 'evaluating',
    });
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-OK',
      title: '安规评审通过特批变更',
      target_materials_json: [sample.globalPart],
      affected_products_json: [sample.certifiedProduct],
      status: 'approved',
    });

    const actions = createBomSubstituteActions({ db: db as any });

    // 1. Without ECR -> 409 blocked + audit
    const noEcrCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.certifiedProduct,
        primary_sap_code: sample.globalPart,
        substitute_sap_code: sample.localPart,
      },
    });
    await actions.bomSubstituteAdd!(noEcrCtx, async () => {});
    expect(noEcrCtx.status).toBe(409);
    expect(noEcrCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');

    // 2. With evaluating (unapproved) ECR -> still 409 blocked + audit
    const draftEcrCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.certifiedProduct,
        primary_sap_code: sample.globalPart,
        substitute_sap_code: sample.localPart,
        approval_ecr_no: 'ECR-2026-DRAFT',
      },
    });
    await actions.bomSubstituteAdd!(draftEcrCtx, async () => {});
    expect(draftEcrCtx.status).toBe(409);
    expect(draftEcrCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');

    // 3. With real approved ECR in rd_plm_ecrs -> 201 ALLOWED!
    const approvedEcrCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.certifiedProduct,
        primary_sap_code: sample.globalPart,
        substitute_sap_code: sample.localPart,
        approval_ecr_no: 'ECR-2026-OK',
        reason: '经安规复测等效特批',
      },
    });
    await actions.bomSubstituteAdd!(approvedEcrCtx, async () => {});
    expect(approvedEcrCtx.status).toBe(201);
    expect(approvedEcrCtx.body?.data?.approval_ecr_no).toBe('ECR-2026-OK');

    const audits = db.tables.get('rd_plm_substitute_audits') ?? [];
    expect(audits.filter((a) => a.result === 'blocked')).toHaveLength(2);
    expect(audits.filter((a) => a.result === 'allowed' && a.action === 'add_substitute')).toHaveLength(1);
  });
});

describe('BOM Substitute — Integrity Guards, Concurrency & Local vs Global Isolation', () => {
  it('blocks self-substitution (400), circular substitution (409), frozen/deleted parts (409), and stale lock_version (409)', async () => {
    const db = createMockDb();
    await seedRoles(db, [{ userId: '102', roleName: 'rd_engineer' }]);
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: 'PART-FROZEN-DEL',
      name: '已冻结旧电阻',
      is_marked_for_deletion: true,
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: 'PART-SAP-DEL',
      name: 'SAP 标记删除电容',
      sap_deletion_flag: true,
      lifecycle: '已停用/冻结',
    });

    const actions = createBomSubstituteActions({ db: db as any });

    // Self-substitution -> 400
    const selfCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'PART-A',
        substitute_sap_code: 'PART-A',
      },
    });
    await actions.bomSubstituteAdd!(selfCtx, async () => {});
    expect(selfCtx.status).toBe(400);
    expect(selfCtx.body?.code).toBe('SELF_SUBSTITUTION_FORBIDDEN');

    // Frozen via is_marked_for_deletion -> 409
    const frozen1Ctx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'PART-A',
        substitute_sap_code: 'PART-FROZEN-DEL',
      },
    });
    await actions.bomSubstituteAdd!(frozen1Ctx, async () => {});
    expect(frozen1Ctx.status).toBe(409);
    expect(frozen1Ctx.body?.code).toBe('SUBSTITUTE_PART_FROZEN');

    // Frozen via sap_deletion_flag -> 409
    const frozen2Ctx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'PART-A',
        substitute_sap_code: 'PART-SAP-DEL',
      },
    });
    await actions.bomSubstituteAdd!(frozen2Ctx, async () => {});
    expect(frozen2Ctx.status).toBe(409);
    expect(frozen2Ctx.body?.code).toBe('SUBSTITUTE_PART_FROZEN');

    // Create A -> B and B -> C, then attempt direct B -> A and transitive C -> A
    const abCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'PART-A',
        substitute_sap_code: 'PART-B',
      },
    });
    await actions.bomSubstituteAdd!(abCtx, async () => {});
    expect(abCtx.status).toBe(201);
    const abId = abCtx.body?.data?.id;

    // Direct reverse cycle B -> A -> 409
    const baCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'PART-B',
        substitute_sap_code: 'PART-A',
      },
    });
    await actions.bomSubstituteAdd!(baCtx, async () => {});
    expect(baCtx.status).toBe(409);
    expect(baCtx.body?.code).toBe('CIRCULAR_SUBSTITUTION_DETECTED');

    // Add B -> C, then attempt transitive cycle C -> A -> 409
    const bcCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'PART-B',
        substitute_sap_code: 'PART-C',
      },
    });
    await actions.bomSubstituteAdd!(bcCtx, async () => {});
    expect(bcCtx.status).toBe(201);

    const caCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'PART-C',
        substitute_sap_code: 'PART-A',
      },
    });
    await actions.bomSubstituteAdd!(caCtx, async () => {});
    expect(caCtx.status).toBe(409);
    expect(caCtx.body?.code).toBe('CIRCULAR_SUBSTITUTION_DETECTED');

    // CAS lock_version conflict on update -> 409
    const staleUpdateCtx = createActionCtx(db, {
      userId: '102',
      body: {
        id: abId,
        priority: 5,
        expected_lock_version: 99,
      },
    });
    await actions.bomSubstituteUpdate!(staleUpdateCtx, async () => {});
    expect(staleUpdateCtx.status).toBe(409);
    expect(staleUpdateCtx.body?.code).toBe('OPTIMISTIC_LOCK_CONFLICT');

    // Valid update increments lock_version and uses FOR UPDATE
    const okUpdateCtx = createActionCtx(db, {
      userId: '102',
      body: {
        id: abId,
        priority: 5,
        expected_lock_version: 1,
      },
    });
    await actions.bomSubstituteUpdate!(okUpdateCtx, async () => {});
    expect(okUpdateCtx.status).toBe(200);
    expect(okUpdateCtx.body?.data?.lock_version).toBe(2);
    expect(db.lockCalls.length).toBeGreaterThan(0);

    // Remove retires substitute via CAS
    const removeCtx = createActionCtx(db, {
      userId: '102',
      body: { id: abId, expected_lock_version: 2 },
    });
    await actions.bomSubstituteRemove!(removeCtx, async () => {});
    expect(removeCtx.status).toBe(200);
    expect(removeCtx.body?.data?.retired?.status).toBe('retired');
  });

  it('strictly isolates local_row substitutes between standard and Ex machines while preventing global_part leakage', async () => {
    const db = createMockDb();
    await seedRoles(db, [
      { userId: '102', roleName: 'rd_engineer' },
      { userId: '201', roleName: 'rd_builder' },
    ]);

    // BOM rows: both STD and EX models use R-100 and C-100
    const bomModel = db.getCollection('rd_plm_bom_rows').model;
    await bomModel.create({
      product_id: sample.standardProduct,
      parent_material: sample.standardProduct,
      child_material: 'R-100',
      sap_code: 'R-100',
    });
    await bomModel.create({
      product_id: sample.standardProduct,
      parent_material: sample.standardProduct,
      child_material: 'C-100',
      sap_code: 'C-100',
    });
    await bomModel.create({
      product_id: sample.exProduct,
      parent_material: sample.exProduct,
      child_material: 'R-100',
      sap_code: 'R-100',
    });

    const actions = createBomSubstituteActions({ db: db as any });

    // Lock R-100 specifically on 7001-EX
    const lockCtx = createActionCtx(db, {
      userId: '201',
      nickname: '安规工程师',
      body: {
        parent_sap_code: sample.exProduct,
        part_sap_code: 'R-100',
        guard_type: 'ex_proof_cdf',
        cert_no: sample.certificate,
        allow_substitute_with_ecr: false,
        status: 'locked',
      },
    });
    await actions.exGuardLockUpsert!(lockCtx, async () => {});
    expect(lockCtx.status).toBe(201);

    // 1. Local row substitute on standard model 7001-STD is ALLOWED
    const stdLocalCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'R-100',
        substitute_sap_code: 'R-200',
      },
    });
    await actions.bomSubstituteAdd!(stdLocalCtx, async () => {});
    expect(stdLocalCtx.status).toBe(201);

    // 2. Global substitute for non-Ex capacitor C-100 -> C-200 is ALLOWED
    const globalCapCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'global_part',
        primary_sap_code: 'C-100',
        substitute_sap_code: 'C-200',
      },
    });
    await actions.bomSubstituteAdd!(globalCapCtx, async () => {});
    expect(globalCapCtx.status).toBe(201);

    // 3. Global substitute for R-100 -> R-200 MUST be blocked because R-100 is Ex-locked on 7001-EX!
    const globalResCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'global_part',
        primary_sap_code: 'R-100',
        substitute_sap_code: 'R-200',
      },
    });
    await actions.bomSubstituteAdd!(globalResCtx, async () => {});
    expect(globalResCtx.status).toBe(409);
    expect(globalResCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');

    // 4. Querying 7001-STD returns its local R-100 substitute + applicable global C-100 substitute
    const stdListCtx = createActionCtx(db, {
      userId: '102',
      query: { parent_sap_code: sample.standardProduct },
    });
    await actions.bomSubstitutesList!(stdListCtx, async () => {});
    expect(stdListCtx.status).toBe(200);
    expect(stdListCtx.body?.data?.local_items).toHaveLength(1);
    expect(stdListCtx.body?.data?.global_items).toHaveLength(1);
    const stdR100 = stdListCtx.body?.data?.row_summaries.find(
      (s: any) => s.primary_sap_code === 'R-100',
    );
    const stdC100 = stdListCtx.body?.data?.row_summaries.find(
      (s: any) => s.primary_sap_code === 'C-100',
    );
    expect(stdR100?.badge_mode).toBe('local_only');
    expect(stdC100?.badge_mode).toBe('global_only');

    // 5. Querying 7001-EX returns ZERO local substitutes from 7001-STD and marks R-100 as ex_locked
    const exListCtx = createActionCtx(db, {
      userId: '102',
      query: { parent_sap_code: sample.exProduct },
    });
    await actions.bomSubstitutesList!(exListCtx, async () => {});
    expect(exListCtx.status).toBe(200);
    expect(exListCtx.body?.data?.local_items).toHaveLength(0);
    expect(exListCtx.body?.data?.global_items).toHaveLength(0);
    const exR100 = exListCtx.body?.data?.row_summaries.find(
      (s: any) => s.primary_sap_code === 'R-100',
    );
    expect(exR100?.ex_guard_locked).toBe(true);
    expect(exR100?.badge_mode).toBe('ex_locked');
  });
});

describe('PR #50 Independent Review Adversarial Regressions (P0-1..3 & P1-1..3)', () => {
  it('[P0-1] penetrates multi-level SAP BOM ancestors (7001-EX -> 7006-PCBA -> 7004-RES, cycle-safe) for both global_part and local_row', async () => {
    const db = createMockDb();
    await seedRoles(db, [{ userId: '102', roleName: 'rd_engineer' }]);

    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.certifiedProduct,
      name: sample.substituteExLabel,
      compliance_tags_json: ['Ex', 'ATEX'],
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.parentBoard,
      name: '主控板 PCBA 组件',
      compliance_tags_json: ['RoHS'],
      lifecycle: '已发布',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.sourcePart,
      name: '贴片限流电阻 0603',
      compliance_tags_json: ['RoHS'],
      lifecycle: '已发布',
    });

    // Multi-level single-layer SAP BOM rows + synthetic cycle edge to prove cycle-safety
    const bomModel = db.getCollection('rd_plm_bom_rows').model;
    await bomModel.create({
      product_id: sample.certifiedProduct,
      parent_material: sample.certifiedProduct,
      child_material: sample.parentBoard,
      sap_code: sample.parentBoard,
      data_source: 'sap_live',
    });
    await bomModel.create({
      product_id: sample.parentBoard,
      parent_material: sample.parentBoard,
      child_material: sample.sourcePart,
      sap_code: sample.sourcePart,
      data_source: 'sap_live',
    });
    // Cyclic BOM edge between subassemblies must not loop infinitely
    await bomModel.create({
      product_id: sample.parentBoard,
      parent_material: sample.parentBoard,
      child_material: sample.childBoard,
      sap_code: sample.childBoard,
      data_source: 'sap_live',
    });
    await bomModel.create({
      product_id: sample.childBoard,
      parent_material: sample.childBoard,
      child_material: sample.parentBoard,
      sap_code: sample.parentBoard,
      data_source: 'sap_live',
    });

    const actions = createBomSubstituteActions({ db: db as any });

    // 1. global_part on 2-hop leaf resistor under Ex product -> 409 blocked + audit
    const globalCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'global_part',
        primary_sap_code: sample.sourcePart,
        substitute_sap_code: sample.alternatePart,
      },
    });
    await actions.bomSubstituteAdd!(globalCtx, async () => {});
    expect(globalCtx.status).toBe(409);
    expect(globalCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');

    // 2. local_row on intermediate PCBA 7006001335 without ECR -> 409 blocked via ancestor 7001002758-EX
    const pcbaAutoCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.parentBoard,
        primary_sap_code: sample.sourcePart,
        substitute_sap_code: sample.alternatePart,
      },
    });
    await actions.bomSubstituteAdd!(pcbaAutoCtx, async () => {});
    expect(pcbaAutoCtx.status).toBe(409);
    expect(pcbaAutoCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');

    // 3. Explicit absolute lock on top-level (7001002758-EX, 7004008936) blocks PCBA local_row EVEN WITH approved ECR!
    await db.getCollection('rd_plm_ex_guard_locks').model.create({
      parent_sap_code: sample.certifiedProduct,
      part_sap_code: sample.sourcePart,
      guard_type: 'ex_proof_cdf',
      cert_no: 'CNEx24.8801X',
      allow_substitute_with_ecr: false,
      reason: '整机防爆 CDF 绝对禁替',
      status: 'locked',
      lock_version: 1,
      created_by_name: '安规工程师',
    });
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-PCBA',
      title: 'PCBA 替代',
      target_materials_json: [sample.sourcePart],
      affected_products_json: [sample.certifiedProduct],
      status: 'approved',
    });

    const pcbaLockCtx = createActionCtx(db, {
      userId: '102',
      nickname: '硬件工程师',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.parentBoard,
        primary_sap_code: sample.sourcePart,
        substitute_sap_code: sample.alternatePart,
        approval_ecr_no: 'ECR-2026-PCBA',
      },
    });
    await actions.bomSubstituteAdd!(pcbaLockCtx, async () => {});
    expect(pcbaLockCtx.status).toBe(409);
    expect(pcbaLockCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');

    const blockedAudits = (db.tables.get('rd_plm_substitute_audits') ?? []).filter(
      (a) => a.action === 'blocked_by_ex_guard' && a.result === 'blocked',
    );
    expect(blockedAudits).toHaveLength(3);
  });

  it('[P0-2] isolates pre-existing global_part substitutes from Ex-locked models and prevents 0-BOM-row full-library leakage', async () => {
    const db = createMockDb();
    await seedRoles(db, [
      { userId: '102', roleName: 'rd_engineer' },
      { userId: '201', roleName: 'plm_admin' },
    ]);

    const actions = createBomSubstituteActions({ db: db as any });

    // 1. Pre-existing global substitute C-100 -> C-200 created when only standard models used C-100
    const addGlobalCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'global_part',
        primary_sap_code: 'C-100',
        substitute_sap_code: 'C-200',
      },
    });
    await actions.bomSubstituteAdd!(addGlobalCtx, async () => {});
    expect(addGlobalCtx.status).toBe(201);

    // 2. Later, Ex model 7001-EX uses C-100 and gets an explicit Ex lock (and/or Ex tag)
    await db.getCollection('rd_plm_bom_rows').model.create({
      product_id: sample.exProduct,
      parent_material: sample.exProduct,
      child_material: 'C-100',
      sap_code: 'C-100',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.exProduct,
      name: '防爆手持成像仪',
      compliance_tags_json: ['Ex'],
    });
    await db.getCollection('rd_plm_ex_guard_locks').model.create({
      parent_sap_code: sample.exProduct,
      part_sap_code: 'C-100',
      guard_type: 'ex_proof_cdf',
      allow_substitute_with_ecr: false,
      status: 'locked',
      lock_version: 1,
      created_by_name: '安规工程师',
    });

    // Querying 7001-EX MUST NOT expose C-100 -> C-200 in global_items or items!
    const exListCtx = createActionCtx(db, {
      userId: '102',
      query: { parent_sap_code: sample.exProduct },
    });
    await actions.bomSubstitutesList!(exListCtx, async () => {});
    expect(exListCtx.status).toBe(200);
    expect(exListCtx.body?.data?.parent_ex_protected).toBe(true);
    expect(exListCtx.body?.data?.global_items).toHaveLength(0);
    expect(exListCtx.body?.data?.items).toHaveLength(0);
    expect(exListCtx.body?.data?.isolated_global_count).toBe(1);
    const exC100Summary = exListCtx.body?.data?.row_summaries.find(
      (s: any) => s.primary_sap_code === 'C-100',
    );
    expect(exC100Summary?.ex_guard_locked).toBe(true);
    expect(exC100Summary?.global_count).toBe(0);
    expect(exC100Summary?.badge_mode).toBe('ex_locked');

    // 3. NPI Ex model with 0 BOM rows MUST NOT leak the entire global substitute library!
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.pilotEx,
      name: 'NPI 防爆新机型',
      compliance_tags_json: ['Ex'],
    });
    const npiCtx = createActionCtx(db, {
      userId: '102',
      query: { parent_sap_code: sample.pilotEx },
    });
    await actions.bomSubstitutesList!(npiCtx, async () => {});
    expect(npiCtx.status).toBe(200);
    expect(npiCtx.body?.data?.global_items).toHaveLength(0);
    expect(npiCtx.body?.data?.items).toHaveLength(0);
  });

  it('[P0-3] enforces 409 Ex block on local_row whenever parent has valid Ex cert even with safety_critical=false', async () => {
    const db = createMockDb();
    await seedRoles(db, [{ userId: '102', roleName: 'rd_engineer' }]);

    await db.getCollection('rd_plm_parts').model.create({
      sap_code: sample.pilotProduct,
      name: sample.pilotName,
      compliance_tags_json: ['CE'],
      lifecycle: '已发布',
    });
    // Default safety_critical = false on valid Ex cert!
    await db.getCollection('rd_plm_compliance_certs').model.create({
      cert_no: sample.pilotCertificate,
      cert_type: '防爆Ex',
      material: sample.pilotProduct,
      safety_critical: false,
      status: 'valid',
    });

    const actions = createBomSubstituteActions({ db: db as any });

    // UI query shows parent_ex_protected = true
    const listCtx = createActionCtx(db, {
      userId: '102',
      query: { parent_sap_code: sample.pilotProduct },
    });
    await actions.bomSubstitutesList!(listCtx, async () => {});
    expect(listCtx.body?.data?.parent_ex_protected).toBe(true);

    // Backend local_row add without ECR MUST also block with 409 (100% consistent!)
    const addCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.pilotProduct,
        primary_sap_code: sample.pilotPart,
        substitute_sap_code: sample.pilotAlternate,
      },
    });
    await actions.bomSubstituteAdd!(addCtx, async () => {});
    expect(addCtx.status).toBe(409);
    expect(addCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');
    expect(db.tables.get('rd_plm_substitute_audits')).toHaveLength(1);
    expect(db.tables.get('rd_plm_substitute_audits')![0]?.result).toBe('blocked');
  });

  it('[P1-1] avoids full-table rd_plm_bom_rows scans and eliminates N+1 part/cert queries in listBomSubstitutes', async () => {
    const db = createMockDb();
    await seedRoles(db, [{ userId: '102', roleName: 'rd_engineer' }]);

    const bomModel = db.getCollection('rd_plm_bom_rows').model;
    for (let i = 1; i <= 12; i++) {
      await bomModel.create({
        product_id: sample.stressProduct,
        parent_material: sample.stressProduct,
        child_material: `7004-P${i}`,
        sap_code: `7004-P${i}`,
      });
    }

    const actions = createBomSubstituteActions({ db: db as any });
    db.findAllCalls.length = 0;

    const listCtx = createActionCtx(db, {
      userId: '102',
      query: { parent_sap_code: sample.stressProduct },
    });
    await actions.bomSubstitutesList!(listCtx, async () => {});
    expect(listCtx.status).toBe(200);
    expect(listCtx.body?.data?.row_summaries).toHaveLength(12);

    // Must NEVER run unfiltered findAll({ where: {} }) on rd_plm_bom_rows
    const bomCalls = db.findAllCalls.filter((c) => c.table === 'rd_plm_bom_rows');
    expect(bomCalls.length).toBeGreaterThan(0);
    for (const call of bomCalls) {
      expect(Object.keys(call.where ?? {}).length, 'rd_plm_bom_rows query must be indexed').toBeGreaterThan(0);
    }

    // Batched prefetch: only 1 query to rd_plm_parts and 1 query to rd_plm_compliance_certs (NOT 12x N+1!)
    const partCalls = db.findAllCalls.filter((c) => c.table === 'rd_plm_parts');
    const certCalls = db.findAllCalls.filter((c) => c.table === 'rd_plm_compliance_certs');
    expect(partCalls.length).toBeLessThanOrEqual(1);
    expect(certCalls.length).toBeLessThanOrEqual(1);
  });

  it('[P1-2] rejects unrelated approved ECRs whose target_materials_json/affected_products_json do not cover target part or parent', async () => {
    const db = createMockDb();
    await seedRoles(db, [{ userId: '102', roleName: 'rd_engineer' }]);

    await db.getCollection('rd_plm_ex_guard_locks').model.create({
      parent_sap_code: sample.certifiedProduct,
      part_sap_code: sample.globalPart,
      guard_type: 'ex_proof_cdf',
      cert_no: 'CNEx24.7701X',
      allow_substitute_with_ecr: true,
      status: 'locked',
      lock_version: 1,
      created_by_name: '安规工程师',
    });
    // Unrelated approved ECR for a plastic sticker on another product!
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-STICKER',
      title: '普通贴纸文字变更',
      target_materials_json: ['9999-PLASTIC-LABEL'],
      affected_products_json: [sample.speaker],
      status: 'approved',
    });
    // Scoped approved ECR covering 7004007836
    await db.getCollection('rd_plm_ecrs').model.create({
      ecr_no: 'ECR-2026-ZENER',
      title: '本安齐纳管等效替代',
      target_materials_json: [sample.globalPart],
      affected_products_json: [sample.certifiedProduct],
      status: 'approved',
    });

    const actions = createBomSubstituteActions({ db: db as any });

    // Unrelated ECR -> 409 blocked + audit!
    const hijackCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.certifiedProduct,
        primary_sap_code: sample.globalPart,
        substitute_sap_code: sample.localPart,
        approval_ecr_no: 'ECR-2026-STICKER',
      },
    });
    await actions.bomSubstituteAdd!(hijackCtx, async () => {});
    expect(hijackCtx.status).toBe(409);
    expect(hijackCtx.body?.code).toBe('EX_PROOF_SUBSTITUTION_BLOCKED');

    // Scoped ECR -> 201 allowed!
    const validCtx = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.certifiedProduct,
        primary_sap_code: sample.globalPart,
        substitute_sap_code: sample.localPart,
        approval_ecr_no: 'ECR-2026-ZENER',
      },
    });
    await actions.bomSubstituteAdd!(validCtx, async () => {});
    expect(validCtx.status).toBe(201);
  });

  it('[P1-3] acquires FOR UPDATE on rd_plm_ex_guard_locks during update activation and forbids reactivating retired records', async () => {
    const db = createMockDb();
    await seedRoles(db, [{ userId: '102', roleName: 'rd_engineer' }]);
    const actions = createBomSubstituteActions({ db: db as any });

    // Create #1, suspend it, then reactivate it -> must lock rd_plm_ex_guard_locks with FOR UPDATE
    const add1 = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'R-10',
        substitute_sap_code: 'R-20',
      },
    });
    await actions.bomSubstituteAdd!(add1, async () => {});
    const id1 = add1.body?.data?.id;

    const suspend1 = createActionCtx(db, {
      userId: '102',
      body: { id: id1, status: 'suspended', expected_lock_version: 1 },
    });
    await actions.bomSubstituteUpdate!(suspend1, async () => {});
    expect(suspend1.status).toBe(200);

    db.lockCalls.length = 0;
    const reactivate1 = createActionCtx(db, {
      userId: '102',
      body: { id: id1, status: 'active', expected_lock_version: 2 },
    });
    await actions.bomSubstituteUpdate!(reactivate1, async () => {});
    expect(reactivate1.status).toBe(200);
    expect(
      db.lockCalls.some((c) => c.table === 'rd_plm_ex_guard_locks' && c.lock === 'UPDATE'),
    ).toBe(true);

    // Retire #1, create replacement #2 for same pair, then try to reactivate retired #1 -> 409 SUBSTITUTE_ALREADY_RETIRED
    const remove1 = createActionCtx(db, {
      userId: '102',
      body: { id: id1, expected_lock_version: 3 },
    });
    await actions.bomSubstituteRemove!(remove1, async () => {});
    expect(remove1.status).toBe(200);

    const add2 = createActionCtx(db, {
      userId: '102',
      body: {
        scope: 'local_row',
        parent_sap_code: sample.standardProduct,
        primary_sap_code: 'R-10',
        substitute_sap_code: 'R-20',
      },
    });
    await actions.bomSubstituteAdd!(add2, async () => {});
    expect(add2.status).toBe(201);

    const zombieCtx = createActionCtx(db, {
      userId: '102',
      body: { id: id1, status: 'active', expected_lock_version: 4 },
    });
    await actions.bomSubstituteUpdate!(zombieCtx, async () => {});
    expect(zombieCtx.status).toBe(409);
    expect(zombieCtx.body?.code).toBe('SUBSTITUTE_ALREADY_RETIRED');
  });
});
