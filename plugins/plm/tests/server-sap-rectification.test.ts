import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOM_SUBSTITUTE_DDL_STATEMENTS } from '../src/server/bom-substitute/collections';
import { ensurePartCatalog } from '../src/server/part-catalog/schema';
import { PARAMETRIC_LIB_DDL_STATEMENTS } from '../src/server/parametric-lib/schema';
import { PART_MASTER_ADDITIVE_MIGRATION_SQL } from '../src/server/part-master/schema';
import { scanZeroPiiStrict } from '../src/server/pii-guard';
import {
  ensureSapRectificationSchema,
  SAP_RECTIFICATION_DDL_STATEMENTS,
  SAP_RECTIFICATION_INDEX_NAMES,
} from '../src/server/plm/sap-rectification-schema';
import {
  isWeeklyScanAutoEnabled,
  listSapRectifications,
  nextWeeklyScanDelay,
  resetSapRectificationStateForTests,
  scanSapRectifications,
  scheduleSapRectificationScan,
} from '../src/server/plm/sap-rectification-service';
import { createPlmCoreActions } from '../src/server/plugin-plm-actions';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const pg = new PGlite();
let currentDbRoles: string[] = [];

const db = {
  sequelize: {
    getDialect: () => 'postgres',
    query: async (sql: string, opts?: { transaction?: Transaction; bind?: unknown[] }) => [
      (await (opts?.transaction ?? pg).query(sql, opts?.bind)).rows,
      {},
    ],
    transaction: (cb: (t: Transaction) => Promise<unknown>) => pg.transaction(cb),
  },
  getCollection(name: string) {
    if (name === 'rolesUsers') {
      return {
        model: {
          findAll: async () => currentDbRoles.map((roleName) => ({ roleName })),
        },
      };
    }
    return undefined;
  },
} as unknown as Database;

const actions = createPlmCoreActions(db);

async function invokeAction(
  actionName: 'sapRectificationList' | 'sapRectificationScan',
  opts: {
    method?: 'GET' | 'POST';
    user?: Record<string, unknown> | null;
    dbRoles?: string[];
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
) {
  currentDbRoles = opts.dbRoles ?? [];
  const ctx: any = {
    db,
    state: {
      currentUser: opts.user === undefined ? { id: 101 } : opts.user,
      currentRole: opts.dbRoles?.[0],
    },
    action: { params: opts.query ?? {} },
    request: {
      method: opts.method ?? (actionName === 'sapRectificationScan' ? 'POST' : 'GET'),
      query: opts.query ?? {},
      body: opts.body ?? {},
    },
    set: vi.fn(),
  };
  await actions[actionName](ctx, async () => {});
  return {
    status: ctx.status ?? 200,
    body: ctx.body,
    data: ctx.body?.data,
  };
}

const SYNTHETIC_EMAIL = ['contact', 'example.test'].join('@');
const SYNTHETIC_PHONE = ['138', '0013', '8000'].join('');

async function seedFixtureData() {
  await pg.exec(`
    TRUNCATE rd_plm_sap_rectifications, rd_plm_sap_rectification_runs,
      rd_plm_parts, rd_plm_bom_headers, rd_plm_bom_rows,
      rd_plm_bom_substitutes, rd_plm_ex_guard_locks,
      rd_plm_part_specs, rd_plm_part_params RESTART IDENTITY;
  `);

  // Seed parts:
  // - FERT-MAIN: active whole-machine parent
  // - FERT-ALT: active whole-machine parent with alt BOMs (1 vs 1000 ratio)
  // - FERT-OBS: obsolete parent (should NOT trigger Rule 4 for obsolete child)
  // - ROH-1000: normal part used with 2000 EA on FERT-MAIN (Rule 1a)
  // - ROH-MM: cable measured in MM (1000 MM should NOT trigger Rule 1a)
  // - ROH-UNIT-G: base_unit=KG, BOM row uses G (Rule 3)
  // - ROH-UNIT-M: base_unit=M, BOM row uses MM (Rule 3)
  // - ROH-UNIT-MIX: base_unit=KG, BOM row uses PCS (Rule 3)
  // - ROH-UNIT-OK: base_unit=PCS, BOM row uses EA (compatible count, NO Rule 3)
  // - ROH-OBS-NAME: name contains 作废 (Rule 4)
  // - ROH-OBS-DEL: sap_deletion_flag=true (Rule 4)
  // - ROH-SPEC-A / ROH-SPEC-B: identical approved spec in rd_plm_part_specs (Rule 5a)
  // - ROH-PRM-A / ROH-PRM-B: identical structured params in rd_plm_part_params (Rule 5a)
  // - ROH-MPN-A / ROH-MPN-B: identical MPN 'STM32F407VGT6' (Rule 5b)
  // - ROH-SS-EX: electronic IC reused in 10 BOMs, NO substitute, locked by ex-proof guard (Rule 5c)
  // - ROH-SS-HAS-SUB: electronic IC reused in 10 BOMs, HAS active substitute (NO Rule 5c)
  // - ROH-PII-TEST: part name contains accidental email & phone to verify redaction
  await pg.exec(`
    INSERT INTO rd_plm_parts
      (sap_code, name, product_type, base_unit, unit, lifecycle, sap_deletion_flag, mfr_brand, mpn, eng_category, tool, compliance_tags_json)
    VALUES
      ('FERT-MAIN', '主控整机 A1', 'FERT', 'EA', 'EA', '已发布', FALSE, NULL, NULL, '整机', 'SolidWorks', '[]'::jsonb),
      ('FERT-ALT', '备选整机 A2', 'FERT', 'EA', 'EA', '已发布', FALSE, NULL, NULL, '整机', 'SolidWorks', '[]'::jsonb),
      ('FERT-OBS', '旧款停用整机', 'FERT', 'EA', 'EA', '已停用', TRUE, NULL, NULL, '整机', 'SolidWorks', '[]'::jsonb),
      ('ROH-1000', '标准螺钉组件', 'ROH', 'EA', 'EA', '已发布', FALSE, NULL, NULL, '结构件', 'SolidWorks', '[]'::jsonb),
      ('ROH-MM', '屏蔽线缆', 'ROH', 'MM', 'MM', '已发布', FALSE, NULL, NULL, '线缆包材', 'SolidWorks', '[]'::jsonb),
      ('ROH-UNIT-G', '导热硅脂', 'ROH', 'KG', 'KG', '已发布', FALSE, NULL, NULL, '结构件', '采购标准件', '[]'::jsonb),
      ('ROH-UNIT-M', '硅胶密封条', 'ROH', 'M', 'M', '已发布', FALSE, NULL, NULL, '结构件', '采购标准件', '[]'::jsonb),
      ('ROH-UNIT-MIX', '灌封胶料', 'ROH', 'KG', 'KG', '已发布', FALSE, NULL, NULL, '结构件', '采购标准件', '[]'::jsonb),
      ('ROH-UNIT-OK', '普通垫片', 'ROH', 'PCS', 'PCS', '已发布', FALSE, NULL, NULL, '结构件', '采购标准件', '[]'::jsonb),
      ('ROH-OBS-NAME', '旧版连接器(已作废)', 'ROH', 'EA', 'EA', '已发布', FALSE, NULL, NULL, '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-OBS-DEL', '旧版晶振', 'ROH', 'EA', 'EA', '已发布', TRUE, NULL, NULL, '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-SPEC-A', '贴片电容 100nF 0603 A', 'ROH', 'EA', 'EA', '已发布', FALSE, 'Murata', NULL, '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-SPEC-B', '贴片电容 100nF 0603 B', 'ROH', 'EA', 'EA', '已发布', FALSE, 'TDK', NULL, '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-PRM-A', '精密电阻 10k 0402 A', 'ROH', 'EA', 'EA', '已发布', FALSE, 'Yageo', NULL, '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-PRM-B', '精密电阻 10k 0402 B', 'ROH', 'EA', 'EA', '已发布', FALSE, 'UniOhm', NULL, '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-MPN-A', '主控 MCU 料号甲', 'ROH', 'EA', 'EA', '已发布', FALSE, 'ST', 'STM32F407VGT6', '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-MPN-B', '主控 MCU 料号乙', 'ROH', 'EA', 'EA', '已发布', FALSE, 'ST', 'stm32f407vgt6', '电子元器件', 'Altium', '[]'::jsonb),
      ('ROH-SS-EX', '防爆隔离驱动芯片', 'ROH', 'EA', 'EA', '已发布', FALSE, 'TI', 'ISO7741DWR', '电子元器件', 'Altium', '["Ex"]'::jsonb),
      ('ROH-SS-HAS-SUB', '通用稳压芯片', 'ROH', 'EA', 'EA', '已发布', FALSE, 'TI', 'LM1117-3.3', '电子元器件', 'Altium', '[]'::jsonb);
  `);
  await pg.query(
    `INSERT INTO rd_plm_parts
      (sap_code, name, product_type, base_unit, unit, lifecycle, sap_deletion_flag, eng_category, tool, compliance_tags_json)
     VALUES ('ROH-PII-TEST', $1, 'ROH', 'EA', 'EA', '已发布', FALSE, '电子元器件', 'Altium', '[]'::jsonb)`,
    [`作废模块 ${SYNTHETIC_EMAIL} ${SYNTHETIC_PHONE}`],
  );

  // 10 extra active parent assemblies for Rule 5c reuse count >= 10
  for (let i = 1; i <= 10; i++) {
    const pSap = `HALB-P${String(i).padStart(2, '0')}`;
    await pg.query(
      `INSERT INTO rd_plm_parts (sap_code, name, product_type, base_unit, unit, lifecycle, sap_deletion_flag, eng_category, tool)
       VALUES ($1, $2, 'HALB', 'EA', 'EA', '已发布', FALSE, 'PCBA', 'Altium')`,
      [pSap, `控制板 ${i}`],
    );
    await pg.query(
      `INSERT INTO rd_plm_bom_headers (bom_key, material, material_name, product_type, plant, bom_version_status, base_unit, base_qty)
       VALUES ($1, $2, $3, 'HALB', '1000', '01', 'EA', 1)`,
      [`BK-${pSap}`, pSap, `控制板 ${i}`],
    );
    await pg.query(
      `INSERT INTO rd_plm_bom_rows (bom_key, parent_material, child_material, sap_code, product_id, product_name, lvl, qty, unit, diff_type)
       VALUES
         ($1, $2, 'ROH-SS-EX', 'ROH-SS-EX', $2, $3, 1, 1, 'EA', 'same'),
         ($1, $2, 'ROH-SS-HAS-SUB', 'ROH-SS-HAS-SUB', $2, $3, 1, 1, 'EA', 'same')`,
      [`BK-${pSap}`, pSap, `控制板 ${i}`],
    );
  }

  // BOM headers for FERT-MAIN, FERT-ALT (2 alt BOMs), FERT-OBS
  await pg.exec(`
    INSERT INTO rd_plm_bom_headers (bom_key, material, material_name, product_type, plant, bom_version_status, base_unit, base_qty)
    VALUES
      ('BK-MAIN-01', 'FERT-MAIN', '主控整机 A1', 'FERT', '1000', '01', 'EA', 1),
      ('BK-ALT-01', 'FERT-ALT', '备选整机 A2', 'FERT', '1000', '01', 'EA', 1),
      ('BK-ALT-02', 'FERT-ALT', '备选整机 A2', 'FERT', '1000', '01', 'EA', 1),
      ('BK-OBS-01', 'FERT-OBS', '旧款停用整机', 'FERT', '1000', '01', 'EA', 1);
  `);

  // BOM rows triggering Rules 1a, 1b, 2, 3, 4 (and negatives)
  await pg.exec(`
    INSERT INTO rd_plm_bom_rows (bom_key, parent_material, child_material, sap_code, product_id, product_name, lvl, qty, unit, item_no, plant, diff_type)
    VALUES
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-1000', 'ROH-1000', 'FERT-MAIN', '主控整机 A1', 1, 2000, 'EA', '0010', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-MM', 'ROH-MM', 'FERT-MAIN', '主控整机 A1', 1, 1000, 'MM', '0020', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'FERT-MAIN', 'FERT-MAIN', 'FERT-MAIN', '主控整机 A1', 1, 1, 'EA', '0030', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-UNIT-G', 'ROH-UNIT-G', 'FERT-MAIN', '主控整机 A1', 1, 50, 'G', '0040', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-UNIT-M', 'ROH-UNIT-M', 'FERT-MAIN', '主控整机 A1', 1, 200, 'MM', '0050', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-UNIT-MIX', 'ROH-UNIT-MIX', 'FERT-MAIN', '主控整机 A1', 1, 2, 'PCS', '0060', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-UNIT-OK', 'ROH-UNIT-OK', 'FERT-MAIN', '主控整机 A1', 1, 4, 'EA', '0070', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-OBS-NAME', 'ROH-OBS-NAME', 'FERT-MAIN', '主控整机 A1', 1, 1, 'EA', '0080', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-OBS-DEL', 'ROH-OBS-DEL', 'FERT-MAIN', '主控整机 A1', 1, 1, 'EA', '0090', '1000', 'same'),
      ('BK-MAIN-01', 'FERT-MAIN', 'ROH-PII-TEST', 'ROH-PII-TEST', 'FERT-MAIN', '主控整机 A1', 1, 1, 'EA', '0100', '1000', 'same'),
      ('BK-ALT-01', 'FERT-ALT', 'ROH-UNIT-OK', 'ROH-UNIT-OK', 'FERT-ALT', '备选整机 A2', 1, 0.5, 'EA', '0010', '1000', 'same'),
      ('BK-ALT-02', 'FERT-ALT', 'ROH-UNIT-OK', 'ROH-UNIT-OK', 'FERT-ALT', '备选整机 A2', 1, 500, 'EA', '0010', '1000', 'same'),
      ('BK-OBS-01', 'FERT-OBS', 'ROH-OBS-NAME', 'ROH-OBS-NAME', 'FERT-OBS', '旧款停用整机', 1, 1, 'EA', '0010', '1000', 'same');
  `);

  // Active substitute for ROH-SS-HAS-SUB only; ex-proof lock on ROH-SS-EX
  await pg.exec(`
    INSERT INTO rd_plm_bom_substitutes (scope, primary_sap_code, substitute_sap_code, status)
    VALUES ('global_part', 'ROH-SS-HAS-SUB', 'ROH-MPN-A', 'active');

    INSERT INTO rd_plm_ex_guard_locks (part_sap_code, guard_type, status)
    VALUES ('ROH-SS-EX', 'ex_proof_cdf', 'locked');
  `);

  // Approved specs for ROH-SPEC-A / ROH-SPEC-B
  await pg.exec(`
    INSERT INTO rd_plm_part_specs
      (sap_code, revision, taxonomy_standard, category_path, package_case, mounting_type,
       lifecycle_status, spec_normalized, cleansing_status, cleansing_source, cleansing_confidence,
       input_hash, proposed_by, approved_by, approved_at)
    VALUES
      ('ROH-SPEC-A', 1, 'digikey_v4', 'Capacitors/MLCC', '0603', 'SMD', 'Active', '100nF 50V X7R', 'approved', 'manual', 1.0, repeat('a', 64), '1', '2', NOW()),
      ('ROH-SPEC-B', 1, 'digikey_v4', 'Capacitors/MLCC', '0603', 'SMD', 'Active', '100nF 50V X7R', 'approved', 'manual', 1.0, repeat('b', 64), '1', '2', NOW());
  `);

  // Structured params for ROH-PRM-A / ROH-PRM-B
  await pg.exec(`
    INSERT INTO rd_plm_part_params
      (sap_code, category_code, param_key, raw_display_value, numeric_base_value, unit, source, confidence)
    VALUES
      ('ROH-PRM-A', 'resistor', 'resistance', '10kOhm', 10000, 'Ohm', 'manual', 1.0),
      ('ROH-PRM-A', 'resistor', 'package', '0402', NULL, '', 'manual', 1.0),
      ('ROH-PRM-B', 'resistor', 'resistance', '10kOhm', 10000, 'Ohm', 'manual', 1.0),
      ('ROH-PRM-B', 'resistor', 'package', '0402', NULL, '', 'manual', 1.0);
  `);
}

beforeAll(async () => {
  await pg.exec(`
    CREATE TABLE rd_plm_parts (
      sap_code VARCHAR(80) PRIMARY KEY,
      name VARCHAR(300) NOT NULL,
      product_type VARCHAR(32),
      product_group VARCHAR(64),
      base_unit VARCHAR(32),
      unit VARCHAR(32),
      lifecycle VARCHAR(64),
      category VARCHAR(120),
      tool VARCHAR(64),
      spec TEXT
    );
    CREATE TABLE rd_plm_bom_headers (
      bom_key VARCHAR(180) PRIMARY KEY,
      material VARCHAR(80) NOT NULL,
      material_name VARCHAR(300),
      product_type VARCHAR(32),
      plant VARCHAR(32),
      bom_version_status VARCHAR(32),
      base_unit VARCHAR(32),
      base_qty DOUBLE PRECISION DEFAULT 1
    );
    CREATE TABLE rd_plm_bom_rows (
      id BIGSERIAL PRIMARY KEY,
      bom_key VARCHAR(180),
      parent_material VARCHAR(80),
      child_material VARCHAR(80),
      sap_code VARCHAR(80),
      product_id VARCHAR(80),
      product_name VARCHAR(300),
      lvl INTEGER DEFAULT 1,
      qty DOUBLE PRECISION NOT NULL DEFAULT 1,
      unit VARCHAR(32),
      item_no VARCHAR(32),
      plant VARCHAR(32),
      diff_type VARCHAR(16) DEFAULT 'same'
    );
  `);

  for (const sql of [
    ...PART_MASTER_ADDITIVE_MIGRATION_SQL,
    ...BOM_SUBSTITUTE_DDL_STATEMENTS,
    ...PARAMETRIC_LIB_DDL_STATEMENTS,
  ]) {
    await pg.exec(sql);
  }
  await ensurePartCatalog(db);
  await ensureSapRectificationSchema(db);
  // Idempotency check
  await ensureSapRectificationSchema(db);
});

afterAll(async () => {
  await pg.close();
});

beforeEach(async () => {
  resetSapRectificationStateForTests(db);
  await seedFixtureData();
});

describe('SAP Rectification weekly read-only audit engine', () => {
  it('enforces all index names <= 55 bytes in schema constants and DDL', () => {
    for (const idxName of SAP_RECTIFICATION_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(55);
    }
    const ddlIndexMatches = SAP_RECTIFICATION_DDL_STATEMENTS.flatMap((sql) =>
      [...sql.matchAll(/INDEX\s+IF\s+NOT\s+EXISTS\s+"([^"]+)"/gi)].map((m) => m[1]!),
    );
    expect(ddlIndexMatches.sort()).toEqual([...SAP_RECTIFICATION_INDEX_NAMES].sort());
    for (const name of ddlIndexMatches) {
      expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(55);
    }
  });

  it('detects all 5 anomaly categories accurately without mutating source tables or leaking PII', async () => {
    const beforePartsCount = Number((await pg.query<{ c: string }>('SELECT count(*) AS c FROM rd_plm_parts')).rows[0]!.c);
    const beforeBomCount = Number((await pg.query<{ c: string }>('SELECT count(*) AS c FROM rd_plm_bom_rows')).rows[0]!.c);
    const beforeSubCount = Number((await pg.query<{ c: string }>('SELECT count(*) AS c FROM rd_plm_bom_substitutes')).rows[0]!.c);

    const run = await scanSapRectifications(db, {
      triggerSource: 'scheduled',
      bypassCooldown: true,
    });

    expect(run.triggerSource).toBe('scheduled');
    expect(run.byCategory.qty_1000x).toBe(2); // FERT-MAIN->ROH-1000 (1a) + FERT-ALT->ROH-UNIT-OK (1b); ROH-MM excluded
    expect(run.byCategory.self_reference).toBe(1); // FERT-MAIN->FERT-MAIN
    expect(run.byCategory.unit_mismatch).toBe(3); // G vs KG, MM vs M, PCS vs KG; EA vs PCS excluded
    expect(run.byCategory.obsolete_child_in_active_bom).toBe(3); // ROH-OBS-NAME, ROH-OBS-DEL, ROH-PII-TEST; FERT-OBS excluded
    expect(run.byCategory.duplicate_or_single_source).toBe(4); // spec cluster + param cluster + mpn cluster + ROH-SS-EX
    expect(run.totalFindings).toBe(13);
    expect(run.newlyDetected).toBe(13);
    expect(run.autoResolved).toBe(0);

    // Source tables strictly untouched (read-only guarantee, zero auto-substitution)
    expect(Number((await pg.query<{ c: string }>('SELECT count(*) AS c FROM rd_plm_parts')).rows[0]!.c)).toBe(beforePartsCount);
    expect(Number((await pg.query<{ c: string }>('SELECT count(*) AS c FROM rd_plm_bom_rows')).rows[0]!.c)).toBe(beforeBomCount);
    expect(Number((await pg.query<{ c: string }>('SELECT count(*) AS c FROM rd_plm_bom_substitutes')).rows[0]!.c)).toBe(beforeSubCount);

    // Query full list and inspect findings, summary, bomAnomalies, and zero-PII compliance
    const list = await listSapRectifications(db, { status: 'open', page: 1, pageSize: 50 });
    expect(list.total).toBe(13);
    expect(list.summary.totalOpen).toBe(13);
    expect(list.summary.p0Open).toBe(6); // 2 qty_1000x + 1 self_reference + 3 unit_mismatch
    expect(list.summary.p1Open).toBe(7); // 3 obsolete + 4 duplicate_or_single_source
    expect(list.summary.lastScanRunId).toBe(run.runId);
    expect(list.summary.weeklyNewCount).toBe(13);
    expect(list.summary.weeklyResolvedCount).toBe(0);

    // Check Rule 5c ex-proof isolation annotation & no auto-substitution
    const singleSource = list.items.find((i) => i.findingKey === 'single_source:ROH-SS-EX');
    expect(singleSource).toBeDefined();
    expect(singleSource?.detail).toMatchObject({
      subType: 'high_freq_single_source',
      bomReuseCount: 10,
      hasActiveSubstitute: false,
      exProofIsolated: true,
      exProofGuardType: 'ex_proof_cdf',
      autoSubstituteTriggered: false,
    });
    expect(list.items.find((i) => i.findingKey === 'single_source:ROH-SS-HAS-SUB')).toBeUndefined();

    // Check BOM anomaly aggregation for engineering BOM tree consumption
    expect(list.bomAnomalies.byParentSap['FERT-MAIN']).toMatchObject({
      sapCode: 'FERT-MAIN',
      p0: 5,
      p1: 3,
      count: 8,
    });
    expect(list.bomAnomalies.byChildSap['ROH-UNIT-G']).toMatchObject({
      sapCode: 'ROH-UNIT-G',
      p0: 1,
      categories: ['unit_mismatch'],
    });

    // Zero-PII & zero-procurement-price guarantee across API output
    const serialized = JSON.stringify(list);
    expect(serialized).not.toContain(SYNTHETIC_EMAIL);
    expect(serialized).not.toContain(SYNTHETIC_PHONE);
    expect(serialized).not.toMatch(/unit_cost|stock_value|purchase_price/i);
    expect(
      scanZeroPiiStrict(list, {
        skipPhonePatternKeys: new Set(['findingKey', 'parentSap', 'childSap', 'sapCode', 'bomKey', 'mpn', 'lastScanRunId']),
      }),
    ).toEqual([]);
  });

  it('auto-resolves fixed findings and reopens them if they recur', async () => {
    const t1 = new Date('2026-12-21T07:00:00+08:00');
    await scanSapRectifications(db, { triggerSource: 'scheduled', now: t1, bypassCooldown: true });

    // Fix the self-reference BOM row
    await pg.exec(`DELETE FROM rd_plm_bom_rows WHERE parent_material = 'FERT-MAIN' AND child_material = 'FERT-MAIN'`);

    const t2 = new Date('2026-12-22T07:00:00+08:00');
    const run2 = await scanSapRectifications(db, { triggerSource: 'scheduled', now: t2, bypassCooldown: true });
    expect(run2.autoResolved).toBe(1);
    expect(run2.newlyDetected).toBe(0);
    expect(run2.reopenedCount).toBe(0);

    const resolvedList = await listSapRectifications(db, { status: 'resolved' }, t2.getTime());
    expect(resolvedList.total).toBe(1);
    expect(resolvedList.items[0]!.findingKey).toBe('self_reference:FERT-MAIN:FERT-MAIN');
    expect(resolvedList.items[0]!.status).toBe('resolved');
    expect(resolvedList.items[0]!.resolvedAt).toBe(t2.toISOString());
    expect(resolvedList.summary.weeklyResolvedCount).toBe(1);

    // Re-introduce the self-reference row -> should reopen
    await pg.exec(`
      INSERT INTO rd_plm_bom_rows (bom_key, parent_material, child_material, sap_code, product_id, product_name, lvl, qty, unit, item_no, plant, diff_type)
      VALUES ('BK-MAIN-01', 'FERT-MAIN', 'FERT-MAIN', 'FERT-MAIN', 'FERT-MAIN', '主控整机 A1', 1, 1, 'EA', '0030', '1000', 'same');
    `);

    const t3 = new Date('2026-12-23T07:00:00+08:00');
    const run3 = await scanSapRectifications(db, { triggerSource: 'scheduled', now: t3, bypassCooldown: true });
    expect(run3.reopenedCount).toBe(1);
    expect(run3.autoResolved).toBe(0);

    const reopened = await listSapRectifications(db, { category: 'self_reference', status: 'open' }, t3.getTime());
    expect(reopened.total).toBe(1);
    expect(reopened.items[0]!.status).toBe('open');
    expect(reopened.items[0]!.resolvedAt).toBeNull();
    expect(reopened.items[0]!.firstDetectedAt).toBe(t1.toISOString());
    expect(reopened.items[0]!.lastSeenAt).toBe(t3.toISOString());
  });

  it('enforces RBAC, HTTP methods, and manual scan cooldown/concurrency guards on plmWorkbench actions', async () => {
    // 1. Unauthenticated / guest -> 401
    expect((await invokeAction('sapRectificationList', { user: null })).status).toBe(401);
    expect((await invokeAction('sapRectificationList', { user: { id: 1, isGuest: true } })).status).toBe(401);
    expect((await invokeAction('sapRectificationScan', { user: null })).status).toBe(401);

    // 2. Authenticated without any R&D role -> 403
    expect((await invokeAction('sapRectificationList', { dbRoles: [] })).status).toBe(403);
    expect((await invokeAction('sapRectificationList', { dbRoles: ['guest'] })).status).toBe(403);
    expect((await invokeAction('sapRectificationScan', { dbRoles: [] })).status).toBe(403);

    // 3. Regular rd_member & rd_viewer -> read-only allowed (200), manual scan denied (403)
    for (const role of ['rd_member', 'rd_viewer']) {
      const readRes = await invokeAction('sapRectificationList', { dbRoles: [role] });
      expect(readRes.status).toBe(200);
      expect(readRes.data.summary.totalOpen).toBe(0);

      const scanRes = await invokeAction('sapRectificationScan', { dbRoles: [role] });
      expect(scanRes.status).toBe(403);
    }

    // 4. Method enforcement -> 405
    expect(
      (await invokeAction('sapRectificationList', { method: 'POST', dbRoles: ['rd_member'] })).status,
    ).toBe(405);
    expect(
      (await invokeAction('sapRectificationScan', { method: 'GET', dbRoles: ['plm_admin'] })).status,
    ).toBe(405);

    // 5. Governance write role (plm_admin) -> manual scan succeeds (200)
    const scanOk = await invokeAction('sapRectificationScan', { dbRoles: ['plm_admin'] });
    expect(scanOk.status).toBe(200);
    expect(scanOk.data.ok).toBe(true);
    expect(scanOk.data.run.totalFindings).toBe(13);

    // 6. Immediate repeat manual scan hits cooldown -> 429
    const scanCooldown = await invokeAction('sapRectificationScan', { dbRoles: ['rd_builder'] });
    expect(scanCooldown.status).toBe(429);
    expect(scanCooldown.body.code).toBe('SCAN_COOLDOWN');

    // 7. Filtering & search via sapRectificationList
    const filtered = await invokeAction('sapRectificationList', {
      dbRoles: ['rd_member'],
      query: { category: 'unit_mismatch', severity: 'P0', search: 'ROH-UNIT-G' },
    });
    expect(filtered.status).toBe(200);
    expect(filtered.data.total).toBe(1);
    expect(filtered.data.items[0]!.childSap).toBe('ROH-UNIT-G');
  });

  it('computes weekly Monday 07:00 BJT schedule accurately and disables auto-start in test env by default', () => {
    // Monday 2026-12-21 06:00 BJT -> 1 hour until 07:00 BJT
    const monBefore = Date.parse('2026-12-21T06:00:00+08:00');
    expect(nextWeeklyScanDelay(monBefore)).toBe(3_600_000);

    // Monday 2026-12-21 07:00 BJT -> exactly 7 days until next Monday 07:00 BJT
    const monExact = Date.parse('2026-12-21T07:00:00+08:00');
    expect(nextWeeklyScanDelay(monExact)).toBe(7 * 86_400_000);

    // Wednesday 2026-12-23 12:00 BJT -> 4 days 19 hours until Monday 2026-12-28 07:00 BJT
    const wedNoon = Date.parse('2026-12-23T12:00:00+08:00');
    expect(nextWeeklyScanDelay(wedNoon)).toBe((4 * 24 + 19) * 3_600_000);

    // Env switch behavior
    expect(isWeeklyScanAutoEnabled({ VITEST: 'true' })).toBe(false);
    expect(isWeeklyScanAutoEnabled({ NODE_ENV: 'test' })).toBe(false);
    expect(isWeeklyScanAutoEnabled({ VITEST: 'true', RD_SAP_RECTIFICATION_SCAN_ENABLED: 'true' })).toBe(true);
    expect(isWeeklyScanAutoEnabled({ NODE_ENV: 'production', RD_SAP_RECTIFICATION_SCAN_ENABLED: 'false' })).toBe(false);
    expect(isWeeklyScanAutoEnabled({ NODE_ENV: 'production' })).toBe(true);

    // Timer arms & cleans up cleanly when explicitly enabled
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const stop = scheduleSapRectificationScan(db, () => {}, {
      env: { RD_SAP_RECTIFICATION_SCAN_ENABLED: 'true' },
      now: () => monBefore,
    });
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
    stop();
    expect(clearTimeoutSpy).toHaveBeenCalled();
    setTimeoutSpy.mockRestore();
    clearTimeoutSpy.mockRestore();
  });
});
