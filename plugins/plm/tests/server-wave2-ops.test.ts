import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import type { PlanningBundleData } from '../src/shared/types';
import { listComplianceCerts } from '../src/server/plm/compliance-service';
import { RD_WORKBENCH_COLLECTIONS } from '../src/server/collections';
import {
  bulkImportAvlSuppliers,
  bulkImportComplianceCerts,
  createWave2OpsActions,
  getInsightsReconcileStatus,
  MAX_AVL_IMPORT_ROWS,
  MAX_CERT_IMPORT_ROWS,
  RECONCILE_COOLDOWN_MS,
  resetInsightsReconcilerStateForTests,
  runThreeWayReconciliation,
  WAVE2_OPS_ACTION_NAMES,
  Wave2OpsError,
} from '../src/server/wave2-ops/index';

const RECONCILE_ACTOR = { id: 'u-plan-1', name: '规划负责人', roles: ['planning_lead'] };
const CERT_ACTOR = { userId: 'u-qa-1', name: '质量合规负责人', roles: ['quality_admin'] };
const AVL_ACTOR = { userId: 'u-proc-1', name: '采购主数据负责人', roles: ['procurement_admin'] };

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (row[k] !== v) return false;
  }
  return true;
}

function createInMemoryDb(options: { withRolesUsers?: boolean } = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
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
        const rows = getRows().filter((r) => matchesWhere(r, opts.where));
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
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
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count++;
          }
        }
        return [count];
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'memory',
      async transaction(fn: (tx: any) => Promise<any>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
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
    _rows(name: string) {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    },
  };

  for (const def of RD_WORKBENCH_COLLECTIONS) {
    db.collection(def);
  }
  if (options.withRolesUsers) {
    db.collection({ name: 'rolesUsers', fields: [] });
  }
  return db;
}

function makePlanningBundle(
  products: PlanningBundleData['products'],
): PlanningBundleData {
  return {
    meta: { version: 'owner', updatedAt: '2026-12-10T00:00:00.000Z', source: 'test' },
    industries: [],
    applications: [],
    lines: [
      {
        code: 'L1',
        name: '信号产品线',
        short: '信号',
        desc: '',
        families: [{ code: 'EL.01', name: '信号治具', st: '现售', note: '' }],
      },
      {
        code: 'L2',
        name: '光测产品线',
        short: '光测',
        desc: '',
        families: [{ code: 'IM.01', name: '手持光测仪', st: '现售', note: '' }],
      },
      {
        code: 'L5',
        name: '传感产品线',
        short: '传感',
        desc: '',
        families: [{ code: 'SE.01', name: '传声器', st: '现售', note: '' }],
      },
    ],
    platforms: [],
    techPlatforms: [],
    techDomains: [],
    cbbs: [],
    series: [],
    products,
    links: { famInd: {}, famApp: {}, famPlat: {}, platTp: {}, tpTech: {} },
  };
}

describe('Wave 2 Track C: Three-Way Reconciliation Engine', () => {
  let db: any;

  beforeEach(() => {
    db = createInMemoryDb();
    resetInsightsReconcilerStateForTests();
  });

  it('detects P0 product_tree_gap, P1 sap_bom_gap, and P2 cross_line_mismatch idempotently', async () => {
    const parts = db.getCollection('rd_plm_parts').model;
    await parts.create({
      sap_code: '5010001735',
      name: 'UNIT-338 64传声器光学成像仪',
      product_type: 'FERT',
      has_bom: true,
    });
    await parts.create({
      sap_code: '5011000572',
      name: 'UNIT1262 振动台',
      product_type: 'FERT',
      has_bom: false,
    });
    await parts.create({
      sap_code: '5011000806',
      name: 'UNIT943 TWS耳机测试治具',
      product_type: 'FERT',
      has_bom: true,
    });
    await parts.create({
      sap_code: '5014000999',
      name: 'UNIT10136 原料器件不应参与成品对账',
      product_type: 'ROH',
      has_bom: true,
    });

    const planning = makePlanningBundle([
      { id: 'p-806', c: 'UNIT943', n: 'UNIT943 TWS治具', fc: 'EL.01', sr: '', st: '已确认' },
    ]);

    const marketingSkus = [
      { modelCode: 'UNIT-338', productName: '64传声器光测仪', productLine: '光测产品线', sapCode: '5010001735' },
      { modelCode: 'UNIT1262', productName: '振动台', productLine: '传感产品线', sapCode: '5011000572' },
      { modelCode: 'IA1604', productName: '甲烷检测仪', productLine: '光测产品线' },
      { modelCode: 'UNIT943', productName: 'TWS耳机测试治具', productLine: '传感产品线', sapCode: '5011000806' },
    ];

    const t0 = Date.parse('2026-12-10T08:00:00.000Z');
    const first = await runThreeWayReconciliation(db, {
      planningBundle: planning,
      marketingSkus,
      nowMs: t0,
      trigger: 'manual',
      actor: RECONCILE_ACTOR,
    });

    expect(first.reconciledAt).toBe('2026-12-10T08:00:00.000Z');
    expect(first.scannedParts).toBe(3);
    expect(first.added).toBe(4);
    expect(first.autoResolvedToVerifying).toBe(0);
    expect(first.stillOpen).toBe(0);
    expect(first.unchanged).toBe(0);

    const issues = db._rows('rd_insights_issues');
    expect(issues).toHaveLength(4);
    expect(issues.find((r: any) => r.model_code === 'UNIT-338')).toMatchObject({
      category: 'product_tree_gap',
      severity: 'P0',
      status: 'open',
      sap_code: '5010001735',
    });

    // Repeat execution after cooldown -> 0 added, 4 stillOpen, 0 duplicates
    const second = await runThreeWayReconciliation(db, {
      planningBundle: planning,
      marketingSkus,
      nowMs: t0 + RECONCILE_COOLDOWN_MS + 1000,
      actor: RECONCILE_ACTOR,
    });
    expect(second.added).toBe(0);
    expect(second.stillOpen).toBe(4);
    expect(second.autoResolvedToVerifying).toBe(0);
    expect(db._rows('rd_insights_issues')).toHaveLength(4);
  });

  it('auto-transitions aligned open/in_progress issues to verifying and NEVER overwrites closed/ignored history', async () => {
    const parts = db.getCollection('rd_plm_parts').model;
    const issuesCol = db.getCollection('rd_insights_issues').model;

    await parts.create({
      sap_code: '5010001735',
      name: 'UNIT-338 光学成像仪',
      product_type: 'FERT',
      has_bom: true,
    });
    await parts.create({
      sap_code: '5011000572',
      name: 'UNIT1262 振动台',
      product_type: 'FERT',
      has_bom: true,
    });
    await parts.create({
      sap_code: '5011000806',
      name: 'UNIT943 TWS耳机测试治具',
      product_type: 'FERT',
      has_bom: true,
    });

    await issuesCol.create({
      issue_code: 'INS-PTREE-001',
      title: 'UNIT-338 缺规划节点',
      category: 'product_tree_gap',
      severity: 'P0',
      source_system: 'SAP×营销×规划',
      product_line: '光测产品线',
      model_code: 'UNIT-338',
      sap_code: '5010001735',
      status: 'in_progress',
      resolution_note: '规划补录中',
    });
    await issuesCol.create({
      issue_code: 'INS-BOM-002',
      title: 'UNIT1262 缺 BOM',
      category: 'sap_bom_gap',
      severity: 'P1',
      source_system: 'SAP×营销×规划',
      product_line: '传感产品线',
      model_code: 'UNIT1262',
      sap_code: '5011000572',
      status: 'open',
      resolution_note: '',
    });
    await issuesCol.create({
      issue_code: 'INS-BOM-CLOSED',
      title: 'IA1604 人工已关闭',
      category: 'sap_bom_gap',
      severity: 'P1',
      source_system: 'SAP×营销×规划',
      product_line: '光测产品线',
      model_code: 'IA1604',
      sap_code: '',
      status: 'closed',
      resolution_note: '经核实为外购 OEM 免建制造 BOM，人工销项',
    });
    await issuesCol.create({
      issue_code: 'INS-LINE-IGNORED',
      title: 'UNIT943 人工已忽略',
      category: 'cross_line_mismatch',
      severity: 'P2',
      source_system: 'SAP×营销×规划',
      product_line: '信号产品线',
      model_code: 'UNIT943',
      sap_code: '',
      status: 'ignored',
      resolution_note: '跨产线口径暂维持现状',
    });

    const planning = makePlanningBundle([
      { id: 'p-2621', c: 'UNIT-338', n: 'UNIT-338 光测仪', fc: 'IM.01', sr: '', st: '已确认' },
      { id: 'p-1125', c: 'UNIT1262', n: 'UNIT1262 振动台', fc: 'SE.01', sr: '', st: '已确认' },
      { id: 'p-806', c: 'UNIT943', n: 'UNIT943 治具', fc: 'EL.01', sr: '', st: '已确认' },
    ]);

    const summary = await runThreeWayReconciliation(db, {
      planningBundle: planning,
      marketingSkus: [
        { modelCode: 'UNIT-338', productLine: '光测产品线', sapCode: '5010001735' },
        { modelCode: 'UNIT1262', productLine: '传感产品线', sapCode: '5011000572' },
        { modelCode: 'IA1604', productLine: '光测产品线' },
        { modelCode: 'UNIT943', productLine: '传感产品线' },
      ],
      nowMs: Date.parse('2026-12-10T09:00:00.000Z'),
      actor: RECONCILE_ACTOR,
    });

    expect(summary.added).toBe(0);
    expect(summary.autoResolvedToVerifying).toBe(2);
    expect(summary.stillOpen).toBe(0);
    expect(summary.unchanged).toBe(2);

    const rows = db._rows('rd_insights_issues');
    expect(rows).toHaveLength(4);
    expect(rows.find((r: any) => r.issue_code === 'INS-PTREE-001').status).toBe('verifying');
    expect(rows.find((r: any) => r.issue_code === 'INS-BOM-002').status).toBe('verifying');
    expect(rows.find((r: any) => r.issue_code === 'INS-BOM-CLOSED').status).toBe('closed');
    expect(rows.find((r: any) => r.issue_code === 'INS-LINE-IGNORED').status).toBe('ignored');
  });

  it('[P1-1] rejects empty marketingSkus, never mass-resolves unfixed open gaps on partial subset, and handles duplicate closed+open siblings for same model', async () => {
    const parts = db.getCollection('rd_plm_parts').model;
    const issuesCol = db.getCollection('rd_insights_issues').model;

    await parts.create({
      sap_code: '5010001735',
      name: 'UNIT-338 光学成像仪',
      product_type: 'FERT',
      has_bom: true,
    });

    // Empty marketingSkus MUST be rejected with 400
    await expect(
      runThreeWayReconciliation(db, {
        planningBundle: makePlanningBundle([]),
        marketingSkus: [],
        actor: RECONCILE_ACTOR,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RECONCILE_INPUT', status: 400 });

    // Seed: (1) UNIT-338 has BOTH an older closed row AND a newer open row (closed appears FIRST!)
    //       (2) IA1604 is open sap_bom_gap (omitted from partial marketingSkus subset -> MUST stay open!)
    //       (3) UNIT7914 is open product_tree_gap and explicitly retired (active: false -> SHOULD go to verifying)
    await issuesCol.create({
      issue_code: 'INS-PTREE-OLD-CLOSED',
      title: 'UNIT-338 历史已关闭',
      category: 'product_tree_gap',
      severity: 'P0',
      source_system: 'SAP×营销×规划',
      model_code: 'UNIT-338',
      sap_code: '5010001735',
      status: 'closed',
      resolution_note: '历史单',
    });
    await issuesCol.create({
      issue_code: 'INS-PTREE-REOPENED',
      title: 'UNIT-338 重开缺口',
      category: 'product_tree_gap',
      severity: 'P0',
      source_system: 'SAP×营销×规划',
      model_code: 'UNIT-338',
      sap_code: '5010001735',
      status: 'open',
      resolution_note: '',
    });
    await issuesCol.create({
      issue_code: 'INS-BOM-UNRELATED',
      title: 'IA1604 仍在缺 BOM',
      category: 'sap_bom_gap',
      severity: 'P1',
      source_system: 'SAP×营销×规划',
      model_code: 'IA1604',
      sap_code: '',
      status: 'open',
      resolution_note: '',
    });
    await issuesCol.create({
      issue_code: 'INS-PTREE-RETIRED',
      title: 'UNIT7914 计划退市型号',
      category: 'product_tree_gap',
      severity: 'P0',
      source_system: 'SAP×营销×规划',
      model_code: 'UNIT7914',
      sap_code: '',
      status: 'open',
      resolution_note: '',
    });

    const summary = await runThreeWayReconciliation(db, {
      planningBundle: makePlanningBundle([]),
      marketingSkus: [
        { modelCode: 'UNIT-338', productLine: '光测产品线', sapCode: '5010001735' },
        { modelCode: 'UNIT7914', productLine: '光测产品线', active: false },
      ],
      nowMs: Date.parse('2026-12-10T11:00:00.000Z'),
      actor: RECONCILE_ACTOR,
    });

    expect(summary.added).toBe(0);
    expect(summary.autoResolvedToVerifying).toBe(1); // ONLY UNIT7914 (explicitly active:false)
    expect(summary.stillOpen).toBe(2); // UNIT-338 reopened + IA1604 omitted from partial subset
    expect(summary.unchanged).toBe(1); // UNIT-338 historical closed

    const rows = db._rows('rd_insights_issues');
    expect(rows.find((r: any) => r.issue_code === 'INS-PTREE-OLD-CLOSED').status).toBe('closed');
    expect(rows.find((r: any) => r.issue_code === 'INS-PTREE-REOPENED').status).toBe('open');
    expect(rows.find((r: any) => r.issue_code === 'INS-BOM-UNRELATED').status).toBe('open');
    expect(rows.find((r: any) => r.issue_code === 'INS-PTREE-RETIRED').status).toBe('verifying');
  });

  it('[P1-2] retries on 23505 issue_code collision and honors optimistic status guard against concurrent human close', async () => {
    const parts = db.getCollection('rd_plm_parts').model;
    const issuesCol = db.getCollection('rd_insights_issues');

    await parts.create({
      sap_code: '5011002621',
      name: 'UNIT-338 光测仪',
      product_type: 'FERT',
      has_bom: true,
    });
    await parts.create({
      sap_code: '5011001111',
      name: 'UNIT1248 校准器',
      product_type: 'FERT',
      has_bom: true,
    });

    // Seed UNIT1248 open issue that will be aligned in planning tree
    await issuesCol.model.create({
      issue_code: 'INS-PTREE-RACE',
      title: 'UNIT1248 规划缺口',
      category: 'product_tree_gap',
      severity: 'P0',
      source_system: 'SAP×营销×规划',
      model_code: 'UNIT1248',
      sap_code: '5011001111',
      status: 'open',
      resolution_note: '',
    });

    // Simulate: (a) 1st create attempt throws 23505 unique collision -> must retry with suffix & succeed!
    //           (b) concurrent human changes INS-PTREE-RACE to 'closed' right before reconciler updates it!
    const origCreate = issuesCol.model.create.bind(issuesCol.model);
    let createCalls = 0;
    issuesCol.model.create = async (vals: any, opts: any) => {
      createCalls++;
      if (createCalls === 1) {
        const err: any = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        throw err;
      }
      return origCreate(vals, opts);
    };

    const origUpdate = issuesCol.model.update.bind(issuesCol.model);
    issuesCol.model.update = async (vals: any, opts: any) => {
      // Simulate human closing INS-PTREE-RACE concurrently right before optimistic update
      const target = db._rows('rd_insights_issues').find((r: any) => r.issue_code === 'INS-PTREE-RACE');
      if (target) {
        target.status = 'closed';
        target.resolution_note = '人工抢先销项';
      }
      return origUpdate(vals, opts);
    };

    const summary = await runThreeWayReconciliation(db, {
      planningBundle: makePlanningBundle([
        { id: 'p-1111', c: 'UNIT1248', n: 'UNIT1248 校准器', fc: 'SE.01', sr: '', st: '已确认' },
      ]),
      marketingSkus: [
        { modelCode: 'UNIT-338', productLine: '光测产品线', sapCode: '5011002621' },
        { modelCode: 'UNIT1248', productLine: '传感产品线', sapCode: '5011001111' },
      ],
      nowMs: Date.parse('2026-12-10T12:00:00.000Z'),
      actor: RECONCILE_ACTOR,
    });

    expect(createCalls).toBe(2); // retried with suffix after 23505!
    expect(summary.added).toBe(1);
    expect(summary.autoResolvedToVerifying).toBe(0); // optimistic lock prevented overwriting human close!
    expect(summary.unchanged).toBe(1);

    const rows = db._rows('rd_insights_issues');
    const inserted = rows.find((r: any) => r.model_code === 'UNIT-338');
    expect(inserted.issue_code).toMatch(/^AUTO-PTREE-UNIT-338-[0-9A-F]{4}$/);
    const raced = rows.find((r: any) => r.issue_code === 'INS-PTREE-RACE');
    expect(raced.status).toBe('closed');
    expect(raced.resolution_note).toBe('人工抢先销项');
  });

  it('enforces single-flight lock, 60s cooldown, and [P2-2] releases lock without cooldown on exception', async () => {
    const partsCol = db.getCollection('rd_plm_parts');
    await partsCol.model.create({
      sap_code: '5011009001',
      name: 'UNIT9138 旗舰光测仪',
      product_type: 'FERT',
      has_bom: true,
    });

    // P2-2: Inject transient failure first -> lock must release & cooldown must stay 0
    const origFindAll = partsCol.model.findAll.bind(partsCol.model);
    let shouldFail = true;
    let findAllCalls = 0;
    partsCol.model.findAll = async (...args: any[]) => {
      if (shouldFail) {
        throw new Error('TRANSIENT_DB_ERROR');
      }
      findAllCalls++;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return origFindAll(...args);
    };

    const t0 = Date.parse('2026-12-10T10:00:00.000Z');
    await expect(
      runThreeWayReconciliation(db, {
        planningBundle: makePlanningBundle([]),
        marketingSkus: [{ modelCode: 'UNIT9138', productLine: '光测产品线' }],
        nowMs: t0,
        actor: RECONCILE_ACTOR,
      }),
    ).rejects.toThrow('TRANSIENT_DB_ERROR');

    const statusAfterErr = getInsightsReconcileStatus(t0 + 1000);
    expect(statusAfterErr.inFlight).toBe(false);
    expect(statusAfterErr.cooldownRemainingSec).toBe(0);

    // Immediate retry succeeds and single-flight deduplicates 3 concurrent calls
    shouldFail = false;
    const [r1, r2, r3] = await Promise.all([
      runThreeWayReconciliation(db, {
        planningBundle: makePlanningBundle([]),
        marketingSkus: [{ modelCode: 'UNIT9138', productLine: '光测产品线' }],
        nowMs: t0 + 1000,
        actor: RECONCILE_ACTOR,
      }),
      runThreeWayReconciliation(db, {
        planningBundle: makePlanningBundle([]),
        marketingSkus: [{ modelCode: 'UNIT9138', productLine: '光测产品线' }],
        nowMs: t0 + 1010,
        actor: RECONCILE_ACTOR,
      }),
      runThreeWayReconciliation(db, {
        planningBundle: makePlanningBundle([]),
        marketingSkus: [{ modelCode: 'UNIT9138', productLine: '光测产品线' }],
        nowMs: t0 + 1020,
        actor: RECONCILE_ACTOR,
      }),
    ]);

    expect(findAllCalls).toBe(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);

    // Within 60s cooldown -> throws 429 RECONCILE_COOLDOWN
    await expect(
      runThreeWayReconciliation(db, {
        planningBundle: makePlanningBundle([]),
        nowMs: t0 + 21_000,
        actor: RECONCILE_ACTOR,
      }),
    ).rejects.toMatchObject({
      code: 'RECONCILE_COOLDOWN',
      status: 429,
    });

    // After 60s -> allowed again
    const afterCooldown = await runThreeWayReconciliation(db, {
      planningBundle: makePlanningBundle([]),
      marketingSkus: [{ modelCode: 'UNIT9138', productLine: '光测产品线' }],
      nowMs: t0 + 1000 + RECONCILE_COOLDOWN_MS,
      trigger: 'scheduled',
      actor: RECONCILE_ACTOR,
    });
    expect(afterCooldown.trigger).toBe('scheduled');
    expect(afterCooldown.stillOpen).toBe(1);
  });
});

describe('Wave 2 Track C: Compliance Certs & Procurement AVL Bulk Import Security & Integrity', () => {
  let db: any;
  const fixedNowMs = Date.parse('2026-12-10T00:00:00.000Z');

  beforeEach(() => {
    db = createInMemoryDb();
  });

  const cert = {
    certNo: 'CE-001', certType: 'CE', material: 'PART-A', productName: '样品',
    authority: '测试机构', issuedAt: '2029-01-01', expiresAt: '2030-04-02',
  };

  it('requires a successful, unexpired precheck for this user and exact batch, consumed once', async () => {
    const submit = (rows = [cert], actor = CERT_ACTOR, now = fixedNowMs) =>
      bulkImportComplianceCerts(db, { rows, dryRun: false }, actor, now);
    const denied = { code: 'CERT_PRECHECK_REQUIRED', status: 409 };
    await expect(submit()).rejects.toMatchObject(denied);
    const failed = await bulkImportComplianceCerts(db, { rows: [cert, cert], dryRun: true }, CERT_ACTOR, fixedNowMs);
    expect(failed.errorCount).toBe(1);
    await expect(submit()).rejects.toMatchObject(denied);
    const preview = () => bulkImportComplianceCerts(db, { rows: [cert], dryRun: true }, CERT_ACTOR, fixedNowMs);
    await preview();
    await expect(submit([{ ...cert, productName: '更改' }])).rejects.toMatchObject(denied);
    await expect(submit([cert], { ...CERT_ACTOR, userId: 'u-qa-2' })).rejects.toMatchObject(denied);
    await expect(submit([cert], CERT_ACTOR, fixedNowMs + 300_000)).rejects.toMatchObject(denied);
    expect(db._rows('rd_plm_compliance_certs')).toHaveLength(0);
    await preview();
    await expect(submit()).resolves.toMatchObject({ committedCount: 1 });
    await expect(submit()).rejects.toMatchObject(denied);
  });

  it('uses the Shanghai day at 06:00 for preview, storage and both local and synced listings', async () => {
    const now = Date.parse('2030-01-01T22:00:00Z');
    const rows = [cert, { ...cert, certNo: 'CE-002', expiresAt: '2030-01-01' }];
    const expected = [
      { daysRemaining: 90, expiryStatus: 'expiring_soon' },
      { daysRemaining: -1, expiryStatus: 'expired' },
    ];
    for (const dryRun of [true, false]) {
      const result = await bulkImportComplianceCerts(db, { rows, dryRun }, CERT_ACTOR, now);
      expect(result.rows).toMatchObject(expected);
      expect(result).toMatchObject({ expiringSoonCount: 1, expiredCount: 1 });
    }
    const stored = db._rows('rd_plm_compliance_certs');
    expect(stored).toMatchObject([{ status: 'expiring_soon' }, { status: 'expired' }]);
    for (const source_system of [null, 'sync']) {
      for (const row of stored) row.source_system = source_system;
      expect((await listComplianceCerts(db, {}, now)).items).toMatchObject([
        { daysRemaining: 90, status: 'expiring_soon' }, { daysRemaining: -1, status: 'expired' },
      ]);
    }
  });

  it('[P1-3] preserves existing file_id and note when CSV update omits those columns, and computes 90-day alert accurately', async () => {
    const certCol = db.getCollection('rd_plm_compliance_certs').model;
    await certCol.create({
      cert_no: 'EX-2025-001',
      cert_type: '防爆Ex',
      material: '5010001735',
      product_name: 'UNIT-338 旧版本',
      authority: '国家防爆中心',
      issued_at: new Date('2025-01-01T00:00:00.000Z'),
      expires_at: new Date('2027-01-01T00:00:00.000Z'),
      safety_critical: true,
      status: 'valid',
      file_id: 'VAULT-CERT-9988',
      note: '既有重要防爆认证附件说明',
    });

    // Template CSV intentionally omits fileId and note columns
    const csvWithoutFileOrNote = [
      'certNo,certType,material,productName,authority,issuedAt,expiresAt,safetyCritical',
      'EX-2025-001,防爆Ex,5010001735,UNIT-338 光学成像仪,国家防爆电气质检中心,2025-01-01,2027-02-01,true',
      'MET-2026-009,计量型式批准,5011000954,UNIT2987 记录仪,省级计量院,2025-06-01,2030-05-31,false',
    ].join('\n');

    const preview = await bulkImportComplianceCerts(
      db, { csvText: csvWithoutFileOrNote, dryRun: true }, CERT_ACTOR, fixedNowMs,
    );
    expect(preview.errorCount).toBe(0);
    const commit = await bulkImportComplianceCerts(
      db,
      { csvText: csvWithoutFileOrNote, dryRun: false },
      CERT_ACTOR,
      fixedNowMs,
    );
    expect(commit.committedCount).toBe(2);
    expect(commit.expiringSoonCount).toBe(1);

    const updatedEx = db._rows('rd_plm_compliance_certs').find((r: any) => r.cert_no === 'EX-2025-001');
    expect(updatedEx.status).toBe('expiring_soon');
    expect(updatedEx.file_id).toBe('VAULT-CERT-9988'); // PRESERVED!
    expect(updatedEx.note).toBe('既有重要防爆认证附件说明'); // PRESERVED!
  });

  it('[P0-2] blocks CSV formula/DDE injection (=, +, -, @, \\t, \\r, leading-space =) in both CSV and JSON payloads', async () => {
    const partCol = db.getCollection('rd_plm_parts').model;
    await partCol.create({
      sap_code: '5013000237',
      name: 'RK3588 底板',
      avl_json: [],
      history_json: [],
    });

    const payloads = [
      "sapCode,vendor,role,mpn,status,note\n5013000237,=CMD|' /C calc'!A0,主,MPN-1,approved,ok",
      'sapCode,vendor,role,mpn,status,note\n5013000237,供应商A,主,MPN-1,approved," =HYPERLINK(\\"http://untrusted.example.org/catalog\\")"',
      'sapCode,vendor,role,mpn,status,note\n5013000237,\t=1+1,主,MPN-1,approved,ok',
      'sapCode,vendor,role,mpn,status,note\n5013000237,+1+1,主,MPN-1,approved,ok',
      'sapCode,vendor,role,mpn,status,note\n5013000237,-2+3,主,MPN-1,approved,ok',
      'sapCode,vendor,role,mpn,status,note\n5013000237,@SUM(1+1),主,MPN-1,approved,ok',
    ];

    for (const csvText of payloads) {
      await expect(
        bulkImportAvlSuppliers(db, { csvText, dryRun: true }, AVL_ACTOR, fixedNowMs),
      ).rejects.toMatchObject({
        code: 'CSV_FORMULA_INJECTION_DETECTED',
        status: 400,
      });
    }

    // Also block in compliance certs JSON rows
    await expect(
      bulkImportComplianceCerts(
        db,
        {
          dryRun: true,
          rows: [
            {
              certNo: 'EX-2026-001',
              certType: '防爆Ex',
              material: '5010001735',
              productName: 'UNIT-338',
              authority: '国家防爆中心',
              issuedAt: '2025-01-01',
              expiresAt: '2028-01-01',
              note: ' =IMPORTXML("http://untrusted.example.org/catalog","/")',
            },
          ],
        },
        CERT_ACTOR,
        fixedNowMs,
      ),
    ).rejects.toMatchObject({
      code: 'CSV_FORMULA_INJECTION_DETECTED',
      status: 400,
    });
  });

  it('[P0-3 & P2-2] blocks floor/unit/tax prices, EN compound keys, cell prices/landlines/contacts, empty/extra CSV columns, and dual rows+csvText', async () => {
    const partCol = db.getCollection('rd_plm_parts').model;
    await partCol.create({
      sap_code: '5013000237',
      name: 'RK3588 底板',
      avl_json: [],
      history_json: [],
    });

    // 1. Forbidden CN headers including 底价 / 目标价 / 含税 / 未税 / 折扣
    for (const cnCol of ['底价', '目标价', '协议价', '含税', '未税', '折扣', '总价']) {
      const csv = `sapCode,vendor,role,mpn,status,${cnCol}\n5013000237,供应商A,主,MPN-1,approved,100`;
      await expect(
        bulkImportAvlSuppliers(db, { csvText: csv, dryRun: true }, AVL_ACTOR, fixedNowMs),
      ).rejects.toMatchObject({ code: 'FORBIDDEN_PII_OR_PRICE_FIELD', status: 400 });
    }

    // 2. Forbidden EN compound headers
    for (const enCol of [
      'floor_price',
      'unitPrice',
      'price_usd',
      'cost_usd',
      'vendor_phone',
      'supplier_email',
      'sales_contact',
    ]) {
      const csv = `sapCode,vendor,role,mpn,status,${enCol}\n5013000237,供应商A,主,MPN-1,approved,val`;
      await expect(
        bulkImportAvlSuppliers(db, { csvText: csv, dryRun: true }, AVL_ACTOR, fixedNowMs),
      ).rejects.toMatchObject({ code: 'FORBIDDEN_PII_OR_PRICE_FIELD', status: 400 });
    }

    // 3. Price/currency/landline/contact embedded in cell text (note)
    const badNotes = [
      '含税单价 ¥128.50',
      '底价 115 元',
      '参考 USD 18.5 供货',
      ['座机 ', '0571', '-', '88889999'].join(''),
      '联系人：采购接口',
      `对接 ${['139', '0013', '9000'].join('')}`,
      `联系 ${['demo', '@example.com'].join('')}`,
    ];
    for (const note of badNotes) {
      await expect(
        bulkImportAvlSuppliers(
          db,
          {
            dryRun: true,
            rows: [
              {
                sapCode: '5013000237',
                vendor: '供应商A',
                role: '主',
                status: 'approved',
                note,
              },
            ],
          },
          AVL_ACTOR,
          fixedNowMs,
        ),
      ).rejects.toMatchObject({ code: 'FORBIDDEN_PII_OR_PRICE_FIELD', status: 400 });
    }

    // 4. Empty CSV header & extra unnamed trailing column
    await expect(
      bulkImportAvlSuppliers(
        db,
        { csvText: 'sapCode,vendor,,status\n5013000237,供应商A,100,approved', dryRun: true },
        AVL_ACTOR,
        fixedNowMs,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CSV_STRUCTURE', status: 400 });

    await expect(
      bulkImportAvlSuppliers(
        db,
        {
          csvText: 'sapCode,vendor,role,status\n5013000237,供应商A,主,approved,hidden_extra_col',
          dryRun: true,
        },
        AVL_ACTOR,
        fixedNowMs,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CSV_STRUCTURE', status: 400 });

    // 5. P2-2: Dual-source rows + csvText rejected
    await expect(
      bulkImportAvlSuppliers(
        db,
        {
          dryRun: true,
          rows: [{ sapCode: '5013000237', vendor: '供应商A', role: '主', status: 'approved' }],
          csvText: 'sapCode,vendor,role,status\n5013000237,供应商A,主,approved',
        },
        AVL_ACTOR,
        fixedNowMs,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_BULK_IMPORT_INPUT', status: 400 });
  });

  it('[P1-3] locks target part inside transaction and merges against latest concurrent avl_json without touching unrelated parts', async () => {
    const partCol = db.getCollection('rd_plm_parts');
    await partCol.model.create({
      sap_code: '5013000237',
      name: 'RK3588 主控底板 PCBA',
      rev: 'B.1',
      avl_json: [{ vendor: '既有主力厂A', role: '主', mpn: 'OLD-1', status: 'approved' }],
      history_json: [],
    });
    await partCol.model.create({
      sap_code: '5013000999',
      name: '未参与本次导入的无关物料',
      rev: 'A.1',
      avl_json: [{ vendor: '原厂独供', role: '主', mpn: 'KEEP-ME', status: 'approved' }],
      history_json: [],
    });

    // Simulate concurrent approval injecting another supplier right before transaction lock reads the row
    const origFindOne = partCol.model.findOne.bind(partCol.model);
    const lockOptionsSeen: any[] = [];
    partCol.model.findOne = async (opts: any) => {
      if (opts?.lock) {
        lockOptionsSeen.push(opts.lock);
        const target = db._rows('rd_plm_parts').find((p: any) => p.sap_code === '5013000237');
        if (target && !target.avl_json.some((e: any) => e.vendor === '并发准入三供厂')) {
          target.avl_json.push({
            vendor: '并发准入三供厂',
            role: '备',
            mpn: 'CONCURRENT-3',
            status: 'approved',
          });
        }
      }
      return origFindOne(opts);
    };

    const res = await bulkImportAvlSuppliers(
      db,
      {
        dryRun: false,
        rows: [
          {
            sapCode: '5013000237',
            vendor: '华南二供厂B',
            role: '备',
            mpn: 'HN-2',
            status: 'approved',
          },
        ],
      },
      AVL_ACTOR,
      fixedNowMs,
    );

    expect(res.committedPartsCount).toBe(1);
    expect(lockOptionsSeen).toEqual(['UPDATE']);

    const updated = db._rows('rd_plm_parts').find((p: any) => p.sap_code === '5013000237');
    // ALL THREE vendors survive: original + concurrently approved + newly bulk-imported!
    expect(updated.avl_json.map((e: any) => e.vendor)).toEqual([
      '既有主力厂A',
      '并发准入三供厂',
      '华南二供厂B',
    ]);
    // Audit trail captures actor userId + roles
    expect(updated.history_json[0].summary).toContain('u-proc-1');
    expect(updated.history_json[0].summary).toContain('procurement_admin');

    // Unrelated part untouched
    const untouched = db._rows('rd_plm_parts').find((p: any) => p.sap_code === '5013000999');
    expect(untouched.avl_json).toEqual([
      { vendor: '原厂独供', role: '主', mpn: 'KEEP-ME', status: 'approved' },
    ]);
  });

  it('enforces 500-row cert limit and 1,000-row AVL limit', async () => {
    const oversizedCerts = Array.from({ length: MAX_CERT_IMPORT_ROWS + 1 }, (_, i) => ({
      certNo: `CERT-${i + 1}`,
      certType: 'CE',
      material: '5010001735',
      productName: 'UNIT-338',
      authority: 'TUV',
      issuedAt: '2025-01-01',
      expiresAt: '2028-01-01',
    }));
    await expect(
      bulkImportComplianceCerts(db, { rows: oversizedCerts, dryRun: true }, CERT_ACTOR, fixedNowMs),
    ).rejects.toMatchObject({ code: 'BATCH_LIMIT_EXCEEDED', status: 400 });

    const oversizedAvl = Array.from({ length: MAX_AVL_IMPORT_ROWS + 1 }, (_, i) => ({
      sapCode: '5013000237',
      vendor: `供应商-${i + 1}`,
      role: '备',
      status: 'approved',
    }));
    await expect(
      bulkImportAvlSuppliers(db, { rows: oversizedAvl, dryRun: true }, AVL_ACTOR, fixedNowMs),
    ).rejects.toMatchObject({ code: 'BATCH_LIMIT_EXCEEDED', status: 400 });
  });
});

describe('[P0-1 & P2-1] Wave 2 Ops Actions Auth, DB-Backed RBAC & Spoofed X-Role Rejection', () => {
  let db: any;

  beforeEach(async () => {
    db = createInMemoryDb({ withRolesUsers: true });
    resetInsightsReconcilerStateForTests();
    const rolesUsers = db.getCollection('rolesUsers').model;
    await rolesUsers.create({ userId: 10, roleName: 'member' });
    await rolesUsers.create({ userId: 20, roleName: 'procurement_admin' });
    await rolesUsers.create({ userId: 30, roleName: 'quality_admin' });
    await rolesUsers.create({ userId: 40, roleName: 'planning_lead' });
  });

  it('exports WAVE2_OPS_ACTION_NAMES matching createWave2OpsActions keys', () => {
    const actions = createWave2OpsActions(db);
    expect([...WAVE2_OPS_ACTION_NAMES].sort()).toEqual(Object.keys(actions).sort());
  });

  it('rejects anonymous & guest sessions with 401 UNAUTHORIZED across all 4 actions', async () => {
    const actions = createWave2OpsActions(db);

    for (const actionName of WAVE2_OPS_ACTION_NAMES) {
      // 1. Completely anonymous (no currentUser)
      const anonCtx: any = {
        db,
        state: {},
        headers: { 'x-role': 'root' }, // spoofed header must NOT bypass 401
        action: { params: {} },
        request: { body: {} },
        query: {},
      };
      await actions[actionName](anonCtx, vi.fn().mockResolvedValue(undefined));
      expect(anonCtx.status, `${actionName} anon status`).toBe(401);
      expect(anonCtx.body.code).toBe('UNAUTHORIZED');

      // 2. Guest user session
      const guestCtx: any = {
        db,
        state: { currentUser: { id: 'guest', username: 'anonymous', roles: ['anonymous'] } },
        headers: {},
        action: { params: {} },
        request: { body: {} },
        query: {},
      };
      await actions[actionName](guestCtx, vi.fn().mockResolvedValue(undefined));
      expect(guestCtx.status, `${actionName} guest status`).toBe(401);
      expect(guestCtx.body.code).toBe('UNAUTHORIZED');
    }
  });

  it('rejects low-privilege DB member with 403 FORBIDDEN even when spoofing X-Role: root or ctx.state.currentRole', async () => {
    const actions = createWave2OpsActions(db);

    for (const writeAction of [
      'insightsReconcileRun',
      'plmComplianceBulkImport',
      'plmAvlBulkImport',
    ] as const) {
      const ctx: any = {
        db,
        state: {
          currentUser: { id: 10, nickname: '普通研发成员', roles: ['root'] }, // spoofed in-memory role ignored because rolesUsers DB says 'member'!
          currentRole: 'root', // spoofed currentRole ignored!
        },
        headers: { 'x-role': 'root' }, // spoofed X-Role ignored!
        action: { params: {} },
        request: { body: {} },
        query: {},
      };
      await actions[writeAction](ctx, vi.fn().mockResolvedValue(undefined));
      expect(ctx.status, `${writeAction} low-priv status`).toBe(403);
      expect(ctx.body.code).toBe('FORBIDDEN');
    }

    // Authenticated member CAN read insightsReconcileStatus (200)
    const statusCtx: any = {
      db,
      state: { currentUser: { id: 10, nickname: '普通研发成员' } },
      headers: {},
      action: { params: {} },
      request: { body: {} },
      query: {},
    };
    await actions.insightsReconcileStatus(statusCtx, vi.fn().mockResolvedValue(undefined));
    expect(statusCtx.withoutDataWrapping).toBe(true);
    expect(statusCtx.body.data).toMatchObject({ inFlight: false, cooldownMs: RECONCILE_COOLDOWN_MS });
  });

  it.each([
    ['rd_builder', true], ['rd_pmo', true], ['quality_admin', true], ['plm_admin', true],
    ['rd_member', false], ['rd_viewer', false], ['guest', false], [null, false],
  ] as const)('checks DB role %s for certificate and AVL imports', async (role, permitted) => {
    const actions = createWave2OpsActions(db);
    if (role) await db.getCollection('rolesUsers').model.create({ userId: 50, roleName: role });
    const material = '5013000237';
    await db.getCollection('rd_plm_parts').model.create({
      sap_code: material, name: '测试底板', avl_json: [], history_json: [],
    });
    for (const [action, row, count] of [
      ['plmComplianceBulkImport', {
        certNo: 'EX-TEST-01', certType: '防爆Ex', material, productName: '测试产品',
        authority: '测试机构', issuedAt: '2026-01-01', expiresAt: '2030-01-01',
      }, 'committedCount'],
      ['plmAvlBulkImport', {
        sapCode: material, vendor: '测试供应商', role: '备', status: 'approved',
      }, 'committedPartsCount'],
    ] as const) {
      for (const dryRun of [true, false]) {
        const ctx: any = {
          db, state: { currentUser: { id: 50, nickname: '导入测试', roles: ['root'] } },
          action: { params: {} }, request: { body: { dryRun, rows: [row] } }, headers: {}, query: {},
        };
        await actions[action](ctx, vi.fn().mockResolvedValue(undefined));
        if (permitted) {
          expect(ctx.body.data, action).toMatchObject({ dryRun, errorCount: 0, [count]: dryRun ? 0 : 1 });
        } else {
          expect(ctx.status, action).toBe(403);
          expect(ctx.body.code).toBe('FORBIDDEN');
        }
      }
    }
    expect(db._rows('rd_plm_compliance_certs')).toHaveLength(permitted ? 1 : 0);
    expect(db._rows('rd_plm_parts')[0].avl_json).toHaveLength(permitted ? 1 : 0);
  });

  it('allows DB-verified procurement_admin to run plmAvlBulkImport and rejects service-layer calls from unauthorized actors', async () => {
    const partCol = db.getCollection('rd_plm_parts').model;
    await partCol.create({
      sap_code: '5013000237',
      name: 'RK3588 底板',
      lifecycle: '已发布',
      avl_json: [],
      history_json: [],
    });

    // Direct service-layer call by member -> 403
    await expect(
      bulkImportAvlSuppliers(
        db,
        {
          dryRun: true,
          rows: [{ sapCode: '5013000237', vendor: '供应商A', role: '备', status: 'approved' }],
        },
        { userId: '10', name: '普通研发成员', roles: ['member'] },
      ),
    ).rejects.toBeInstanceOf(Wave2OpsError);

    // Action call by DB-verified procurement_admin (userId 20) -> 200
    const actions = createWave2OpsActions(db);
    const ctx: any = {
      db,
      state: { currentUser: { id: 20, nickname: '采购主数据负责人' } },
      headers: {},
      action: { params: {} },
      request: {
        body: {
          dryRun: true,
          rows: [{ sapCode: '5013000237', vendor: '供应商A', role: '备', status: 'approved' }],
        },
      },
      query: {},
    };
    await actions.plmAvlBulkImport(ctx, vi.fn().mockResolvedValue(undefined));
    expect(ctx.withoutDataWrapping).toBe(true);
    expect(ctx.body.data).toMatchObject({
      kind: 'avl_suppliers',
      dryRun: true,
      insertCount: 1,
      errorCount: 0,
    });
  });
});
