import { sample } from './fixtures/engineering-sample';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  collectDraftRowAncestorCodes,
  ECN_IMPACT_COLLECTIONS,
  executeMassReplace,
  resolveVerifiedDraftParentBinding,
  runMassReplacePreview,
} from '../src/server/ecn-impact/index';
import {
  evaluateApprovedEcnOverride,
  inspectSharedBindingUpstream,
  loadBatchExContext,
} from '../src/server/ecn-impact/ex-policy';
import { applyMassReplaceToLocalSubstitutes } from '../src/server/ecn-impact/mass-replace-helpers';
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

function createMassReplaceMockDb(
  options: {
    dialect?: 'postgres' | 'sqlite';
    omitCollections?: string[];
    onDraftHeaderLock?: (header: Record<string, any>) => void;
  } = {},
) {
  const collections = new Map<string, any>();
  let tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown; where?: Record<string, any> }> = [];
  const mutationCalls: Array<{ table: string; op: 'create' | 'update' | 'destroy' }> = [];
  const omitted = new Set(options.omitCollections ?? []);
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
          if (name === 'rd_plm_draft_boms' && found && options.onDraftHeaderLock) {
            options.onDraftHeaderLock(found);
          }
        }
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        mutationCalls.push({ table: name, op: 'create' });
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
        mutationCalls.push({ table: name, op: 'update' });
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
        mutationCalls.push({ table: name, op: 'destroy' });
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
  ]) {
    collections.set(existingName, { name: existingName, model: makeModel(existingName) });
  }

  return {
    get tables() {
      return tables;
    },
    executedSql,
    lockCalls,
    mutationCalls,
    getCollection(name: string) {
      if (omitted.has(name)) return undefined;
      return collections.get(name);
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

describe('Mass Replace P0/P1 Security, Concurrency & Shared Sub-Assembly Isolation', () => {
  it('P0-1: requires single structured op=替换 item proving old->new and exact parent (no broad ECR fallback), and writes real ECR to approval_ecr_no', async () => {
    const db = createMassReplaceMockDb();
    db.seed('rd_plm_bom_rows', [
      { id: 10, parent_material: sample.exCertified, child_material: sample.oldPart, sap_code: sample.oldPart, data_source: 'sap_live' },
    ]);
    db.seed('rd_plm_parts', [
      { sap_code: sample.oldPart, name: '旧料', product_type: sample.partGroup },
      { sap_code: sample.replacement, name: '新料', product_type: sample.partGroup, lifecycle: '已发布' },
      { sap_code: sample.exCertified, name: sample.enclosure, product_type: sample.finishedGroup },
    ]);
    db.seed('rd_plm_compliance_certs', [
      { cert_no: 'CNEx25.5555X', cert_type: '防爆Ex', material: sample.exCertified, status: 'valid' },
    ]);
    db.seed('rd_plm_draft_boms', [
      { id: 301, draft_code: 'D-301', planning_model_code: sample.exCertified, product_name: '防爆整机草稿', status: 'draft', lock_version: 1 },
    ]);
    db.seed('rd_plm_draft_bom_rows', [
      { id: 401, draft_bom_id: 301, sap_code: sample.oldPart, part_name: '旧料', lock_version: 1, notes: '' },
    ]);
    db.seed('rd_plm_ecns', [
      {
        ecn_no: 'ECN-OP-REV',
        status: '已生效',
        changes_json: [{ op: '升版', old_sap_code: sample.oldPart, new_sap_code: sample.replacement }],
        impact_json: [sample.exCertified],
      },
      {
        ecn_no: 'ECN-NO-NEW-WITH-ECR',
        status: '已生效',
        source_ecr_no: 'ECR-LINKED-01',
        changes_json: [{ op: '替换', sap: sample.oldPart, desc: '缺目标新料' }],
        impact_json: [sample.exCertified],
      },
      {
        ecn_no: 'ECN-WRONG-PARENT-WITH-ECR',
        status: '已生效',
        source_ecr_no: 'ECR-LINKED-02',
        changes_json: [{ op: '替换', old_sap_code: sample.oldPart, new_sap_code: sample.replacement, parent_sap_code: sample.otherProduct }],
        impact_json: [sample.exCertified, sample.otherProduct],
      },
      {
        ecn_no: 'ECN-WRONG-NEW-WITH-ECR',
        status: '已生效',
        source_ecr_no: 'ECR-LINKED-03',
        changes_json: [{ op: '替换', old_sap_code: sample.oldPart, new_sap_code: sample.alternate }],
        impact_json: [sample.exCertified],
      },
      {
        ecn_no: 'ECN-VALID-EX',
        status: '已生效',
        source_ecr_no: 'ECR-2026-0099',
        changes_json: [{ op: '替换', old_sap_code: sample.oldPart, new_sap_code: sample.replacement }],
        impact_json: [sample.certifiedLabel],
      },
    ]);
    db.seed('rd_plm_ecrs', [
      {
        ecr_no: 'ECR-LINKED-01',
        status: 'converted',
        converted_ecn_no: 'ECN-NO-NEW-WITH-ECR',
        target_materials_json: [sample.oldPart, sample.replacement],
        affected_products_json: [{ material: sample.exCertified }],
      },
      {
        ecr_no: 'ECR-LINKED-02',
        status: 'converted',
        converted_ecn_no: 'ECN-WRONG-PARENT-WITH-ECR',
        target_materials_json: [sample.oldPart, sample.replacement],
        affected_products_json: [{ material: sample.exCertified }],
      },
      {
        ecr_no: 'ECR-LINKED-03',
        status: 'converted',
        converted_ecn_no: 'ECN-WRONG-NEW-WITH-ECR',
        target_materials_json: [sample.oldPart, sample.replacement, sample.alternate],
        affected_products_json: [{ material: sample.exCertified }],
      },
      {
        ecr_no: 'ECR-2026-0099',
        status: 'converted',
        converted_ecn_no: 'ECN-VALID-EX',
        target_materials_json: [sample.oldPart, sample.replacement],
        affected_products_json: [{ material: sample.exCertified }],
      },
    ]);

    const actor = { userId: '1', name: 'raw' };
    for (const badEcn of [
      'ECN-OP-REV',
      'ECN-NO-NEW-WITH-ECR',
      'ECN-WRONG-PARENT-WITH-ECR',
      'ECN-WRONG-NEW-WITH-ECR',
    ]) {
      const p = await runMassReplacePreview(
        db as any,
        { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, ecn_no: badEcn, target_parents: [sample.exCertified] },
        actor,
        ['plm_admin'],
      );
      expect(p.ex_blocked_parents.map((b) => b.parent_sap_code), `${badEcn} must block`).toEqual([
        sample.exCertified,
      ]);
    }

    const okExec = await executeMassReplace(
      db as any,
      { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, ecn_no: 'ECN-VALID-EX', target_parents: [sample.exCertified] },
      actor,
      ['plm_admin'],
    );
    expect(okExec.status).toBe('executed');
    expect(okExec.applied_parents[0]!.override_ecn_no).toBe('ECN-VALID-EX');
    expect(okExec.applied_parents[0]!.override_ecr_no).toBe('ECR-2026-0099');
    const subs = db.tables.get('rd_plm_bom_substitutes')!;
    expect(subs).toHaveLength(1);
    expect(subs[0]!.approval_ecr_no).toBe('ECR-2026-0099');
    expect(subs[0]!.bom_row_id).toBe(10);
    expect(db.tables.get('rd_plm_substitute_audits')!.length).toBeGreaterThanOrEqual(1);
  });

  it('P0-2 & P1-7: requires verified FERT draft binding and isolates unmapped/non-finished drafts', async () => {
    const db = createMassReplaceMockDb();
    db.seed('rd_plm_parts', [
      { sap_code: sample.oldPart, name: '旧电阻', product_type: sample.partGroup },
      { sap_code: sample.replacement, name: '新电阻', product_type: sample.partGroup },
      { sap_code: sample.standardProduct, name: sample.standardLabel, product_type: sample.finishedGroup },
      { sap_code: sample.exProduct, name: sample.exLabel, product_type: sample.finishedGroup },
      { sap_code: sample.subAssembly, name: '非整机半成品板', product_type: sample.assemblyGroup },
    ]);
    db.seed('rd_plm_compliance_certs', [
      { cert_no: 'CNEx25.3333X', cert_type: '防爆Ex', material: sample.exProduct, status: 'valid' },
    ]);
    db.seed('rd_plm_draft_boms', [
      { id: 501, draft_code: sample.standardProduct, planning_model_code: sample.exProduct, product_name: sample.upgradedLabel, status: 'draft', lock_version: 1 },
      { id: 502, draft_code: 'DRAFT-CUSTOM-01', planning_model_code: null, product_name: '未绑定草稿', status: 'draft', lock_version: 1 },
      { id: 503, draft_code: 'DRAFT-SUB-02', planning_model_code: sample.subAssembly, product_name: '半成品草稿', status: 'draft', lock_version: 1 },
    ]);
    db.seed('rd_plm_draft_bom_rows', [
      { id: 601, draft_bom_id: 501, sap_code: sample.oldPart, part_name: '旧电阻', lock_version: 1, notes: '' },
      { id: 602, draft_bom_id: 502, sap_code: sample.oldPart, part_name: '旧电阻', lock_version: 1, notes: '' },
      { id: 603, draft_bom_id: 503, sap_code: sample.oldPart, part_name: '旧电阻', lock_version: 1, notes: '' },
    ]);

    const partsMap = new Map<string, Record<string, unknown>>([
      [sample.exProduct, { sap_code: sample.exProduct, product_type: sample.finishedGroup }],
      [sample.subAssembly, { sap_code: sample.subAssembly, product_type: sample.assemblyGroup }],
    ]);
    expect(resolveVerifiedDraftParentBinding({ draft_code: 'DRAFT-CUSTOM-01', planning_model_code: null }, partsMap).verified).toBe(false);
    expect(resolveVerifiedDraftParentBinding({ draft_code: 'DRAFT-SUB-02', planning_model_code: sample.subAssembly }, partsMap).verified).toBe(false);

    const autoExec = await executeMassReplace(
      db as any,
      { old_sap_code: sample.oldPart, new_sap_code: sample.replacement },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(autoExec.status).toBe('partial_blocked');
    expect(autoExec.job.target_parents_json).toEqual([sample.exProduct]);
    expect(autoExec.total_draft_rows_updated).toBe(0);
    expect(autoExec.ex_blocked_parents.filter((b) => b.guard_source === 'unverified_draft_binding').length).toBe(2);
    for (const id of [601, 602, 603]) {
      expect(db.tables.get('rd_plm_draft_bom_rows')!.find((r) => r.id === id)!.sap_code).toBe(sample.oldPart);
    }
  });

  it('P0-3: fails closed on missing tables, uses deadlock-free SHARE lock + plain read on PG, blocks truncated paths ahead of ECN lock allow, and checks draft parent_row_id Ex intermediates', async () => {
    for (const missing of [
      'rd_plm_ex_guard_locks',
      'rd_plm_compliance_certs',
      'rd_plm_parts',
      'rd_plm_bom_rows',
    ]) {
      const brokenDb = createMassReplaceMockDb({ omitCollections: [missing] });
      await expect(
        executeMassReplace(
          brokenDb as any,
          { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, target_parents: [sample.standardProduct] },
          { userId: '1', name: 'raw' },
          ['plm_admin'],
        ),
      ).rejects.toMatchObject({ status: 503, code: 'EX_GUARD_DATA_UNAVAILABLE' });
    }

    // Deadlock-free PostgreSQL lock protocol: SHARE table lock + plain SELECT (NO FOR UPDATE on rd_plm_ex_guard_locks!)
    const db = createMassReplaceMockDb({ dialect: 'postgres' });
    db.seed('rd_plm_bom_rows', [
      { id: 1, parent_material: sample.exBoard, child_material: sample.oldPart, data_source: 'sap_live' },
      { id: 2, parent_material: sample.host, child_material: sample.exBoard, data_source: 'sap_live' },
    ]);
    db.seed('rd_plm_parts', [
      { sap_code: sample.oldPart, name: '电阻', product_type: sample.partGroup },
      { sap_code: sample.replacement, name: '新电阻', product_type: sample.partGroup },
      { sap_code: sample.exBoard, name: '本安电源板', product_type: sample.assemblyGroup },
      { sap_code: sample.host, name: '主机整机', product_type: sample.finishedGroup },
    ]);
    db.seed('rd_plm_compliance_certs', [
      { cert_no: 'CNEx25.4444X', cert_type: '防爆Ex', material: sample.exBoard, status: 'valid' },
    ]);

    const exec = await executeMassReplace(
      db as any,
      { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, target_parents: [sample.host] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(exec.status).toBe('partial_blocked');
    expect(exec.ex_blocked_parents[0]!.cert_no).toBe('CNEx25.4444X');
    expect(db.executedSql.some((s) => s.includes('LOCK TABLE "rd_plm_ex_guard_locks" IN SHARE MODE'))).toBe(true);
    // Must NOT follow SHARE lock with FOR UPDATE on rd_plm_ex_guard_locks (eliminates PG SHARE+ROW SHARE deadlock!)
    expect(db.lockCalls.filter((c) => c.table === 'rd_plm_ex_guard_locks')).toHaveLength(0);

    // Path truncation blocks even with ECN-overridable lock + valid ECN
    const dbTrunc = createMassReplaceMockDb();
    dbTrunc.seed('rd_plm_bom_rows', [
      { id: 1, parent_material: sample.depthLimit, child_material: sample.oldPart, data_source: 'sap_live' },
      { id: 2, parent_material: sample.ancestor1, child_material: sample.depthLimit, data_source: 'sap_live' },
      { id: 3, parent_material: sample.ancestor2, child_material: sample.ancestor1, data_source: 'sap_live' },
      { id: 4, parent_material: sample.ancestor3, child_material: sample.ancestor2, data_source: 'sap_live' },
      { id: 5, parent_material: sample.ancestor4, child_material: sample.ancestor3, data_source: 'sap_live' },
      { id: 6, parent_material: sample.ancestor5, child_material: sample.ancestor4, data_source: 'sap_live' },
      { id: 7, parent_material: sample.ancestor6, child_material: sample.ancestor5, data_source: 'sap_live' },
      { id: 8, parent_material: sample.ancestor7, child_material: sample.ancestor6, data_source: 'sap_live' },
      { id: 9, parent_material: sample.ancestor8, child_material: sample.ancestor7, data_source: 'sap_live' },
      { id: 10, parent_material: sample.hiddenProduct, child_material: sample.ancestor8, data_source: 'sap_live' },
    ]);
    dbTrunc.seed('rd_plm_parts', [
      { sap_code: sample.oldPart, name: '旧料', product_type: sample.partGroup },
      { sap_code: sample.replacement, name: '新料', product_type: sample.partGroup },
      { sap_code: sample.depthLimit, name: '八层整机', product_type: sample.finishedGroup },
    ]);
    dbTrunc.seed('rd_plm_ex_guard_locks', [
      { id: 77, parent_sap_code: sample.depthLimit, part_sap_code: sample.oldPart, guard_type: 'ex_proof_cdf', allow_substitute_with_ecr: true, status: 'locked' },
    ]);
    dbTrunc.seed('rd_plm_ecns', [
      { ecn_no: 'ECN-T8-OK', status: '已生效', changes_json: [{ op: '替换', old_sap_code: sample.oldPart, new_sap_code: sample.replacement }], impact_json: [sample.depthLimit] },
    ]);
    const truncExec = await executeMassReplace(
      dbTrunc as any,
      { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, ecn_no: 'ECN-T8-OK', target_parents: [sample.depthLimit] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(truncExec.status).toBe('partial_blocked');
    expect(truncExec.ex_blocked_parents[0]!.guard_source).toBe('path_truncated');

    // Draft-only parent_row_id Ex intermediate blocks 7001-STD
    const dbDraftMid = createMassReplaceMockDb();
    dbDraftMid.seed('rd_plm_parts', [
      { sap_code: sample.oldPart, name: '旧料', product_type: sample.partGroup },
      { sap_code: sample.replacement, name: '新料', product_type: sample.partGroup },
      { sap_code: sample.standardProduct, name: '标准整机', product_type: sample.finishedGroup },
      { sap_code: sample.draftEx, name: '草稿独有防爆模组', product_type: sample.assemblyGroup },
    ]);
    dbDraftMid.seed('rd_plm_compliance_certs', [
      { cert_no: 'CNEx25.9999X', cert_type: '防爆Ex', material: sample.draftEx, status: 'valid' },
    ]);
    dbDraftMid.seed('rd_plm_draft_boms', [
      { id: 901, draft_code: 'D-901', planning_model_code: sample.standardProduct, product_name: '标准整机草稿', status: 'draft', lock_version: 1 },
    ]);
    dbDraftMid.seed('rd_plm_draft_bom_rows', [
      { id: 910, draft_bom_id: 901, parent_row_id: null, sap_code: sample.draftEx, part_name: '草稿防爆模组', lock_version: 1, notes: '' },
      { id: 911, draft_bom_id: 901, parent_row_id: 910, sap_code: sample.oldPart, part_name: '旧料', lock_version: 1, notes: '' },
    ]);
    expect(collectDraftRowAncestorCodes(dbDraftMid.tables.get('rd_plm_draft_bom_rows')!, sample.oldPart)).toEqual([sample.draftEx]);
    const draftMidExec = await executeMassReplace(
      dbDraftMid as any,
      { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, target_parents: [sample.standardProduct] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(draftMidExec.status).toBe('partial_blocked');
    expect(draftMidExec.ex_blocked_parents[0]!.cert_no).toBe('CNEx25.9999X');
    expect(dbDraftMid.tables.get('rd_plm_draft_bom_rows')!.find((r) => r.id === 911)!.sap_code).toBe(sample.oldPart);
  });

  it('P0-4: acquires draft header FOR UPDATE lock before rows, bumps header lock_version CAS, and rejects concurrent freeze', async () => {
    const dbOk = createMassReplaceMockDb();
    dbOk.seed('rd_plm_parts', [
      { sap_code: sample.oldPart, name: '旧料', product_type: sample.partGroup },
      { sap_code: sample.replacement, name: '新料', product_type: sample.partGroup },
      { sap_code: sample.standardProduct, name: '标准整机', product_type: sample.finishedGroup },
    ]);
    dbOk.seed('rd_plm_draft_boms', [
      { id: 701, draft_code: 'D-701', planning_model_code: sample.standardProduct, product_name: '标准草稿', status: 'draft', lock_version: 1 },
    ]);
    dbOk.seed('rd_plm_draft_bom_rows', [
      { id: 801, draft_bom_id: 701, sap_code: sample.oldPart, part_name: '旧料', lock_version: 1, notes: '' },
    ]);

    const resOk = await executeMassReplace(
      dbOk as any,
      { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, target_parents: [sample.standardProduct] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(resOk.total_draft_rows_updated).toBe(1);
    expect(dbOk.tables.get('rd_plm_draft_boms')![0]!.lock_version).toBe(2);
    expect(dbOk.tables.get('rd_plm_draft_bom_rows')![0]!.lock_version).toBe(2);
    expect(dbOk.lockCalls.findIndex((c) => c.table === 'rd_plm_draft_bom_rows')).toBeGreaterThan(
      dbOk.lockCalls.findIndex((c) => c.table === 'rd_plm_draft_boms'),
    );

    const dbFreeze = createMassReplaceMockDb({
      onDraftHeaderLock: (header) => {
        header.status = 'frozen';
      },
    });
    dbFreeze.seed('rd_plm_parts', [
      { sap_code: sample.oldPart, name: '旧料', product_type: sample.partGroup },
      { sap_code: sample.replacement, name: '新料', product_type: sample.partGroup },
      { sap_code: sample.standardProduct, name: '标准整机', product_type: sample.finishedGroup },
    ]);
    dbFreeze.seed('rd_plm_draft_boms', [
      { id: 702, draft_code: 'D-702', planning_model_code: sample.standardProduct, product_name: '并发冻结草稿', status: 'draft', lock_version: 1 },
    ]);
    dbFreeze.seed('rd_plm_draft_bom_rows', [
      { id: 802, draft_bom_id: 702, sap_code: sample.oldPart, part_name: '旧料', lock_version: 1, notes: '' },
    ]);
    await expect(
      executeMassReplace(
        dbFreeze as any,
        { old_sap_code: sample.oldPart, new_sap_code: sample.replacement, target_parents: [sample.standardProduct] },
        { userId: '1', name: 'raw' },
        ['plm_admin'],
      ),
    ).rejects.toMatchObject({ status: 409, code: 'DRAFT_BOM_CONCURRENTLY_FROZEN' });
    expect(dbFreeze.tables.get('rd_plm_draft_bom_rows')![0]!.sap_code).toBe(sample.oldPart);
  });

  it('P1-6: verifies ALL affected Ex finished products on shared sub-assembly, separates SAP vs draft intermediates, never writes bom_row_id=NULL, and detects cycles', async () => {
    // 1) Shared sub-assembly 7006-SHARED used by TWO Ex products (7001-EX-A and 7001-EX-B):
    //    ECN + ECR approving ONLY 7001-EX-A MUST NOT write substitute on 7006-SHARED (would leak into unapproved 7001-EX-B!)
    const dbPartialShared = createMassReplaceMockDb();
    dbPartialShared.seed('rd_plm_bom_rows', [
      { id: 101, parent_material: sample.sharedAssembly, child_material: sample.partA, sap_code: sample.partA, data_source: 'sap_live' },
      { id: 102, parent_material: sample.exA, child_material: sample.sharedAssembly, sap_code: sample.sharedAssembly, data_source: 'sap_live' },
      { id: 103, parent_material: sample.exB, child_material: sample.sharedAssembly, sap_code: sample.sharedAssembly, data_source: 'sap_live' },
    ]);
    dbPartialShared.seed('rd_plm_parts', [
      { sap_code: sample.partA, name: 'A料', product_type: sample.partGroup },
      { sap_code: sample.partB, name: 'B料', product_type: sample.partGroup },
      { sap_code: sample.sharedAssembly, name: '共享防爆板卡', product_type: sample.assemblyGroup },
      { sap_code: sample.exA, name: '防爆整机 A', product_type: sample.finishedGroup },
      { sap_code: sample.exB, name: '防爆整机 B', product_type: sample.finishedGroup },
    ]);
    dbPartialShared.seed('rd_plm_compliance_certs', [
      { cert_no: 'CNEx25.A', cert_type: '防爆Ex', material: sample.exA, status: 'valid' },
      { cert_no: 'CNEx25.B', cert_type: '防爆Ex', material: sample.exB, status: 'valid' },
    ]);
    dbPartialShared.seed('rd_plm_ecns', [
      { ecn_no: 'ECN-ONLY-A', status: '已生效', source_ecr_no: 'ECR-ONLY-A', changes_json: [{ op: '替换', old_sap_code: sample.partA, new_sap_code: sample.partB }], impact_json: [sample.exA] },
      { ecn_no: 'ECN-BOTH-AB', status: '已生效', source_ecr_no: 'ECR-BOTH-AB', changes_json: [{ op: '替换', old_sap_code: sample.partA, new_sap_code: sample.partB }], impact_json: [sample.exA, sample.exB] },
    ]);
    dbPartialShared.seed('rd_plm_ecrs', [
      { ecr_no: 'ECR-ONLY-A', status: 'converted', converted_ecn_no: 'ECN-ONLY-A', target_materials_json: [sample.partA, sample.partB], affected_products_json: [{ material: sample.exA }] },
      { ecr_no: 'ECR-BOTH-AB', status: 'converted', converted_ecn_no: 'ECN-BOTH-AB', target_materials_json: [sample.partA, sample.partB], affected_products_json: [{ material: sample.exA }, { material: sample.exB }] },
    ]);

    // ECN approving ONLY 7001-EX-A -> MUST skip shared row #101 citing unapproved 7001-EX-B!
    const onlyAExec = await executeMassReplace(
      dbPartialShared as any,
      { old_sap_code: sample.partA, new_sap_code: sample.partB, ecn_no: 'ECN-ONLY-A', target_parents: [sample.exA] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(onlyAExec.applied_parents[0]!.local_substitute_action).toBe('skipped');
    expect(onlyAExec.applied_parents[0]!.local_substitute_skip_reason).toContain(sample.exB);
    expect(dbPartialShared.tables.get('rd_plm_bom_substitutes') ?? []).toHaveLength(0);

    // ECN + ECR approving BOTH 7001-EX-A AND 7001-EX-B -> allowed on row #101 with ECR-BOTH-AB!
    const bothExec = await executeMassReplace(
      dbPartialShared as any,
      { old_sap_code: sample.partA, new_sap_code: sample.partB, ecn_no: 'ECN-BOTH-AB', target_parents: [sample.exA] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(bothExec.applied_parents[0]!.local_substitute_action).toBe('created');
    expect(dbPartialShared.tables.get('rd_plm_bom_substitutes')![0]!.bom_row_id).toBe(101);
    expect(dbPartialShared.tables.get('rd_plm_bom_substitutes')![0]!.approval_ecr_no).toBe('ECR-BOTH-AB');

    // 1b) Shared component S1 -> upper intermediate SUB_EX (with Ex cert) -> unselected finished product P_UNSEL (no direct cert):
    //     Without directional ECN+ECR approval for P_UNSEL, shared row #301 MUST be skipped!
    const dbMidEx = createMassReplaceMockDb();
    dbMidEx.seed('rd_plm_bom_rows', [
      { id: 301, parent_material: sample.assemblyA, child_material: sample.partA, sap_code: sample.partA, data_source: 'sap_live' },
      { id: 302, parent_material: sample.selectedProduct, child_material: sample.assemblyA, sap_code: sample.assemblyA, data_source: 'sap_live' },
      { id: 303, parent_material: sample.exSubassembly, child_material: sample.assemblyA, sap_code: sample.assemblyA, data_source: 'sap_live' },
      { id: 304, parent_material: sample.unselectedProduct, child_material: sample.exSubassembly, sap_code: sample.exSubassembly, data_source: 'sap_live' },
    ]);
    dbMidEx.seed('rd_plm_parts', [
      { sap_code: sample.partA, name: 'A料', product_type: sample.partGroup },
      { sap_code: sample.partB, name: 'B料', product_type: sample.partGroup },
      { sap_code: sample.assemblyA, name: '共享一级组件', product_type: sample.assemblyGroup },
      { sap_code: sample.exSubassembly, name: '上层防爆中间模组', product_type: sample.assemblyGroup },
      { sap_code: sample.selectedProduct, name: '已选目标整机', product_type: sample.finishedGroup },
      { sap_code: sample.unselectedProduct, name: '未选受波及整机', product_type: sample.finishedGroup },
    ]);
    dbMidEx.seed('rd_plm_compliance_certs', [
      { cert_no: 'CNEx25.SUBEX', cert_type: '防爆Ex', material: sample.exSubassembly, status: 'valid' },
    ]);
    dbMidEx.seed('rd_plm_ecns', [
      { ecn_no: 'ECN-SEL-ONLY', status: '已生效', source_ecr_no: 'ECR-SEL-ONLY', changes_json: [{ op: '替换', old_sap_code: sample.partA, new_sap_code: sample.partB }], impact_json: [sample.selectedProduct] },
      { ecn_no: 'ECN-SEL-AND-UNSEL', status: '已生效', source_ecr_no: 'ECR-SEL-AND-UNSEL', changes_json: [{ op: '替换', old_sap_code: sample.partA, new_sap_code: sample.partB }], impact_json: [sample.selectedProduct, sample.unselectedProduct] },
    ]);
    dbMidEx.seed('rd_plm_ecrs', [
      { ecr_no: 'ECR-SEL-ONLY', status: 'converted', converted_ecn_no: 'ECN-SEL-ONLY', target_materials_json: [sample.partA, sample.partB], affected_products_json: [{ material: sample.selectedProduct }] },
      { ecr_no: 'ECR-SEL-AND-UNSEL', status: 'converted', converted_ecn_no: 'ECN-SEL-AND-UNSEL', target_materials_json: [sample.partA, sample.partB], affected_products_json: [{ material: sample.selectedProduct }, { material: sample.unselectedProduct }] },
    ]);

    const midBlockedExec = await executeMassReplace(
      dbMidEx as any,
      { old_sap_code: sample.partA, new_sap_code: sample.partB, ecn_no: 'ECN-SEL-ONLY', target_parents: [sample.selectedProduct] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(midBlockedExec.applied_parents[0]!.local_substitute_action).toBe('skipped');
    expect(midBlockedExec.applied_parents[0]!.local_substitute_skip_reason).toContain(sample.unselectedProduct);
    expect(dbMidEx.tables.get('rd_plm_bom_substitutes') ?? []).toHaveLength(0);

    const midAllowedExec = await executeMassReplace(
      dbMidEx as any,
      { old_sap_code: sample.partA, new_sap_code: sample.partB, ecn_no: 'ECN-SEL-AND-UNSEL', target_parents: [sample.selectedProduct] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(midAllowedExec.applied_parents[0]!.local_substitute_action).toBe('created');
    expect(dbMidEx.tables.get('rd_plm_bom_substitutes')![0]!.bom_row_id).toBe(301);
    expect(dbMidEx.tables.get('rd_plm_bom_substitutes')![0]!.approval_ecr_no).toBe('ECR-SEL-AND-UNSEL');

    // 2) Draft-only parent_row_id sub-assembly MUST NOT bind an unrelated formal SAP BOM row!
    const dbDraftSep = createMassReplaceMockDb();
    dbDraftSep.seed('rd_plm_bom_rows', [
      { id: 777, parent_material: sample.orphan, child_material: sample.partA, sap_code: sample.partA, data_source: 'sap_live' },
    ]);
    dbDraftSep.seed('rd_plm_parts', [
      { sap_code: sample.partA, name: 'A料', product_type: sample.partGroup },
      { sap_code: sample.partB, name: 'B料', product_type: sample.partGroup },
      { sap_code: sample.orphan, name: '草稿试配板卡', product_type: sample.assemblyGroup },
      { sap_code: sample.draftOnly, name: '纯草稿整机', product_type: sample.finishedGroup },
    ]);
    dbDraftSep.seed('rd_plm_draft_boms', [
      { id: 801, draft_code: 'D-801', planning_model_code: sample.draftOnly, product_name: '纯草稿', status: 'draft', lock_version: 1 },
    ]);
    dbDraftSep.seed('rd_plm_draft_bom_rows', [
      { id: 810, draft_bom_id: 801, parent_row_id: null, sap_code: sample.orphan, part_name: '草稿试配板卡', lock_version: 1, notes: '' },
      { id: 811, draft_bom_id: 801, parent_row_id: 810, sap_code: sample.partA, part_name: 'A料', lock_version: 1, notes: '' },
    ]);
    const draftSepExec = await executeMassReplace(
      dbDraftSep as any,
      { old_sap_code: sample.partA, new_sap_code: sample.partB, target_parents: [sample.draftOnly] },
      { userId: '1', name: 'raw' },
      ['plm_admin'],
    );
    expect(draftSepExec.total_draft_rows_updated).toBe(1);
    expect(draftSepExec.applied_parents[0]!.local_substitute_action).toBe('skipped');
    expect(dbDraftSep.tables.get('rd_plm_bom_substitutes') ?? []).toHaveLength(0);

    // 3) Cycle detection on concrete bom_row_id + zero SAP live mutation
    const dbCycle = createMassReplaceMockDb();
    dbCycle.seed('rd_plm_bom_rows', [
      { id: 91, parent_material: sample.standardProduct, child_material: sample.partA, sap_code: sample.partA, data_source: 'sap_live' },
    ]);
    dbCycle.seed('rd_plm_parts', [
      { sap_code: sample.partA, name: 'A料', product_type: sample.partGroup },
      { sap_code: sample.partB, name: 'B料', product_type: sample.partGroup },
      { sap_code: sample.standardProduct, name: '标准机', product_type: sample.finishedGroup },
    ]);
    dbCycle.seed('rd_plm_bom_substitutes', [
      { id: 1, scope: 'local_row', parent_sap_code: sample.standardProduct, bom_row_id: 999, primary_sap_code: sample.partB, substitute_sap_code: sample.partA, status: 'active', lock_version: 1 },
    ]);
    await expect(
      executeMassReplace(
        dbCycle as any,
        { old_sap_code: sample.partA, new_sap_code: sample.partB, target_parents: [sample.standardProduct] },
        { userId: '1', name: 'raw' },
        ['plm_admin'],
      ),
    ).rejects.toMatchObject({ status: 409, code: 'CIRCULAR_SUBSTITUTION_DETECTED' });
    expect(dbCycle.mutationCalls.filter((m) => m.table === 'rd_plm_bom_rows')).toHaveLength(0);
  });

  it('P0-5: fails closed on shared-row 9-level single-origin depth truncation even when multi-seed graph reports complete', async () => {
    const db9 = createMassReplaceMockDb();
    const chain = [sample.assemblyA, sample.descendant1, sample.descendant2, sample.descendant3, sample.descendant4, sample.descendant5, sample.descendant6, sample.descendant7, sample.descendant8, sample.distantEx];
    const bomRows: Array<Record<string, any>> = [
      { id: 401, parent_material: sample.assemblyA, child_material: sample.partA, sap_code: sample.partA, data_source: 'sap_live' },
      { id: 402, parent_material: sample.selectedProduct, child_material: sample.assemblyA, sap_code: sample.assemblyA, data_source: 'sap_live' },
      ...chain.slice(0, -1).map((c, i) => ({ id: 410 + i, parent_material: chain[i + 1], child_material: c, sap_code: c, data_source: 'sap_live' })),
    ];
    db9.seed('rd_plm_bom_rows', bomRows);
    db9.seed('rd_plm_parts', [
      { sap_code: sample.partA, name: 'A料', product_type: sample.partGroup },
      { sap_code: sample.partB, name: 'B料', product_type: sample.partGroup },
      { sap_code: sample.selectedProduct, name: '已选整机', product_type: sample.finishedGroup },
      ...chain.map((code) => ({ sap_code: code, name: code, product_type: code.startsWith(sample.productGroup) ? sample.productGroup : sample.assemblyGroup })),
    ]);
    db9.seed('rd_plm_compliance_certs', [{ cert_no: 'CNEx25.FAR9', cert_type: '防爆Ex', material: sample.distantEx, status: 'valid' }]);
    const exCtx = await loadBatchExContext(db9 as any, [sample.partA, sample.partB, sample.selectedProduct, sample.descendant5], { oldSapCode: sample.partA, targetParents: [sample.selectedProduct, sample.descendant5] });
    expect(exCtx.pathTruncated).toBe(false);
    expect(exCtx.ancestorsTruncatedBySap.has(sample.assemblyA)).toBe(true);
    expect(inspectSharedBindingUpstream(sample.assemblyA, exCtx).truncated).toBe(true);
    const ecnEval = await evaluateApprovedEcnOverride(db9 as any, null);
    const subRes = await applyMassReplaceToLocalSubstitutes({
      db: db9 as any, tx: undefined, parentSapCode: sample.selectedProduct, oldSapCode: sample.partA, newSapCode: sample.partB, ecnNo: null, ecnEval, exCtx,
      exTriggered: false, overrideEcrNo: null, auditTag: 't', actor: { userId: '1', name: 'raw' }, actorRoles: ['plm_admin'], safeActorName: 'PLM管理员',
    });
    expect(subRes.action).toBe('skipped');
    expect(subRes.writtenCount).toBe(0);
    expect(subRes.skipReason).toContain('截断');
    const execRes = await executeMassReplace(db9 as any, { old_sap_code: sample.partA, new_sap_code: sample.partB, target_parents: [sample.selectedProduct, sample.descendant5] }, { userId: '1', name: 'raw' }, ['plm_admin']);
    expect(execRes.ex_blocked_parents.find((p) => p.parent_sap_code === sample.selectedProduct)?.guard_source).toBe('path_truncated');
    expect(db9.tables.get('rd_plm_bom_substitutes') ?? []).toHaveLength(0);
  });
});
