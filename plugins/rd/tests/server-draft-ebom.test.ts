import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  MAX_REFDES_TOTAL_TOKENS,
  parseAndNormalizeRefDes,
} from '../src/shared/draft-ebom/index';
import {
  assertNotSapLiveBomMutation,
  batchTagCbbMaterials,
  buildDraftEbomDdlStatements,
  createDraftBom,
  createDraftBomRow,
  createDraftEbomActions,
  deleteDraftBom,
  deleteDraftBomRow,
  DRAFT_EBOM_COLLECTION_NAMES,
  DRAFT_EBOM_COLLECTIONS,
  DraftEbomServiceError,
  ensureDraftEbomSchema,
  exportCbbPlanningCatalog,
  freezeDraftBom,
  getDraftBomDetail,
  importCsvToDraftBom,
  listDraftBoms,
  reorderDraftBomRows,
  sanitizeCsvImportCell,
  tagCbbMaterial,
  updateDraftBom,
  updateDraftBomRow,
} from '../src/server/draft-ebom/index';
import type { WorkbenchActor } from '../src/server/auth-helpers';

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

function createMockDb(options: { dialect?: 'postgres' | 'sqlite'; omitAuditCollection?: boolean } = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  const updateCalls: Array<{ table: string; where: Record<string, any> }> = [];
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
        if (opts.lock) lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T04:00:00.000Z');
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
        updateCalls.push({ table: name, where: structuredClone(opts.where ?? {}) });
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

  for (const col of DRAFT_EBOM_COLLECTIONS) {
    const name = String((col as any).name);
    if (options.omitAuditCollection && name === 'rd_plm_cbb_tag_audits') continue;
    collections.set(name, { name, model: makeModel(name) });
  }
  collections.set('rd_plm_parts', { name: 'rd_plm_parts', model: makeModel('rd_plm_parts') });
  collections.set('rd_plm_bom_rows', {
    name: 'rd_plm_bom_rows',
    model: makeModel('rd_plm_bom_rows'),
  });
  collections.set('rolesUsers', { name: 'rolesUsers', model: makeModel('rolesUsers') });

  return {
    tables,
    executedSql,
    lockCalls,
    updateCalls,
    get txCount() {
      return txCount;
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'sqlite',
      async query(sql: string) {
        executedSql.push(sql);
        return [[]];
      },
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        txCount += 1;
        return fn({ id: txCount, LOCK: { UPDATE: 'UPDATE' } });
      },
    },
    getCollection(name: string) {
      return collections.get(name) ?? null;
    },
  } as any;
}

const HW_ACTOR: WorkbenchActor = { userId: 'u-hw-01', name: '硬件工程师' };
const PDT_ACTOR: WorkbenchActor = { userId: 'u-pdt-01', name: 'PDT经理' };
const ANON_ACTOR: WorkbenchActor = { userId: null, name: '研发工程师' };

describe('Draft EBOM Collections & Idempotent DDL (P2-2 BIGINT alignment)', () => {
  it('registers expected collections and emits idempotent BIGINT DDL + rd_plm_bom_rows.ref_des', async () => {
    expect(DRAFT_EBOM_COLLECTION_NAMES).toEqual([
      'rd_plm_draft_boms',
      'rd_plm_draft_bom_rows',
      'rd_plm_cbb_tag_audits',
    ]);

    const ddl = buildDraftEbomDdlStatements();
    expect(ddl.length).toBeGreaterThanOrEqual(11);
    for (const stmt of ddl) {
      expect(stmt).toMatch(
        /^(?:CREATE TABLE IF NOT EXISTS|CREATE (?:UNIQUE )?INDEX IF NOT EXISTS|ALTER TABLE IF EXISTS .+ ADD COLUMN IF NOT EXISTS)/i,
      );
    }
    expect(ddl).toContain(
      'ALTER TABLE IF EXISTS "rd_plm_bom_rows" ADD COLUMN IF NOT EXISTS "ref_des" TEXT',
    );

    // P2-2: Verify foreign keys match BIGSERIAL width (BIGINT)
    const rowsTableDdl = ddl.find((s) => s.includes('CREATE TABLE IF NOT EXISTS "rd_plm_draft_bom_rows"'))!;
    expect(rowsTableDdl).toContain('"draft_bom_id" BIGINT NOT NULL');
    expect(rowsTableDdl).toContain('"parent_row_id" BIGINT');
    expect(rowsTableDdl).toContain('"lock_version" INTEGER NOT NULL DEFAULT 1');

    const pgDb = createMockDb({ dialect: 'postgres' });
    const res = await ensureDraftEbomSchema(pgDb);
    expect(res.executed).toBe(ddl.length);

    const sqliteDb = createMockDb({ dialect: 'sqlite' });
    expect((await ensureDraftEbomSchema(sqliteDb)).executed).toBe(0);
  });
});

describe('RefDes Parser — Linear O(N) ReDoS Immunity & OOM Token Cap (P0-3)', () => {
  it('normalizes, deduplicates, expands ranges, and detects qty mismatches', () => {
    const ok = parseAndNormalizeRefDes('r1, R2, c10 - c15, R2, C12', 8);
    expect(ok.normalized).toBe('R1,R2,C10-C15');
    expect(ok.count).toBe(8);
    expect(ok.duplicates).toEqual(['R2', 'C12']);
    expect(ok.qtyMismatch).toBe(false);
    expect(ok.truncated).toBe(false);

    const mismatch = parseAndNormalizeRefDes('R1,R2,C10-C15', 5);
    expect(mismatch.count).toBe(8);
    expect(mismatch.qtyMismatch).toBe(true);
    expect(mismatch.warning).toContain('位号数量(8)与用量(5)不一致');

    const invalid = parseAndNormalizeRefDes('C15-C10, R1', 1);
    expect(invalid.invalidTokens).toContain('C15-C10');
    expect(invalid.warning).toContain('存在无效位号');
  });

  it('runs in linear time on 30KB whitespace payload (zero ReDoS) and caps expanded tokens at 2,000 (zero OOM)', () => {
    const redosPayload = `A${' '.repeat(30_000)}B`;
    const t0 = performance.now();
    const res = parseAndNormalizeRefDes(redosPayload, 2);
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(100);
    expect(res.truncated).toBe(true);

    // 10 distinct ranges of 500 each -> would expand to 5,000 without cap; must cap at 2,000
    const prefixes = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K'];
    const bomb = prefixes.map((p) => `${p}1-${p}500`).join(',');
    const bounded = parseAndNormalizeRefDes(bomb, 5000);
    expect(bounded.count).toBe(MAX_REFDES_TOTAL_TOKENS);
    expect(bounded.expandedTokens.length).toBe(MAX_REFDES_TOTAL_TOKENS);
    expect(bounded.truncated).toBe(true);
    expect(bounded.warning).toContain(`位号展开总数超过上限(${MAX_REFDES_TOTAL_TOKENS})`);
  });
});

describe('Draft EBOM Concurrency — FOR UPDATE Locks (P0-1), Atomic CAS (P0-2), Cycle Guard & Freeze 409', () => {
  it('acquires FOR UPDATE locks and enforces atomic WHERE lock_version + status=draft CAS on headers and rows', async () => {
    const db = createMockDb();
    const bom = await createDraftBom(
      db,
      {
        productName: 'DEMO5112 测试设备样机',
        projectId: 'PRJ-5112',
        planningModelCode: 'DEMO5112',
        version: 'EVT-0.1',
      },
      HW_ACTOR,
    );

    const rootPcba = await createDraftBomRow(
      db,
      bom.id,
      {
        itemNo: '0010',
        sapCode: '7003001136',
        partName: '主控 PCBA 组件',
        qty: 1,
        unit: 'PCS',
        category: 'PCBA',
        expectedLockVersion: 1,
      },
      HW_ACTOR,
    );

    // Verify P0-1: FOR UPDATE lock acquired on header & rows
    expect(
      db.lockCalls.some((c: any) => c.table === 'rd_plm_draft_boms' && c.lock === 'UPDATE'),
    ).toBe(true);
    expect(
      db.lockCalls.some((c: any) => c.table === 'rd_plm_draft_bom_rows' && c.lock === 'UPDATE'),
    ).toBe(true);

    // Verify P0-2: Conditional CAS WHERE includes lock_version & status='draft'
    const headerUpdateWhere = db.updateCalls.find((u: any) => u.table === 'rd_plm_draft_boms')?.where;
    expect(headerUpdateWhere).toMatchObject({ id: bom.id, lock_version: 1, status: 'draft' });

    // Stale expectedLockVersion on row update rejected with 409 OPTIMISTIC_LOCK_CONFLICT
    await expect(
      updateDraftBomRow(
        db,
        bom.id,
        rootPcba.id,
        { qty: 2, expectedLockVersion: 1 },
        HW_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'OPTIMISTIC_LOCK_CONFLICT' });

    // Valid header lockVersion=2 + row lockVersion=1 succeeds and increments both
    const updatedRow = await updateDraftBomRow(
      db,
      bom.id,
      rootPcba.id,
      { qty: 2, expectedLockVersion: 2, expectedRowLockVersion: 1 },
      HW_ACTOR,
    );
    expect(updatedRow.qty).toBe(2);
    expect(updatedRow.lockVersion).toBe(2);

    // Stale row lockVersion rejected with 409
    await expect(
      updateDraftBomRow(
        db,
        bom.id,
        rootPcba.id,
        { qty: 3, expectedLockVersion: 3, expectedRowLockVersion: 1 },
        HW_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'OPTIMISTIC_LOCK_CONFLICT' });

    // Simulate concurrent lost update where DB UPDATE returns affectedCount = 0
    const origUpdate = db.getCollection('rd_plm_draft_boms').model.update;
    db.getCollection('rd_plm_draft_boms').model.update = vi.fn(async () => [0]);
    await expect(
      updateDraftBom(db, bom.id, { version: 'EVT-0.2', expectedLockVersion: 3 }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 409, code: 'OPTIMISTIC_LOCK_CONFLICT' });
    db.getCollection('rd_plm_draft_boms').model.update = origUpdate;

    // Add child + negative by-product + verify cycle protection + freeze 409 lock
    const child = await createDraftBomRow(
      db,
      bom.id,
      {
        parentRowId: rootPcba.id,
        itemNo: '0020',
        sapCode: null,
        tempPartCode: 'TMP-MIC-01',
        partName: '新选型 MEMS 传感器',
        qty: 6,
        unit: 'PCS',
        refDes: 'U1,U2,C10-C13',
        category: '器件',
      },
      HW_ACTOR,
    );
    expect(child.isNewPart).toBe(true);

    const byProduct = await createDraftBomRow(
      db,
      bom.id,
      { parentRowId: rootPcba.id, itemNo: '0030', partName: '回收铝材', qty: -0.5, unit: 'KG', category: '辅料' },
      HW_ACTOR,
    );
    expect(byProduct.qty).toBe(-0.5);

    await expect(
      updateDraftBomRow(db, bom.id, rootPcba.id, { parentRowId: child.id }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'DRAFT_BOM_CYCLE_DETECTED' });

    await expect(
      reorderDraftBomRows(
        db,
        bom.id,
        {
          items: [
            { rowId: rootPcba.id, parentRowId: byProduct.id, sortOrder: 10 },
            { rowId: byProduct.id, parentRowId: rootPcba.id, sortOrder: 20 },
          ],
        },
        HW_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'DRAFT_BOM_CYCLE_DETECTED' });

    await expect(deleteDraftBomRow(db, bom.id, rootPcba.id)).rejects.toMatchObject({
      status: 409,
      code: 'DRAFT_BOM_ROW_HAS_CHILDREN',
    });

    const detail = await getDraftBomDetail(db, bom.id);
    const frozen = await freezeDraftBom(
      db,
      bom.id,
      { note: 'EVT-0.1 评审基线冻结', expectedLockVersion: detail.bom.lockVersion },
      PDT_ACTOR,
    );
    expect(frozen.status).toBe('frozen');
    expect(frozen.frozenSnapshot?.totalRows).toBe(3);

    await expect(
      updateDraftBom(db, bom.id, { productName: '篡改名称' }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 409, code: 'DRAFT_BOM_FROZEN' });
    await expect(
      createDraftBomRow(db, bom.id, { partName: '冻结后新增', qty: 1 }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 409, code: 'DRAFT_BOM_FROZEN' });
    await expect(deleteDraftBom(db, bom.id)).rejects.toMatchObject({
      status: 409,
      code: 'DRAFT_BOM_FROZEN',
    });
  });

  it('rejects PII (phone/email/Feishu open_id) in draft BOM ownerName & notes (P2-3)', async () => {
    const db = createMockDb();
    await expect(
      createDraftBom(db, { productName: 'DEMO5108', ownerName: ('1' + '3'.repeat(10)) }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'PII_INPUT_REJECTED' });
    await expect(
      createDraftBom(db, { productName: 'DEMO5108', notes: '联系 test@example.com' }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'PII_INPUT_REJECTED' });
  });
});

describe('CSV Import Unified dryRun/apply (P1-2), Formula Sanitizer (P1-5) & SAP Red Line', () => {
  it('sanitizes leading tab/CR and multi-line formula payloads BEFORE trimming (P1-5)', () => {
    expect(sanitizeCsvImportCell('\tcalc.exe')).toEqual({
      value: "'\tcalc.exe",
      sanitized: true,
    });
    expect(sanitizeCsvImportCell('\rplain')).toEqual({
      value: "'\rplain",
      sanitized: true,
    });
    expect(sanitizeCsvImportCell('\r=1+1')).toEqual({
      value: "'\r'=1+1",
      sanitized: true,
    });
    expect(sanitizeCsvImportCell('ok\n=HYPERLINK("http://untrusted.example.org")')).toEqual({
      value: 'ok\n\'=HYPERLINK("http://untrusted.example.org")',
      sanitized: true,
    });
    expect(sanitizeCsvImportCell("=CMD|' /C calc'!A0")).toEqual({
      value: "'=CMD|' /C calc'!A0",
      sanitized: true,
    });
  });

  it('enforces identical frozen/parent/cycle checks in dryRun and apply, preserves duplicate SAP rows, and never touches sap_live', async () => {
    const db = createMockDb();
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '7003001136',
      name: '主控 PCBA 组件',
      reuse_grade: 'CBB 复用',
      data_source: 'sap_live',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '7004002136',
      name: '贴片电阻 10k',
      reuse_grade: '优选标准件',
      data_source: 'sap_live',
    });
    await db.getCollection('rd_plm_bom_rows').model.create({
      product_id: '7001000136',
      product_name: 'DEMO5104 量产整机',
      sap_code: '7003001136',
      qty: 1,
      data_source: 'sap_live',
    });
    const sapSnapshotBefore = structuredClone(db.tables.get('rd_plm_bom_rows'));

    const bom = await createDraftBom(db, { productName: 'DEMO5114 测量模组' }, HW_ACTOR);

    // P1-2: dryRun MUST reject cyclic CSV and missing parentItemNo BEFORE apply
    const cyclicCsv = [
      'Item,Parent,SAP,Name,Qty',
      '0010,0020,7003001136,主板A,1',
      '0020,0010,7004002136,电阻B,1',
    ].join('\n');
    await expect(
      importCsvToDraftBom(db, { draftBomId: bom.id, csvText: cyclicCsv, dryRun: true }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 400, code: 'DRAFT_BOM_CYCLE_DETECTED' });

    const missingParentCsv = 'Item,Parent,SAP,Name,Qty\n0010,9999,7003001136,主板A,1';
    await expect(
      importCsvToDraftBom(
        db,
        { draftBomId: bom.id, csvText: missingParentCsv, dryRun: true },
        HW_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'CSV_PARENT_ITEM_NOT_FOUND' });

    // P1-2: Cross-draft defaultParentRowId rejected with 404 in dryRun
    await expect(
      importCsvToDraftBom(
        db,
        {
          draftBomId: bom.id,
          csvText: 'Item,SAP,Name,Qty\n0010,7003001136,主板A,1',
          dryRun: true,
          defaultParentRowId: 99999,
        },
        HW_ACTOR,
      ),
    ).rejects.toMatchObject({ status: 404, code: 'PARENT_ROW_NOT_FOUND' });

    // P1-2: Two sub-rows with SAME sapCode do NOT overwrite each other
    const dupSapCsv = [
      'Item,Parent,SAP,Name,Qty,Unit,RefDes,Category,Notes',
      '0010,,7003001136,主控 PCBA 组件,1,PCS,,PCBA,"\t=1+1"',
      '0020,0010,7004002136,贴片电阻 10k,2,PCS,"R1,R2",器件,电源区',
      '0030,0010,7004002136,贴片电阻 10k,3,PCS,"R10,R11,R12",器件,信号区',
      '0040,0010,7009000134,未入SAP新器件,-0.25,KG,,辅料,副产品回料',
    ].join('\n');

    const applyRes = await importCsvToDraftBom(
      db,
      { draftBomId: bom.id, csvText: dupSapCsv, dryRun: false },
      HW_ACTOR,
    );
    expect(applyRes.applied).toBe(true);
    expect(applyRes.savedRows).toHaveLength(4);
    expect(applyRes.formulaSanitizedCount).toBe(1);
    expect(applyRes.rows[0]!.notes.startsWith("'\t=1+1")).toBe(true);

    // Re-importing with modified qty updates BOTH 0020 and 0030 independently (no row clobber)
    const dryAgain = await importCsvToDraftBom(
      db,
      { draftBomId: bom.id, csvText: dupSapCsv, dryRun: true },
      HW_ACTOR,
    );
    expect(dryAgain.unchangedCount).toBe(4);
    expect(new Set(dryAgain.rows.map((r) => r.existingRowId)).size).toBe(4);

    // Freeze BOM -> dryRun MUST also return 409 DRAFT_BOM_FROZEN (P1-2)
    await freezeDraftBom(db, bom.id, { note: '冻结校验' }, PDT_ACTOR);
    await expect(
      importCsvToDraftBom(db, { draftBomId: bom.id, csvText: dupSapCsv, dryRun: true }, HW_ACTOR),
    ).rejects.toMatchObject({ status: 409, code: 'DRAFT_BOM_FROZEN' });

    // SAP Red Line untouched
    expect(db.tables.get('rd_plm_bom_rows')).toEqual(sapSnapshotBefore);
    expect(() => assertNotSapLiveBomMutation({ data_source: 'sap_live' })).toThrow(
      DraftEbomServiceError,
    );
  });
});

describe('CBB Shelf Tagging Contract (P1-3), Fail-Closed Auth & rolesUsers Fallback (P1-4), reuseGrades (P2-1)', () => {
  it('writes canonical 优选标准件, full PlmRevisionEntry history, FOR UPDATE lock, and fails closed when audit table missing', async () => {
    const db = createMockDb();
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '7006000236',
      name: '64通道测量模组外壳',
      rev: 'B.2',
      product_type: '7006',
      product_group: 'ME-ACOUSTIC',
      reuse_grade: '专用件',
      lifecycle: '已发布',
      owner_name: '结构工程师',
      history_json: [],
      data_source: 'sap_live',
    });
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '7003000337',
      name: '通用 FPGA 采集核心板',
      rev: 'A.3',
      product_type: '7003',
      product_group: 'PCBA-CORE',
      reuse_grade: '专用件',
      lifecycle: '已发布',
      owner_name: '硬件工程师',
      history_json: [],
      data_source: 'sap_live',
    });

    // Fail-closed auth/roles
    await expect(
      tagCbbMaterial(db, { sapCode: '7006000236', reuseGrade: 'CBB 复用' }, ANON_ACTOR, ['rd_engineer']),
    ).rejects.toMatchObject({ status: 401, code: 'CBB_AUTH_REQUIRED' });
    await expect(
      tagCbbMaterial(db, { sapCode: '7006000236', reuseGrade: 'CBB 复用' }, HW_ACTOR, ['viewer']),
    ).rejects.toMatchObject({ status: 403, code: 'CBB_ROLE_FORBIDDEN' });

    // P1-3: Shorthand '优选' normalized to canonical '优选标准件'
    const tagged = await tagCbbMaterial(
      db,
      {
        sapCode: '7006000236',
        reuseGrade: '优选',
        ownerName: '结构负责人',
        cbbNote: '跨平台优选外壳',
        linkedPlatforms: ['DEMO5109'],
      },
      PDT_ACTOR,
      ['pdt_manager'],
    );
    expect(tagged.reuseGrade).toBe('优选标准件');
    expect(db.lockCalls.some((c: any) => c.table === 'rd_plm_parts' && c.lock === 'UPDATE')).toBe(
      true,
    );

    const partRow = await db
      .getCollection('rd_plm_parts')
      .model.findOne({ where: { sap_code: '7006000236' } });
    expect(partRow.reuse_grade).toBe('优选标准件');
    expect(partRow.history_json[0]).toMatchObject({
      rev: 'B.2',
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      summary: expect.stringContaining('跨平台优选外壳'),
      actor: 'PDT经理',
      action: 'cbb_reuse_tag',
    });

    // P1-3: Fail-closed when audit table is absent
    const dbNoAudit = createMockDb({ omitAuditCollection: true });
    await dbNoAudit.getCollection('rd_plm_parts').model.create({
      sap_code: '7006000236',
      name: '外壳',
      reuse_grade: '专用件',
      history_json: [],
    });
    await expect(
      tagCbbMaterial(
        dbNoAudit,
        { sapCode: '7006000236', reuseGrade: 'CBB 复用' },
        PDT_ACTOR,
        ['pdt_manager'],
      ),
    ).rejects.toMatchObject({ status: 500, code: 'AUDIT_COLLECTION_MISSING' });

    // PII rejected in CBB notes
    await expect(
      tagCbbMaterial(
        db,
        { sapCode: '7006000236', reuseGrade: 'CBB 复用', cbbNote: '飞书 ' + 'ou_' + '0'.repeat(16) },
        PDT_ACTOR,
        ['pdt_manager'],
      ),
    ).rejects.toMatchObject({ status: 400, code: 'PII_INPUT_REJECTED' });

    // Batch tagging + reuseGrades filter export
    const batch = await batchTagCbbMaterials(
      db,
      { sapCodes: ['7003000337', '7009000134'], reuseGrade: 'CBB 复用', cbbNote: '核心平台板' },
      HW_ACTOR,
      ['rd_engineer'],
    );
    expect(batch.updatedCount).toBe(1);
    expect(batch.failedCount).toBe(1);

    const onlyCbb = await exportCbbPlanningCatalog(db, { reuseGrades: ['CBB 复用'] }, PDT_ACTOR);
    expect(onlyCbb.totalCount).toBe(1);
    expect(onlyCbb.cbbs[0]!.sapCode).toBe('7003000337');
  });

  const contextFor = (db: ReturnType<typeof createMockDb>) => (
    body: Record<string, unknown> = {},
    query: Record<string, string> = {},
    user?: { id: string; nickname: string; roles?: string[] },
  ): any => ({
    action: { params: { values: body, ...query } },
    request: { body, query, headers: {} },
    headers: {},
    state: user
      ? { currentUser: user, currentRole: user.roles?.[0] }
      : {},
    status: 200,
    body: null,
    db,
  });

  it.each([
    { role: 'rd_builder', allowed: true },
    { role: 'rd_pmo', allowed: true },
    { role: 'rd_member', allowed: true },
    { role: 'rd_viewer', allowed: false },
    { role: 'doc_control', allowed: false },
    { role: 'guest', allowed: false },
    { role: null, allowed: false },
  ])('checks draft creation and CBB tagging against database role $role', async ({ role, allowed }) => {
    const db = createMockDb();
    const user = { id: 'u-draft', nickname: '测试成员', roles: role ? [role] : [] };
    if (role) await db.getCollection('rolesUsers').model.create({ userId: user.id, roleName: role });
    await db.getCollection('rd_plm_parts').model.create({ sap_code: 'TEST-1', reuse_grade: '专用件' });
    const actions = createDraftEbomActions(db);
    const makeCtx = contextFor(db);
    const create = makeCtx({ productName: '测试模组' }, {}, user);
    const tag = makeCtx({ sapCode: 'TEST-1', reuseGrade: 'CBB 复用' }, {}, user);
    await actions.draftBomsCreate(create, async () => {});
    await actions.cbbTagMaterial(tag, async () => {});
    if (allowed) {
      expect(create.status).toBe(201);
      expect(tag).toMatchObject({ status: 200, body: { data: { reuseGrade: 'CBB 复用' } } });
    } else {
      for (const ctx of [create, tag]) {
        expect(ctx).toMatchObject({ status: 403, body: { code: 'CBB_ROLE_FORBIDDEN' } });
      }
    }
    expect((await listDraftBoms(db)).total).toBe(allowed ? 1 : 0);
    expect(db.tables.get('rd_plm_parts')[0].reuse_grade).toBe(allowed ? 'CBB 复用' : '专用件');
    expect(db.tables.get('rd_plm_cbb_tag_audits') ?? []).toHaveLength(allowed ? 1 : 0);
  });

  it('enforces auth & role guards on ALL write actions + cbbExportCatalog and recovers roles from rolesUsers DB (P1-4 & P2-1)', async () => {
    const db = createMockDb();
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: '7006000690',
      name: '标准防水接头',
      reuse_grade: '专用件',
      history_json: [],
    });
    await db.getCollection('rolesUsers').model.create({
      userId: 'u-db-role',
      roleName: 'plm_engineer',
    });

    const actions = createDraftEbomActions(db);
    const makeCtx = contextFor(db);

    // P1-4: Unauthenticated draft BOM write & CBB export -> 401
    const unauthCreate = makeCtx({ productName: '未登录篡改' });
    await actions.draftBomsCreate(unauthCreate, async () => {});
    expect(unauthCreate.status).toBe(401);

    const unauthExport = makeCtx();
    await actions.cbbExportCatalog(unauthExport, async () => {});
    expect(unauthExport.status).toBe(401);

    // P1-4: Authenticated viewer role -> 403
    const viewerCreate = makeCtx(
      { productName: '访客篡改' },
      {},
      { id: 'u-viewer', nickname: '访客', roles: ['viewer'] },
    );
    await actions.draftBomsCreate(viewerCreate, async () => {});
    expect(viewerCreate.status).toBe(403);

    // P1-4: Session user WITHOUT ctx.state.currentUser.roles recovers `plm_engineer` from `rolesUsers` DB table!
    const dbRoleTagCtx = makeCtx(
      { sapCode: '7006000690', reuseGrade: '优选标准件', cbbNote: '全系通用' },
      {},
      { id: 'u-db-role', nickname: '结构工程师' },
    );
    await actions.cbbTagMaterial(dbRoleTagCtx, async () => {});
    expect(dbRoleTagCtx.status).toBe(200);
    expect(dbRoleTagCtx.body.data.reuseGrade).toBe('优选标准件');

    // Authorized draft BOM creation succeeds
    const okCreate = makeCtx(
      { productName: 'DEMO5111 仪表', version: 'DVT-1.0' },
      {},
      { id: 'u-db-role', nickname: '结构工程师' },
    );
    await actions.draftBomsCreate(okCreate, async () => {});
    expect(okCreate.status).toBe(201);
    expect((await listDraftBoms(db)).total).toBe(1);

    // P2-1: cbbExportCatalog parses `reuseGrades` query param
    const exportCtx = makeCtx(
      {},
      { reuseGrades: '优选标准件' },
      { id: 'u-db-role', nickname: '结构工程师' },
    );
    await actions.cbbExportCatalog(exportCtx, async () => {});
    expect(exportCtx.status).toBe(200);
    expect(exportCtx.body.data.totalCount).toBe(1);
    expect(exportCtx.body.data.cbbs[0].sapCode).toBe('7006000690');
  });
});
