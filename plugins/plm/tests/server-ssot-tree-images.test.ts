import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { createProductWorkbenchActions } from '../src/server/product-workbench/actions';
import {
  registerProductWorkbenchCollections,
  SSOT_TREE_IMAGE_COLLECTION_NAMES,
  SSOT_TREE_IMAGE_INDEX_NAMES,
} from '../src/server/product-workbench/collections';
import { ensureProductWorkbenchTables } from '../src/server/product-workbench/ddl';
import {
  readAuthoritativePlanningOntology,
  resolvePlanningCatalogSnapshot,
} from '../src/server/product-workbench/planning-ontology-reader';
import { createTechTreeActions } from '../src/server/tech-tree/actions';
import { getTechTree, syncTechTreeFromPlanning } from '../src/server/tech-tree/tech-tree-service';
import {
  registerTechTreeCollections,
  TECH_TREE_COLLECTION_NAMES,
  TECH_TREE_INDEX_NAMES,
} from '../src/server/tech-tree/collections';
import { ensureTechTreeTables } from '../src/server/tech-tree/ddl';
import {
  CANONICAL_PRODUCT_LINE_CODES,
  isExcludedPlanningUnit,
  resolveCanonicalLineCode,
} from '../src/shared/product-workbench';

// Valid minimal magic-byte fixtures for the 4 whitelisted raster formats
const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);
const VALID_JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x14, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 ', 'ascii'),
  Buffer.from([0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
]);
const VALID_AVIF_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypavif', 'ascii'),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
  Buffer.from('avifmif1', 'ascii'),
]);
const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8');
const HTML_BYTES = Buffer.from('<!doctype html><html><body>not an image</body></html>', 'utf8');

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
    } else if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createTestDb(pg?: PGlite) {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  let seqId = 1;

  function ensureTable(name: string): Array<Record<string, any>> {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  }

  function makeModel(name: string) {
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });
    return {
      async findAll(opts: Record<string, any> = {}) {
        return ensureTable(name).filter((r) => matchesWhere(r, opts.where)).map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = ensureTable(name).find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async bulkCreate(rows: Record<string, any>[], options: Record<string, unknown>) {
        return Promise.all(rows.map(row => this.create(row, options)));
      },
      async create(values: Record<string, any>, _options?: Record<string, unknown>) {
        const now = new Date('2026-12-16T00:00:00.000Z');
        const row: Record<string, any> = {
          id: values.id ?? seqId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        if (name === 'rd_products' && ensureTable(name).some((r) => r.product_code === row.product_code)) {
          const err: any = new Error('duplicate product_code');
          err.code = '23505';
          throw err;
        }
        if (name === 'rd_product_families' && ensureTable(name).some((r) => r.family_code === row.family_code)) {
          const err: any = new Error('duplicate family_code');
          err.code = '23505';
          throw err;
        }
        if (name === 'rd_product_series' && ensureTable(name).some((r) => r.series_key === row.series_key)) {
          const err: any = new Error('duplicate series_key');
          err.code = '23505';
          throw err;
        }
        if (name === 'rd_tech_tree_nodes' && ensureTable(name).some((r) => r.node_code === row.node_code)) {
          const err: any = new Error('duplicate node_code');
          err.code = '23505';
          throw err;
        }
        if (name === 'rd_tech_tree_platforms' && ensureTable(name).some((r) => r.platform_code === row.platform_code)) {
          const err: any = new Error('duplicate platform_code');
          err.code = '23505';
          throw err;
        }
        ensureTable(name).push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let affected = 0;
        for (const row of ensureTable(name)) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = ensureTable(name);
        const kept = rows.filter((r) => !matchesWhere(r, opts.where));
        const removed = rows.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  const db: any = {
    tables,
    sequelize: {
      getDialect: () => (pg ? 'postgres' : 'sqlite'),
      query: async (sql: string, opts?: { bind?: unknown[] }) => {
        if (pg) {
          const res = await pg.query(sql, opts?.bind);
          return [res.rows, res];
        }
        return [[], {}];
      },
      transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb({ txId: Date.now() }),
    },
    collection(def: { name: string }) {
      const col = { name: def.name, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (!collections.has(name)) {
        collections.set(name, { name, model: makeModel(name) });
      }
      return collections.get(name);
    },
    seedRole(userId: string | number, roleName: string) {
      ensureTable('rolesUsers').push({ userId: String(userId), roleName });
    },
  };

  registerProductWorkbenchCollections(db);
  registerTechTreeCollections(db);
  for (const name of [
    'rd_projects',
    'rd_plm_parts',
    'rd_tech_trl_assessments',
    'rd_ipd_issues',
    'rd_rma_feedbacks',
    'rd_post_launch_reviews',
    'rd_product_lead_attributions',
  ]) {
    db.getCollection(name);
  }
  return db;
}

function makeCtx(
  db: any,
  userId: string | null,
  body: Record<string, any> = {},
  query: Record<string, any> = {},
  headers: Record<string, string> = {},
): any {
  const responseHeaders: Record<string, string> = {};
  return {
    db,
    status: 200,
    body: undefined as any,
    headers,
    responseHeaders,
    set(k: string, v: string) {
      responseHeaders[k] = v;
    },
    state: userId ? { currentUser: { id: userId, username: `u_${userId}` } } : {},
    request: { method: 'POST', headers, body, query },
    action: { params: { ...query, values: body } },
  };
}

describe('Wave 1 SSOT Backend (#88): PG16 Idempotent DDL & REST Isolation', () => {
  it('bootstraps all Product Tree, Controlled Image, and Tech Tree tables idempotently on PG16 with <=60B indexes & REST restriction', async () => {
    for (const idx of [...SSOT_TREE_IMAGE_INDEX_NAMES, ...TECH_TREE_INDEX_NAMES]) {
      expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);
    }

    for (const tbl of [...SSOT_TREE_IMAGE_COLLECTION_NAMES, ...TECH_TREE_COLLECTION_NAMES]) {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(tbl);
    }

    const pg = new PGlite();
    try {
      const db = createTestDb(pg);
      const pw1 = await ensureProductWorkbenchTables(db);
      const pw2 = await ensureProductWorkbenchTables(db);
      expect(pw1.executed).toBeGreaterThan(30);
      expect(pw2.executed).toBe(pw1.executed);

      const tt1 = await ensureTechTreeTables(db);
      const tt2 = await ensureTechTreeTables(db);
      expect(tt1.executed).toBeGreaterThan(10);
      expect(tt2.executed).toBe(tt1.executed);

      for (const tbl of [...SSOT_TREE_IMAGE_COLLECTION_NAMES, ...TECH_TREE_COLLECTION_NAMES]) {
        const reg = await pg.query(`SELECT to_regclass($1) AS rel`, [tbl]);
        expect((reg.rows[0] as any).rel).toBe(tbl);
      }

      const prodCols = await pg.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'rd_products'`,
      );
      const colNames = prodCols.rows.map((r: any) => r.column_name);
      expect(colNames).toEqual(
        expect.arrayContaining([
          'family_code',
          'series_key',
          'maturity_code',
          'tags_json',
          'note',
          'specs_json',
          'counterparts_json',
          'sort_order',
        ]),
      );
    } finally {
      await pg.close();
    }
  });
});

describe('Wave 1 SSOT Backend (#88): 5 Canonical Lines Cleansing & 4-Level Product Tree', () => {
  it('eliminates L1..L5 vs EL..SE duplicates, strips ES/IS/OS/EC/RD/FN/CO departments, and prevents family/series op leakage as fake products', async () => {
    expect(isExcludedPlanningUnit('ES', '工业销售部', 'sales')).toBe(true);
    expect(isExcludedPlanningUnit('IS', '电声销售部', 'sales')).toBe(true);
    expect(isExcludedPlanningUnit('CO', '公司', 'company')).toBe(true);
    expect(isExcludedPlanningUnit('RD', '公研', 'research')).toBe(true);
    expect(isExcludedPlanningUnit('FN', '职能管理', 'function')).toBe(true);
    expect(resolveCanonicalLineCode({ lineCode: 'EL' })).toBe('L1');
    expect(resolveCanonicalLineCode({ lineCode: 'IM', familyCode: 'NO.01' })).toBe('L3');
    expect(resolveCanonicalLineCode({ lineCode: 'DA', familyCode: 'SE.02' })).toBe('L5');
    expect(resolveCanonicalLineCode({ lineCode: 'ES', lineName: '工业销售部' })).toBeNull();

    // Unit verify resolvePlanningCatalogSnapshot op replay (no family/series leakage, delete guard works)
    const snap = resolvePlanningCatalogSnapshot(
      'IM',
      'L2',
      {
        families: [{ code: 'IM.01', name: '手持声像仪' }],
        series: [{ id: 'SR-IM-PRO', name: '专业旗舰系列', family: 'IM.01' }],
        products: [
          {
            id: 'cat-im-1',
            code: 'IM-X100',
            name: '声像仪 X100',
            family: 'IM.01',
            series: 'SR-IM-PRO',
            status: '现售',
            sap: 'SAP-IM-100',
            specs: [{ key: 'mics', label: '通道数', values: ['128 通道'] }],
            counterparts: [
              { id: 'cp-1', company: '厂商甲', model: 'CMP-100', strength: '高', position: '对标', status: '已确认' },
            ],
          },
        ],
      },
      [
        // Family & series add ops MUST stay in families/series, NEVER become fake products!
        { op: 'add', kind: 'family', id: 'IM.02', name: '在线声像仪' },
        { op: 'add', kind: 'series', id: 'SR-IM-ONLINE', name: '在线监测系列', family: 'IM.02' },
        // Product rename + tags + maturity
        { op: 'rename', id: 'cat-im-1', name: '声像仪 X100 Pro' },
        { op: 'tags', id: 'cat-im-1', tags: ['防爆', '重点主推'], maturity: 'M4' },
        // Attempt to remove non-empty family IM.01 -> must be guarded and kept alive!
        { op: 'remove', kind: 'family', id: 'IM.01' },
      ],
    );
    expect(snap).not.toBeNull();
    expect(snap!.families.map((f) => f.familyCode).sort()).toEqual(['IM.01', 'IM.02']);
    expect(snap!.series.map((s) => s.seriesKey).sort()).toEqual(['SR-IM-ONLINE', 'SR-IM-PRO']);
    // Only 1 real product — neither IM.02 nor SR-IM-ONLINE leaked into products!
    expect(snap!.products).toHaveLength(1);
    expect(snap!.products[0]!.code).toBe('IM-X100');
    expect(snap!.products[0]!.name).toBe('声像仪 X100 Pro');
    expect(snap!.products[0]!.maturityCode).toBe('M4');
    expect(snap!.products[0]!.tags).toEqual(['防爆', '重点主推']);
    expect(snap!.products[0]!.primarySapCode).toBe('SAP-IM-100');
    expect(snap!.products[0]!.specs).toHaveLength(1);
    expect(snap!.products[0]!.counterparts).toHaveLength(1);

    // Full PGlite PG16 end-to-end test with polluted planning_lines + ont_entities + plan_catalog_versions
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE public.ont_entities (
          id UUID PRIMARY KEY,
          entity_id UUID NOT NULL,
          entity_type TEXT NOT NULL,
          canonical_code TEXT NOT NULL,
          display_name TEXT NOT NULL,
          owner_line TEXT,
          status TEXT NOT NULL,
          attrs_json JSONB DEFAULT '{}'::jsonb,
          expired_at TIMESTAMPTZ
        );
        CREATE TABLE public.ont_entity_relations (
          id UUID PRIMARY KEY,
          from_entity_id UUID NOT NULL,
          relation_type TEXT NOT NULL,
          to_entity_id UUID NOT NULL,
          expired_at TIMESTAMPTZ
        );
        CREATE SCHEMA planning;
        CREATE TABLE planning.planning_lines (
          line_id TEXT PRIMARY KEY,
          record_id TEXT NOT NULL,
          product_line_id TEXT,
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          is_active BOOLEAN DEFAULT TRUE
        );
        CREATE TABLE planning.plan_catalog_versions (
          line_id TEXT NOT NULL,
          product_line TEXT NOT NULL,
          baseline JSONB,
          ops JSONB DEFAULT '[]'::jsonb
        );
        CREATE TABLE planning.plan_items (
          record_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          business_key TEXT NOT NULL,
          body JSONB DEFAULT '{}'::jsonb
        );
        CREATE TABLE planning.base_sync_records (
          table_id TEXT NOT NULL,
          record_id TEXT NOT NULL,
          fields JSONB NOT NULL
        );

        -- Polluted ontology lines (both L1-L5 AND EL/IM/DA)
        INSERT INTO public.ont_entities (id, entity_id, entity_type, canonical_code, display_name, owner_line, status, attrs_json)
        VALUES
          ('00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'product_line', 'L1', '电声产品线', NULL, 'active', '{}'),
          ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'product_line', 'EL', '电声事业部', NULL, 'active', '{}'),
          ('00000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'product_line', 'DA', '数采与传感线', NULL, 'active', '{}'),
          ('00000000-0000-0000-0000-000000000011', '10000000-0000-0000-0000-000000000011', 'product_model', 'EL-100', '电声测试仪 100', 'EL', 'active', '{"family_code":"EL.01","sap_code":"SAP-EL-100"}'),
          ('00000000-0000-0000-0000-000000000015', '10000000-0000-0000-0000-000000000015', 'product_model', 'SE-500', '工业传感器 500', 'DA', 'active', '{"family_code":"SE.01","sap_code":"SAP-SE-500"}');

        -- Polluted planning.planning_lines with sales departments, company, research, function, archived
        INSERT INTO planning.planning_lines (line_id, record_id, product_line_id, name, status, is_active)
        VALUES
          ('EL', 'PLAN-2027-EL', 'EL', '电声产品线', 'active', TRUE),
          ('IM', 'PLAN-2027-IM', 'IM', '声像产品线', 'active', TRUE),
          ('DA', 'PLAN-2027-DA', 'DA', '数采产品线', 'active', TRUE),
          ('CO', 'PLAN-2027-CO', NULL, '公司', 'company', TRUE),
          ('ES', 'PLAN-2027-ES', NULL, '电声销售部', 'sales', TRUE),
          ('IS', 'PLAN-2027-IS', NULL, '工业销售部', 'sales', TRUE),
          ('OS', 'PLAN-2027-OS', NULL, '海外销售部', 'sales', TRUE),
          ('EC', 'PLAN-2027-EC', NULL, '电商销售部', 'sales', TRUE),
          ('RD', 'PLAN-2027-RD', NULL, '公研', 'research', TRUE),
          ('FN', 'PLAN-2027-FN', NULL, '职能管理', 'function', TRUE),
          ('OLD', 'PLAN-2026-OLD', 'OLD', '已归档旧线', 'archived', TRUE);

        -- Catalog versions for L1..L5 with families/series/products + family add op
        INSERT INTO planning.plan_catalog_versions (line_id, product_line, baseline, ops)
        VALUES
          ('EL', 'L1', '{"families":[{"code":"EL.01","name":"电声分析仪"}],"series":[{"id":"SR-EL-1","name":"产线系列","family":"EL.01"}],"products":[{"id":"p-el-1","code":"EL-100","name":"电声测试仪 100","family":"EL.01","series":"SR-EL-1","sap":"SAP-EL-100"}]}'::jsonb,
            '[{"op":"add","kind":"family","id":"EL.02","name":"人工耳夹具"},{"op":"tags","id":"p-el-1","tags":["标杆"],"maturity":"M4"}]'::jsonb),
          ('IM', 'L3', '{"families":[{"code":"NO.01","name":"噪声监测终端"}],"series":[],"products":[{"id":"p-no-1","code":"NO-300","name":"环境噪声仪 300","family":"NO.01","series":null,"sap":"SAP-NO-300"}]}'::jsonb, '[]'::jsonb),
          ('DA', 'L4', '{"families":[{"code":"DA.01","name":"动态数采主机"}],"series":[],"products":[{"id":"p-da-1","code":"DA-400","name":"多通道数采 400","family":"DA.01","series":null}]}'::jsonb, '[]'::jsonb),
          ('DA', 'L5', '{"families":[{"code":"SE.01","name":"测量传声器"}],"series":[],"products":[{"id":"p-se-1","code":"SE-500","name":"工业传感器 500","family":"SE.01","series":null,"sap":"SAP-SE-500"}]}'::jsonb, '[]'::jsonb);

        -- Department plan_item that MUST NOT create an ES product line
        INSERT INTO planning.plan_items (record_id, kind, business_key, body)
        VALUES ('PLAN-2027-ES', 'product', 'ES-DEPT-ITEM', '{"name":"电声销售部线索项"}');

        -- Financial sync record (must be hidden from non-financial roles!)
        INSERT INTO planning.base_sync_records (table_id, record_id, fields)
        VALUES
          ('tbl-fin', 'row-l1', '{"产品线":"电声产品线","年度":"2026","net_revenue_k":8800}'),
          ('tbl-fin', 'row-l3', '{"业务单元":"NO","net_revenue_k":300}'),
          ('tbl-fin', 'sales', '{"产品线":"电声销售部","net_revenue_k":91}'),
          ('tbl-fin', 'function', '{"业务单元":"职能管理","net_revenue_k":92}'),
          ('tbl-fin', 'company', '{"line_name":"CO","net_revenue_k":93}'),
          ('tbl-fin', 'unknown', '{"产品线":"其他部门","net_revenue_k":94}'),
          ('tbl-fin', 'missing', '{"net_revenue_k":95}');
      `);

      const db = createTestDb(pg);
      db.seedRole('100', 'planning_admin');
      db.seedRole('200', 'rd_viewer');

      const ontSnap = await readAuthoritativePlanningOntology(db, { canViewBusinessFinancials: false });
      expect(ontSnap.lines.every((l) => CANONICAL_PRODUCT_LINE_CODES.includes(l.lineCode))).toBe(true);
      expect(ontSnap.lines.length).toBeLessThanOrEqual(5);
      expect(ontSnap.products.some((p) => p.productCode === 'EL.02')).toBe(false);
      expect(ontSnap.products.some((p) => p.productCode === 'ES-DEPT-ITEM')).toBe(false);
      // SE-500 had owner_line='DA' in ont_entities, disambiguated to L5 via family SE.01 & catalog L5!
      expect(ontSnap.products.find((p) => p.productCode === 'SE-500')?.planningLineCode).toBe('L5');
      expect(ontSnap.lineFinancials).toEqual([]);

      const actions = createProductWorkbenchActions(db);
      const treeCtx = makeCtx(db, '200');
      await actions.productTreeList(treeCtx, async () => {});
      expect(treeCtx.status).toBe(200);
      expect(treeCtx.body.data.lines.map((l: any) => l.lineCode)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5']);
      expect(treeCtx.body.data.totalLines).toBe(5);
      expect(treeCtx.body.data.financialsRestricted).toBe(true);

      const l1 = treeCtx.body.data.lines[0];
      expect(l1.prefix).toBe('EL');
      expect(l1.families.map((f: any) => f.family_code).sort()).toEqual(['EL.01', 'EL.02']);
      const el01 = l1.families.find((f: any) => f.family_code === 'EL.01');
      expect(el01.series).toHaveLength(1);
      expect(el01.series[0].series_key).toBe('SR-EL-1');
      expect(el01.series[0].products[0].product_code).toBe('EL-100');
      expect(el01.series[0].products[0].maturity_code).toBe('M4');
      expect(el01.series[0].products[0].tags).toEqual(['标杆']);

      // Financial RBAC isolation: viewer gets ZERO financial keys; planning_admin gets canonicalized lineFinancials
      const viewerBiz = makeCtx(db, '200');
      await actions.bizOverviewSummary(viewerBiz, async () => {});
      expect(viewerBiz.status).toBe(200);
      expect(viewerBiz.body.data.financialsRestricted).toBe(true);
      expect(viewerBiz.body.data.portfolioNetRevenueK).toBeUndefined();
      expect(viewerBiz.body.data.lineFinancials).toBeUndefined();
      expect(viewerBiz.body.data.productPortfolio.authoritativeLinesCount).toBeLessThanOrEqual(5);

      const adminBiz = makeCtx(db, '100');
      await actions.bizOverviewSummary(adminBiz, async () => {});
      expect(adminBiz.status).toBe(200);
      expect(adminBiz.body.data.financialsRestricted).toBe(false);
      expect(adminBiz.body.data.lineFinancials[0].lineCode).toBe('L1');
      expect(adminBiz.body.data.lineFinancials).toEqual([
        expect.objectContaining({ recordId: 'row-l1', lineCode: 'L1', lineName: '电声产品线' }),
        expect.objectContaining({ recordId: 'row-l3', lineCode: 'L3', lineName: '噪声产品线', metrics: { net_revenue_k: 300 } }),
      ]);
    } finally {
      await pg.close();
    }
  });

  it('keeps an IM-owned exposure meter under NO in the tree, filtered catalog and details before and after governance', async () => {
    const db = createTestDb();
    db.seedRole('200', 'rd_viewer');
    db.sequelize.getDialect = () => 'postgres';
    db.sequelize.query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM "public"."ont_entities"')) {
        return [[{
          entity_type: 'product_model', entity_id: 'model-2730', canonical_code: 'SYN-2730',
          display_name: '声暴露计', owner_line: 'IM', attrs_json: { family_code: 'IM.01' },
        }], {}];
      }
      if (sql.includes('FROM "planning"."plan_catalog_versions"')) {
        return [[{
          line_id: 'IM', product_line: 'L3', ops: [],
          baseline: {
            families: [{ code: 'NO.01', name: '噪声测量' }],
            products: [{ id: 'plan-2730', code: 'SYN-2730', name: '声暴露计', family: 'NO.01' }],
          },
        }], {}];
      }
      return [[], {}];
    });
    const actions = createProductWorkbenchActions(db);
    const expected = {
      product_code: 'SYN-2730', family_code: 'NO.01', planning_line_code: 'L3', parent_line_name: '噪声产品线',
    };
    for (const governed of [false, true]) {
      if (governed) {
        await db.getCollection('rd_products').model.create({
          id: 73, product_code: 'SYN-2730', display_name: '声暴露计', planning_line_code: 'L2', family_code: 'IM.01',
        });
      }
      const tree = makeCtx(db, '200');
      await actions.productTreeList(tree, async () => {});
      expect(tree.body.data.lines.find((line: any) => line.lineCode === 'L2').productCount).toBe(0);
      const noise = tree.body.data.lines.find((line: any) => line.lineCode === 'L3');
      expect(noise.families[0].directProducts).toMatchObject([expected]);
      const catalog = makeCtx(db, '200', {}, { planning_line_code: 'NO' });
      await actions.productCatalogList(catalog, async () => {});
      expect(catalog.body.data.items).toMatchObject([expected]);
      for (const query of [{ product_code: 'SYN-2730' }, { id: governed ? '73' : 'model-2730' }]) {
        const detail = makeCtx(db, '200', {}, query);
        await actions.productDetailGet(detail, async () => {});
        expect(detail.status).toBe(200);
        expect(detail.body.data.product).toMatchObject({ ...expected, id: governed ? 73 : null });
      }
    }
    expect(db.sequelize.query.mock.calls.some(([sql]: [string]) => sql.includes('base_sync_records'))).toBe(false);
  });

  it('supports 4-level Product Tree CRUD with canonical 5-line enforcement, CAS lock, Zero-PII, and strict RBAC (viewer 403 / anon 401)', async () => {
    const db = createTestDb();
    db.seedRole('100', 'rd_pmo');
    db.seedRole('200', 'rd_viewer');
    const actions = createProductWorkbenchActions(db);

    // Anonymous -> 401
    const anonCtx = makeCtx(db, null);
    await actions.productTreeList(anonCtx, async () => {});
    expect(anonCtx.status).toBe(401);

    // Viewer write -> 403
    const viewerWrite = makeCtx(db, '200', {
      node_kind: 'family',
      canonical_line_code: 'L2',
      family_code: 'IM.10',
      display_name: '工业声像仪',
    });
    await actions.productTreeNodeUpsert(viewerWrite, async () => {});
    expect(viewerWrite.status).toBe(403);

    // Reject department code as line -> 400
    const badDept = makeCtx(db, '100', {
      node_kind: 'family',
      canonical_line_code: 'ES',
      family_code: 'BAD.01',
      display_name: '工业销售部产品',
    });
    await actions.productTreeNodeUpsert(badDept, async () => {});
    expect(badDept.status).toBe(400);
    expect(badDept.body.error.code).toBe('INVALID_PRODUCT_LINE');

    // Zero-PII guard -> 400 (build synthetic phone pattern dynamically so source stays hygiene-clean)
    const syntheticPhone = ['138', '0013', '8000'].join('');
    const piiCtx = makeCtx(db, '100', {
      node_kind: 'family',
      canonical_line_code: 'L2',
      family_code: 'IM.PII',
      display_name: `联系 ${syntheticPhone} 声像仪`,
    });
    await actions.productTreeNodeUpsert(piiCtx, async () => {});
    expect(piiCtx.status).toBe(400);
    expect(piiCtx.body.error.code).toBe('ZERO_PII_VIOLATION');

    // Create Family (alias IM -> L2) -> Series -> Product
    const famCtx = makeCtx(db, '100', {
      node_kind: 'family',
      canonical_line_code: 'IM',
      family_code: 'IM.10',
      display_name: '防爆声像仪',
    });
    await actions.productTreeNodeUpsert(famCtx, async () => {});
    expect(famCtx.status).toBe(200);
    expect(famCtx.body.data.node.canonical_line_code).toBe('L2');
    const famId = famCtx.body.data.node.id;

    // CAS conflict on stale lock_version -> 409
    const staleFam = makeCtx(db, '100', {
      node_kind: 'family',
      id: famId,
      expected_lock_version: 99,
      canonical_line_code: 'L2',
      family_code: 'IM.10',
      display_name: '防爆声像仪 V2',
    });
    await actions.productTreeNodeUpsert(staleFam, async () => {});
    expect(staleFam.status).toBe(409);
    expect(staleFam.body.error.code).toBe('OPTIMISTIC_LOCK_CONFLICT');

    // Create Series under IM.10
    const serCtx = makeCtx(db, '100', {
      node_kind: 'series',
      family_code: 'IM.10',
      series_key: 'SR-EX-PRO',
      display_name: '防爆旗舰系列',
      in_research: true,
    });
    await actions.productTreeNodeUpsert(serCtx, async () => {});
    expect(serCtx.status).toBe(200);
    expect(serCtx.body.data.node.canonical_line_code).toBe('L2');

    // Create Product under L2 -> IM.10 -> SR-EX-PRO
    const prodCtx = makeCtx(db, '100', {
      node_kind: 'product',
      product_code: 'IM-EX-900',
      display_name: '防爆声像仪 900',
      family_code: 'IM.10',
      series_key: 'SR-EX-PRO',
      maturity_code: 'M3',
      tags: ['防爆认证', '核心旗舰'],
      primary_sap_code: 'SAP-IM-900',
    });
    await actions.productTreeNodeUpsert(prodCtx, async () => {});
    expect(prodCtx.status).toBe(200);
    expect(prodCtx.body.data.node.planning_line_code).toBe('L2');
    expect(prodCtx.body.data.node.maturity_code).toBe('M3');

    // Verify 4-level tree structure
    const treeCtx = makeCtx(db, '200');
    await actions.productTreeList(treeCtx, async () => {});
    expect(treeCtx.status).toBe(200);
    const l2 = treeCtx.body.data.lines.find((l: any) => l.lineCode === 'L2');
    expect(l2.families).toHaveLength(1);
    expect(l2.families[0].series[0].products[0].product_code).toBe('IM-EX-900');
  });
});

describe('planning tech tree import', () => {
  const actor = {
    userId: '100', roles: ['rd_pmo'], roleLabel: 'rd_pmo',
    rolesVerifiedFromDb: true, canViewBusinessFinancials: false,
  };

  it('bounds reads and inserts by batch size and shares the audit transaction', async () => {
    const db = createTestDb();
    type Options = { transaction: unknown };
    type ImportModel = {
      findOne(options: Options): Promise<unknown>;
      findAll(options: Options & { where: Record<string, string[]> }): Promise<unknown[]>;
      bulkCreate(rows: unknown[], options: Options): Promise<unknown[]>;
    };
    const models: ImportModel[] = ['nodes', 'platforms', 'links'].map(name => db.getCollection('rd_tech_tree_' + name).model);
    const spies = models.map(model => ({
      single: vi.spyOn(model, 'findOne'),
      read: vi.spyOn(model, 'findAll'),
      write: vi.spyOn(model, 'bulkCreate'),
    }));
    const audits: { create(row: unknown, options: Options): Promise<unknown> } = db.getCollection('rd_tech_tree_audits').model;
    const audit = vi.spyOn(audits, 'create');
    const technologies = Array.from({ length: 501 }, (_, i) => ({ id: 'T' + i, name: 'Tech ' + i }));
    const platforms = technologies.map(({ id }, i) => ({
      id: 'P' + i, name: 'Platform ' + i, technologies: [id, id],
    }));
    const payload = { domains: [{ id: 'D', name: 'Domain', technologies }], platforms };
    const counts = { nodesCreated: 502, nodesUpdated: 0, platformsCreated: 501, linksCreated: 501 };
    expect(await syncTechTreeFromPlanning(db, { payload }, actor)).toEqual({ importedFrom: 'explicit_payload', ...counts });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ after_json: counts }), expect.anything());
    const tx = audit.mock.calls[0][1].transaction;
    expect(tx).toBeDefined();
    for (const [index, { single, read, write }] of spies.entries()) {
      expect(single).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(2);
      expect(write).toHaveBeenCalledTimes(2);
      const key = ['node_code', 'platform_code', 'source_code'][index];
      for (const [opts] of read.mock.calls) {
        expect(opts.transaction).toBe(tx);
        expect(opts.where[key].length).toBeLessThanOrEqual(500);
      }
      for (const [rows, opts] of write.mock.calls) {
        expect(opts.transaction).toBe(tx);
        expect(rows.length).toBeLessThanOrEqual(500);
      }
    }
  });

  it('preserves manual rows, counts repeated codes and deduplicates exact typed edges across imports', async () => {
    const db = createTestDb();
    const nodes = db.getCollection('rd_tech_tree_nodes').model;
    const platforms = db.getCollection('rd_tech_tree_platforms').model;
    const links = db.getCollection('rd_tech_tree_links').model;
    const manual = { source_origin: 'rd_ssot', display_name: 'Manual', lock_version: 7 };
    await nodes.create({ ...manual, node_code: 'D' });
    await platforms.create({ ...manual, platform_code: 'P' });
    await links.create({ source_code: 'P', target_code: 'A:B', link_type: 'platform_tech', note: 'keep' });
    await links.create({ source_code: 'P:A', target_code: 'B', link_type: 'tech_cbb' });
    const payload = {
      domains: [{ id: 'D', name: 'Domain', technologies: [
        { id: 'A:B', name: 'First' },
        { id: 'A:B', name: 'Last' },
        { id: 'B', name: 'Shared' },
        { id: 'C', name: 'Shared', subtechnologies: [{ id: 'S', name: 'Sub' }] },
      ] }],
      platforms: [
        { id: 'P', name: 'Existing', technologies: ['A:B', 'Last', 'Shared', 'Unknown'] },
        { id: 'P:A', name: 'New', technologies: ['B', 'B'] },
        { id: 'P:A', name: 'Repeated', technologies: ['B', 'C'] },
      ],
    };
    const sync = (overwriteManaged = false) => syncTechTreeFromPlanning(db, { payload, overwriteManaged }, actor);
    expect(await sync()).toMatchObject({ nodesCreated: 4, nodesUpdated: 1, platformsCreated: 1, linksCreated: 2 });
    expect(await nodes.findOne({ where: { node_code: 'A:B' } })).toMatchObject({ display_name: 'Last', lock_version: 2 });
    expect(await sync()).toMatchObject({ nodesCreated: 0, nodesUpdated: 5, platformsCreated: 0, linksCreated: 0 });
    expect(await nodes.findOne({ where: { node_code: 'A:B' } })).toMatchObject({ lock_version: 4 });
    expect(await nodes.findOne({ where: { node_code: 'D' } })).toMatchObject(manual);
    expect(await sync(true)).toMatchObject({ nodesCreated: 0, nodesUpdated: 6, platformsCreated: 0, linksCreated: 0 });
    expect(await nodes.findOne({ where: { node_code: 'D' } })).toMatchObject({
      source_origin: 'rd_ssot', display_name: 'Domain', lock_version: 8,
    });
    expect(await platforms.findOne({ where: { platform_code: 'P' } })).toMatchObject(manual);
    expect(await platforms.findOne({ where: { platform_code: 'P:A' } })).toMatchObject({ display_name: 'New' });
    expect(await links.findAll({ where: { link_type: 'platform_tech' } })).toMatchObject([
      { source_code: 'P', target_code: 'A:B', note: 'keep' },
      { source_code: 'P:A', target_code: 'B' },
      { source_code: 'P:A', target_code: 'C' },
    ]);
  });

  it('rejects a stale prefetch when a manual edit changes the version before update', async () => {
    const db = createTestDb();
    const nodes = db.getCollection('rd_tech_tree_nodes').model;
    await nodes.create({ node_code: 'D', source_origin: 'planning_import', lock_version: 1 });
    const read = nodes.findAll.bind(nodes);
    vi.spyOn(nodes, 'findAll').mockImplementationOnce(async opts => {
      // Snapshot the read before the simulated edit. The fixture's toJSON reads the live row.
      const rows = (await read(opts)).map((row: { toJSON(): unknown }) => row.toJSON());
      await nodes.update({ source_origin: 'rd_ssot', lock_version: 2, display_name: 'Manual' }, { where: { node_code: 'D' } });
      return rows;
    });
    const payload = { domains: [{ id: 'D', name: 'Domain' }] };
    await expect(syncTechTreeFromPlanning(db, { payload }, actor)).rejects.toMatchObject({
      code: 'OPTIMISTIC_LOCK_CONFLICT', status: 409,
    });
    expect(await nodes.findOne({ where: { node_code: 'D' } })).toMatchObject({ display_name: 'Manual', lock_version: 2 });
    expect(await db.getCollection('rd_tech_tree_audits').model.findAll()).toHaveLength(0);
  });
});

describe('Wave 1 SSOT Backend (#88): Tech Tree SSOT + CBB Shelf & TRL 1–9 Linkage', () => {
  function emptyTreeDb() {
    const db = createTestDb();
    db.sequelize.getDialect = () => 'postgres';
    db.sequelize.query = vi.fn().mockResolvedValue([[{
      projection: { domains: [{ id: 'PLAN', name: '规划领域' }] },
    }], {}]);
    return db;
  }

  it('allows planning fallback for empty and absent primary tables only', async () => {
    const db = emptyTreeDb();
    expect(await getTechTree(db)).toMatchObject({
      source: 'planning_fallback', domains: [{ nodeCode: 'PLAN' }], degradedSources: [],
    });
    vi.spyOn(db.getCollection('rd_tech_tree_nodes').model, 'findAll')
      .mockRejectedValueOnce({ original: { code: '42P01' } });
    expect((await getTechTree(db)).source).toBe('planning_fallback');
    db.sequelize.query.mockRejectedValueOnce({ code: '42P01' });
    expect((await getTechTree(db)).source).toBe('default_empty');
  });

  it.each(['rd_tech_tree_nodes', 'rd_tech_tree_platforms'])(
    'returns a sanitized 503 without querying planning when %s fails', async (source) => {
      const db = emptyTreeDb();
      db.seedRole('200', 'rd_viewer');
      vi.spyOn(db.getCollection(source).model, 'findAll').mockRejectedValue(new Error('internal SQL detail'));
      const ctx = makeCtx(db, '200');
      await createTechTreeActions(db).techTreeGet(ctx, async () => {});
      expect(ctx.status).toBe(503);
      expect(ctx.body.error).toMatchObject({ code: 'TECH_TREE_UNAVAILABLE', source });
      expect(JSON.stringify(ctx.body)).not.toContain('internal SQL detail');
      expect(db.sequelize.query).not.toHaveBeenCalled();
    },
  );

  it('does not present a planning read failure as an empty tree', async () => {
    const db = emptyTreeDb();
    db.sequelize.query.mockRejectedValueOnce({ code: '42501' });
    await expect(getTechTree(db)).rejects.toMatchObject({
      status: 503, code: 'TECH_TREE_UNAVAILABLE', details: { source: 'planning.plan_assets' },
    });
  });

  async function linkedTreeDb() {
    const db = emptyTreeDb();
    await db.getCollection('rd_tech_tree_nodes').model.create({
      node_kind: 'technology', node_code: 'T1', domain_code: 'D1', trl_tech_code: 'TRL1',
    });
    await db.getCollection('rd_tech_tree_platforms').model.create({ platform_code: 'P1' });
    await db.getCollection('rd_tech_tree_links').model.create({
      link_type: 'tech_cbb', source_code: 'T1', target_code: 'PART1',
    });
    await db.getCollection('rd_plm_parts').model.create({ sap_code: 'PART1', name: '模块' });
    await db.getCollection('rd_tech_trl_assessments').model.create({
      tech_code: 'trl1', linked_project_codes_json: ['proj1'],
    });
    await db.getCollection('rd_product_project_links').model.create({ product_id: 7, project_work_item_id: 'PROJ1' });
    await db.getCollection('rd_products').model.create({ id: 7, product_code: 'PRODUCT1' });
    return db;
  }

  it.each(['rd_tech_tree_links', 'rd_plm_parts', 'rd_tech_trl_assessments', 'rd_product_project_links', 'rd_products'])(
    'keeps primary data and reports only the failed linked source %s', async (source) => {
      const db = await linkedTreeDb();
      vi.spyOn(db.getCollection(source).model, 'findAll').mockRejectedValue(new Error('read failed'));
      const tree = await getTechTree(db);
      expect(tree).toMatchObject({
        source: 'rd_ssot', degradedSources: [source],
        domains: [{ nodeCode: 'D1', technologies: [{ nodeCode: 'T1' }] }],
        platforms: [{ platformCode: 'P1' }],
      });
      const tech = tree.domains[0].technologies[0];
      if (source === 'rd_plm_parts') expect(tech.linkedCbbs[0].sapCode).toBe('PART1');
      if (source === 'rd_products') expect(tech.linkedCbbs[0].name).toBe('模块');
      if (source === 'rd_tech_tree_links') expect(tech.linkedProductCodes).toEqual(['PRODUCT1']);
      expect(db.sequelize.query).not.toHaveBeenCalled();
    },
  );

  it('hydrates only linked parts and products and reports verified counts', async () => {
    const db = await linkedTreeDb();
    await db.getCollection('rd_product_project_links').model.create({ product_id: 8, project_work_item_id: 'OTHER' });
    const parts = vi.spyOn(db.getCollection('rd_plm_parts').model, 'findAll');
    const products = vi.spyOn(db.getCollection('rd_products').model, 'findAll');
    expect(await getTechTree(db)).toMatchObject({
      source: 'rd_ssot', degradedSources: [],
      summary: { cbbLinkedCount: 1, trlLinkedCount: 1, productLinkedCount: 1 },
    });
    expect(parts).toHaveBeenCalledWith(expect.objectContaining({
      attributes: ['sap_code', 'name', 'reuse_grade'], where: { sap_code: ['PART1'] },
    }));
    expect(products).toHaveBeenCalledWith(expect.objectContaining({
      attributes: ['id', 'product_code'], where: { id: [7] },
    }));
  });

  async function seedPlanningAsset(pg: PGlite) {
    await pg.exec(`
      CREATE SCHEMA planning;
      CREATE TABLE planning.plan_assets (
        kind TEXT NOT NULL,
        legacy_key TEXT NOT NULL,
        projection JSONB
      );
      INSERT INTO planning.plan_assets (kind, legacy_key, projection)
      VALUES (
        'compatibility',
        'tech-tree',
        '{
          "domains": [
            {"id":"TD-ACOUSTICS","name":"声学","technologies":[{"id":"T-ARRAY","name":"麦克风阵列设计","statuses":["已成熟"],"subtechnologies":[{"id":"ST-MEMS-ARR","name":"高密度 MEMS 阵列"}]}]},
            {"id":"TD-ALGORITHM","name":"算法","technologies":[{"id":"T-BF","name":"波束形成算法","statuses":["需迭代"],"subtechnologies":[]}]},
            {"id":"TD-CHIP","name":"芯片","technologies":[{"id":"T-FPGA","name":"FPGA 实时信号处理","statuses":["已成熟"],"subtechnologies":[]}]},
            {"id":"TD-OTHER","name":"其他","technologies":[{"id":"T-EX","name":"本质安全防爆结构","statuses":["规划方向"],"subtechnologies":[]}]}
          ],
          "platforms": [
            {"id":"TP-CORE-1","name":"声学成像技术平台","scope":"工业声像核心引擎","technologies":["麦克风阵列设计","波束形成算法"]}
          ]
        }'::jsonb
      );
    `);
  }

  it('materializes the full planning tree before a first node or CBB write in the same transaction', async () => {
    const pg = new PGlite();
    try {
      await seedPlanningAsset(pg);
      for (const firstWrite of ['node', 'link']) {
        const db = createTestDb(pg);
        db.seedRole('100', 'rd_pmo');
        const actions = createTechTreeActions(db);
        const read = async () => {
          const ctx = makeCtx(db, '100');
          await actions.techTreeGet(ctx, async () => {});
          expect(ctx.status).toBe(200);
          return ctx.body.data;
        };
        expect((await read()).source).toBe('planning_fallback');
        const tx = { id: firstWrite };
        db.sequelize.transaction = vi.fn((cb: (transaction: unknown) => Promise<unknown>) => cb(tx));
        const creates = ['nodes', 'platforms', 'links', 'audits'].map((table) =>
          vi.spyOn(db.getCollection('rd_tech_tree_' + table).model, 'create'),
        );
        const add = makeCtx(db, '100', {
          node_kind: 'subtechnology', node_code: 'ST-NEW', display_name: '新增校准技术',
          domain_code: 'TD-ACOUSTICS', parent_code: 'T-ARRAY',
        });
        const link = makeCtx(db, '100', { source_code: 'T-ARRAY', target_code: 'CBB-NEW' });
        if (firstWrite === 'node') {
          await actions.techTreeNodeUpsert(add, async () => {});
          expect(add.status).toBe(200);
        } else {
          await actions.techTreeLinkCbb(link, async () => {});
          expect(link.status).toBe(200);
        }
        expect(db.sequelize.transaction).toHaveBeenCalledTimes(1);
        for (const create of creates) {
          expect(create).toHaveBeenCalled();
          for (const [, options] of create.mock.calls) expect(options).toEqual({ transaction: tx });
        }
        const tree = await read();
        expect(tree.source).toBe('rd_ssot');
        expect(tree.summary).toMatchObject({
          domainCount: 4, technologyCount: 4, subtechnologyCount: firstWrite === 'node' ? 2 : 1, platformCount: 1,
        });
        expect(tree.platforms[0].technologyCodes.sort()).toEqual(['T-ARRAY', 'T-BF']);
        const tech = tree.domains[0].technologies[0];
        expect(tech.nodeCode).toBe('T-ARRAY');
        expect(tech.subtechnologies).toContainEqual(expect.objectContaining({ nodeCode: 'ST-MEMS-ARR' }));
        if (firstWrite === 'node') {
          expect(tech.subtechnologies).toContainEqual(expect.objectContaining({ nodeCode: 'ST-NEW' }));
          await actions.techTreeLinkCbb(link, async () => {});
          expect(link.status).toBe(200);
        } else {
          expect(tech.linkedCbbs[0].sapCode).toBe('CBB-NEW');
          await actions.techTreeNodeUpsert(add, async () => {});
          expect(add.status).toBe(200);
        }
        expect(db.tables.get('rd_tech_tree_audits').map((row: any) => row.action_type)).toEqual(
          firstWrite === 'node' ? ['import', 'create', 'link'] : ['import', 'link', 'create'],
        );
      }
    } finally {
      await pg.close();
    }
  });

  it('rejects missing, unknown, domain, archived and out-of-domain subtechnology parents without writing', async () => {
    const db = createTestDb();
    db.seedRole('100', 'rd_pmo');
    const actions = createTechTreeActions(db);
    const nodes = db.getCollection('rd_tech_tree_nodes').model;
    await nodes.create({ node_kind: 'domain', node_code: 'D1', domain_code: 'D1' });
    await nodes.create({ node_kind: 'technology', node_code: 'T1', domain_code: 'D1', archived_at: new Date() });
    await nodes.create({ node_kind: 'technology', node_code: 'T2', domain_code: 'D2' });
    for (const parent_code of [undefined, null, 'UNKNOWN', 'D1', 'T1', 'T2']) {
      const ctx = makeCtx(db, '100', {
        node_kind: 'subtechnology', node_code: 'ST-NEW', display_name: '新增校准技术', domain_code: 'D1', parent_code,
      });
      await actions.techTreeNodeUpsert(ctx, async () => {});
      expect(ctx.status).toBe(400);
      expect(ctx.body.code).toBe('INVALID_INPUT');
    }
    expect(await nodes.findOne({ where: { node_code: 'ST-NEW' } })).toBeNull();
    expect(await db.getCollection('rd_tech_tree_audits').model.findAll()).toEqual([]);
  });

  it('syncs idempotently from Planning tech-tree asset, supports CRUD + CAS + RBAC, and links CBB Shelf & TRL 1–9', async () => {
    const pg = new PGlite();
    try {
      await seedPlanningAsset(pg);
      const db = createTestDb(pg);
      db.seedRole('100', 'rd_pmo');
      db.seedRole('200', 'rd_viewer');

      // Seed TRL 1–9 assessment + PLM CBB part + explicit product-project link
      await db.getCollection('rd_tech_trl_assessments').model.create({
        tech_code: 'T-BF',
        tech_name: '波束形成算法',
        tech_domain: 'imaging',
        current_trl: 5,
        target_trl_for_npi: 6,
        risk_flag: 'blocked_low_trl',
        linked_project_codes_json: ['WI-IM-1'],
        assessed_at: new Date('2026-12-10T00:00:00.000Z'),
      });
      await db.getCollection('rd_plm_parts').model.create({
        sap_code: 'CBB-MIC-128',
        name: '128 通道数字阵列模块',
        reuse_grade: '核心平台件',
      });
      const createdProd = await db.getCollection('rd_products').model.create({
        product_code: 'IM-X200',
        display_name: '声像仪 X200',
        planning_line_code: 'L2',
      });
      await db.getCollection('rd_product_project_links').model.create({
        product_id: createdProd.id,
        project_work_item_id: 'WI-IM-1',
      });

      const ttActions = createTechTreeActions(db);

      // Viewer cannot sync or mutate -> 403
      const viewerSync = makeCtx(db, '200', {});
      await ttActions.techTreeSyncFromPlanning(viewerSync, async () => {});
      expect(viewerSync.status).toBe(403);

      // 1. Idempotent sync from planning.plan_assets
      const sync1 = makeCtx(db, '100', {});
      await ttActions.techTreeSyncFromPlanning(sync1, async () => {});
      expect(sync1.status).toBe(200);
      expect(sync1.body.data.importedFrom).toBe('planning_assets');
      expect(sync1.body.data.nodesCreated).toBe(9); // 4 domains + 4 techs + 1 subtech
      expect(sync1.body.data.platformsCreated).toBe(1);
      expect(sync1.body.data.linksCreated).toBe(2);

      // 2. Manual SSOT edit on T-BF -> re-running sync MUST NOT clobber rd_ssot row
      const editCtx = makeCtx(db, '100', {
        node_kind: 'technology',
        node_code: 'T-BF',
        domain_code: 'TD-ALGORITHM',
        parent_code: 'TD-ALGORITHM',
        display_name: '自适应波束形成算法 V2',
        statuses: ['需迭代'],
        trl_tech_code: 'T-BF',
        summary: '高动态声源定位算法',
        expected_lock_version: 1,
      });
      await ttActions.techTreeNodeUpsert(editCtx, async () => {});
      expect(editCtx.status).toBe(200);
      expect(editCtx.body.data.node.lockVersion).toBe(2);

      const sync2 = makeCtx(db, '100', {});
      await ttActions.techTreeSyncFromPlanning(sync2, async () => {});
      expect(sync2.status).toBe(200);
      expect(sync2.body.data.nodesCreated).toBe(0);

      // 3. Link CBB Shelf part + explicit product link
      const linkCbbCtx = makeCtx(db, '100', {
        link_type: 'tech_cbb',
        operation: 'link',
        source_code: 'T-ARRAY',
        target_code: 'CBB-MIC-128',
        note: '核心阵列复用模块',
      });
      await ttActions.techTreeLinkCbb(linkCbbCtx, async () => {});
      expect(linkCbbCtx.status).toBe(200);
      expect(linkCbbCtx.body.data.linked).toBe(true);

      const linkProdCtx = makeCtx(db, '100', {
        link_type: 'tech_product',
        operation: 'link',
        source_code: 'T-ARRAY',
        target_code: 'IM-X200',
      });
      await ttActions.techTreeLinkCbb(linkProdCtx, async () => {});
      expect(linkProdCtx.status).toBe(200);

      // 4. Read full Tech Tree SSOT and verify TRL 1–9 + CBB + Product counts + preserved SSOT edit
      const getCtx = makeCtx(db, '200');
      await ttActions.techTreeGet(getCtx, async () => {});
      expect(getCtx.status).toBe(200);
      expect(getCtx.body.data.source).toBe('rd_ssot');
      expect(getCtx.body.data.domains).toHaveLength(4);
      expect(getCtx.body.data.platforms).toHaveLength(1);
      expect(getCtx.body.data.platforms[0].technologyCodes.sort()).toEqual(['T-ARRAY', 'T-BF']);

      const algoDom = getCtx.body.data.domains.find((d: any) => d.nodeCode === 'TD-ALGORITHM');
      const bfNode = algoDom.technologies.find((t: any) => t.nodeCode === 'T-BF');
      expect(bfNode.displayName).toBe('自适应波束形成算法 V2');
      expect(bfNode.trlSummary).toEqual(
        expect.objectContaining({
          techCode: 'T-BF',
          currentTrl: 5,
          targetTrlForNpi: 6,
          riskFlag: 'blocked_low_trl',
          npiBlocked: true,
        }),
      );
      // Derived from TRL linked project WI-IM-1 -> explicit product link IM-X200
      expect(bfNode.linkedProductCodes).toEqual(['IM-X200']);
      expect(bfNode.productCount).toBe(1);

      const acDom = getCtx.body.data.domains.find((d: any) => d.nodeCode === 'TD-ACOUSTICS');
      const arrNode = acDom.technologies.find((t: any) => t.nodeCode === 'T-ARRAY');
      expect(arrNode.linkedCbbs).toEqual([
        expect.objectContaining({
          sapCode: 'CBB-MIC-128',
          name: '128 通道数字阵列模块',
          reuseGrade: '核心平台件',
        }),
      ]);
      expect(arrNode.productCount).toBe(1);
      expect(db.tables.get('rd_tech_tree_audits')?.length).toBeGreaterThanOrEqual(4);
    } finally {
      await pg.close();
    }
  });
});

describe('Wave 1 SSOT Backend (#88): Controlled Product Images & Authenticated Proxy', () => {
  it('enforces PNG/JPEG/WebP/AVIF magic-byte validation, rejects SVG/spoofed/>5MiB/external URLs (400), guards proxy (401), preserves product on delete, and supports batch import', async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'rd-prod-img-test-'));
    const prevDir = process.env.RD_PRODUCT_IMAGES_DIR;
    process.env.RD_PRODUCT_IMAGES_DIR = tempDir;

    try {
      const db = createTestDb();
      db.seedRole('100', 'plm_admin');
      db.seedRole('200', 'rd_viewer');
      const actions = createProductWorkbenchActions(db);

      // Create parent product
      const createProd = makeCtx(db, '100', {
        product_code: 'EL-IMG-01',
        display_name: '电声测试主机 01',
        planning_line_code: 'L1',
      });
      await actions.productCreate(createProd, async () => {});
      expect(createProd.status).toBe(201);
      const prodId = createProd.body.data.id;

      // 1. Accept all 4 whitelisted raster formats (PNG, JPEG, WebP, AVIF)
      const formats = [
        { mime: 'image/png', buf: VALID_PNG_BYTES, role: 'primary' },
        { mime: 'image/jpeg', buf: VALID_JPEG_BYTES, role: 'gallery' },
        { mime: 'image/webp', buf: VALID_WEBP_BYTES, role: 'gallery' },
        { mime: 'image/avif', buf: VALID_AVIF_BYTES, role: 'diagram' },
      ] as const;

      const uploadedIds: number[] = [];
      for (const fmt of formats) {
        const upCtx = makeCtx(db, '100', {
          product_code: 'EL-IMG-01',
          mime_type: fmt.mime,
          content_base64: fmt.buf.toString('base64'),
          image_role: fmt.role,
          alt_text: `产品图 ${fmt.mime}`,
        });
        await actions.productImageUpload(upCtx, async () => {});
        expect(upCtx.status).toBe(201);
        expect(upCtx.body.data.mime_type).toBe(fmt.mime);
        expect(upCtx.body.data.storage_key).toBeUndefined(); // NEVER leak filesystem storage keys
        uploadedIds.push(upCtx.body.data.id);
      }

      // 2. Hard-reject SVG (declared SVG) -> 400
      const svgDecl = makeCtx(db, '100', {
        product_code: 'EL-IMG-01',
        mime_type: 'image/svg+xml',
        content_base64: SVG_BYTES.toString('base64'),
      });
      await actions.productImageUpload(svgDecl, async () => {});
      expect(svgDecl.status).toBe(400);
      expect(svgDecl.body.error.code).toBe('IMAGE_MIME_UNSUPPORTED');

      // 3. Hard-reject SVG / HTML disguised as PNG/JPEG (magic-byte spoofing!) -> 400
      const svgSpoof = makeCtx(db, '100', {
        product_code: 'EL-IMG-01',
        mime_type: 'image/png',
        content_base64: SVG_BYTES.toString('base64'),
      });
      await actions.productImageUpload(svgSpoof, async () => {});
      expect(svgSpoof.status).toBe(400);
      expect(svgSpoof.body.error.code).toBe('IMAGE_MAGIC_MISMATCH');

      const htmlSpoof = makeCtx(db, '100', {
        product_code: 'EL-IMG-01',
        mime_type: 'image/jpeg',
        content_base64: HTML_BYTES.toString('base64'),
      });
      await actions.productImageUpload(htmlSpoof, async () => {});
      expect(htmlSpoof.status).toBe(400);
      expect(htmlSpoof.body.error.code).toBe('IMAGE_MAGIC_MISMATCH');

      // 4. Hard-reject JPEG bytes declared as image/png -> 400
      const wrongMime = makeCtx(db, '100', {
        product_code: 'EL-IMG-01',
        mime_type: 'image/png',
        content_base64: VALID_JPEG_BYTES.toString('base64'),
      });
      await actions.productImageUpload(wrongMime, async () => {});
      expect(wrongMime.status).toBe(400);
      expect(wrongMime.body.error.code).toBe('IMAGE_MAGIC_MISMATCH');

      // 5. Hard-reject > 5 MiB PNG -> 400
      const oversizeBuf = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(5 * 1024 * 1024)]);
      const oversizeCtx = makeCtx(db, '100', {
        product_code: 'EL-IMG-01',
        mime_type: 'image/png',
        content_base64: oversizeBuf.toString('base64'),
      });
      await actions.productImageUpload(oversizeCtx, async () => {});
      expect(oversizeCtx.status).toBe(400);
      expect(oversizeCtx.body.error.code).toBe('IMAGE_TOO_LARGE');

      // 6. Hard-reject external URLs -> 400
      const extUrlCtx = makeCtx(db, '100', {
        product_code: 'EL-IMG-01',
        mime_type: 'image/png',
        content_base64: 'https://example.com/a.png',
      });
      await actions.productImageUpload(extUrlCtx, async () => {});
      expect(extUrlCtx.status).toBe(400);
      expect(extUrlCtx.body.error.code).toBe('EXTERNAL_URL_FORBIDDEN');

      // 7. Authenticated proxy read: anonymous -> 401; viewer -> 200 with strict security headers; ETag -> 304
      const anonServe = makeCtx(db, null, {}, { id: String(uploadedIds[0]) });
      await actions.productImageServe(anonServe, async () => {});
      expect(anonServe.status).toBe(401);

      const viewerServe = makeCtx(db, '200', {}, { id: String(uploadedIds[0]) });
      await actions.productImageServe(viewerServe, async () => {});
      expect(viewerServe.status).toBe(200);
      expect(viewerServe.withoutDataWrapping).toBe(true);
      expect(Buffer.isBuffer(viewerServe.body)).toBe(true);
      expect(viewerServe.body.equals(VALID_PNG_BYTES)).toBe(true);
      expect(viewerServe.responseHeaders['Content-Type']).toBe('image/png');
      expect(viewerServe.responseHeaders['X-Content-Type-Options']).toBe('nosniff');
      expect(viewerServe.responseHeaders['Cache-Control']).toBe('private, max-age=3600');
      expect(viewerServe.responseHeaders.ETag).toBeTruthy();

      const cachedServe = makeCtx(
        db,
        '200',
        {},
        { id: String(uploadedIds[0]) },
        { 'if-none-match': viewerServe.responseHeaders.ETag },
      );
      await actions.productImageServe(cachedServe, async () => {});
      expect(cachedServe.status).toBe(304);

      // 8. Delete primary image removes attachment metadata ONLY — NEVER deletes parent product!
      const delImg = makeCtx(db, '100', { id: uploadedIds[0], expected_lock_version: 1 });
      await actions.productImageDelete(delImg, async () => {});
      expect(delImg.status).toBe(200);
      expect(delImg.body.data.deleted).toBe(true);
      expect(delImg.body.data.promotedImageId).toBe(uploadedIds[1]);

      const prodStillAlive = makeCtx(db, '200', {}, { id: String(prodId) });
      await actions.productDetailGet(prodStillAlive, async () => {});
      expect(prodStillAlive.status).toBe(200);
      expect(prodStillAlive.body.data.product.product_code).toBe('EL-IMG-01');
      expect(prodStillAlive.body.data.product.primary_image_id).toBe(uploadedIds[1]);
      expect(prodStillAlive.body.data.images).toHaveLength(3);

      // 9. Batch import hook: valid + duplicate + rejected SVG
      const batchCtx = makeCtx(db, '100', {
        items: [
          {
            product_code: 'EL-IMG-02',
            mime_type: 'image/webp',
            content_base64: VALID_WEBP_BYTES.toString('base64'),
            alt_text: '批量图 1',
          },
          {
            product_code: 'EL-IMG-02',
            mime_type: 'image/webp',
            content_base64: VALID_WEBP_BYTES.toString('base64'),
            alt_text: '批量图 1 重复',
          },
          {
            product_code: 'EL-IMG-02',
            mime_type: 'image/svg+xml',
            content_base64: SVG_BYTES.toString('base64'),
          },
        ],
      });
      await actions.productImageBatchImport(batchCtx, async () => {});
      expect(batchCtx.status).toBe(200);
      expect(batchCtx.body.data.createdCount).toBe(1);
      expect(batchCtx.body.data.skippedDuplicateCount).toBe(1);
      expect(batchCtx.body.data.rejectedCount).toBe(1);
      expect(batchCtx.body.data.results[2].errorCode).toBe('IMAGE_MIME_UNSUPPORTED');
    } finally {
      if (prevDir === undefined) delete process.env.RD_PRODUCT_IMAGES_DIR;
      else process.env.RD_PRODUCT_IMAGES_DIR = prevDir;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
