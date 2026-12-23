import { sample } from './fixtures/engineering-sample';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import {
  MAX_BULK_ENRICH_ROWS,
  SAP_FROZEN_LIFECYCLE,
} from '../src/shared/part-master/index.js';
import {
  applyPartMasterAdditiveSchemaMigration,
  buildSapExtendedSyncPatch,
  bulkEnrichPartsFromRows,
  createPartMasterActions,
  getPartMasterEnriched,
  listPartAuditLogs,
  mapSapExtendedFields,
  mergeSapExtendedIntoExistingPart,
  PART_MASTER_ACTION_NAMES,
  PART_MASTER_ADDITIVE_MIGRATION_SQL,
  PART_MASTER_COLLECTIONS,
  PROTECTED_PLM_ENGINEERING_COLUMNS,
  RD_PLM_PARTS_ENG_EXT_FIELDS,
  RD_PLM_PARTS_EXT_FIELDS,
  RD_PLM_PARTS_SAP_EXT_FIELDS,
  registerPartMasterCollections,
  updatePartEngineeringProps,
  type PartMasterActor,
} from '../src/server/part-master/index.js';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createInMemoryPartMasterDb(initialParts: Array<Record<string, any>> = []) {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  let autoId = 1;
  let txCount = 0;

  function registerTable(name: string, seed: Array<Record<string, any>> = []) {
    tables.set(
      name,
      seed.map((row) => ({
        id: autoId++,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        ...structuredClone(row),
      })),
    );
    const getRows = () => tables.get(name)!;
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    const defFields: any[] = [];
    const colObj = {
      name,
      def: { fields: defFields },
      hasField: (fieldName: string) => defFields.some((f) => f.name === fieldName),
      setField: (fieldName: string, options: any) => {
        if (!defFields.some((f) => f.name === fieldName)) {
          defFields.push({ ...options, name: fieldName });
        }
      },
      model: {
        async findAll(options: Record<string, any> = {}) {
          let rows = getRows().filter((r) => matchesWhere(r, options.where));
          if (Array.isArray(options.order)) {
            rows = [...rows].sort((a, b) => {
              for (const [field, dir] of options.order) {
                const av = a[field] instanceof Date ? a[field].getTime() : a[field];
                const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
                const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
                if (av === bv) continue;
                return (av > bv ? 1 : -1) * mult;
              }
              return 0;
            });
          }
          return rows.map(wrap);
        },
        async findOne(options: Record<string, any> = {}) {
          const found = getRows().find((r) => matchesWhere(r, options.where));
          return found ? wrap(found) : null;
        },
        async create(values: Record<string, any>) {
          const now = new Date();
          const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
          getRows().push(row);
          return wrap(row);
        },
        async update(values: Record<string, any>, options: Record<string, any> = {}) {
          let affected = 0;
          for (const row of getRows()) {
            if (matchesWhere(row, options.where)) {
              Object.assign(row, structuredClone(values), { updatedAt: new Date() });
              affected += 1;
            }
          }
          return [affected];
        },
      },
    };
    collections.set(name, colObj);
    return colObj;
  }

  registerTable('rd_plm_parts', initialParts);
  registerTable('rd_plm_part_audit_logs', []);

  return {
    tables,
    collection(def: any) {
      return registerTable(def.name, []);
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    getTransactionCount() {
      return txCount;
    },
    sequelize: {
      getDialect: () => 'sqlite',
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        txCount += 1;
        const snapshot = structuredClone(tables);
        try {
          return await fn({});
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
          throw err;
        }
      },
    },
  } as any;
}

const RD_ENGINEER_ACTOR: PartMasterActor = {
  userId: 'uid-eng-01',
  name: '硬件工程师',
  roles: ['rd_engineer'],
};

const RD_ADMIN_ACTOR: PartMasterActor = {
  userId: 'uid-admin-01',
  name: '研发管理员',
  roles: ['rd_admin'],
};

const SAMPLE_PART_ROW = {
  sap_code: sample.sensor,
  name: sample.sensorName,
  product_type: sample.rawGroup,
  product_group: 'MIC-MEMS',
  base_unit: 'PCS',
  unit: 'PCS',
  plants_json: ['1000', '1010'],
  lifecycle: '已发布',
  sap_sync_status: '已同步',
  data_source: 'sap_live',
  product_old_id: 'OLD-MIC-01',
  material_shelf: 'A-03-12',
  custom_attr1: sample.batteryNote,
  low_level_code: '002',
  procurement_type: 'F',
  sap_deletion_flag: false,
  serial_profile: 'SN01',
  batch_managed: true,
  purchase_text: '要求 RoHS 2.0 环保包装',
  spec: '灵敏度 -26dBFS',
  eng_category: '传感器模组',
  mfr_brand: 'Knowles',
  mpn: 'SPH0645LM4H-B',
  package_spec: 'LGA-6',
  preferred_grade: '优选',
  compliance_tags_json: ['RoHS'],
  datasheet_file_id: 'FILE-DS-001',
  owner_name: '硬件工程师',
  avl_json: [{ vendor: 'Knowles', role: '主', mpn: 'SPH0645LM4H-B', status: 'approved' }],
  eng_lock_version: 1,
};

describe('Wave 2 Track A — Schema & Idempotent Postgres Migration', () => {
  it('defines 9 SAP readonly + 8 PLM engineering additive fields and rd_plm_part_audit_logs', () => {
    expect(RD_PLM_PARTS_SAP_EXT_FIELDS.map((f) => f.name)).toEqual([
      'product_old_id',
      'material_shelf',
      'custom_attr1',
      'low_level_code',
      'procurement_type',
      'sap_deletion_flag',
      'serial_profile',
      'batch_managed',
      'purchase_text',
    ]);
    expect(RD_PLM_PARTS_ENG_EXT_FIELDS.map((f) => f.name)).toEqual([
      'eng_category',
      'mfr_brand',
      'mpn',
      'package_spec',
      'preferred_grade',
      'compliance_tags_json',
      'datasheet_file_id',
      'eng_lock_version',
    ]);
    expect(RD_PLM_PARTS_EXT_FIELDS).toHaveLength(17);
    expect(PART_MASTER_COLLECTIONS.map((c: any) => c.name)).toEqual(['rd_plm_part_audit_logs']);

    // Verify single atomic ALTER TABLE IF EXISTS rd_plm_parts covers all 17 columns
    const alterTableSql = PART_MASTER_ADDITIVE_MIGRATION_SQL.find((sql) =>
      sql.includes('ALTER TABLE IF EXISTS rd_plm_parts'),
    );
    expect(alterTableSql).toBeDefined();
    for (const field of RD_PLM_PARTS_EXT_FIELDS) {
      expect(
        alterTableSql,
        `Missing idempotent ADD COLUMN IF NOT EXISTS for ${field.name}`,
      ).toContain(`ADD COLUMN IF NOT EXISTS ${field.name}`);
    }
    expect(
      PART_MASTER_ADDITIVE_MIGRATION_SQL.some((sql) =>
        sql.includes('CREATE TABLE IF NOT EXISTS rd_plm_part_audit_logs'),
      ),
    ).toBe(true);
    expect(
      PART_MASTER_ADDITIVE_MIGRATION_SQL.some((sql) =>
        sql.includes('idx_rd_plm_part_audit_actor_user_id'),
      ),
    ).toBe(true);

    // P2-3: uiSchema titles must use clean Chinese business labels without raw SAP YY1 field codes
    for (const field of RD_PLM_PARTS_EXT_FIELDS) {
      const title = String(field.uiSchema?.title ?? '');
      expect(title).not.toMatch(/YY1_/i);
    }
  });

  it('registers collections idempotently and executes Postgres DDL only on postgres dialect', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);
    registerPartMasterCollections(db);
    registerPartMasterCollections(db);
    expect(db.getCollection('rd_plm_parts').def.fields).toHaveLength(17);

    // Non-PG no-op
    expect(await applyPartMasterAdditiveSchemaMigration(db)).toBe(0);

    // PG executes all statements
    const executedSql: string[] = [];
    const pgDb = {
      sequelize: {
        getDialect: () => 'postgres',
        async query(sql: string) {
          executedSql.push(sql);
          return [[]];
        },
      },
    } as any;
    const count = await applyPartMasterAdditiveSchemaMigration(pgDb);
    expect(count).toBe(PART_MASTER_ADDITIVE_MIGRATION_SQL.length);
    expect(executedSql).toEqual([...PART_MASTER_ADDITIVE_MIGRATION_SQL]);
  });
});

describe('Wave 2 Track A — SAP Extended Pure Mapper & Zero-Overwrite Protection', () => {
  it('maps A_Product + A_ProductPlant + A_ProductPurchaseText into 5 groups of SAP extended fields', () => {
    const mapped = mapSapExtendedFields({
      product: {
        Product: sample.obsoleteProduct,
        ProductOldID: sample.oldModel,
        LowLevelCode: '000',
        IsMarkedForDeletion: false,
        YY1_ZH_MaterialShelf_PRD: 'B-12-04',
        YY1_F_attribute1_PRD: '带锂电池 / 防爆认证机型',
      },
      plants: [
        {
          Plant: '1000',
          ProcurementType: 'E',
          SerialNumberProfile: 'ZSN1',
          IsBatchManagementRequired: false,
        },
        {
          Plant: '1010',
          ProcurementType: 'F',
          IsBatchManagementRequired: 'X',
        },
      ],
      purchaseTexts: [
        { Language: 'EN', LongText: 'Industrial acoustic imager battery pack' },
        { Language: 'ZH', LongText: sample.equipmentLabel },
      ],
    });

    expect(mapped).toEqual({
      sap_code: sample.obsoleteProduct,
      product_old_id: sample.oldModel,
      material_shelf: 'B-12-04',
      custom_attr1: '带锂电池 / 防爆认证机型',
      low_level_code: '000',
      procurement_type: 'X',
      sap_deletion_flag: false,
      serial_profile: 'ZSN1',
      batch_managed: true,
      purchase_text: sample.equipmentLabel,
      deletion_alert: false,
    });
  });

  it('automatically marks lifecycle as 已停用/冻结 when sap_deletion_flag=true and NEVER overwrites R&D engineering master fields', () => {
    const mappedDeleted = mapSapExtendedFields({
      product: {
        Product: sample.sensor,
        ProductOldID: 'OLD-MIC-02',
        IsMarkedForDeletion: true,
        YY1_ZH_MaterialShelf_PRD: 'Z-99-00',
        YY1_F_attribute1_PRD: '已淘汰批次',
      },
      plants: [{ Plant: '1000', ProcurementType: 'F' }],
    });

    expect(mappedDeleted.sap_deletion_flag).toBe(true);
    expect(mappedDeleted.lifecycle_override).toBe(SAP_FROZEN_LIFECYCLE);
    expect(mappedDeleted.deletion_alert).toBe(true);

    const sapPatch = buildSapExtendedSyncPatch(mappedDeleted, '已发布');
    expect(sapPatch.lifecycle).toBe(SAP_FROZEN_LIFECYCLE);
    for (const protectedCol of PROTECTED_PLM_ENGINEERING_COLUMNS) {
      expect(protectedCol in sapPatch).toBe(false);
    }

    const merged = mergeSapExtendedIntoExistingPart(SAMPLE_PART_ROW, mappedDeleted);
    expect(merged.sap_deletion_flag).toBe(true);
    expect(merged.lifecycle).toBe(SAP_FROZEN_LIFECYCLE);
    expect(merged.material_shelf).toBe('Z-99-00');
    // Every R&D-maintained engineering field MUST remain 100% untouched
    expect(merged.spec).toBe('灵敏度 -26dBFS');
    expect(merged.eng_category).toBe('传感器模组');
    expect(merged.mfr_brand).toBe('Knowles');
    expect(merged.mpn).toBe('SPH0645LM4H-B');
    expect(merged.package_spec).toBe('LGA-6');
    expect(merged.preferred_grade).toBe('优选');
    expect(merged.avl_json).toEqual(SAMPLE_PART_ROW.avl_json);
    expect(merged.owner_name).toBe('硬件工程师');
    expect(merged.compliance_tags_json).toEqual(['RoHS']);
    expect(merged.datasheet_file_id).toBe('FILE-DS-001');
    expect(merged.eng_lock_version).toBe(1);

    // Un-deleting a previously frozen part restores lifecycle to 已发布
    const mappedRestored = mapSapExtendedFields({
      product: { Product: sample.sensor, IsMarkedForDeletion: false },
      plants: [{ Plant: '1000', ProcurementType: 'F', IsMarkedForDeletion: false }],
    });
    const restored = mergeSapExtendedIntoExistingPart(merged, mappedRestored);
    expect(restored.sap_deletion_flag).toBe(false);
    expect(restored.lifecycle).toBe('已发布');
  });
});

describe('Wave 2 Track A — Controlled Engineering Update, Guardrails, CAS 409 & Audit', () => {
  it('enforces login (401) and R&D role authorization (403)', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);

    await expect(
      updatePartEngineeringProps(
        db,
        sample.sensor,
        { expectedLockVersion: 1, mfr_brand: 'Infineon' },
        { userId: null, name: '访客', roles: ['rd_engineer'] },
      ),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });

    await expect(
      updatePartEngineeringProps(
        db,
        sample.sensor,
        { expectedLockVersion: 1, mfr_brand: 'Infineon' },
        { userId: 'uid-sales-01', name: '销售代表', roles: ['sales_viewer'] },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE', status: 403 });
  });

  it('rejects tampering with ANY SAP locked/financial field with HTTP 400', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);
    const lockedPayloads: Array<Record<string, unknown>> = [
      { expectedLockVersion: 1, sap_code: sample.newPart },
      { expectedLockVersion: 1, product_type: sample.finishedGroup },
      { expectedLockVersion: 1, base_unit: 'KG' },
      { expectedLockVersion: 1, plants_json: ['9999'] },
      { expectedLockVersion: 1, procurement_type: 'E' },
      { expectedLockVersion: 1, sap_deletion_flag: true },
      { expectedLockVersion: 1, material_shelf: 'HACK-01' },
      { expectedLockVersion: 1, lifecycle: '已停用' },
    ];

    for (const payload of lockedPayloads) {
      await expect(
        updatePartEngineeringProps(db, sample.sensor, payload, RD_ENGINEER_ACTOR),
      ).rejects.toMatchObject({ code: 'SAP_LOCKED_FIELD_FORBIDDEN', status: 400 });
    }

    // Reject unknown extra key via Zod .strict()
    await expect(
      updatePartEngineeringProps(
        db,
        sample.sensor,
        { expectedLockVersion: 1, forged_role: 'root' },
        RD_ENGINEER_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ENGINEERING_PATCH', status: 400 });

    // Reject formula injection
    await expect(
      updatePartEngineeringProps(
        db,
        sample.sensor,
        { expectedLockVersion: 1, spec: '=CMD|\' /C calc\'!A0' },
        RD_ENGINEER_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'FORMULA_INJECTION_BLOCKED', status: 400 });
  });

  it('updates whitelisted engineering fields, bumps lock version, writes audit log in same transaction, and rejects stale CAS with 409', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);

    const res = await updatePartEngineeringProps(
      db,
      sample.sensor,
      {
        expectedLockVersion: 1,
        source: 'cbb_tag',
        preferred_grade: 'CBB',
        mfr_brand: 'Infineon',
        mpn: 'IM73A135V01',
        compliance_tags_json: ['RoHS', 'REACH', 'Ex'],
        reason: sample.preferredLabel,
      },
      RD_ENGINEER_ACTOR,
      Date.parse('2026-12-10T10:00:00.000Z'),
    );

    expect(res.ok).toBe(true);
    expect(res.part.eng_lock_version).toBe(2);
    expect(res.part.preferred_grade).toBe('CBB');
    expect(res.part.mfr_brand).toBe('Infineon');
    expect(res.part.mpn).toBe('IM73A135V01');
    expect(res.part.compliance_tags_json).toEqual(['RoHS', 'REACH', 'Ex']);
    // SAP fields stay intact
    expect(res.part.procurement_type).toBe('F');
    expect(res.part.material_shelf).toBe('A-03-12');
    expect(res.changedFields.sort()).toEqual([
      'compliance_tags_json',
      'mfr_brand',
      'mpn',
      'preferred_grade',
    ]);
    expect(res.auditLog).not.toBeNull();
    expect(res.auditLog?.source).toBe('cbb_tag');
    expect(res.auditLog?.lock_version_before).toBe(1);
    expect(res.auditLog?.lock_version_after).toBe(2);
    expect(res.auditLog?.before_json).toMatchObject({
      preferred_grade: '优选',
      mfr_brand: 'Knowles',
    });
    expect(res.auditLog?.after_json).toMatchObject({
      preferred_grade: 'CBB',
      mfr_brand: 'Infineon',
    });

    // Stale expectedLockVersion = 1 must return HTTP 409 with latestPart
    await expect(
      updatePartEngineeringProps(
        db,
        sample.sensor,
        { expectedLockVersion: 1, mfr_brand: 'ST' },
        RD_ADMIN_ACTOR,
      ),
    ).rejects.toMatchObject({
      code: 'OPTIMISTIC_LOCK_CONFLICT',
      status: 409,
      details: expect.objectContaining({
        expectedLockVersion: 1,
        currentLockVersion: 2,
      }),
    });

    const auditResp = await listPartAuditLogs(db, sample.sensor);
    expect(auditResp.total).toBe(1);
    expect(auditResp.items[0]?.actor_user_id).toBe('uid-eng-01');
    expect(auditResp.items[0]?.diff_json).toHaveLength(4);
  });

  it('blocks conflicting sap_code tampering through NocoBase action adapter', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);
    const actions = createPartMasterActions(db);
    expect(Object.keys(actions).sort()).toEqual([...PART_MASTER_ACTION_NAMES].sort());

    const ctx: any = {
      db,
      headers: {},
      request: {
        method: 'POST',
        query: { sap_code: sample.sensor },
        body: { sap_code: sample.newPart, expectedLockVersion: 1, mfr_brand: 'TI' },
        headers: {},
      },
      action: { params: { sap_code: sample.sensor } },
      state: {
        currentUser: { id: 'uid-eng-01', nickname: '硬件工程师', roles: ['rd_engineer'] },
        currentRole: 'rd_engineer',
      },
      status: 200,
      body: null,
    };

    await actions.plmPartEngineeringUpdate(ctx, async () => {});
    expect(ctx.status).toBe(400);
    expect(ctx.body.code).toBe('SAP_LOCKED_FIELD_FORBIDDEN');
  });
});

describe('Wave 2 Track A — Bulk Engineering Enrichment (Dry-Run, Formula Guard, Audit)', () => {
  it('supports dryRun preview with zero DB mutations, flags SAP locked fields & formula injection, then commits with audit logs', async () => {
    const secondPart = {
      ...SAMPLE_PART_ROW,
      sap_code: sample.partCandidate,
      name: '防爆电池保护板 PCBA',
      product_type: sample.partAssemblyGroup,
      mfr_brand: null,
      mpn: null,
      preferred_grade: null,
      eng_lock_version: 1,
    };
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW, secondPart]);

    const rows = [
      {
        sap_code: sample.sensor,
        mfr_brand: 'ST',
        preferred_grade: 'CBB',
        compliance_tags_json: 'RoHS;CE;带锂电池',
      },
      {
        sap_code: sample.partCandidate,
        eng_category: 'PCBA',
        mfr_brand: 'TI',
        mpn: 'BQ40Z50-R2',
        preferred_grade: '优选',
      },
      {
        sap_code: sample.missingPart,
        mfr_brand: 'UnknownPart',
      },
      {
        sap_code: sample.sensor,
        mfr_brand: 'DupRow',
      },
      {
        sap_code: sample.pendingPart,
        product_type: sample.finishedGroup,
        mfr_brand: 'LockedTamper',
      },
      {
        sap_code: sample.releasedPart,
        spec: '=HYPERLINK("http://untrusted.example.net","click")',
      },
    ];

    // 1. Dry-run preflight
    const dryRes = await bulkEnrichPartsFromRows(
      db,
      { rows, dryRun: true, reason: 'Q4 优选料库补录' },
      RD_ENGINEER_ACTOR,
    );

    expect(dryRes.ok).toBe(true);
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.totalRows).toBe(6);
    expect(dryRes.matchedCount).toBe(2);
    expect(dryRes.updatedCount).toBe(0);
    expect(dryRes.auditedCount).toBe(0);
    expect(dryRes.notFoundCodes).toEqual([sample.missingPart]);
    expect(dryRes.errorCount).toBe(3);
    expect(dryRes.errors.map((e) => e.code)).toEqual([
      'DUPLICATE_SAP_CODE_IN_BATCH',
      'SAP_LOCKED_FIELD_FORBIDDEN',
      'FORMULA_INJECTION_BLOCKED',
    ]);

    // Verify ZERO DB writes happened during dryRun
    const untouched = await getPartMasterEnriched(db, sample.sensor);
    expect(untouched.mfr_brand).toBe('Knowles');
    expect(untouched.eng_lock_version).toBe(1);
    expect((await listPartAuditLogs(db, sample.sensor)).total).toBe(0);

    // 2. Commit
    const commitRes = await bulkEnrichPartsFromRows(
      db,
      { rows, dryRun: false, reason: 'Q4 优选料库补录' },
      RD_ENGINEER_ACTOR,
      Date.parse('2026-12-10T11:30:00.000Z'),
    );

    expect(commitRes.ok).toBe(true);
    expect(commitRes.dryRun).toBe(false);
    expect(commitRes.updatedCount).toBe(2);
    expect(commitRes.auditedCount).toBe(2);
    expect(commitRes.batchId).toMatch(/^BULK-20261210-/);

    const updated1 = await getPartMasterEnriched(db, sample.sensor);
    expect(updated1.mfr_brand).toBe('ST');
    expect(updated1.preferred_grade).toBe('CBB');
    expect(updated1.compliance_tags_json).toEqual(['RoHS', 'CE', '带锂电池']);
    expect(updated1.eng_lock_version).toBe(2);
    expect(updated1.procurement_type).toBe('F');

    const updated2 = await getPartMasterEnriched(db, sample.partCandidate);
    expect(updated2.eng_category).toBe('PCBA');
    expect(updated2.mpn).toBe('BQ40Z50-R2');
    expect(updated2.eng_lock_version).toBe(2);

    const logs1 = await listPartAuditLogs(db, sample.sensor);
    expect(logs1.total).toBe(1);
    expect(logs1.items[0]?.source).toBe('excel_import');
    expect(logs1.items[0]?.batch_id).toBe(commitRes.batchId);
  });

  it('rejects batches exceeding 1,000 rows with HTTP 400 BULK_LIMIT_EXCEEDED', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);
    const oversize = Array.from({ length: MAX_BULK_ENRICH_ROWS + 1 }, (_, i) => ({
      sap_code: `ROH${String(i).padStart(6, '0')}`,
      mfr_brand: 'TI',
    }));

    await expect(
      bulkEnrichPartsFromRows(db, { rows: oversize, dryRun: true }, RD_ENGINEER_ACTOR),
    ).rejects.toMatchObject({ code: 'BULK_LIMIT_EXCEEDED', status: 400 });
  });
});

describe('Wave 2 Track A — Security Review Adversarial Regressions (P0-1/P0-2/P1-2/P1-3/P1-4/P2-2)', () => {
  it('[P0-1] blocks space-padded formula injection, tab/CR control prefixes, and multi-tag split formulas in both single and bulk paths', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);

    // Single update: raw leading tab, CR, leading space + '=', BOM + '='
    for (const malicious of ['\tPAYLOAD', '\r=1+1', ' =HYPERLINK("http://untrusted.example.net","x")', '\uFEFF=CMD()']) {
      await expect(
        updatePartEngineeringProps(
          db,
          sample.sensor,
          { expectedLockVersion: 1, spec: malicious },
          RD_ENGINEER_ACTOR,
        ),
      ).rejects.toMatchObject({ code: 'FORMULA_INJECTION_BLOCKED', status: 400 });
    }

    // Bulk import: leading space bypass + comma/semicolon-separated compliance_tags_json bypass
    const bulkRes = await bulkEnrichPartsFromRows(
      db,
      {
        dryRun: false,
        rows: [
          {
            sap_code: sample.sensor,
            spec: ' =HYPERLINK("http://untrusted.example.net","click")',
          },
          {
            sap_code: sample.sensor,
            compliance_tags_json: 'RoHS,=CMD()',
          },
          {
            sap_code: sample.sensor,
            compliance_tags_json: 'RoHS; +1+1',
          },
        ],
      },
      RD_ENGINEER_ACTOR,
    );

    expect(bulkRes.updatedCount).toBe(0);
    expect(bulkRes.errorCount).toBe(3);
    expect(bulkRes.errors.every((e) => e.code === 'FORMULA_INJECTION_BLOCKED')).toBe(true);

    const untouched = await getPartMasterEnriched(db, sample.sensor);
    expect(untouched.spec).toBe('灵敏度 -26dBFS');
    expect(untouched.compliance_tags_json).toEqual(['RoHS']);
  });

  it('[P0-2] keeps every Part Master source file strictly under 1,000 lines', () => {
    const dirs = [
      path.resolve(__dirname, '../src/shared/part-master'),
      path.resolve(__dirname, '../src/server/part-master'),
      path.resolve(__dirname, '../src/client/part-master'),
    ];
    for (const dir of dirs) {
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
      for (const file of files) {
        const lineCount = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/).length;
        expect(lineCount, `${file} exceeds 1000-line ceiling (${lineCount}L)`).toBeLessThan(1000);
      }
    }
  });

  it('[P1-2] never writes personal email/PII into audit actor_name even when nickname/username is empty or email-like', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);
    const actions = createPartMasterActions(db);

    const ctx: any = {
      db,
      headers: {},
      request: {
        method: 'POST',
        query: { sap_code: sample.sensor },
        body: { expectedLockVersion: 1, mfr_brand: 'TI' },
        headers: {},
      },
      action: { params: { sap_code: sample.sensor } },
      state: {
        currentUser: {
          id: 'uid-42',
          nickname: '',
          username: '',
          email: 'engineer@example.com',
          roles: ['rd_engineer'],
        },
        currentRole: 'rd_engineer',
      },
      status: 200,
      body: null,
    };

    await actions.plmPartEngineeringUpdate(ctx, async () => {});
    expect(ctx.status).toBe(200);
    const auditLogs = await listPartAuditLogs(db, sample.sensor);
    expect(auditLogs.total).toBe(1);
    expect(auditLogs.items[0]?.actor_name).not.toContain('@');
    expect(auditLogs.items[0]?.actor_name).toBe('研发工程师#uid-42');
  });

  it('[P1-3] enforces strict narrow-only active roles (no member->engineer escalation or unverified currentRole fallback) and 401 on unauthenticated reads', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);
    db.collection({ name: 'rolesUsers' });
    await db.getCollection('rolesUsers').model.create({ userId: 'uid-eng-99', roleName: 'member' });
    await db.getCollection('rolesUsers').model.create({ userId: 'uid-eng-99', roleName: 'rd_engineer' });
    const actions = createPartMasterActions(db);

    // 1. Unauthenticated read actions must fail closed with 401
    for (const actionName of ['plmPartMasterDetail', 'plmPartAuditLogs'] as const) {
      const anonCtx: any = {
        db,
        headers: {},
        request: { method: 'GET', query: { sap_code: sample.sensor }, headers: {} },
        action: { params: { sap_code: sample.sensor } },
        state: {},
        status: 200,
        body: null,
      };
      await actions[actionName](anonCtx, async () => {});
      expect(anonCtx.status).toBe(401);
      expect(anonCtx.body.code).toBe('UNAUTHENTICATED');
    }

    // 2. Host session narrowed to `currentRole: 'member'` must NOT widen to DB `rd_engineer` -> 403
    const memberCtx: any = {
      db,
      headers: {},
      request: {
        method: 'POST',
        query: { sap_code: sample.sensor },
        body: { expectedLockVersion: 1, mfr_brand: 'Bosch' },
        headers: {},
      },
      action: { params: { sap_code: sample.sensor } },
      state: {
        currentUser: { id: 'uid-eng-99', nickname: '硬件工程师' },
        currentRole: 'member',
      },
      status: 200,
      body: null,
    };
    await actions.plmPartEngineeringUpdate(memberCtx, async () => {});
    expect(memberCtx.status).toBe(403);

    // 3. Missing role profile with 0 DB roles and spoofed `currentRole: 'rd_engineer'` must fail closed -> 403
    const revokedCtx: any = {
      db,
      headers: {},
      request: {
        method: 'POST',
        query: { sap_code: sample.sensor },
        body: { expectedLockVersion: 1, mfr_brand: 'Bosch' },
        headers: {},
      },
      action: { params: { sap_code: sample.sensor } },
      state: {
        currentUser: { id: 'uid-revoked-00', nickname: '已撤权用户' },
        currentRole: 'rd_engineer',
      },
      status: 200,
      body: null,
    };
    await actions.plmPartEngineeringUpdate(revokedCtx, async () => {});
    expect(revokedCtx.status).toBe(403);

    // 4. Host union-role session with middleware-verified `currentRoles: ['member', 'rd_engineer']` succeeds -> 200
    const unionCtx: any = {
      db,
      headers: { 'X-Role': '__union__' },
      request: {
        method: 'POST',
        query: { sap_code: sample.sensor },
        body: { expectedLockVersion: 1, mfr_brand: 'Bosch' },
        headers: { 'X-Role': '__union__' },
      },
      action: { params: { sap_code: sample.sensor } },
      state: {
        currentUser: {
          id: 'uid-eng-99',
          nickname: '硬件工程师',
          roles: ['member', 'rd_engineer'],
        },
        currentRole: '__union__',
        currentRoles: ['member', 'rd_engineer'],
      },
      status: 200,
      body: null,
    };
    await actions.plmPartEngineeringUpdate(unionCtx, async () => {});
    expect(unionCtx.status).toBe(200);
    expect(unionCtx.body.data.part.mfr_brand).toBe('Bosch');
  });

  it('[P1-4] locks Postgres rows in deterministic sap_code order (zero AB-BA deadlock) and preserves all previews on duplicate rowIndex', async () => {
    // 1. Duplicate rowIndex must NEVER collide or drop preview rows
    const partB = { ...SAMPLE_PART_ROW, sap_code: sample.secondSensor, name: sample.pickup };
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW, partB]);
    const dupIdxRes = await bulkEnrichPartsFromRows(
      db,
      {
        dryRun: true,
        rows: [
          { sap_code: sample.secondSensor, rowIndex: 1, mfr_brand: 'ST' },
          { sap_code: sample.sensor, rowIndex: 1, mfr_brand: 'TI' },
        ],
      },
      RD_ENGINEER_ACTOR,
    );
    expect(dupIdxRes.matchedCount).toBe(2);
    expect(dupIdxRes.previews).toHaveLength(2);
    expect(dupIdxRes.previews.map((p) => p.sap_code)).toEqual([sample.secondSensor, sample.sensor]);

    // 2. Postgres FOR UPDATE acquisition order must be strictly sorted by sap_code ascending
    const lockedOrder: string[] = [];
    const pgRows = new Map<string, Record<string, any>>([
      [sample.lowerPart, { ...SAMPLE_PART_ROW, sap_code: sample.lowerPart, eng_lock_version: 1 }],
      [sample.sensor, { ...SAMPLE_PART_ROW, sap_code: sample.sensor, eng_lock_version: 1 }],
      [sample.middlePart, { ...SAMPLE_PART_ROW, sap_code: sample.middlePart, eng_lock_version: 1 }],
    ]);
    const pgDb = {
      sequelize: {
        getDialect: () => 'postgres',
        async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
          return fn({ pgTx: true });
        },
        async query(sql: string, opts: { bind?: unknown[] } = {}) {
          if (sql.includes('ANY($1::text[])')) {
            const codes = (opts.bind?.[0] as string[]) ?? [];
            return [codes.map((c) => pgRows.get(c)).filter(Boolean)];
          }
          if (sql.includes('FOR UPDATE')) {
            const sap = String(opts.bind?.[0] ?? '');
            lockedOrder.push(sap);
            const row = pgRows.get(sap);
            return [row ? [row] : []];
          }
          if (sql.includes('UPDATE rd_plm_parts')) {
            const sap = String(opts.bind?.[opts.bind.length - 2] ?? '');
            const row = pgRows.get(sap)!;
            const next = { ...row, eng_lock_version: Number(row.eng_lock_version) + 1 };
            pgRows.set(sap, next);
            return [[next]];
          }
          if (sql.includes('INSERT INTO rd_plm_part_audit_logs')) {
            return [[{ id: 1, sap_code: opts.bind?.[0], source: opts.bind?.[1], actor_name: opts.bind?.[3] }]];
          }
          return [[]];
        },
      },
    } as any;

    const commitRes = await bulkEnrichPartsFromRows(
      pgDb,
      {
        dryRun: false,
        rows: [
          { sap_code: sample.lowerPart, mfr_brand: 'TI' },
          { sap_code: sample.sensor, mfr_brand: 'ST' },
          { sap_code: sample.middlePart, mfr_brand: 'Infineon' },
        ],
      },
      RD_ENGINEER_ACTOR,
    );
    expect(commitRes.updatedCount).toBe(3);
    expect(lockedOrder).toEqual(['7049999700', sample.middlePart, '7049999899']);
  });

  it('[P2-2] blocks financial price/cost text in engineering fields while allowing technical specs', async () => {
    const db = createInMemoryPartMasterDb([SAMPLE_PART_ROW]);

    await expect(
      updatePartEngineeringProps(
        db,
        sample.sensor,
        { expectedLockVersion: 1, spec: '含税单价 ¥12.50 采购备注' },
        RD_ENGINEER_ACTOR,
      ),
    ).rejects.toMatchObject({ code: 'FINANCIAL_PRICE_FORBIDDEN', status: 422 });

    const bulkPriceRes = await bulkEnrichPartsFromRows(
      db,
      {
        dryRun: true,
        rows: [{ sap_code: sample.sensor, spec: '标准成本: 38.5' }],
      },
      RD_ENGINEER_ACTOR,
    );
    expect(bulkPriceRes.errorCount).toBe(1);
    expect(bulkPriceRes.errors[0]?.code).toBe('FINANCIAL_PRICE_FORBIDDEN');

    // Technical electrical/acoustic specs pass cleanly
    const okRes = await updatePartEngineeringProps(
      db,
      sample.sensor,
      { expectedLockVersion: 1, spec: '14.4V 6400mAh -40~85℃ ±5% 灵敏度 -26dBFS' },
      RD_ENGINEER_ACTOR,
    );
    expect(okRes.ok).toBe(true);
  });
});
