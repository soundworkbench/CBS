import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  convertDeltaToTargetUnit,
  convertToTargetUnit,
  createDfmeaLabActions,
  registerDfmeaLabCollections,
} from '../src/server/dfmea-lab/index';
import {
  getLabTestTemplatePreset,
  LAB_TEST_DOMAINS,
} from '../src/shared/dfmea-lab/index';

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

function createLabMockDb(options: {
  userRoles?: Array<{ userId: number; roleName: string }>;
  projects?: Array<{ id: number; work_item_id: string; name: string }>;
  vaultFiles?: Array<{ id: number; file_id: string; file_name: string }>;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  let autoId = 1;

  if (options.userRoles) tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  if (options.projects) tables.set('rd_projects', options.projects.map((p) => ({ ...p })));
  if (options.vaultFiles) tables.set('rd_plm_files', options.vaultFiles.map((f) => ({ ...f })));

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({ ...row, toJSON: () => structuredClone(row) });

    return {
      async findAll(opts: Record<string, any> = {}) {
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T06:00:00.000Z');
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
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
        tables.set(name, remaining);
        return rows.length - remaining.length;
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'postgres',
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        try {
          return await fn({ LOCK: { UPDATE: 'UPDATE' } });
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
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    getRepository(name: string) {
      const col = collections.get(name);
      if (!col) return undefined;
      return {
        async find(opts: any = {}) {
          return col.model.findAll({ where: opts.filter });
        },
        async findOne(opts: any = {}) {
          return col.model.findOne({ where: opts.filter });
        },
      };
    },
  };

  registerDfmeaLabCollections(db);
  db.collection({ name: 'rolesUsers' });
  db.collection({ name: 'rd_projects' });
  db.collection({ name: 'rd_plm_files' });
  return { db, tables };
}

function makeCtx(options: {
  db: any;
  user?: Record<string, any>;
  query?: Record<string, any>;
  body?: Record<string, any>;
}): any {
  return {
    db: options.db,
    headers: {},
    state: { currentUser: options.user },
    request: {
      method: 'POST',
      headers: {},
      query: options.query ?? {},
      body: options.body ?? {},
    },
    action: { params: { ...(options.query ?? {}), values: options.body } },
    status: 200,
    body: undefined as any,
  };
}

describe('Wave 4B Lane Q — P1-1 Template Guardrail, Required Date, Verdict Consistency & FK Verification', () => {
  it('templates contain NO prefilled measurements or pass verdicts, and backend rejects raw templates & missing tested_at', async () => {
    const { db } = createLabMockDb({
      userRoles: [{ userId: 50, roleName: 'test_lead' }],
      projects: [{ id: 101, work_item_id: 'PROJ-EX-01', name: '防爆测量仪项目' }],
      vaultFiles: [{ id: 700, file_id: 'VF-700', file_name: 'ex_report.pdf' }],
    });
    const actions = createDfmeaLabActions({ db });
    const actor = { id: 50, nickname: '真实测试人姓名不应落库' };

    // 1. All 5 templates must have empty measuredValue/margin and passed === null
    const tplCtx = makeCtx({ db, user: actor });
    await actions.labMetricTemplates(tplCtx, async () => {});
    expect(tplCtx.status).toBe(200);
    expect(tplCtx.body.data.templates).toHaveLength(LAB_TEST_DOMAINS.length);
    for (const domain of LAB_TEST_DOMAINS) {
      const preset = getLabTestTemplatePreset(domain);
      expect(preset.metrics.length).toBeGreaterThanOrEqual(4);
      for (const m of preset.metrics) {
        expect(m.measuredValue).toBe('');
        expect(m.margin).toBe('');
        expect(m.passed).toBeNull();
      }
    }

    // 2. Submitting raw ex_proof template directly -> 400
    const rawExTpl = getLabTestTemplatePreset('ex_proof');
    const cRawTpl = makeCtx({
      db,
      user: actor,
      body: {
        product_sap_code: '7019999919',
        test_domain: 'ex_proof',
        test_standard: rawExTpl.defaultStandard,
        hw_rev: 'V1.0',
        tested_at: '2026-11-01',
        overall_result: 'pass',
        metrics_json: rawExTpl.metrics,
      },
    });
    await actions.labMetricCreate(cRawTpl, async () => {});
    expect(cRawTpl.status).toBe(400);

    // 3. Missing tested_at -> 400 (backend MUST NOT silently backfill current time)
    const cNoDate = makeCtx({
      db,
      user: actor,
      body: {
        product_sap_code: '7019999919',
        test_domain: 'emc',
        test_standard: 'EN 55032 Class B',
        hw_rev: 'V1.0',
        overall_result: 'pass',
        metrics_json: [
          { key: 'ce', label: '传导骚扰', targetSpec: '>= +3', measuredValue: '+6.2', unit: 'dB', margin: '+3.2 dB', passed: true },
        ],
      },
    });
    await actions.labMetricCreate(cNoDate, async () => {});
    expect(cNoDate.status).toBe(400);

    // 4. Inconsistent verdict: any metric passed=false with overall_result='pass' -> 400
    const cInconsistent = makeCtx({
      db,
      user: actor,
      body: {
        product_sap_code: '7019999919',
        test_domain: 'emc',
        test_standard: 'EN 55032 Class B',
        hw_rev: 'V1.0',
        tested_at: '2026-11-01',
        overall_result: 'pass',
        metrics_json: [
          { key: 'ce', label: '传导骚扰', targetSpec: '>= +3', measuredValue: '+6.2', unit: 'dB', margin: '+3.2 dB', passed: true },
          { key: 're', label: '辐射骚扰', targetSpec: '>= +3', measuredValue: '+1.0', unit: 'dB', margin: '-2.0 dB', passed: false },
        ],
      },
    });
    await actions.labMetricCreate(cInconsistent, async () => {});
    expect(cInconsistent.status).toBe(400);

    // 5. Nonexistent vault_file_id -> 404; nonexistent project_id -> 404
    const validBase = {
      product_sap_code: '7019999919',
      test_domain: 'emc',
      test_standard: 'EN 55032 Class B',
      hw_rev: 'V1.0',
      tested_at: '2026-11-01',
      overall_result: 'conditional',
      metrics_json: [
        { key: 'ce', label: '传导骚扰', targetSpec: '>= +3', measuredValue: '+6.2', unit: 'dB', margin: '+3.2 dB', passed: true },
        { key: 're', label: '辐射骚扰', targetSpec: '>= +3', measuredValue: '+1.0', unit: 'dB', margin: '-2.0 dB', passed: false },
      ],
    };

    const cBadVault = makeCtx({ db, user: actor, body: { ...validBase, vault_file_id: 9999 } });
    await actions.labMetricCreate(cBadVault, async () => {});
    expect(cBadVault.status).toBe(404);
    expect(cBadVault.body.code).toBe('VAULT_FILE_NOT_FOUND');

    const cBadProj = makeCtx({ db, user: actor, body: { ...validBase, project_id: 9999 } });
    await actions.labMetricCreate(cBadProj, async () => {});
    expect(cBadProj.status).toBe(404);
    expect(cBadProj.body.code).toBe('PROJECT_NOT_FOUND');

    // 6. Valid create with real project_id=101 and vault_file_id=700 -> 201, Zero-PII role title
    const cOk = makeCtx({
      db,
      user: actor,
      body: { ...validBase, project_id: 101, vault_file_id: 700 },
    });
    await actions.labMetricCreate(cOk, async () => {});
    expect(cOk.status).toBe(201);
    expect(cOk.body.data.created_by_user_id).toBe(50);
    expect(cOk.body.data.created_by_name).toBe('测试负责人');

    // 7. Updating overall_result to 'pass' while failing metric still exists -> 400
    const cBadUpdate = makeCtx({
      db,
      user: actor,
      body: { id: cOk.body.data.id, expected_lock_version: 1, overall_result: 'pass' },
    });
    await actions.labMetricUpdate(cBadUpdate, async () => {});
    expect(cBadUpdate.status).toBe(400);
    expect(cBadUpdate.body.code).toBe('INCONSISTENT_OVERALL_RESULT');
  });
});

describe('Wave 4B Lane Q — P1-2 SI Unit Normalization & Single-Report-Per-Rev Trend Consistency', () => {
  it('normalizes V1.0=500ms vs V1.1=1s to +500ms, rejects cross-dimension deltas, and avoids false delta on single-rev dual reports', async () => {
    const { db } = createLabMockDb({
      userRoles: [{ userId: 51, roleName: 'lab_engineer' }],
    });
    const actions = createDfmeaLabActions({ db });
    const actor = { id: 51 };

    // Single hw_rev V1.0 with TWO reports (older 400ms, newer 500ms)
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-ENV-2026-001',
          product_sap_code: '7019999919',
          test_domain: 'reliability_env',
          test_standard: 'GB/T 2423.1',
          hw_rev: 'V1.0',
          tested_at: '2026-10-01T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'boot_latency', label: '冷启动延迟', targetSpec: '<= 2000', measuredValue: '400', unit: 'ms', margin: '+1600 ms', passed: true },
          ],
        },
      }),
      async () => {},
    );
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-ENV-2026-002',
          product_sap_code: '7019999919',
          test_domain: 'reliability_env',
          test_standard: 'GB/T 2423.1',
          hw_rev: 'V1.0',
          tested_at: '2026-10-15T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'boot_latency', label: '冷启动延迟', targetSpec: '<= 2000', measuredValue: '500', unit: 'ms', margin: '+1500 ms', passed: true },
          ],
        },
      }),
      async () => {},
    );

    // Regression 1: Single hardware revision (V1.0) with 2 reports MUST NOT produce cross-rev delta!
    const cmpSingle = makeCtx({
      db,
      user: actor,
      query: { product_sap_code: '7019999919', test_domain: 'reliability_env' },
    });
    await actions.labMetricsCompare(cmpSingle, async () => {});
    expect(cmpSingle.status).toBe(200);
    expect(cmpSingle.body.data.hw_revs).toEqual(['V1.0']);
    expect(cmpSingle.body.data.reports).toHaveLength(1);
    expect(cmpSingle.body.data.reports[0].report_code).toBe('LAB-ENV-2026-002');
    const singleSeries = cmpSingle.body.data.series[0];
    expect(singleSeries.points).toHaveLength(1);
    expect(singleSeries.points[0].measuredValue).toBe('500');
    expect(singleSeries.comparable_rev_count).toBe(1);
    expect(singleSeries.delta).toBeNull();
    expect(singleSeries.deltaSummary).toBe('—');

    // Now add V1.1 = 1 s -> latest V1.0 (500 ms) vs V1.1 (1 s = 1000 ms) MUST yield +500 ms!
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-ENV-2026-003',
          product_sap_code: '7019999919',
          test_domain: 'reliability_env',
          test_standard: 'GB/T 2423.1',
          hw_rev: 'V1.1',
          tested_at: '2026-11-01T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'boot_latency', label: '冷启动延迟', targetSpec: '<= 2', measuredValue: '1', unit: 's', margin: '+1 s', passed: true },
          ],
        },
      }),
      async () => {},
    );

    const cmpTwoRevs = makeCtx({
      db,
      user: actor,
      query: { product_sap_code: '7019999919', test_domain: 'reliability_env' },
    });
    await actions.labMetricsCompare(cmpTwoRevs, async () => {});
    expect(cmpTwoRevs.status).toBe(200);
    expect(cmpTwoRevs.body.data.hw_revs).toEqual(['V1.0', 'V1.1']);
    const bootSeries = cmpTwoRevs.body.data.series.find((s: any) => s.key === 'boot_latency');
    expect(bootSeries.comparable).toBe(true);
    expect(bootSeries.unit).toBe('ms');
    expect(bootSeries.delta).toBe(500);
    expect(bootSeries.deltaSummary).toBe('+500 ms');
    expect(bootSeries.points).toHaveLength(2);
    expect(bootSeries.points[0].report_code).toBe('LAB-ENV-2026-002');
    expect(bootSeries.points[1].normalizedValue).toBe(1000);
    expect(bootSeries.points[1].normalizedUnit).toBe('ms');

    // Regression 2: Cross-dimension incompatible units (dB vs ms) MUST NOT compute delta
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-ACO-2026-001',
          product_sap_code: '7019999919',
          test_domain: 'acoustic',
          test_standard: 'IEC 61672 Class 1',
          hw_rev: 'V1.0',
          tested_at: '2026-10-01T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'metric_x', label: '异常混量纲指标', targetSpec: '>= 10', measuredValue: '12', unit: 'dB', margin: '+2 dB', passed: true },
          ],
        },
      }),
      async () => {},
    );
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-ACO-2026-002',
          product_sap_code: '7019999919',
          test_domain: 'acoustic',
          test_standard: 'IEC 61672 Class 1',
          hw_rev: 'V1.1',
          tested_at: '2026-11-01T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'metric_x', label: '异常混量纲指标', targetSpec: '<= 600', measuredValue: '500', unit: 'ms', margin: '+100 ms', passed: true },
          ],
        },
      }),
      async () => {},
    );

    const cmpIncomp = makeCtx({
      db,
      user: actor,
      query: { product_sap_code: '7019999919', test_domain: 'acoustic' },
    });
    await actions.labMetricsCompare(cmpIncomp, async () => {});
    const xSeries = cmpIncomp.body.data.series.find((s: any) => s.key === 'metric_x');
    expect(xSeries.comparable).toBe(false);
    expect(xSeries.delta).toBeNull();
    expect(xSeries.deltaSummary).toBe('单位不可比');
  });

  it('preserves SI prefix case (1 mΩ === 0.001 Ω), uses relative temperature margin delta (+2 °C -> +3 K improved), and flags limit_changed without false improvement', async () => {
    // 1. Direct SI prefix case-sensitivity assertions
    expect(convertToTargetUnit(1, 'mΩ', 'Ω')).toEqual({ value: 0.001, unit: 'Ω' });
    expect(convertToTargetUnit(1, 'MΩ', 'Ω')).toEqual({ value: 1_000_000, unit: 'Ω' });
    expect(convertToTargetUnit(1, 'mΩ', 'MΩ')).toEqual({ value: 1e-9, unit: 'MΩ' });
    expect(convertDeltaToTargetUnit(3, 'K', '°C')).toEqual({ value: 3, unit: '°C' });

    const { db } = createLabMockDb({
      userRoles: [{ userId: 52, roleName: 'lab_engineer' }],
    });
    const actions = createDfmeaLabActions({ db });
    const actor = { id: 52 };

    // 2. End-to-end compare covering all 3 scenarios across V1.0 vs V1.1
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-EX-2026-101',
          product_sap_code: '7019999912',
          test_domain: 'ex_proof',
          test_standard: 'GB/T 3836.1-2021',
          hw_rev: 'V1.0',
          tested_at: '2026-10-01T08:00:00.000Z',
          overall_result: 'conditional',
          metrics_json: [
            { key: 'contact_res', label: '接地接触电阻', targetSpec: '<= 1000 mΩ', measuredValue: '500', unit: 'mΩ', margin: '+500 mΩ', passed: true },
            { key: 'surface_temp', label: '最高表面温度', targetSpec: '<= 80 °C', measuredValue: '78', unit: '°C', margin: '+2 °C', passed: true },
            { key: 'cutoff_delay', label: '保护关断延时', targetSpec: '<= 20 ms', measuredValue: '25', unit: 'ms', margin: '-5 ms', passed: false },
          ],
        },
      }),
      async () => {},
    );
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-EX-2026-102',
          product_sap_code: '7019999912',
          test_domain: 'ex_proof',
          test_standard: 'GB/T 3836.1-2021',
          hw_rev: 'V1.1',
          tested_at: '2026-11-01T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'contact_res', label: '接地接触电阻', targetSpec: '<= 1 Ω', measuredValue: '1', unit: 'Ω', margin: '0 Ω', passed: true },
            { key: 'surface_temp', label: '最高表面温度', targetSpec: '<= 80 °C', measuredValue: '77', unit: '°C', margin: '+3 K', passed: true },
            { key: 'cutoff_delay', label: '保护关断延时', targetSpec: '<= 30 ms', measuredValue: '25', unit: 'ms', margin: '+5 ms', passed: true },
          ],
        },
      }),
      async () => {},
    );

    const cmp = makeCtx({
      db,
      user: actor,
      query: { product_sap_code: '7019999912', test_domain: 'ex_proof' },
    });
    await actions.labMetricsCompare(cmp, async () => {});
    expect(cmp.status).toBe(200);
    const seriesList = cmp.body.data.series as any[];

    // Contact resistance: 500 mΩ -> 1 Ω (= 1000 mΩ) => delta +500 mΩ, limit <= 1000 mΩ === <= 1 Ω (unchanged)
    const resSeries = seriesList.find((s) => s.key === 'contact_res');
    expect(resSeries.unit).toBe('mΩ');
    expect(resSeries.delta).toBe(500);
    expect(resSeries.deltaSummary).toBe('+500 mΩ');
    expect(resSeries.limit_changed).toBe(false);

    // Surface temp margin: +2 °C -> +3 K (relative delta 3 > 2, NO 273.15 offset!) => improved === true
    const tempSeries = seriesList.find((s) => s.key === 'surface_temp');
    expect(tempSeries.limit_changed).toBe(false);
    expect(tempSeries.delta).toBe(-1);
    expect(tempSeries.improved).toBe(true);

    // Cutoff delay: both measured 25 ms, limit relaxed <= 20 ms -> <= 30 ms => limit_changed=true, improved MUST be null!
    const delaySeries = seriesList.find((s) => s.key === 'cutoff_delay');
    expect(delaySeries.delta).toBe(0);
    expect(delaySeries.limit_changed).toBe(true);
    expect(delaySeries.improved).toBeNull();
    expect(delaySeries.targetSpec).toBe('<= 20 ms → <= 30 ms');

    // 3. Unregistered units must match exact case-sensitive spelling (1 mPa vs 1 MPa -> incomparable, not 0 mPa)
    expect(convertToTargetUnit(1, 'mPa', 'MPa')).toBeNull();
    expect(convertDeltaToTargetUnit(1, 'mPa', 'MPa')).toBeNull();
    expect(convertToTargetUnit(5, 'mPa', 'mPa')).toEqual({ value: 5, unit: 'mPa' });

    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-IP-2026-201',
          product_sap_code: '7019999911',
          test_domain: 'ip_ingress',
          test_standard: 'GB/T 4208-2017',
          hw_rev: 'V1.0',
          tested_at: '2026-10-01T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'shell_pressure', label: '壳体耐压', targetSpec: '≤2 MPa', measuredValue: '1', unit: 'mPa', margin: '+1.999999 MPa', passed: true },
          ],
        },
      }),
      async () => {},
    );
    await actions.labMetricCreate(
      makeCtx({
        db,
        user: actor,
        body: {
          report_code: 'LAB-IP-2026-202',
          product_sap_code: '7019999911',
          test_domain: 'ip_ingress',
          test_standard: 'GB/T 4208-2017',
          hw_rev: 'V1.1',
          tested_at: '2026-11-01T08:00:00.000Z',
          overall_result: 'pass',
          metrics_json: [
            { key: 'shell_pressure', label: '壳体耐压', targetSpec: '≤2 MPa', measuredValue: '1', unit: 'MPa', margin: '+1 MPa', passed: true },
          ],
        },
      }),
      async () => {},
    );

    const cmpPressure = makeCtx({
      db,
      user: actor,
      query: { product_sap_code: '7019999911', test_domain: 'ip_ingress' },
    });
    await actions.labMetricsCompare(cmpPressure, async () => {});
    const pSeries = cmpPressure.body.data.series.find((s: any) => s.key === 'shell_pressure');
    expect(pSeries.comparable).toBe(false);
    expect(pSeries.delta).toBeNull();
    expect(pSeries.deltaSummary).toBe('单位不可比');
    expect(pSeries.limit_changed).toBe(false);
  });
});
