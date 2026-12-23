import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATEGORY_SEEDS, PARAM_TEMPLATE_SEEDS } from '../src/server/parametric-lib/catalog-seed';
import type { Category } from '../src/server/parametric-lib/category-defaults';
import { parseSapPartText } from '../src/server/parametric-lib/sap-part-auto-parser';
import { PARAMETRIC_LIB_DDL_STATEMENTS } from '../src/server/parametric-lib/schema';
import { Catalog } from '../src/server/part-catalog/lookup';
import { ensurePartCatalog } from '../src/server/part-catalog/schema';
import { approve, saveDraft } from '../src/server/part-catalog/specs';
import { PART_MASTER_ADDITIVE_MIGRATION_SQL } from '../src/server/part-master/schema';
import { buildCategoryRegistry, invalidateCategoryRegistry } from '../src/server/plm/category-registry';
import { PartImages } from '../src/server/plm-media/images';
import { ensurePartMedia } from '../src/server/plm-media/schema';
import { strictPartAudit } from './fixtures/part-audit';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const customToolingCategory: Category = {
  code: 'cnc_tooling',
  name: 'CNC刀具与机加工装',
  parent_code: 'mechanical',
  node_kind: 'leaf_category',
  sap_product_types_json: [],
  parse_rules_json: [{ priority: 50, pattern: '钻头|阶梯钻|铣刀|丝锥|铰刀|刀头|清角刀' }],
  is_mechanical: true,
  is_enabled: true,
  sort_order: 990,
  lock_version: 1,
};

describe('Exact leaf category publish & custom machining tooling rules', () => {
  const pg = new PGlite();
  let categories: Category[] = [...CATEGORY_SEEDS, customToolingCategory];

  const db = {
    getCollection(name: string) {
      if (name === 'rd_plm_categories') return { model: { findAll: async () => categories } };
      if (name === 'rd_plm_param_templates') return { model: { findAll: async () => PARAM_TEMPLATE_SEEDS } };
      return undefined;
    },
    sequelize: {
      getDialect: () => 'postgres',
      query: async (sql: string, opts?: { transaction?: Transaction; bind?: unknown[] }) =>
        [(await (opts?.transaction ?? pg).query(sql, opts?.bind)).rows, {}],
      transaction: (cb: (t: Transaction) => Promise<unknown>) => pg.transaction(cb),
    },
  } as unknown as Database;

  const images = new PartImages(db);
  const catalog = new Catalog(db, images, {});
  const proposer = { userId: '10', roles: ['rd_engineer'], name: '起草工程师' };
  const reviewer = { userId: '20', roles: ['rd_engineer'], name: '核准工程师' };

  beforeAll(async () => {
    await pg.exec(`CREATE TABLE rd_plm_parts(sap_code text PRIMARY KEY,name text,spec text,product_type text,lifecycle text,
      rev text, tool text, reuse_grade text, lock_status text, sap_sync_status text, shape text, owner_name text,
      unit text, base_unit text, plants_json jsonb, sap_changed_at text, avl_json jsonb, used_in_json jsonb,
      history_json jsonb, "updatedAt" timestamptz, product_group text,category text,has_bom boolean DEFAULT false,data_source text DEFAULT 'sap_live');
      INSERT INTO rd_plm_parts(sap_code,name,spec,product_type,lifecycle) VALUES
        ('PWR-1','Type-C 65W 快充插头适配器','','9005','已发布'),
        ('TOOL-1','M3直柄阶梯钻 钻头/丝锥','','9007','已发布'),
        ('TOOL-2','硬质合金清角刀 M4*10','','9007','已发布');`);
    for (const sql of [...PART_MASTER_ADDITIVE_MIGRATION_SQL, ...PARAMETRIC_LIB_DDL_STATEMENTS]) await pg.exec(sql);
    await pg.exec(strictPartAudit);
    await ensurePartCatalog(db);
    await ensurePartMedia(db);
  }, 90000);

  beforeEach(async () => {
    categories = [...CATEGORY_SEEDS, customToolingCategory];
    invalidateCategoryRegistry(db);
    await pg.exec('TRUNCATE rd_plm_part_specs,rd_plm_part_params,rd_plm_part_audit_logs RESTART IDENTITY');
  });

  afterAll(async () => {
    await pg.close();
  });

  it('publishes exact leaf name power_module without drifting to connector on Type-C/插头 part names', async () => {
    const draft = await saveDraft(db, proposer, {
      sap_code: 'PWR-1',
      expected_revision: 0,
      source: 'manual',
      manual: {
        taxonomy_standard: 'digikey_v4',
        category_path: '电源模块/适配器',
        manufacturer: 'DemoPower',
        mpn: 'DP-65W',
        spec_normalized: '65W · 20V/3.25A',
        parameters: [{ label: '输出功率', value: '65W' }],
      },
    }, catalog);

    await approve(db, reviewer, { sap_code: 'PWR-1', id: draft.id, expected_lock_version: 1 }, false);

    const { rows } = await pg.query('SELECT sap_code, category_code, param_key, raw_display_value FROM rd_plm_part_params WHERE sap_code=$1', ['PWR-1']);
    expect(rows).toEqual([
      { sap_code: 'PWR-1', category_code: 'power_module', param_key: '输出功率', raw_display_value: '65W' },
    ]);
  });

  it('publishes exact custom leaf name and code for machining tools without being blocked by MACHINING_TOOL', async () => {
    const byName = await saveDraft(db, proposer, {
      sap_code: 'TOOL-1',
      expected_revision: 0,
      source: 'manual',
      manual: {
        taxonomy_standard: 'gb_iso_mech',
        category_path: ' CNC刀具与机加工装 ',
        manufacturer: 'DemoTool',
        mpn: 'DT-M3',
        spec_normalized: 'M3 阶梯钻',
        parameters: [{ label: '刃径', value: '3.4mm' }],
      },
    }, catalog);
    await approve(db, reviewer, { sap_code: 'TOOL-1', id: byName.id, expected_lock_version: 1 }, false);

    const byCode = await saveDraft(db, proposer, {
      sap_code: 'TOOL-2',
      expected_revision: 0,
      source: 'manual',
      manual: {
        taxonomy_standard: 'gb_iso_mech',
        category_path: 'cnc_tooling',
        manufacturer: 'DemoTool',
        mpn: 'DT-M4',
        spec_normalized: 'M4*10 清角刀',
        parameters: [{ label: '刃径', value: '4mm' }],
      },
    }, catalog);
    await approve(db, reviewer, { sap_code: 'TOOL-2', id: byCode.id, expected_lock_version: 1 }, false);

    const { rows } = await pg.query(
      'SELECT sap_code, category_code, param_key, raw_display_value FROM rd_plm_part_params ORDER BY sap_code',
    );
    expect(rows).toEqual([
      { sap_code: 'TOOL-1', category_code: 'cnc_tooling', param_key: '刃径', raw_display_value: '3.4mm' },
      { sap_code: 'TOOL-2', category_code: 'cnc_tooling', param_key: '刃径', raw_display_value: '4mm' },
    ]);
  });

  it('ignores disabled leaf categories during exact match and falls back cleanly', async () => {
    categories = [...CATEGORY_SEEDS, { ...customToolingCategory, is_enabled: false }];
    invalidateCategoryRegistry(db);

    const draft = await saveDraft(db, proposer, {
      sap_code: 'TOOL-1',
      expected_revision: 0,
      source: 'manual',
      manual: {
        taxonomy_standard: 'gb_iso_mech',
        category_path: 'CNC刀具与机加工装',
        manufacturer: 'DemoTool',
        mpn: 'DT-M3',
        spec_normalized: 'M3 阶梯钻',
        parameters: [{ label: '刃径', value: '3.4mm' }],
      },
    }, catalog);
    await approve(db, reviewer, { sap_code: 'TOOL-1', id: draft.id, expected_lock_version: 1 }, false);

    const { rows } = await pg.query('SELECT category_code FROM rd_plm_part_params WHERE sap_code=$1', ['TOOL-1']);
    expect(rows).toEqual([{ category_code: 'gb_iso_mech' }]);
  });

  it('respects custom cnc_tooling rules in parseSapPartText while still blocking fasteners without custom rules', () => {
    const customRegistry = buildCategoryRegistry([...CATEGORY_SEEDS, customToolingCategory], PARAM_TEMPLATE_SEEDS);
    for (const name of [
      'M3直柄阶梯钻 6.5*3.4-M3*90°',
      '钻头 M3*90度',
      'JEFF机用丝锥 M6*0.5',
      '硬质合金清角刀 M4*10',
      'CNC铣刀 6061',
      'M3丝锥 螺丝用',
    ]) {
      const withCustom = parseSapPartText({ name }, customRegistry);
      expect(withCustom.category_code, `custom: ${name}`).toBe('cnc_tooling');
      expect(withCustom.category_name, `custom: ${name}`).toBe('CNC刀具与机加工装');

      const withoutCustom = parseSapPartText({ name });
      expect(withoutCustom.category_code, `default: ${name}`).toBeNull();
    }
  });
});
