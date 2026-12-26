import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPlatformConfigRegistry, validConfigValue } from '../../workbench-shell/src/shared/platform-config';
import { platformConfigRegistry } from '../../workbench-shell/src/shared/server-registry';
import type { Query } from '../src/server/database';
import { planningYears } from '../src/server/mcp/target-tiers';
import { readLine } from '../src/server/workbench/annual';
import {
  DEFAULT_PLANNING_ANNUAL_RULES as defaults, readPlanningAnnualRules, registerPlanningSettings, validPlanningAnnualRules,
  type PlanningAnnualRules,
} from '../src/server/workbench/planning-settings';
import { validateAnnual } from '../src/server/workbench/review-validation';
import { postgresFixture } from './postgres-fixture';

describe('registration', () => {
  it('registers the annual rules once per database and removes them completely', () => {
    const db = { sequelize: {} };
    const registry = platformConfigRegistry(db);
    const unregister = registerPlanningSettings(db);
    expect(registry.list('planning').map(({ module }) => module)).toEqual(['annual_rules']);
    const entry = registry.get('planning', 'annual_rules')!;
    expect(entry).toMatchObject({
      title: '年度规划与评审参数', defaultValue: defaults,
      editableRoles: ['root', 'admin', 'planning_admin'],
      readRoles: ['root', 'admin', 'planning_admin', 'planning_approver', 'planning_editor', 'planning_reader'],
    });
    expect(validConfigValue(entry, { ...defaults, highRiskScoreThreshold: 20 })).toBe(true);
    expect(validConfigValue(entry, { ...defaults, highRiskScoreThreshold: 26 })).toBe(false);
    expect(platformConfigRegistry({ sequelize: {} }).list('planning')).toEqual([]);
    expect(() => registerPlanningSettings(db)).toThrow(/duplicate/);
    unregister();
    expect(registry.get('planning', 'annual_rules')).toBeUndefined();
    expect(registry.list()).toHaveLength(createPlatformConfigRegistry().list().length);
    registerPlanningSettings(db)();
    expect(registry.list('planning')).toEqual([]);
  });

  it('accepts the documented bounds', () => {
    for (const change of [
      {}, { defaultBaseYear: 2020 }, { defaultBaseYear: 2100 }, { highRiskScoreThreshold: 1 }, { highRiskScoreThreshold: 25 },
      { minBaseCoverageRatio: 0.1 }, { minStretchCoverageRatio: 10 }, { minBaseCoverageRatio: 1.2, minStretchCoverageRatio: 1.2 },
      { targetDiffToleranceWan: 0.5 }, { targetDiffToleranceWan: 100000 },
    ]) expect(validPlanningAnnualRules({ ...defaults, ...change }), JSON.stringify(change)).toBe(true);
  });

  it('rejects malformed, unknown and out-of-range values', () => {
    const { defaultBaseYear: _year, ...missing } = defaults;
    for (const value of [null, undefined, 1, 'rules', [], {}, missing, { ...missing, other: 1 }, { ...defaults, other: 1 }]) {
      expect(validPlanningAnnualRules(value)).toBe(false);
    }
    for (const key of Object.keys(defaults)) {
      for (const entry of [NaN, Infinity, -Infinity, -1, 100001, '1', null]) {
        expect(validPlanningAnnualRules({ ...defaults, [key]: entry }), key + ' ' + entry).toBe(false);
      }
    }
    for (const change of [
      { defaultBaseYear: 2019 }, { defaultBaseYear: 2101 }, { defaultBaseYear: 2027.5 },
      { highRiskScoreThreshold: 0 }, { highRiskScoreThreshold: 26 }, { highRiskScoreThreshold: 15.5 },
      { minBaseCoverageRatio: 0.09 }, { minStretchCoverageRatio: 10.1 },
      { minBaseCoverageRatio: 1.5 }, { minStretchCoverageRatio: 0.9 },
    ]) expect(validPlanningAnnualRules({ ...defaults, ...change }), JSON.stringify(change)).toBe(false);
  });
});

it('keeps two-argument year calls unchanged and prefers declared years over the default', () => {
  expect(planningYears(undefined, 'P1')).toEqual([2027, 2028, 2029]);
  expect(planningYears(undefined, 'P1', 2030)).toEqual([2030, 2031, 2032]);
  expect(planningYears(undefined, 'PLAN-2026-P1', 2030)).toEqual([2026, 2027, 2028]);
  expect(planningYears({ y1: 2028, y2: 2029, y3: 2030 }, 'P1', 2035)).toEqual([2028, 2029, 2030]);
});

describe('stored rules', () => {
  let fixture: Awaited<ReturnType<typeof postgresFixture>>;
  const configTable = 'CREATE TABLE wb_platform_configs (namespace VARCHAR(64), module VARCHAR(64), payload JSONB)';

  beforeEach(async () => {
    fixture = await postgresFixture();
    // P1 covers 120 of its 100 base and 110 stretch target. Forecasts are 5 (P1) and 10 (P2) below target.
    await fixture.pg.exec(`
      INSERT INTO planning.planning_lines (line_id, record_id, product_line_id, name, status, position, mcp_plan) VALUES
        ('P1','UNIT-P1','L1','甲线','active',1,
          '{"growth_paths":[{"id":"G1","name":"新产品","revenue_role":"产品与服务","state":"承诺",
            "target_markets":["M1"],"target_customers":["客户"],"products":["产品"],"technologies":[{"id":"T1"}],
            "y1_revenue":{"base":120,"unit":"万元"},"y1_margin":24}],
            "risks":[{"id":"R1","name":"交付风险","impact":4,"likelihood":3},{"id":"R2","name":"供应风险","impact":5,"likelihood":3}]}'),
        ('P2','UNIT-P2','L2','乙线','active',2,'{}'),
        ('CO','UNIT-CO',NULL,'公司','company',0,
          '{"targets_3y":[{"year":2030,"revenue":205,"unit":"万元","caliber":"含税","approval_status":"批准"}]}');
      INSERT INTO planning.plan_sections
        (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
        VALUES ('product_line','3.1','三年目标','table','draft','目标',1,'[]','','待填','fixture','fixture','fixture'),
          ('product_line','3.15','节点预测','table','draft','预测',2,'[]','','待填','fixture','fixture','fixture');
      INSERT INTO planning.plan_table_contents (line_id, scope, section_number, table_index, revision, rows) VALUES
        ('P1','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner"}}},{"key":"t1","cells":{"2":{"v":"110","src":"owner"}}}]'),
        ('P1','product_line','3.15',1,1,'[{"key":"t1","cells":{"5":{"v":"95","src":"owner"}}}]'),
        ('P2','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner"}}}]'),
        ('P2','product_line','3.15',1,1,'[{"key":"t1","cells":{"5":{"v":"90","src":"owner"}}}]');
    `);
  });
  afterEach(async () => { await fixture?.close(); });

  async function store(payload: unknown) {
    await fixture.db.query('DELETE FROM wb_platform_configs');
    await fixture.db.query("INSERT INTO wb_platform_configs VALUES ('planning', 'annual_rules', $1::text::jsonb)", [JSON.stringify(payload)]);
  }
  const review = (id = 'P1') => fixture.db.transaction(async (query) => validateAnnual(query, await readLine(query, id), []));
  async function reviewWith(change: Partial<PlanningAnnualRules>, id?: string) {
    await store({ ...defaults, ...change });
    return review(id);
  }

  it('reads valid rules and falls back when the table, the row or a valid payload is missing', async () => {
    const { db, pg } = fixture;
    const read = () => readPlanningAnnualRules(db.query);
    await expect(read()).resolves.toEqual(defaults);
    // The probe must leave the surrounding transaction usable.
    await expect(db.transaction(async (query) => [await readPlanningAnnualRules(query), await query('SELECT 1 AS one')]))
      .resolves.toEqual([defaults, [{ one: 1 }]]);
    await pg.exec(configTable);
    await expect(read()).resolves.toEqual(defaults);
    const custom = { ...defaults, defaultBaseYear: 2030, highRiskScoreThreshold: 12 };
    await store(custom);
    await expect(read()).resolves.toEqual(custom);
    for (const payload of [null, {}, { ...custom, extra: 1 }, { ...custom, highRiskScoreThreshold: 99 }]) {
      await store(payload);
      await expect(read()).resolves.toEqual(defaults);
    }
    const broken: Query = async () => { throw new Error('unavailable'); };
    await expect(readPlanningAnnualRules(broken)).resolves.toEqual(defaults);
  });

  it('applies each stored rule to the next review', async () => {
    const codes = (rows: { code: string }[]) => rows.map(({ code }) => code);
    const risks = ({ redFlags }: Awaited<ReturnType<typeof review>>) =>
      redFlags.filter(({ code }) => code === 'HIGH_RISK').map(({ message }) => message.split(' ')[0]);
    const coverage = ({ checks }: Awaited<ReturnType<typeof review>>) => checks.find(({ id }) => id === 'C5')?.result;

    const original = await review();
    expect(risks(original)).toEqual(['供应风险']);
    expect(coverage(original)).toBe('通过');
    expect(codes(original.blockers)).toContain('TARGET_RECONCILIATION');
    expect(codes(original.redFlags)).toContain('CROSS_LINE_TARGET');
    expect(original.differences.map(({ year }) => year)).toEqual([2027, 2027]);

    await fixture.pg.exec(configTable);
    expect(JSON.stringify(await review())).toBe(JSON.stringify(original));
    expect(JSON.stringify(await reviewWith({}))).toBe(JSON.stringify(original));

    expect(risks(await reviewWith({ highRiskScoreThreshold: 12 }))).toEqual(['交付风险', '供应风险']);
    expect(risks(await reviewWith({ highRiskScoreThreshold: 16 }))).toEqual([]);

    const strict = await reviewWith({ minBaseCoverageRatio: 1.3, minStretchCoverageRatio: 1.3 });
    expect(coverage(strict)).toBe('未通过');
    expect(codes(strict.blockers)).toContain('C5');
    const stretched = await reviewWith({ minStretchCoverageRatio: 1.2 });
    expect(coverage(stretched)).toBe('提示');
    expect(codes(stretched.redFlags)).toContain('C5');

    const own = await reviewWith({ targetDiffToleranceWan: 5 });
    expect(codes(own.blockers)).not.toContain('TARGET_RECONCILIATION');
    expect(codes(own.redFlags)).toContain('CROSS_LINE_TARGET');
    expect(codes((await reviewWith({ targetDiffToleranceWan: 10 })).redFlags)).not.toContain('CROSS_LINE_TARGET');
    expect(codes((await reviewWith({ targetDiffToleranceWan: 4.9 })).blockers)).toContain('TARGET_RECONCILIATION');

    expect((await reviewWith({ defaultBaseYear: 2030 })).differences.map(({ year }) => year)).toEqual([2030, 2030]);
  });

  it('matches company targets against the configured default year', async () => {
    await fixture.pg.exec(configTable);
    const company = async (change: Partial<PlanningAnnualRules>) =>
      (await reviewWith(change, 'CO')).differences.find(({ line }) => line === 'CO');
    expect(await company({})).toMatchObject({ year: 2027, target: null, total: 200 });
    expect(await company({ defaultBaseYear: 2030 })).toMatchObject({ year: 2030, target: 205, total: 200, difference: -5 });
  });

  it('still blocks a missing target whatever the tolerance', async () => {
    await fixture.pg.exec(configTable);
    await fixture.db.query("DELETE FROM planning.plan_table_contents WHERE line_id = 'P1' AND section_number = '3.15'");
    const { blockers } = await reviewWith({ targetDiffToleranceWan: 100000 });
    expect(blockers.map(({ code }) => code)).toContain('TARGET_RECONCILIATION');
  });
});
