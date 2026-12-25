const sampleNumber = '139' + '0'.repeat(8);
const sampleOpen = 'ou_' + 'a'.repeat(20);
const sampleUnion = 'on_' + 'b'.repeat(20);
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { SapPlmSyncBatchInputSchema, syncSapPlmBatch } from '../src/server/sap-plm-service';

vi.mock('@nocobase/server', () => {
  class MockPlugin {
    app: any;
    db: any;
    options: any;
    constructor(app: any, options?: any) {
      this.app = app;
      this.db = app.db;
      this.options = options ?? {};
    }
  }
  return { Plugin: MockPlugin };
});

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { getBom } from '../src/server/plm/bom-service';
import { mapPartRow } from '../src/server/plm/common';
import { CATALOG_DDL } from '../src/server/part-catalog/schema';
import {
  PluginRdWorkbenchServer,
  RD_PLM_SCALE_INDEX_STATEMENTS,
  scanZeroPiiStrict,
} from '../src/server/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v) ? !v.includes(row[k]) : row[k] !== v) return false;
  }
  return true;
}

function createMockDb() {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const rolesUsersRows: Array<{ userId: string | number; roleName: string }> = [];
  const executedSqls: string[] = [];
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
      async findAll(options: Record<string, any> = {}) {
        let rows = getRows().filter((r) => matchesWhere(r, options.where));
        if (Array.isArray(options.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of options.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av instanceof Date && bv instanceof Date) {
                return (av.getTime() - bv.getTime()) * mult;
              }
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        if (typeof options.limit === 'number') {
          rows = rows.slice(0, options.limit);
        }
        return rows.map(wrap);
      },
      async findOne(options: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, options.where));
        return found ? wrap(found) : null;
      },
      async count(options: Record<string, any> = {}) {
        return getRows().filter((r) => matchesWhere(r, options.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async bulkCreate(items: Array<Record<string, any>>) {
        const created: any[] = [];
        for (const item of items) {
          created.push(await this.create(item));
        }
        return created;
      },
      async update(values: Record<string, any>, options: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, options.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count++;
          }
        }
        return [count];
      },
      async destroy(options: Record<string, any> = {}) {
        const rows = getRows();
        const kept = rows.filter((r) => !matchesWhere(r, options.where));
        const removed = rows.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  return {
    sequelize: {
      async query(sql: string) {
        executedSqls.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        const tx = { LOCK: { UPDATE: 'UPDATE' } };
        try {
          return await fn(tx);
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
          throw err;
        }
      },
    },
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers') {
        return {
          async find(options: { filter?: { userId?: string | number } } = {}) {
            const uid = options.filter?.userId;
            return rolesUsersRows
              .filter((r) => uid === undefined || String(r.userId) === String(uid))
              .map((r) => ({ ...r, toJSON: () => ({ ...r }) }));
          },
        };
      }
      return undefined;
    },
    async sync() {},
    _collections: collections,
    _tables: tables,
    _rolesUsers: rolesUsersRows,
    _executedSqls: executedSqls,
  };
}

function createMockApp(db: any) {
  const resources = new Map<string, Record<string, any>>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: unknown }> = [];

  return {
    db,
    resourcer: {
      define(def: { name: string; actions: Record<string, any> }) {
        resources.set(def.name, def.actions);
      },
    },
    acl: {
      allow(resource: string, actions: string | string[], condition?: unknown) {
        aclRules.push({
          resource,
          actions: Array.isArray(actions) ? actions : [actions],
          condition,
        });
      },
    },
    log: { info() {}, warn() {}, error() {} },
    async invokeAction(
      actionName: string,
      opts: {
        method?: string;
        query?: Record<string, string>;
        body?: Record<string, unknown>;
        headers?: Record<string, string>;
        user?: { id: string | number; nickname?: string; username?: string; roles?: string[] };
        role?: string;
        authCheck?: () => Promise<any>;
      } = {},
    ) {
      const handler = resources.get('plmWorkbench')?.[actionName];
      if (!handler) throw new Error(`Action not found: plmWorkbench:${actionName}`);
      const ctx: any = {
        action: { params: { values: opts.body, ...(opts.query ?? {}) } },
        request: {
          method: opts.method ?? 'GET',
          query: opts.query ?? {},
          body: opts.body ?? {},
          headers: opts.headers ?? {},
        },
        headers: opts.headers ?? {},
        state: {
          currentUser: opts.user ? { roles: ['rd_engineer'], ...opts.user } : opts.user,
          currentRole: opts.role ?? (opts.user ? opts.user.roles?.[0] ?? 'rd_engineer' : undefined),
          ...(opts.role
            ? { currentRoles: [opts.role] }
            : opts.user
              ? { currentRoles: opts.user.roles ?? ['rd_engineer'] }
              : {}),
        },
        auth: opts.authCheck ? { check: opts.authCheck } : undefined,
        status: 200,
        body: undefined,
        withoutDataWrapping: false,
        db,
      };
      // Real NocoBase dataWrapping middleware simulator
      await handler(ctx, async () => {
        if (!ctx.withoutDataWrapping && ctx.body && typeof ctx.body === 'object') {
          if ('rows' in ctx.body) {
            ctx.body = { data: ctx.body.rows, meta: { count: ctx.body.count } };
          } else {
            ctx.body = { data: ctx.body };
          }
        }
      });
      const unwrapped =
        ctx.body && typeof ctx.body === 'object' && 'data' in ctx.body ? ctx.body.data : ctx.body;
      return {
        status: ctx.status,
        withoutDataWrapping: ctx.withoutDataWrapping,
        rawBody: ctx.body,
        body: unwrapped,
      };
    },
    _resources: resources,
    _aclRules: aclRules,
  };
}

describe('SAP S/4HANA Real-Scale PLM Sync, Multi-Level Explosion, Where-Used & dataWrapping Fix', () => {
  let db: any;
  let app: any;
  let plugin: PluginRdWorkbenchServer;
  const savedEnv = { ...process.env };

  beforeEach(async () => {
    process.env = { ...savedEnv };
    process.env.RD_SYNC_TOKEN = 'sap-sync-secret-99999';
    process.env.RD_HUB_SUMMARY_TOKEN = 'hub-secret-88888';

    db = createMockDb();
    db._rolesUsers.push({ userId: 1, roleName: 'rd_engineer' });
    app = createMockApp(db);
    plugin = new PluginRdWorkbenchServer(app as any);
    await plugin.load();
    await plugin.afterEnable();
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('creates all 15 scale indexes idempotently, defaults plmOverview/plmBom to real sap_live FERT BOMs, and sets withoutDataWrapping=true', async () => {
    expect(db._collections.size).toBe(118);
    expect(db._collections.has('rd_plm_bom_headers')).toBe(true);
    for (const stmt of RD_PLM_SCALE_INDEX_STATEMENTS) {
      expect(db._executedSqls).toContain(stmt);
    }

    // With zero sap_live BOMs, plmOverview.defaultSapBom is null and bomSummaries is empty (zero fake demo BOMs!)
    const emptyOv = await app.invokeAction('plmOverview', { user: { id: 1 } });
    expect(emptyOv.status).toBe(200);
    expect(emptyOv.body.defaultSapBom).toBeNull();
    expect(emptyOv.body.bomSummaries).toEqual([]);
    expect(emptyOv.body.boms).toEqual([]);

    // Sync two FERT finished-goods BOMs (different item counts) and one HALB semi-finished BOM
    const authHeader = { Authorization: 'Bearer sap-sync-secret-99999' };
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-default-FERT',
        items: [
          { sapCode: '50010001001', name: '便携声学分析仪标准版', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: '50010002001', name: '旗舰示例相机完整版', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: '50060001001', name: '阵列采集半成品模块', productType: 'HALB', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: '50040001001', name: '数字 MEMS 传感器芯片', productType: 'ROH', baseUnit: 'PCS', plants: ['1000'] },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'sap-default-FERT',
        items: [
          {
            bomKey: '50060001001::1000::1::01',
            material: '50060001001',
            materialName: '阵列采集半成品模块',
            productType: 'HALB',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 40,
          },
          {
            bomKey: '50010001001::1000::1::01',
            material: '50010001001',
            materialName: '便携声学分析仪标准版',
            productType: 'FERT',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 5,
          },
          {
            bomKey: '50010002001::1000::1::01',
            material: '50010002001',
            materialName: '旗舰示例相机完整版',
            productType: 'FERT',
            plant: '1000',
            bomUsage: '1',
            bomNo: '01',
            bomVersionStatus: 'Active',
            itemCount: 18,
          },
        ],
      },
    });
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'sap-default-FERT',
        replaceBomKeys: ['50010002001::1000::1::01'],
        items: [
          {
            bomKey: '50010002001::1000::1::01',
            parentMaterial: '50010002001',
            childMaterial: '50060001001',
            itemNo: '0010',
            seq: 10,
            qty: 1,
            unit: 'EA',
            plant: '1000',
          },
          {
            bomKey: '50010002001::1000::1::01',
            parentMaterial: '50010002001',
            childMaterial: '50040001001',
            itemNo: '0020',
            seq: 20,
            qty: 64,
            unit: 'PCS',
            plant: '1000',
          },
        ],
      },
    });

    // plmOverview prefers richest active FERT sap_live finished-good BOM as defaultSapBom & populates boms/bomSummaries from FERT sap_live only!
    const ov = await app.invokeAction('plmOverview', { user: { id: 1 } });
    expect(ov.status).toBe(200);
    expect(ov.body.defaultSapBom).toEqual({
      bomKey: '50010002001::1000::1::01',
      material: '50010002001',
      materialName: '旗舰示例相机完整版',
      plant: '1000',
      productType: 'FERT',
    });
    expect(ov.body.bomSummaries.map((b: any) => b.material)).toEqual([
      '50010002001',
      '50010001001',
    ]);
    expect(ov.body.boms.every((b: any) => b.dataSource === 'sap_live')).toBe(true);

    // Verify plmBom & plmBomDiff preserve { bom, rows, diffSummary } intact and resolve default sap_live BOM when omitted or '__default__'
    const bomRes = await app.invokeAction('plmBom', {
      query: {},
      user: { id: 1, nickname: '示例工程师' },
    });
    expect(bomRes.status).toBe(200);
    expect(bomRes.withoutDataWrapping).toBe(true);
    expect(bomRes.rawBody.data.bom.material).toBe('50010002001');
    expect(bomRes.rawBody.data.bom.dataSource).toBe('sap_live');
    expect(bomRes.rawBody.data.rows.length).toBe(3);
    expect(bomRes.rawBody.data.diffSummary.counts.total).toBe(bomRes.rawBody.data.rows.length);

    const diffRes = await app.invokeAction('plmBomDiff', {
      query: { productId: '__default__' },
      user: { id: 1, nickname: '示例工程师' },
    });
    expect(diffRes.status).toBe(200);
    expect(diffRes.withoutDataWrapping).toBe(true);
    expect(diffRes.rawBody.data.productId).toBe('50010002001::1000::1::01');
    expect(diffRes.rawBody.data.counts.total).toBe(3);
    expect(Array.isArray(diffRes.rawBody.data.rows)).toBe(true);
  });

  it('enforces hardened sync auth (403 for rd_builder & spoofed X-Role, 200 for RD_SYNC_TOKEN / rd_meegle_sync) and 422 strict zero-PII', async () => {
    const sampleBatch = {
      mode: 'parts_batch',
      syncRunId: 'sap-run-auth-1',
      items: [
        {
          sapCode: 'FERT-8500',
          name: 'UNIT8637 示例A',
          productType: 'FERT',
          productGroup: 'FG01',
          baseUnit: 'EA',
          plants: ['1000'],
        },
      ],
    };

    // 1. Unauthenticated -> 403
    const unauth = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      body: sampleBatch,
    });
    expect(unauth.status).toBe(403);

    // 2. rd_builder -> 403
    const builder = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      user: { id: 11, nickname: 'Builder', roles: ['rd_builder'] },
      role: 'rd_builder',
      body: sampleBatch,
    });
    expect(builder.status).toBe(403);

    // 3. Spoofed X-Role: root without DB role -> 403
    db._rolesUsers.push({ userId: 77, roleName: 'rd_builder' });
    const spoofed = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer fake-jwt', 'X-Role': 'root' },
      authCheck: async () => ({ id: 77, username: 'spoof' }),
      body: sampleBatch,
    });
    expect(spoofed.status).toBe(403);

    // 4. PII email / phone / open_id -> 422 PII_DETECTED
    const piiEmail = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-run-pii-1',
        items: [
          {
            sapCode: 'ROH-BAD-1',
            name: '接触件 engineer@example.com',
            productType: 'ROH',
          },
        ],
      },
    });
    expect(piiEmail.status).toBe(422);
    expect(piiEmail.body.code).toBe('PII_DETECTED');

    const piiPhone = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-run-pii-2',
        items: [
          {
            sapCode: 'ROH-BAD-2',
            name: `联系 ${sampleNumber}`,
            productType: 'ROH',
          },
        ],
      },
    });
    expect(piiPhone.status).toBe(422);
    expect(piiPhone.body.code).toBe('PII_DETECTED');

    // 5. Valid RD_SYNC_TOKEN -> 200
    const tokenOk = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: sampleBatch,
    });
    expect(tokenOk.status).toBe(200);
    expect(tokenOk.body.ok).toBe(true);
    expect(tokenOk.body.upserted).toBe(1);

    // 6. Valid DB-verified rd_meegle_sync role -> 200
    db._rolesUsers.push({ userId: 88, roleName: 'rd_meegle_sync' });
    const roleOk = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-nb-api-key', 'X-Role': 'rd_meegle_sync' },
      authCheck: async () => ({ id: 88, username: 'sap_sync_bot' }),
      body: { mode: 'finalize', syncRunId: 'sap-run-auth-1' },
    });
    expect(roleOk.status).toBe(200);
    expect(roleOk.body.ok).toBe(true);
    expect(roleOk.body.stats.sapLiveParts).toBe(1);
  });

  it('preserves local PLM enrichments on parts_batch upsert and supports paginated plmParts search + facets', async () => {
    // Create a local PLM part with enrichments first, then upsert via SAP parts_batch
    await app.invokeAction('plmCreatePart', {
      method: 'POST',
      user: { id: 1, nickname: '结构负责人' },
      body: {
        sap: 'FERT-LOCAL-001',
        name: '声暴露计整机（本地预建）',
        rev: 'B.1',
        tool: 'SolidWorks',
        category: '整机',
        reuse: '专用件',
        lifecycle: 'WIP',
        spec: '本地工程预建规格',
      },
    });
    const beforeRaw = await db.getCollection('rd_plm_parts').model.findOne({
      where: { sap_code: 'FERT-LOCAL-001' },
    });
    const before = beforeRaw.toJSON();
    expect(before.rev).toBe('B.1');
    expect(before.tool).toBe('SolidWorks');

    // Upsert existing sap_code + new SAP parts
    const batchRes = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-enrich-1',
        items: [
          {
            sapCode: 'FERT-LOCAL-001',
            name: '防爆声暴露计（SAP 正本名称）',
            productType: 'FERT',
            productGroup: 'FG-DOSIMETER',
            baseUnit: 'EA',
            plants: ['1000', '2000'],
            sapChangedAt: '2026-12-08T12:00:00Z',
          },
          {
            sapCode: 'HALB-2001',
            name: '数字阵列采集板',
            productType: 'HALB',
            productGroup: 'SF-PCB',
            baseUnit: 'EA',
            plants: ['1000'],
          },
          {
            sapCode: 'ROH-3001',
            name: '高精度低噪运放芯片',
            productType: 'ROH',
            productGroup: 'RM-IC',
            baseUnit: 'PCS',
            plants: ['1000'],
          },
          {
            sapCode: 'HAWA-4001',
            name: '定制铝合金防护箱',
            productType: 'HAWA',
            productGroup: 'TR-CASE',
            baseUnit: 'EA',
            plants: ['2000'],
          },
        ],
      },
    });
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.upserted).toBe(4);

    // Local enrichments MUST be preserved while SAP attributes updated!
    const afterRaw = await db.getCollection('rd_plm_parts').model.findOne({
      where: { sap_code: 'FERT-LOCAL-001' },
    });
    const after = afterRaw.toJSON();
    expect(after.name).toBe('防爆声暴露计（SAP 正本名称）');
    expect(after.data_source).toBe('sap_live');
    expect(after.sap_sync_status).toBe('已同步');
    // Local engineering lifecycle ('WIP') MUST be preserved unless SAP explicitly marks deletion freeze
    expect(after.lifecycle).toBe('WIP');
    expect(after.plants_json).toEqual(['1000', '2000']);
    // Preserved local enrichments:
    expect(after.rev).toBe(before.rev);
    expect(after.tool).toBe(before.tool);
    expect(after.reuse_grade).toBe(before.reuse_grade);
    expect(after.lock_status).toBe(before.lock_status);
    expect(after.avl_json).toEqual(before.avl_json);
    expect(after.history_json).toEqual(before.history_json);

    // Paginated plmParts search + facets
    const page1 = await app.invokeAction('plmParts', {
      query: { dataSource: 'sap_live', page: '1', pageSize: '2' },
      user: { id: 1 },
    });
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBe(4);
    expect(page1.body.page).toBe(1);
    expect(page1.body.pageSize).toBe(2);
    expect(page1.body.totalPages).toBe(2);
    expect(page1.body.items.length).toBe(2);
    expect(page1.body.facets.sapLiveParts).toBe(4);
    expect(page1.body.facets.seedParts).toBe(0);
    expect(page1.body.facets.productTypes.some((f: any) => f.code === 'HAWA' && f.count === 1)).toBe(true);

    // Filter by productType + q
    const rohSearch = await app.invokeAction('plmParts', {
      query: { q: '运放', productType: 'ROH' },
      user: { id: 1 },
    });
    expect(rohSearch.status).toBe(200);
    expect(rohSearch.body.total).toBe(1);
    expect(rohSearch.body.items[0].sap).toBe('ROH-3001');
  });

  it('supports 3-level recursive SAP EBOM explosion, cycle safety, plmBomSearch, multi-level plmWhereUsed, and zero-PII hubSummary', async () => {
    const authHeader = { Authorization: 'Bearer sap-sync-secret-99999' };

    // 1. Sync 4-node multi-level hierarchy: FERT-9000 -> HALB-9100 -> HALB-9200 -> ROH-9300 (+ cycle HALB-9200 -> HALB-9100)
    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-tree-1',
        items: [
          { sapCode: 'FERT-9000', name: 'UNIT9137 旗舰示例相机', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: 'HALB-9100', name: '阵列采集总成', productType: 'HALB', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: 'HALB-9200', name: '前端声学子板', productType: 'HALB', baseUnit: 'EA', plants: ['1000'] },
          { sapCode: 'ROH-9300', name: '数字 MEMS 麦克风芯片', productType: 'ROH', baseUnit: 'PCS', plants: ['1000'] },
        ],
      },
    });

    await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_headers_batch',
        syncRunId: 'sap-tree-1',
        items: [
          { bomKey: 'FERT-9000::1000::1::01', material: 'FERT-9000', plant: '1000', bomUsage: '1', bomNo: '01', baseUnit: 'EA', baseQty: 1, itemCount: 1 },
          { bomKey: 'HALB-9100::1000::1::01', material: 'HALB-9100', plant: '1000', bomUsage: '1', bomNo: '01', baseUnit: 'EA', baseQty: 1, itemCount: 1 },
          { bomKey: 'HALB-9200::1000::1::01', material: 'HALB-9200', plant: '1000', bomUsage: '1', bomNo: '01', baseUnit: 'EA', baseQty: 1, itemCount: 2 },
        ],
      },
    });

    const itemsRes = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'sap-tree-1',
        replaceBomKeys: [
          'FERT-9000::1000::1::01',
          'HALB-9100::1000::1::01',
          'HALB-9200::1000::1::01',
        ],
        items: [
          { bomKey: 'FERT-9000::1000::1::01', parentMaterial: 'FERT-9000', childMaterial: 'HALB-9100', itemNo: '0010', seq: 10, qty: 1, unit: 'EA', plant: '1000' },
          { bomKey: 'HALB-9100::1000::1::01', parentMaterial: 'HALB-9100', childMaterial: 'HALB-9200', itemNo: '0010', seq: 10, qty: 2, unit: 'EA', plant: '1000' },
          { bomKey: 'HALB-9200::1000::1::01', parentMaterial: 'HALB-9200', childMaterial: 'ROH-9300', itemNo: '0010', seq: 10, qty: 64, unit: 'PCS', plant: '1000', note: 'U1-U64' },
          // Deliberate cycle back to HALB-9100 to verify cycle safety!
          { bomKey: 'HALB-9200::1000::1::01', parentMaterial: 'HALB-9200', childMaterial: 'HALB-9100', itemNo: '0020', seq: 20, qty: 1, unit: 'EA', plant: '1000', note: 'cycle edge' },
        ],
      },
    });
    expect(itemsRes.status).toBe(200);
    expect(itemsRes.body.upserted).toBe(4);

    const finRes = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: { mode: 'finalize', syncRunId: 'sap-tree-1' },
    });
    expect(finRes.status).toBe(200);
    expect(finRes.body.stats.sapLiveParts).toBe(4);
    expect(finRes.body.stats.totalBomHeaders).toBe(3);

    // 2. plmBomSearch returns ONLY real sap_live BOM headers (zero legacy fake demo BOMs!)
    const allBoms = await app.invokeAction('plmBomSearch', {
      query: { page: '1', pageSize: '20' },
      user: { id: 1 },
    });
    expect(allBoms.status).toBe(200);
    expect(allBoms.body.items.every((b: any) => b.dataSource === 'sap_live')).toBe(true);
    expect(allBoms.body.items.some((b: any) => b.material === 'FERT-9000' && b.dataSource === 'sap_live')).toBe(true);

    const sapOnlyBoms = await app.invokeAction('plmBomSearch', {
      query: { q: '9000', plant: '1000' },
      user: { id: 1 },
    });
    expect(sapOnlyBoms.body.total).toBe(1);
    expect(sapOnlyBoms.body.items[0].bomKey).toBe('FERT-9000::1000::1::01');

    // 3. 3-level recursive SAP plmBom explosion + cycle safety
    const exploded = await app.invokeAction('plmBom', {
      query: { productId: 'FERT-9000', plant: '1000', maxDepth: '6' },
      user: { id: 1 },
    });
    expect(exploded.status).toBe(200);
    expect(exploded.withoutDataWrapping).toBe(true);
    expect(exploded.body.bom.material).toBe('FERT-9000');
    expect(exploded.body.bom.dataSource).toBe('sap_live');
    expect(exploded.body.truncated).toBe(false);
    expect(exploded.body.maxDepthReached).toBe(3);

    for (const query of [
      { productId: 'FERT-9000', bomKey: 'FERT-9000::1000::1::02', plant: '1000' },
      { productId: 'FERT-9000', bomKey: 'FERT-9000::1000::1::01', plant: '2000' },
      { productId: 'FERT-9000', bomKey: 'HALB-9100::1000::1::01', plant: '1000' },
      { productId: 'FERT-9000', plant: '2000' },
      { plant: '2000' },
    ]) {
      const unavailable = await app.invokeAction('plmBom', { query, user: { id: 1 } });
      expect(unavailable.status).toBe(404);
    }

    const rows = exploded.body.rows;
    // L0: FERT-9000, L1: HALB-9100, L2: HALB-9200, L3: ROH-9300, L3: HALB-9100 (cycle truncated!)
    expect(rows.map((r: any) => `${r.lvl}:${r.sap}`)).toEqual([
      '0:FERT-9000',
      '1:HALB-9100',
      '2:HALB-9200',
      '3:ROH-9300',
      '3:HALB-9100',
    ]);
    expect(rows[3].part.name).toBe('数字 MEMS 麦克风芯片');
    expect(rows[3].part.productType).toBe('ROH');
    expect(rows[3].parentSap).toBe('HALB-9200');
    expect(rows[4].note).toContain('[循环引用已截断]');

    // maxDepth=2 stops before level 3
    const depth2 = await app.invokeAction('plmBom', {
      query: { productId: 'FERT-9000', maxDepth: '2' },
      user: { id: 1 },
    });
    expect(depth2.body.rows.map((r: any) => `${r.lvl}:${r.sap}`)).toEqual([
      '0:FERT-9000',
      '1:HALB-9100',
      '2:HALB-9200',
    ]);

    // 4. Multi-level cycle-safe Where-Used for leaf ROH-9300 -> HALB-9200 (L1) -> HALB-9100 (L2) -> FERT-9000 (L3, top-level!)
    const wu = await app.invokeAction('plmWhereUsed', {
      query: { sap: 'ROH-9300', maxDepth: '5' },
      user: { id: 1 },
    });
    expect(wu.status).toBe(200);
    expect(wu.body.sap).toBe('ROH-9300');
    expect(wu.body.sapParents.map((p: any) => `${p.level}:${p.parentMaterial}`)).toEqual([
      '1:HALB-9200',
      '2:HALB-9100',
      '3:FERT-9000',
    ]);
    const topParent = wu.body.sapParents.find((p: any) => p.parentMaterial === 'FERT-9000');
    expect(topParent.isTopLevel).toBe(true);
    expect(wu.body.topLevelProducts).toEqual([
      {
        material: 'FERT-9000',
        name: 'UNIT9137 旗舰示例相机',
        productType: 'FERT',
        plant: '1000',
      },
    ]);

    // 5. plmOverview & hubSummary return real DB counts & strictly zero PII
    const overview = await app.invokeAction('plmOverview', { user: { id: 1 } });
    expect(overview.status).toBe(200);
    expect(overview.body.counters.totalParts).toBe(4);
    expect(overview.body.counters.sapLiveParts).toBe(4);
    expect(overview.body.counters.totalBomHeaders).toBe(3);
    expect(overview.body.defaultSapBom).toBeTruthy();

    const hub = await app.invokeAction('hubSummary', {
      headers: { Authorization: 'Bearer hub-secret-88888' },
    });
    expect(hub.status).toBe(200);
    expect(hub.body.plm.totalParts).toBe(4);
    expect(hub.body.plm.sapLiveParts).toBe(4);
    expect(hub.body.plm.totalBomHeaders).toBe(3);
    expect(hub.body.plm.totalBomItems).toBe(4);
    expect(scanZeroPiiStrict(hub.body)).toEqual([]);
  });

  it('executes parameterized PostgreSQL fast-path SQL for bulk upsert, paginated search, and bom search', async () => {
    const capturedQueries: Array<{ sql: string; bind?: unknown[] }> = [];
    const pgDb: any = {
      sequelize: {
        getDialect: () => 'postgres',
        async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
          return fn({ id: 'pg-tx-1' });
        },
        async query(sql: string, opts: { bind?: unknown[] } = {}) {
          capturedQueries.push({ sql: sql.trim(), bind: opts.bind });
          if (sql.includes('COUNT(*)::int AS total')) {
            return [[{ total: 32000, sap_live: 32000 }], {}];
          }
          if (sql.includes('sap_live_parts')) {
            return [[{ sap_live_parts: 32000, seed_parts: 16 }], {}];
          }
          if (sql.includes('GROUP BY 1')) {
            return [[{ code: 'ROH', count: 18000 }, { code: 'HALB', count: 6000 }], {}];
          }
          if (sql.includes('FROM rd_plm_parts WHERE')) {
            return [
              [
                {
                  sap_code: '101-8500-001',
                  name: 'UNIT8637 示例A',
                  rev: 'A.1',
                  tool: 'SolidWorks',
                  category: '成品',
                  reuse_grade: '专用件',
                  lifecycle: '已发布',
                  lock_status: '已受控',
                  sap_sync_status: '已同步',
                  shape: 'enclosure',
                  owner_name: '',
                  spec: '128ch',
                  unit: 'EA',
                  base_unit: 'EA',
                  product_type: 'FERT',
                  product_group: 'FG01',
                  plants_json: ['1000'],
                  data_source: 'sap_live',
                  has_bom: true,
                  avl_json: [],
                  used_in_json: [],
                  history_json: [],
                  updatedAt: new Date(),
                },
              ],
              {},
            ];
          }
          if (sql.includes('FROM rd_plm_bom_headers')) {
            return [
              [
                {
                  bom_key: '101-8500-001::1000::1::01',
                  material: '101-8500-001',
                  material_name: 'UNIT8637 示例A',
                  product_type: 'FERT',
                  plant: '1000',
                  bom_usage: '1',
                  bom_no: '01',
                  bom_version_status: 'Active',
                  base_unit: 'EA',
                  base_qty: 1,
                  item_count: 14,
                  data_source: 'sap_live',
                },
              ],
              {},
            ];
          }
          return [[], {}];
        },
      },
      collection() {},
      getCollection() {
        return { model: { create: async () => ({}) } };
      },
    };

    const pgApp = createMockApp(pgDb);
    const pgPlugin = new PluginRdWorkbenchServer(pgApp as any);
    await pgPlugin.load();

    // 1. Bulk parts_batch uses ON CONFLICT (sap_code) DO UPDATE preserving local enrichments
    const syncRes = await pgApp.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: { Authorization: 'Bearer sap-sync-secret-99999' },
      body: {
        mode: 'parts_batch',
        syncRunId: 'pg-run-1',
        items: [
          { sapCode: '101-8500-001', name: 'UNIT8637 示例A', productType: 'FERT', baseUnit: 'EA', plants: ['1000'] },
          // Duplicate in same batch must be deduplicated before ON CONFLICT!
          { sapCode: '101-8500-001', name: 'UNIT8637 示例A V2', productType: 'FERT', baseUnit: 'EA', plants: ['2000'] },
        ],
      },
    });
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.upserted).toBe(1);
    const upsertQ = capturedQueries.find((q) => q.sql.includes('INSERT INTO rd_plm_parts'));
    expect(upsertQ).toBeTruthy();
    expect(upsertQ!.sql).toContain('ON CONFLICT (sap_code) DO UPDATE SET');
    expect(upsertQ!.sql).not.toContain('rev = EXCLUDED.rev');
    expect(upsertQ!.sql).not.toContain('avl_json = EXCLUDED.avl_json');
    expect(upsertQ!.bind?.length).toBe(25); // Exactly 1 deduped row * 25 columns

    // 2. Paginated plmParts uses LIMIT / OFFSET + ILIKE + facets
    capturedQueries.length = 0;
    const partsRes = await pgApp.invokeAction('plmParts', {
      query: { q: '8500', productType: 'FERT', hasBom: '1', page: '2', pageSize: '50' },
      user: { id: 1 },
    });
    expect(partsRes.status).toBe(200);
    expect(partsRes.body.total).toBe(32000);
    expect(partsRes.body.page).toBe(2);
    expect(partsRes.body.pageSize).toBe(50);
    expect(partsRes.body.facets.sapLiveParts).toBe(32000);
    const listQ = capturedQueries.find((q) => q.sql.includes('LIMIT'));
    expect(listQ).toBeTruthy();
    expect(listQ!.sql).toContain('ILIKE');
    expect(listQ!.bind?.slice(-2)).toEqual([50, 50]); // limit=50, offset=50
  });

  it(`allows 11-digit numeric SAP codes (${sampleNumber}) while still blocking phone numbers in spec/note and clamping extreme page numbers`, async () => {
    const authHeader = { Authorization: 'Bearer sap-sync-secret-99999' };

    // 1. 11-digit numeric SAP material code starting with 1[3-9] must NOT trigger phone_pattern false positive
    const numericSapOk = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-numeric-code-1',
        items: [
          {
            sapCode: `${sampleNumber}`,
            name: '标准不锈钢内六角螺钉 M3x8',
            productType: 'ROH',
            baseUnit: 'PCS',
            plants: ['1000'],
            spec: 'GB/T 70.1-2008 SUS304',
          },
        ],
      },
    });
    expect(numericSapOk.status).toBe(200);
    expect(numericSapOk.body.ok).toBe(true);
    expect(numericSapOk.body.upserted).toBe(1);

    // 2. Actual phone number inside free-text spec MUST still be blocked with 422 PII_DETECTED
    const phoneInSpecBlocked = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-numeric-code-2',
        items: [
          {
            sapCode: `${sampleNumber}`,
            name: '标准螺钉',
            productType: 'ROH',
            spec: `供应商联系电话 ${sampleNumber}`,
          },
        ],
      },
    });
    expect(phoneInSpecBlocked.status).toBe(422);
    expect(phoneInSpecBlocked.body.code).toBe('PII_DETECTED');

    // 3. Actual phone number inside BOM item note MUST still be blocked with 422 PII_DETECTED
    const phoneInNoteBlocked = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'bom_items_batch',
        syncRunId: 'sap-numeric-code-3',
        items: [
          {
            bomKey: `${sampleNumber}::1000::1::01`,
            parentMaterial: `${sampleNumber}`,
            childMaterial: `${sampleNumber}`,
            itemNo: '0010',
            seq: 10,
            qty: 2,
            unit: 'PCS',
            note: `紧急联系 ${sampleNumber}`,
          },
        ],
      },
    });
    expect(phoneInNoteBlocked.status).toBe(422);
    expect(phoneInNoteBlocked.body.code).toBe('PII_DETECTED');

    // 4. Email inside sapCode MUST still be blocked with 422 PII_DETECTED
    const emailInSapBlocked = await app.invokeAction('syncSapPlm', {
      method: 'POST',
      headers: authHeader,
      body: {
        mode: 'parts_batch',
        syncRunId: 'sap-numeric-code-4',
        items: [
          {
            sapCode: 'bad@example.com',
            name: '非法编码',
            productType: 'ROH',
          },
        ],
      },
    });
    expect(emailInSapBlocked.status).toBe(422);
    expect(emailInSapBlocked.body.code).toBe('PII_DETECTED');

    // 5. Extreme page parameter is safely clamped to 100000
    const clampedParts = await app.invokeAction('plmParts', {
      query: { page: '999999999999', pageSize: '50' },
      user: { id: 1 },
    });
    expect(clampedParts.status).toBe(200);
    expect(clampedParts.body.page).toBe(100000);
  });

  it('keeps locally maintained designators on repeated Sequelize replacements, including sequence fallback', async () => {
    const item = { bomKey: 'B-1', parentMaterial: 'ASSY', childMaterial: 'RES', seq: 10, qty: -2.5 };
    const batch = { mode: 'bom_items_batch', syncRunId: 'signed-bom', items: [
      { ...item, refDes: ' SAP1 ' },
      { ...item, childMaterial: 'CAP', refDes: null },
      { ...item, itemNo: '0020', refDes: '  ' },
    ] };
    await syncSapPlmBatch(db, batch);
    const model = db.getCollection('rd_plm_bom_rows').model;
    const where = { bom_key: 'B-1', item_no: '10', child_material: 'RES' };
    expect(await model.findOne({ where })).toMatchObject({ ref_des: 'SAP1', qty: -2.5 });
    const action = 'plmBomRefDesBatchUpdate';
    for (const resource of ['plmWorkbench', 'rdWorkbench']) {
      expect(app._resources.get(resource)[action]).toBeTypeOf('function');
      expect(app._aclRules).toContainEqual({ resource, condition: 'loggedIn', actions: expect.arrayContaining([action]) });
    }
    const res = await app.invokeAction(action, {
      method: 'POST', user: { id: 1 }, body: { items: [{ ...where, ref_des: 'R1,R2' }] },
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ updated: 1, skipped: 0, not_found: 0 });
    await syncSapPlmBatch(db, { ...batch, items: [
      { ...item, refDes: 'SAP2' },
      { ...item, childMaterial: 'CAP', refDes: 'C1' },
      { ...item, itemNo: '0020', refDes: 'R3' },
    ] });
    await syncSapPlmBatch(db, { ...batch, items: batch.items.map(({ refDes, ...rest }) => rest) });
    expect(await model.findAll({ where: { bom_key: 'B-1' } })).toMatchObject([
      { ...where, ref_des: 'R1,R2', qty: -2.5 },
      { child_material: 'CAP', ref_des: 'C1' },
      { item_no: '0020', ref_des: 'R3' },
    ]);
  });

  it('bounds signed quantities and optional refDes before deleting rows', () => {
    const valid = (qty: number, refDes?: string | null) => SapPlmSyncBatchInputSchema.safeParse({
      mode: 'bom_items_batch', syncRunId: 'bounds',
      items: [{ bomKey: 'B', parentMaterial: 'M', childMaterial: 'C', seq: 1, qty, refDes }],
    }).success;
    expect(valid(-1e9, 'R'.repeat(2000))).toBe(true);
    expect(valid(1e9, null)).toBe(true);
    expect(valid(0, 'R'.repeat(2001))).toBe(false);
    for (const qty of [-1e9 - 1, 1e9 + 1, Infinity, -Infinity, NaN]) expect(valid(qty)).toBe(false);
  });

  it('executes PostgreSQL replacement SQL with signed quantities, scoped row keys and seed isolation', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_plm_bom_headers (bom_key text, material_name text);
        CREATE TABLE rd_plm_bom_rows (
          id serial primary key, product_id text, product_name text, base_rev text, draft_rev text,
          feishu_proj_id text, sap_status text, lvl int, seq int, sap_code text, qty double precision,
          unit text, diff_type text, diff_text text, note text, bom_key text, parent_material text,
          child_material text, item_no text, ref_des text, plant text, data_source text,
          "createdAt" timestamptz, "updatedAt" timestamptz
        );
        INSERT INTO rd_plm_bom_rows (bom_key, item_no, child_material, ref_des, data_source)
          VALUES ('B1','0010','R','R4','sap_live'), ('B2','0010','R','R5','seed');
      `);
      const pgDb = { sequelize: {
        getDialect: () => 'postgres',
        transaction: pg.transaction.bind(pg),
        query: async (sql: string, { bind, transaction }: any) => [(await transaction.query(sql, bind)).rows, {}],
      } };
      const row = { parentMaterial: 'M', childMaterial: 'R', itemNo: '0010', seq: 10, qty: -0.75 };
      const batch = { mode: 'bom_items_batch', syncRunId: 'pg-bom', items: [
        { ...row, bomKey: 'B1', refDes: 'R9' }, { ...row, bomKey: 'B2', refDes: 'R8' },
      ] };
      await syncSapPlmBatch(pgDb as any, batch);
      await syncSapPlmBatch(pgDb as any, { ...batch, items: batch.items.map(i => ({ ...i, refDes: null })) });
      expect((await pg.query('SELECT bom_key, ref_des, qty FROM rd_plm_bom_rows ORDER BY id')).rows).toEqual([
        { bom_key: 'B2', ref_des: 'R5', qty: null },
        { bom_key: 'B1', ref_des: 'R4', qty: -0.75 },
        { bom_key: 'B2', ref_des: 'R8', qty: -0.75 },
      ]);
    } finally {
      await pg.close();
    }
  });

  describe('engineering BOM enrichment', () => {
    const model = (name: string) => db.getCollection(name).model;
    const load = () => getBom(db, 'P-ROOT');
    const rowOf = (res: any, sap: string) => res.rows.find((r: any) => r.sap === sap);
    const addSub = (values: Record<string, unknown>) =>
      model('rd_plm_bom_substitutes').create({
        scope: 'local_row',
        status: 'active',
        priority: 10,
        ...values,
      });

    beforeEach(async () => {
      for (const [sap, extra] of Object.entries({
        'P-ROOT': {},
        'P-MAIN': { mpn: 'MAIN-1', mfr_brand: '示例品牌', package_spec: '0402', preferred_grade: 'preferred' },
        'S-LOCAL': { mpn: 'LOC-1', mfr_brand: '示例替代品牌', preferred_grade: 'standard' },
        'S-GLOBAL': {},
      })) {
        await model('rd_plm_parts').create({ sap_code: sap, name: `物料 ${sap}`, ...extra });
      }
      await model('rd_plm_bom_headers').create({
        bom_key: 'P-ROOT::1',
        material: 'P-ROOT',
        bom_no: '01',
        data_source: 'sap_live',
      });
      for (const [seq, sap, refDes] of [
        [10, 'P-MAIN', ' R1,R2 '],
        [20, 'P-OTHER', '  '],
      ] as const) {
        await model('rd_plm_bom_rows').create({
          bom_key: 'P-ROOT::1',
          product_id: 'P-ROOT',
          parent_material: 'P-ROOT',
          child_material: sap,
          sap_code: sap,
          seq,
          qty: 1,
          unit: 'EA',
          data_source: 'sap_live',
          ref_des: refDes,
        });
      }
    });

    it('exposes refDes and extended part fields, omitting blanks', async () => {
      const res = await load();
      expect(rowOf(res, 'P-MAIN').refDes).toBe('R1,R2');
      expect(rowOf(res, 'P-OTHER').refDes).toBeUndefined();
      expect(rowOf(res, 'P-MAIN').part).toMatchObject({
        mpn: 'MAIN-1',
        mfrBrand: '示例品牌',
        packageSpec: '0402',
        preferredGrade: 'preferred',
      });
      const blank = mapPartRow({ sap_code: 'X', name: 'X', mpn: '', mfr_brand: null }, []);
      expect([blank.mpn, blank.mfrBrand, blank.packageSpec, blank.preferredGrade]).toEqual(
        Array(4).fill(undefined),
      );
    });

    it('projects the approved spec without its draft and survives a missing spec table', async () => {
      const query = vi.spyOn(db.sequelize, 'query').mockResolvedValue([
        [
          {
            sap_code: 'P-MAIN',
            spec_normalized: '10k 1%',
            cleansing_status: 'pending_review',
            draft_id: 3,
            draft_spec_normalized: '未审草稿',
          },
        ],
        {},
      ]);
      const part = rowOf(await load(), 'P-MAIN').part;
      expect(part).toMatchObject({ specNormalized: '10k 1%', cleansingStatus: 'pending_review' });
      expect(part.specDraft).toBeUndefined();

      query.mockRejectedValue(new Error('relation "rd_plm_part_specs" does not exist'));
      const degraded = rowOf(await load(), 'P-MAIN').part;
      expect(degraded.mpn).toBe('MAIN-1');
      expect(degraded.specNormalized).toBeUndefined();
    });

    describe('approved spec identity fallback', () => {
      let pg: PGlite;
      let specBinds: unknown[][];
      const addSpec = (sap: string, mpn: string, manufacturer: string, status = 'approved', superseded = false) =>
        pg.query(
          `INSERT INTO rd_plm_part_specs (sap_code, revision, taxonomy_standard, category_path, manufacturer, mpn,
             lifecycle_status, spec_normalized, cleansing_status, cleansing_source, cleansing_confidence,
             input_hash, proposed_by, approved_by, approved_at, superseded_at)
           VALUES ($1, 1, 'digikey_v4', '示例', $2, $3, 'Active', '示例规格', $4, 'manual', 1,
             repeat('0', 64), '1', '2', now(), CASE WHEN $5::boolean THEN now() END)`,
          [sap, manufacturer, mpn, status, superseded],
        );
      const setPart = (sap: string, values: Record<string, unknown>) =>
        model('rd_plm_parts').update(values, { where: { sap_code: sap } });
      const identity = (value: any) => [value.mpn, value.mfrBrand];

      beforeEach(async () => {
        pg = new PGlite();
        await pg.exec(CATALOG_DDL[0]!);
        specBinds = [];
        // Real SQL for the spec lookup; every other statement keeps the mock behaviour.
        const original = db.sequelize.query.bind(db.sequelize);
        vi.spyOn(db.sequelize, 'query').mockImplementation(async (sql: any, opts: any) => {
          if (!sql.includes('FROM rd_plm_part_specs')) return original(sql, opts);
          specBinds.push(opts.bind);
          return [(await pg.query(sql, opts.bind)).rows, {}];
        });
        await model('rd_plm_parts').create({ sap_code: 'P-OTHER', name: '物料 P-OTHER', mpn: '', mfr_brand: null });
      });

      afterEach(() => pg.close());

      it('fills blank fields one by one and keeps existing values', async () => {
        await addSpec('P-OTHER', 'SPEC-1', '规格品牌');
        await addSpec('P-MAIN', 'SPEC-2', '规格品牌');
        let res = await load();
        expect(identity(rowOf(res, 'P-OTHER').part)).toEqual(['SPEC-1', '规格品牌']);
        expect(identity(rowOf(res, 'P-MAIN').part)).toEqual(['MAIN-1', '示例品牌']);

        await setPart('P-MAIN', { mfr_brand: ' ' });
        await setPart('P-OTHER', { mfr_brand: '原有品牌' });
        res = await load();
        expect(identity(rowOf(res, 'P-MAIN').part)).toEqual(['MAIN-1', '规格品牌']);
        expect(identity(rowOf(res, 'P-OTHER').part)).toEqual(['SPEC-1', '原有品牌']);
      });

      it.each([
        ['pending', false],
        ['pending_review', false],
        ['external_draft', false],
        ['conflict', false],
        ['approved', true],
      ])('ignores a %s spec (superseded: %s)', async (status, superseded) => {
        await addSpec('P-OTHER', 'HIDDEN-1', '未核准品牌', status, superseded);
        await addSpec('S-GLOBAL', 'HIDDEN-2', '未核准品牌', status, superseded);
        await addSub({ scope: 'global_part', primary_sap_code: 'P-MAIN', substitute_sap_code: 'S-GLOBAL' });
        const res = await load();
        expect(identity(rowOf(res, 'P-OTHER').part)).toEqual([undefined, undefined]);
        expect(identity(rowOf(res, 'P-MAIN').substitutes[0])).toEqual([undefined, undefined]);
      });

      it('drops approved text that looks like personal data', async () => {
        const phone = ['138', '0000', '0000'].join('');
        const mail = ['someone', 'example.com'].join('@');
        await addSpec('P-OTHER', phone, `示例品牌 ${mail}`);
        await addSpec('S-GLOBAL', 'SAFE-1', `联系人 ${phone}`);
        await addSub({ scope: 'global_part', primary_sap_code: 'P-MAIN', substitute_sap_code: 'S-GLOBAL' });
        const res = await load();
        expect(identity(rowOf(res, 'P-OTHER').part)).toEqual([undefined, undefined]);
        expect(identity(rowOf(res, 'P-MAIN').substitutes[0])).toEqual(['SAFE-1', undefined]);
        expect(JSON.stringify(res)).not.toContain(phone);
        expect(JSON.stringify(res)).not.toContain(mail);
      });

      it('covers substitutes in and outside the tree with one batch each', async () => {
        const codes = ['P-OTHER', 'S-GLOBAL', 'S-NOPART', 'S-LOCAL'];
        for (const [index, sap] of codes.entries()) {
          await addSpec(sap, `SPEC-${sap}`, '规格品牌');
          await addSub({
            scope: 'global_part',
            primary_sap_code: 'P-MAIN',
            substitute_sap_code: sap,
            priority: index + 1,
          });
        }
        const subs = rowOf(await load(), 'P-MAIN').substitutes;
        expect(subs.map((s: any) => [s.substituteSap, ...identity(s)])).toEqual([
          ['P-OTHER', 'SPEC-P-OTHER', '规格品牌'],
          ['S-GLOBAL', 'SPEC-S-GLOBAL', '规格品牌'],
          ['S-NOPART', 'SPEC-S-NOPART', '规格品牌'],
          ['S-LOCAL', 'LOC-1', '示例替代品牌'],
        ]);
        expect(specBinds.map(([saps]) => [...(saps as string[])].sort())).toEqual([
          ['P-OTHER', 'P-ROOT'],
          ['S-GLOBAL', 'S-LOCAL', 'S-NOPART'],
        ]);
      });

      it('keeps the BOM and its substitutes when the spec table is missing', async () => {
        await addSub({ scope: 'global_part', primary_sap_code: 'P-MAIN', substitute_sap_code: 'S-LOCAL' });
        await pg.exec('DROP TABLE rd_plm_part_specs');
        const res = await load();
        expect(specBinds).toHaveLength(2);
        expect(res.rows).toHaveLength(3);
        expect(identity(rowOf(res, 'P-OTHER').part)).toEqual([undefined, undefined]);
        expect(identity(rowOf(res, 'P-MAIN').substitutes[0])).toEqual(['LOC-1', '示例替代品牌']);
      });
    });

    it('orders and labels substitutes and drops unrelated, retired or expired ones', async () => {
      const main = { primary_sap_code: 'P-MAIN' };
      const local = { ...main, parent_sap_code: 'P-ROOT' };
      await addSub({ ...main, scope: 'global_part', substitute_sap_code: 'S-GLOBAL', priority: 1 });
      await addSub({ ...local, substitute_sap_code: 'S-BLOCKED', priority: 1, status: 'ex_blocked' });
      await addSub({ ...local, substitute_sap_code: 'S-LOCAL', priority: 20, reason: '采购单价更低' });
      await addSub({ ...local, substitute_sap_code: 'S-PAUSED', priority: 5, status: 'suspended', reason: '等待验证' });
      await addSub({ ...local, substitute_sap_code: 'S-PII', priority: 30, reason: `联系 ${sampleNumber}` });
      await addSub({ ...local, substitute_sap_code: 'S-RETIRED', status: 'retired' });
      await addSub({ ...local, substitute_sap_code: 'S-EXPIRED', effective_to: '2020-01-01T00:00:00Z' });
      await addSub({ ...main, parent_sap_code: 'P-ELSE', substitute_sap_code: 'S-ELSE' });

      const res = await load();
      const subs = rowOf(res, 'P-MAIN').substitutes;
      expect(subs.map((s: any) => [s.substituteSap, s.rankLabel, s.status])).toEqual([
        ['S-PAUSED', '备选替代', 'suspended'],
        ['S-LOCAL', '优先替代', 'active'],
        ['S-PII', '备选替代', 'active'],
        ['S-GLOBAL', '备选替代', 'active'],
        ['S-BLOCKED', '防爆禁替', 'ex_blocked'],
      ]);
      expect(subs.map((s: any) => s.note)).toEqual([
        '等待验证',
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
      expect(subs[1]).toMatchObject({
        substituteName: '物料 S-LOCAL',
        mpn: 'LOC-1',
        mfrBrand: '示例替代品牌',
        preferredGrade: 'standard',
      });
      expect(rowOf(res, 'P-OTHER').substitutes).toBeUndefined();
    });

    it('marks an active substitute as blocked when the main part is under an Ex lock', async () => {
      await addSub({ scope: 'global_part', primary_sap_code: 'P-MAIN', substitute_sap_code: 'S-GLOBAL' });
      await model('rd_plm_ex_guard_locks').create({
        part_sap_code: 'P-MAIN',
        parent_sap_code: 'P-ROOT',
        status: 'locked',
        guard_type: 'ex_proof_cdf',
        allow_substitute_with_ecr: false,
      });
      expect(rowOf(await load(), 'P-MAIN').substitutes).toMatchObject([
        { substituteSap: 'S-GLOBAL', rankLabel: '防爆禁替', status: 'ex_blocked' },
      ]);
    });

    it('returns the BOM without substitutes when the table is missing or unreadable', async () => {
      const col = db._collections.get('rd_plm_bom_substitutes');
      vi.spyOn(col.model, 'findAll').mockRejectedValue(new Error('no such table'));
      expect((await load()).rows).toHaveLength(3);
      db._collections.delete('rd_plm_bom_substitutes');
      const res = await load();
      expect(res.rows).toHaveLength(3);
      expect(res.rows.every((r) => r.substitutes === undefined)).toBe(true);
    });

    it('batches substitute lookups in PostgreSQL and tolerates an undefined table', async () => {
      const calls: Array<{ sql: string; bind?: unknown[] }> = [];
      let tableMissing = false;
      const pgDb: any = {
        getCollection: (name: string) => db.getCollection(name),
        sequelize: {
          getDialect: () => 'postgres',
          async query(sql: string, opts: { bind?: unknown[] } = {}) {
            calls.push({ sql, bind: opts.bind });
            const rows = (name: string) => [structuredClone(db._tables.get(name) ?? []), {}];
            if (sql.includes('FROM rd_plm_bom_substitutes')) {
              if (tableMissing) throw new Error('relation "rd_plm_bom_substitutes" does not exist');
              return rows('rd_plm_bom_substitutes');
            }
            if (sql.includes('WHERE material = $1')) return rows('rd_plm_bom_headers');
            if (sql.includes('FROM rd_plm_bom_rows')) return rows('rd_plm_bom_rows');
            if (sql.includes('* FROM rd_plm_parts')) return rows('rd_plm_parts');
            return [[], {}];
          },
        },
      };
      await addSub({ parent_sap_code: 'P-ROOT', primary_sap_code: 'P-MAIN', substitute_sap_code: 'S-LOCAL' });
      const res = await getBom(pgDb, 'P-ROOT');
      expect(rowOf(res, 'P-MAIN')).toMatchObject({
        refDes: 'R1,R2',
        substitutes: [{ substituteSap: 'S-LOCAL', rankLabel: '优先替代' }],
      });
      expect(calls.find((c) => c.sql.includes('FROM rd_plm_bom_rows'))!.sql).toContain('ref_des');
      const subCalls = calls.filter((c) => c.sql.includes('FROM rd_plm_bom_substitutes'));
      expect(subCalls).toHaveLength(1);
      expect(subCalls[0]!.bind).toEqual([['P-MAIN', 'P-OTHER'], ['P-ROOT']]);

      tableMissing = true;
      const degraded = await getBom(pgDb, 'P-ROOT');
      expect(degraded.rows).toHaveLength(3);
      expect(rowOf(degraded, 'P-MAIN').substitutes).toBeUndefined();
    });
  });
});
