import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  assertSafeExternalCatalogUrl,
  convertToSiBase,
  ensureParametricLibTables,
  formatSiValue,
  getParametricCategoryTree,
  getPartParametricValues,
  lookupExternalCatalogByMpn,
  CATEGORY_SEEDS, PARAM_CATEGORY_CATALOG,
  PARAMETRIC_LIB_COLLECTION_NAMES,
  PARAMETRIC_LIB_INDEX_NAMES,
  PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES,
  parseSapPartText,
  parseSiValue,
  registerParametricLibCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
  seedParametricTemplates,
} from '../src/server/parametric-lib/index';
import { RESTRICTED_REST_COLLECTION_NAMES as ACTIONS_RESTRICTED_REST } from '../src/server/parametric-lib/actions';
import { effectiveEnumOptions, PARAM_TEMPLATE_SEEDS } from '../src/server/parametric-lib/catalog-seed';

function createSchemaMockDb(dialect: 'postgres' | 'sqlite' = 'postgres') {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: Array<{ sql: string; bind?: unknown[] }> = [];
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
      async findAll() {
        return getRows().map(wrap);
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T05:00:00.000Z');
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
        getRows().push(row);
        return wrap(row);
      },
    };
  }

  const db: any = {
    getCollection(name: string) {
      return collections.get(name);
    },
    collection(def: any) {
      const col = { ...def, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    sequelize: {
      getDialect: () => dialect,
      async query(sql: string, opts?: { bind?: unknown[] }) {
        executedSql.push({ sql, bind: opts?.bind });
        return [[], undefined];
      },
    },
    _executedSql: executedSql,
  };
  registerParametricLibCollections(db);
  return db;
}

describe('Parametric Lib — Schema, DDL, Catalog Seed & File Line Limits', () => {
  it('enforces <= 60 byte index names and exports restricted REST collections', () => {
    for (const idx of PARAMETRIC_LIB_INDEX_NAMES) {
      expect(Buffer.byteLength(idx, 'utf8'), `index ${idx} exceeds 60 bytes`).toBeLessThanOrEqual(60);
    }
    expect(PARAMETRIC_LIB_COLLECTION_NAMES).toEqual([
      'rd_plm_param_templates',
      'rd_plm_part_params',
      'rd_plm_categories',
    ]);
    expect(PARAMETRIC_LIB_RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_plm_param_templates',
      'rd_plm_part_params',
      'rd_plm_categories',
    ]);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_plm_param_templates',
      'rd_plm_part_params',
      'rd_plm_categories',
    ]);
    expect(ACTIONS_RESTRICTED_REST).toEqual([
      'rd_plm_param_templates',
      'rd_plm_part_params',
      'rd_plm_categories',
    ]);
    expect(PARAM_CATEGORY_CATALOG).toHaveLength(21);
  });

  it('executes idempotent Postgres DDL and idempotent 21-category template seeding', async () => {
    const pgDb = createSchemaMockDb('postgres');
    const ddl = await ensureParametricLibTables(pgDb);
    expect(ddl.executed).toBeGreaterThanOrEqual(10);
    expect(pgDb._executedSql.every((s: any) => /IF NOT EXISTS/i.test(s.sql))).toBe(true);

    const first = await seedParametricTemplates(pgDb);
    expect(first.created).toBeGreaterThanOrEqual(80);
    expect(first.skipped).toBe(0);

    const second = await seedParametricTemplates(pgDb);
    expect(second.created).toBe(0);
    expect(second.skipped).toBe(first.total);

    const tree = await getParametricCategoryTree(pgDb);
    expect(tree.total_categories).toBe(21);
    expect(tree.groups).toHaveLength(5);
  });

  it('keeps every server parametric-lib source file strictly under 600 lines', () => {
    const serverDir = path.resolve(__dirname, '../src/server/parametric-lib');
    const files = fs.readdirSync(serverDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const f of files) {
      const lines = fs.readFileSync(path.join(serverDir, f), 'utf8').split(/\r?\n/).length;
      expect(lines, `${f} has ${lines} lines (must be < 600)`).toBeLessThan(600);
    }
  });
});

describe('Unclassified part draft hints', () => {
  it('reads only the active draft for the requested part without publishing a category or exposing actors', async () => {
    const pg = new PGlite();
    const db = createSchemaMockDb();
    for (const row of CATEGORY_SEEDS) await db.getCollection('rd_plm_categories').model.create(row);
    try {
      await pg.exec(`CREATE TABLE rd_plm_part_specs (
        sap_code text, category_path text, cleansing_status text, spec_normalized text,
        superseded_at timestamptz, proposed_by text, approved_by text
      );
      INSERT INTO rd_plm_part_specs VALUES
        ('OTHER', 'Resistors', 'external_draft', '10 kΩ', NULL, 'actor-1', NULL),
        ('MCU', 'Resistors', 'pending_review', '20 kΩ', now(), 'actor-1', NULL),
        ('MCU', 'Resistors', 'approved', '30 kΩ', NULL, 'actor-1', 'actor-2'),
        ('MCU', 'Embedded / Microcontrollers', 'external_draft', '72 MHz · LQFP64', NULL, 'actor-3', NULL),
        ('RULE', '连接器', 'pending_review', 'USB Type-C', NULL, 'actor-4', NULL);`);
      const query = vi.fn(async (sql: string, opts: { bind: unknown[] }) => {
        expect(sql).toMatch(/^SELECT\b/i);
        expect(sql).not.toMatch(/\*|proposed_by|approved_by/i);
        return [(await pg.query(sql, opts.bind)).rows, {}];
      });
      db.sequelize.query = query;
      const result = await getPartParametricValues(db, 'MCU');
      expect(result).toMatchObject({
        category_code: null, params: [], templates: [], suggested_category_code: 'mcu_soc',
        draft_spec_status: 'external_draft', draft_spec_summary: '72 MHz · LQFP64',
      });
      expect(JSON.stringify(result)).not.toContain('actor-');
      expect(await getPartParametricValues(db, 'RULE')).toMatchObject({
        category_code: null, suggested_category_code: 'connector', draft_spec_status: 'pending_review',
      });
      const empty = await getPartParametricValues(db, 'EMPTY');
      expect(empty.category_code).toBeNull();
      expect(empty).not.toHaveProperty('suggested_category_code');
      expect(empty).not.toHaveProperty('draft_spec_summary');
      expect(await db.getCollection('rd_plm_param_templates').model.findAll()).toEqual([]);

      await db.getCollection('rd_plm_part_params').model.create({
        sap_code: 'MCU', category_code: 'analog_ic', param_key: 'package_case', raw_display_value: 'SOP-8',
      });
      const saved = await getPartParametricValues(db, 'MCU');
      expect(saved.category_code).toBe('analog_ic');
      expect(saved).not.toHaveProperty('suggested_category_code');
      expect(query).toHaveBeenCalledTimes(3);
    } finally {
      await pg.close();
    }
  });
});

describe('passive component construction', () => {
  it.each(['直插', '插件', '轴向', '色环', '绕线'])('excludes %s resistors from SMD parsing', marker => {
    const parsed = parseSapPartText({ name: marker + '电阻-RJ13-1/6-100K-1%' });
    expect(parsed.category_code).toBeNull();
    expect(parsed.params).toEqual([]);
    expect(parseSapPartText({ name: '0402WGF169JTCE', spec: marker, category_hint: 'resistor_smd' }).category_code).toBeNull();
  });

  it.each(['插件', '直插', 'cbb', '薄膜', '安规', '涤纶', '独石'])('excludes %s capacitors from MLCC parsing', marker => {
    const parsed = parseSapPartText({ name: marker + '电容-1nF-5%-100V' });
    expect(parsed.category_code).toBeNull();
    expect(parsed.params).toEqual([]);
    expect(parseSapPartText({ name: '1nF X7R', spec: marker }).category_code).toBeNull();
  });

  it('retains supported surface mount and electrolytic parts', () => {
    expect(parseSapPartText({ name: '插件电容-CBB-1nF-5%-100V' }).category_code).toBeNull();
    expect(parseSapPartText({ name: '直插铝电解电容 100uF' }).category_code).toBe('capacitor_elec');
    expect(parseSapPartText({ name: '薄膜电阻 0603 10K' }).category_code).toBe('resistor_smd');
    expect(parseSapPartText({ name: '贴片电容 0402 X7R 1nF' }).category_code).toBe('capacitor_mlcc');
  });
});

describe('mechanical SAP descriptions', () => {
  it.each([
    ['沉头梅花', '沉头梅花'], ['梅花槽沉头', '沉头梅花'], ['梅花', '盘头梅花'],
    ['盘头Torx', '盘头梅花'], ['盘头十字', '盘头十字'], ['沉头十字', '沉头十字'],
  ])('distinguishes the drive and head shape of %s screws', (description, expected) => {
    const parsed = parseSapPartText({ name: description + '螺丝-M2*5mm-304' });
    expect(parsed.category_code).toBe('fastener_mech');
    expect(parsed.params.find(p => p.param_key === 'head_type')?.raw_display_value).toBe(expected);
  });

  it('extends only stock fastener head options on new and existing installations', () => {
    const old = ['盘头十字', '沉头十字', '内六角圆柱头', '滚花手拧', '铜柱/螺母', '垫圈'];
    const heads = PARAM_TEMPLATE_SEEDS.find(p => p.category_code === 'fastener_mech' && p.param_key === 'head_type');
    expect(heads?.enum_options_json).toEqual([...old, '沉头梅花', '盘头梅花']);
    expect(effectiveEnumOptions('fastener_mech', 'head_type', old)).toEqual(heads?.enum_options_json);
    expect(effectiveEnumOptions('fastener_mech', 'head_type', ['定制'])).toEqual(['定制']);
  });

  it.each([
    '天线连接器-ipex 1代公转SMA母-面板螺母安装-100mm',
    '前置放大器插座-反装双切面-16MF-7B（含垫片、锁紧螺丝）',
  ])('keeps connector hardware details secondary in %s', name => {
    const parsed = parseSapPartText({ name });
    expect(parsed.category_code).toBe('connector');
    expect(parsed.params.some(p => p.param_key === 'connector_type')).toBe(true);
  });

  it.each(['连接器内垫片', '连接器用锁紧螺钉 M3*8', '插座安装螺母', '螺丝-连接器专用'])(
    'preserves the fastener category for the standalone accessory %s', name => {
      expect(parseSapPartText({ name }).category_code).toBe('fastener_mech');
    });

  it.each(['201', '303', '304', '316', '316L', '430'])('retains the precise stainless grade %s', grade => {
    for (const name of [`不锈钢圆棒${grade}-φ35mm`, `${grade}不锈钢螺钉 M3*8`, `SUS${grade} 支架`]) {
      const material = parseSapPartText({ name }).params.find(p => p.param_key === 'material');
      expect(material?.raw_display_value).toBe(`SUS${grade} 不锈钢`);
    }
  });

  it.each(['不锈钢圆棒', '不锈钢板 1303', 'SUS316LX 不锈钢', '不锈钢 Φ303mm'])('does not guess a grade for %s', name => {
    expect(parseSapPartText({ name }).params.some(p => p.param_key === 'material')).toBe(false);
  });

  it.each(['M3直柄阶梯钻 6.5*3.4-M3*90°', '钻头 M3*90度', '铣刀 M3*8', '丝锥 M3*10', '铰刀 M3*90°', '刀头 M3*90度'])(
    'excludes %s from fasteners', name => {
      const parsed = parseSapPartText({ name });
      expect(parsed.category_code).not.toBe('fastener_mech');
      expect(parsed.params.some(p => p.param_key === 'length_mm')).toBe(false);
    });

  it.each(['90°', '90 度', '90.5°'])('does not read %s as screw length', angle => {
    const parsed = parseSapPartText({ name: `沉头螺钉 M3*${angle}` });
    expect(parsed.category_code).toBe('fastener_mech');
    expect(parsed.params.some(p => p.param_key === 'length_mm')).toBe(false);
  });

  it.each([
    ['珍珠棉 1m*20m*15mm', '珍珠棉/EPE'], ['EPE 泡棉', '珍珠棉/EPE'], ['EVA 泡棉', 'EVA 内衬'],
  ])('distinguishes the packaging material in %s', (name, expected) => {
    const parsed = parseSapPartText({ name });
    expect(parsed.category_code).toBe('packaging_aux');
    expect(parsed.params.find(p => p.param_key === 'aux_type')?.raw_display_value).toBe(expected);
  });
});

describe('Parametric Lib — SI Unit Parser Precision & Safety', () => {
  it('parses standard engineering SI values accurately', () => {
    expect(parseSiValue('6.8MΩ', 'Ω')?.numeric_base_value).toBe(6800000);
    expect(parseSiValue('10kΩ', 'Ω')?.numeric_base_value).toBe(10000);
    expect(parseSiValue('100nF', 'F')?.numeric_base_value).toBeCloseTo(1e-7, 15);
    expect(parseSiValue('10uF', 'F')?.numeric_base_value).toBeCloseTo(1e-5, 15);
    expect(parseSiValue('22pF', 'F')?.numeric_base_value).toBeCloseTo(2.2e-11, 18);
    expect(parseSiValue('1/8W', 'W')?.numeric_base_value).toBe(0.125);
    expect(parseSiValue('±1%', '%')?.numeric_base_value).toBe(1);
    expect(parseSiValue('4R7', 'Ω')?.numeric_base_value).toBe(4.7);
    expect(parseSiValue('25MHz', 'Hz')?.numeric_base_value).toBe(25000000);
    expect(parseSiValue('-38dBV', 'dBV')?.numeric_base_value).toBe(-38);
    expect(parseSiValue('3200mAh', 'Ah')?.numeric_base_value).toBe(3.2);
    expect(formatSiValue(6800000, 'Ω')).toBe('6.8MΩ');
    expect(formatSiValue(1e-7, 'F')).toBe('100nF');
    expect(formatSiValue(0.125, 'W')).toBe('1/8W');
  });

  it('rejects NaN, Infinity, zero denominator, oversized strings, and cross-dimension unit mismatches', () => {
    expect(parseSiValue(Number.NaN, 'Ω')).toBeNull();
    expect(parseSiValue(Number.POSITIVE_INFINITY, 'Ω')).toBeNull();
    expect(parseSiValue('Infinity', 'Ω')).toBeNull();
    expect(parseSiValue('NaN', 'Ω')).toBeNull();
    expect(parseSiValue('1/0W', 'W')).toBeNull();
    expect(parseSiValue('1'.repeat(200) + 'kΩ', 'Ω')).toBeNull();

    // Strictly reject cross-dimension inputs
    expect(parseSiValue('10V', 'Ω')).toBeNull();
    expect(parseSiValue('10%', 'Ω')).toBeNull();
    expect(parseSiValue('10uF', 'Ω')).toBeNull();
    expect(parseSiValue('10Ω', 'F')).toBeNull();
    expect(parseSiValue('10Hz', 'V')).toBeNull();
    expect(parseSiValue('10mm', 'Ω')).toBeNull();

    // Strictly separate ppm (frequency tolerance) vs ppm/℃ (resistor TCR)
    expect(parseSiValue('25ppm/℃', 'ppm')).toBeNull();
    expect(parseSiValue('25ppm／℃', 'ppm')).toBeNull();
    expect(parseSiValue('25ppm/c', 'ppm')).toBeNull();
    expect(parseSiValue('100ppm', 'ppm/℃')).toBeNull();
    expect(convertToSiBase('25ppm/℃', 'ppm', 'ppm')).toBeNull();
    expect(parseSiValue('±10ppm', 'ppm')?.numeric_base_value).toBe(10);
    expect(parseSiValue('±100ppm/℃', 'ppm/℃')?.numeric_base_value).toBe(100);

    // Exact same-dimension length conversion (1 in === 25.4 mm)
    expect(parseSiValue('1in', 'mm')?.numeric_base_value).toBe(25.4);
    expect(parseSiValue('2inch', 'mm')?.numeric_base_value).toBe(50.8);
    expect(parseSiValue('1in', 'Ω')).toBeNull();

    // Scientific notation obeys the exact same displayUnit scaling as numeric inputs
    expect(convertToSiBase(1000, 'mV', 'V')).toBe(1);
    expect(convertToSiBase('1e3', 'mV', 'V')).toBe(1);
    expect(convertToSiBase('1.5e2', 'kΩ', 'Ω')).toBe(150000);
    expect(convertToSiBase('10V', 'Ω', 'Ω')).toBeNull();
  });
});

describe('Parametric Lib — Deterministic SAP Part Auto-Parser', () => {
  it.each([
    ['贴片TVS二极管-PESD5V0S1BA-SOD-323', 'TVS/ESD 防护', 5, 'SOD-323'],
    ['ZMM5V1 SOD-123', '稳压二极管', 5.1, 'SOD-123'],
    ['BZV55C6V8/SOD-523', '稳压二极管', 6.8, 'SOD-523'],
    ['静电保护 3V3 DFN1006', 'TVS/ESD 防护', 3.3, 'DFN1006'],
    ['肖特基二极管-SS14-40V-SMA', '肖特基二极管', 40, 'SMA'],
    ['1N4148 100 V SOT-23', '开关二极管', 100, 'SOT-23'],
    ['N-Channel 30V SOT-223', 'NMOS', 30, 'SOT-223'],
    ['P沟道 20V sot-23', 'PMOS', 20, 'SOT-23'],
    ['MMBT3904 NPN 40V SOT-23', '三极管', 40, 'SOT-23'],
    ['SMBJ12A 12V DO-214AA', 'TVS/ESD 防护', 12, 'DO-214AA'],
    ['SMCJ24A 24V SMC', 'TVS/ESD 防护', 24, 'SMC'],
    ['SMAJ5.0A 5V DO-214AC', 'TVS/ESD 防护', 5, 'DO-214AC'],
  ])('extracts semiconductor type, voltage and package from %s', (name, kind, volts, pkg) => {
    const result = parseSapPartText({ name });
    expect(result.category_code).toBe('diode_mos');
    const fields = Object.fromEntries(result.params.map(p => [p.param_key, p]));
    expect(fields.semiconductor_kind.raw_display_value).toBe(kind);
    expect(fields.voltage_v).toMatchObject({ numeric_base_value: volts, raw_display_value: volts + 'V', unit: 'V' });
    expect(fields.package_case.raw_display_value).toBe(pkg);
    expect(fields.rated_current_a).toBeUndefined();
  });

  it.each([
    ['NMOS', '2.5A 18mΩ', 2.5, 0.018],
    ['PMOS', '250 mA/0.2 Ω', 0.25, 0.2],
  ])('normalizes %s current and on-resistance to SI base units', (name, spec, amps, ohms) => {
    const result = parseSapPartText({ name, spec, mpn: 'AO3401A' });
    const fields = Object.fromEntries(result.params.map(p => [p.param_key, p]));
    expect(fields.semiconductor_kind.raw_display_value).toBe(name);
    expect(fields.rated_current_a).toMatchObject({ numeric_base_value: amps, unit: 'A' });
    expect(fields.rds_on_ohm).toMatchObject({ numeric_base_value: ohms, unit: 'Ω' });
  });

  it.each([
    ['0V5', 0.5], ['12V05_AB', 12.05], ['2000V', 2000], ['PESD5V0S1BA 3000V 5.5V', 5.5],
  ])('uses the first valid explicit voltage before model notation in %s', (spec, volts) => {
    const { params } = parseSapPartText({ name: '二极管', spec });
    expect(params.filter(p => p.param_key === 'voltage_v').map(p => p.numeric_base_value)).toEqual([volts]);
  });

  it.each([
    '0.49V 2001V 0V4 1234V5 5V123 12VDC 15mV',
    'AO3400A 100mAh 3A5 20mΩX 5MΩ 3kΩ',
    'SS304 XSMA SMBX SMC99 SOT-2301 XDFN1006 DO-214ACX',
  ])('rejects unrelated codes, partial units and invalid voltages in %s', (spec) => {
    expect(parseSapPartText({ name: '二极管', spec }).params).toEqual([]);
  });

  it('keeps shorthand and semiconductor keywords scoped to the selected category', () => {
    expect(parseSapPartText({ name: '3V3' }).category_code).toBeNull();
    expect(parseSapPartText({ name: '稳压电源' }).category_code).toBeNull();
    const battery = parseSapPartText({ name: '电池 3.7V 500mAh', spec: 'ESD 5V0' });
    expect(battery.category_code).toBe('battery_pack');
    expect(battery.params.map(p => [p.param_key, p.numeric_base_value])).toEqual([['voltage_v', 3.7], ['capacity_ah', 0.5]]);
  });

  it('accurately decodes real production SAP sample 贴片电阻-0805W8F6804T5E-厚声', () => {
    const res = parseSapPartText({ name: '贴片电阻-0805W8F6804T5E-厚声' });
    expect(res.category_code).toBe('resistor_smd');
    expect(res.mfr).toBe('厚声 (UNI-ROYAL)');
    expect(res.mpn).toBe('0805W8F6804T5E');

    const byKey = Object.fromEntries(res.params.map((p) => [p.param_key, p]));
    expect(byKey.package_case?.raw_display_value).toBe('0805');
    expect(byKey.power_w?.numeric_base_value).toBe(0.125);
    expect(byKey.power_w?.raw_display_value).toBe('1/8W');
    expect(byKey.tolerance_pct?.numeric_base_value).toBe(1);
    expect(byKey.tolerance_pct?.raw_display_value).toBe('±1%');
    expect(byKey.resistance_ohm?.numeric_base_value).toBe(6800000);
    expect(byKey.resistance_ohm?.raw_display_value).toBe('6.8MΩ');
  });

  it('parses MLCC capacitors, inductors/beads, crystals, connectors, fasteners, and MEMS/acoustic parts', () => {
    const cap1 = parseSapPartText({ name: '贴片电容 0402 100nF 16V X7R ±10% 村田' });
    expect(cap1.category_code).toBe('capacitor_mlcc');
    expect(cap1.mfr).toBe('村田 (Murata)');
    const c1 = Object.fromEntries(cap1.params.map((p) => [p.param_key, p]));
    expect(c1.package_case?.raw_display_value).toBe('0402');
    expect(c1.capacitance_f?.numeric_base_value).toBeCloseTo(1e-7, 15);
    expect(c1.voltage_v?.numeric_base_value).toBe(16);
    expect(c1.dielectric?.raw_display_value).toBe('X7R');
    expect(c1.tolerance_pct?.numeric_base_value).toBe(10);

    const cap2 = parseSapPartText({ name: 'MLCC 0805 10uF 25V X5R 三星' });
    expect(cap2.category_code).toBe('capacitor_mlcc');
    const c2 = Object.fromEntries(cap2.params.map((p) => [p.param_key, p]));
    expect(c2.capacitance_f?.numeric_base_value).toBeCloseTo(1e-5, 15);
    expect(c2.voltage_v?.numeric_base_value).toBe(25);
    expect(c2.dielectric?.raw_display_value).toBe('X5R');

    const ind = parseSapPartText({ name: '功率电感 4.7uH 2.5A 0603 顺络' });
    expect(ind.category_code).toBe('inductor');
    const iMap = Object.fromEntries(ind.params.map((p) => [p.param_key, p]));
    expect(iMap.inductance_h?.numeric_base_value).toBeCloseTo(4.7e-6, 12);
    expect(iMap.rated_current_a?.numeric_base_value).toBe(2.5);

    const bead = parseSapPartText({ name: '贴片磁珠 600R@100MHz 0603 500mA' });
    expect(bead.category_code).toBe('inductor');
    const bMap = Object.fromEntries(bead.params.map((p) => [p.param_key, p]));
    expect(bMap.impedance_ohm?.numeric_base_value).toBe(600);
    expect(bMap.rated_current_a?.numeric_base_value).toBe(0.5);

    const xtal = parseSapPartText({ name: '无源晶振 25MHz ±10ppm 18pF 3225' });
    expect(xtal.category_code).toBe('crystal_osc');
    const xMap = Object.fromEntries(xtal.params.map((p) => [p.param_key, p]));
    expect(xMap.frequency_hz?.numeric_base_value).toBe(25000000);
    expect(xMap.freq_tolerance_ppm?.numeric_base_value).toBe(10);

    // Crystal parser MUST NOT mis-extract thermal coefficient (half-width OR full-width slash) as freq_tolerance_ppm
    const xtalTcr1 = parseSapPartText({ name: '晶振 25MHz 25ppm/℃ 18pF' });
    expect(xtalTcr1.params.find((p) => p.param_key === 'freq_tolerance_ppm')).toBeUndefined();
    const xtalTcr2 = parseSapPartText({ name: '晶振 25MHz 25ppm/c 18pF' });
    expect(xtalTcr2.params.find((p) => p.param_key === 'freq_tolerance_ppm')).toBeUndefined();
    const xtalTcrFullWidth = parseSapPartText({ name: '晶振 25MHz 25ppm／℃ 18pF' });
    expect(xtalTcrFullWidth.params.find((p) => p.param_key === 'freq_tolerance_ppm')).toBeUndefined();
    const xtalTcrFullWidthK = parseSapPartText({ name: '晶振 25MHz 25ppm／K 18pF' });
    expect(xtalTcrFullWidthK.params.find((p) => p.param_key === 'freq_tolerance_ppm')).toBeUndefined();
    const xtalMixedHalf = parseSapPartText({ name: '晶振 25MHz 25ppm/℃ ±10ppm 18pF' });
    expect(xtalMixedHalf.params.find((p) => p.param_key === 'freq_tolerance_ppm')?.numeric_base_value).toBe(10);
    const xtalMixedFullWidth = parseSapPartText({ name: '晶振 25MHz 25ppm／℃ ±10ppm 18pF' });
    expect(xtalMixedFullWidth.params.find((p) => p.param_key === 'freq_tolerance_ppm')?.numeric_base_value).toBe(10);

    const conn = parseSapPartText({ name: '排针连接器 2.54mm 2*5P DIP' });
    expect(conn.category_code).toBe('connector');
    const cnMap = Object.fromEntries(conn.params.map((p) => [p.param_key, p]));
    expect(cnMap.pitch_mm?.numeric_base_value).toBe(2.54);
    expect(cnMap.pin_count?.numeric_base_value).toBe(10);
    expect(cnMap.mount_type?.raw_display_value).toBe('DIP 插件');

    const screw = parseSapPartText({ name: '内六角圆柱头螺钉 M3*8 SUS304' });
    expect(screw.category_code).toBe('fastener_mech');
    const sMap = Object.fromEntries(screw.params.map((p) => [p.param_key, p]));
    expect(sMap.thread_spec?.raw_display_value).toBe('M3');
    expect(sMap.length_mm?.numeric_base_value).toBe(8);
    expect(sMap.material?.raw_display_value).toBe('SUS304 不锈钢');

    const mic = parseSapPartText({
      name: 'MEMS拾音器 -38dBV SNR 68dB AOP 130dBSPL PDM 底进音 3.5*2.65mm Knowles',
    });
    expect(mic.category_code).toBe('mems_mic');
    expect(mic.mfr).toBe('楼氏 (Knowles)');
    const mMap = Object.fromEntries(mic.params.map((p) => [p.param_key, p]));
    expect(mMap.sensitivity_dbv?.numeric_base_value).toBe(-38);
    expect(mMap.snr_db?.numeric_base_value).toBe(68);
    expect(mMap.aop_dbspl?.numeric_base_value).toBe(130);
    expect(mMap.output_interface?.raw_display_value).toBe('PDM 数字');

    const resTcr = parseSapPartText({ name: '贴片电阻 0805 10kΩ ±1% ±100ppm' });
    const tcrParam = resTcr.params.find((p) => p.param_key === 'tcr_ppm');
    expect(tcrParam?.numeric_base_value).toBe(100);
    expect(tcrParam?.unit).toBe('ppm/℃');
  });

  it('decodes UNI-ROYAL 100J/100K/100L/1002/4R7/0000 and Yageo RC resistors', () => {
    const cases: Array<[string, number, string, string]> = [
      ['贴片电阻-0603WAF100JT5E-厚声', 10, '0603', '厚声 (UNI-ROYAL)'],
      ['贴片电阻-0603WAF100KT5E-厚声', 1, '0603', '厚声 (UNI-ROYAL)'],
      ['贴片电阻-0603WAF100LT5E-厚声', 0.1, '0603', '厚声 (UNI-ROYAL)'],
      ['0402WGF1002TCE', 10000, '0402', '厚声 (UNI-ROYAL)'],
      ['0603WAJ04R7T5E', 4.7, '0603', '厚声 (UNI-ROYAL)'],
      ['0603WAF0000T5E', 0, '0603', '厚声 (UNI-ROYAL)'],
      ['RC0603FR-0710KL', 10000, '0603', '国巨 (YAGEO)'],
      ['RC0402JR-074K7L', 4700, '0402', '国巨 (YAGEO)'],
      ['RC0603FR07100RL', 100, '0603', '国巨 (YAGEO)'],
      ['RC0603JR-070RL', 0, '0603', '国巨 (YAGEO)'],
    ];
    for (const [name, expectedOhm, expectedPkg, expectedMfr] of cases) {
      const res = parseSapPartText({ name });
      expect(res.category_code, name).toBe('resistor_smd');
      expect(res.mfr, name).toBe(expectedMfr);
      const map = Object.fromEntries(res.params.map((p) => [p.param_key, p]));
      expect(map.package_case?.raw_display_value, name).toBe(expectedPkg);
      expect(map.resistance_ohm?.numeric_base_value, name).toBeCloseTo(expectedOhm, 9);
    }
  });

  it.each([
    ['RT0603DRE0710KL', '0603', 0.5, 10000, 50],
    ['RT0603FRE07100RL', '0603', 1, 100, 50],
    ['RT0805BRD071K2L', '0805', 0.1, 1200, 25],
    ['RT0402CRE074K7L', '0402', 0.25, 4700, 50],
    ['RT0603DRD07100KL', '0603', 0.5, 100000, 25],
    ['RT0201BCB-071R5L', '0201', 0.1, 1.5, 10],
    ['RT1206FEC102M2L', '1206', 1, 2200000, 15],
    ['RT0805FR071M', '0805', 1, 1000000, undefined],
    ['RL0603FR-070R1L', '0603', 1, 0.1, undefined],
    ['RV1210GRD130RL', '1210', 2, 0, undefined],
    ['AF2010JR-074.7KL', '2010', 5, 4700, undefined],
    ['AC2512FR-07100RL', '2512', 1, 100, undefined],
    ['SR0603FRA0710KL', '0603', 1, 10000, undefined],
    ['RC0603FK-7W4K7L', '0603', 1, 4700, undefined],
  ] as const)('decodes Yageo resistance and RT-only TCR for %s', (mpn, pkg, pct, ohms, tcr) => {
    const res = parseSapPartText({ name: `(${mpn.toLowerCase()})` });
    expect(res).toMatchObject({ category_code: 'resistor_smd', mpn, mfr: '国巨 (YAGEO)' });
    const map = Object.fromEntries(res.params.map((p) => [p.param_key, p]));
    expect(map.package_case.raw_display_value).toBe(pkg);
    expect(map.tolerance_pct).toMatchObject({ numeric_base_value: pct, raw_display_value: `±${pct}%`, unit: '%' });
    expect(map.resistance_ohm).toMatchObject({ numeric_base_value: ohms, unit: 'Ω' });
    if (tcr === undefined) expect(map.tcr_ppm).toBeUndefined();
    else expect(map.tcr_ppm).toMatchObject({ numeric_base_value: tcr, raw_display_value: `±${tcr}ppm/℃`, unit: 'ppm/℃' });
  });

  it.each([
    ['WR04X0000JTL', '0402', 5, 0, 'Walsin'],
    ['WR06X1002FTL', '0603', 1, 10000, 'Walsin'],
    ['WR08X4701FTL', '0805', 1, 4700, 'Walsin'],
    ['WR12X1003FTL', '1206', 1, 100000, 'Walsin'],
    ['RTT021001FTP', '0402', 1, 1000, 'Ralec'],
    ['RTT031002FTP', '0603', 1, 10000, 'Ralec'],
    ['RTT051004FTP', '0805', 1, 1000000, 'Ralec'],
    ['RTT061000FTP', '1206', 1, 100, 'Ralec'],
    ['CR0603FA1002G', '0603', 1, 10000, 'Viking'],
    ['CR0603F41002G', '0603', 1, 10000, 'Viking'],
    ['CR-02F1002G', '0402', 1, 10000, 'Viking'],
    ['CR-03FL7---4702', '0603', 1, 47000, 'Viking'],
    ['CR-05FA2201G', '0805', 1, 2200, 'Viking'],
    ['CR-06F41003G', '1206', 1, 100000, 'Viking'],
    ['HP03W5F1002T5E', '0603', 1, 10000, 'UNI-ROYAL'],
    ['HP05W8F2202T5E', '0805', 1, 22000, 'UNI-ROYAL'],
    ['HP06W4J3300T5E', '1206', 5, 330, 'UNI-ROYAL'],
    ['CQ03WAF1002T5E', '0603', 1, 10000, 'UNI-ROYAL'],
    ['CQ05W8F4700T5E', '0805', 1, 470, 'UNI-ROYAL'],
  ] as const)('decodes series-specific package and four-digit EIA resistance for %s', (mpn, pkg, pct, ohms, mfr) => {
    const res = parseSapPartText({ name: mpn });
    expect(res).toMatchObject({ category_code: 'resistor_smd', mpn, mfr: expect.stringContaining(mfr) });
    const map = Object.fromEntries(res.params.map((p) => [p.param_key, p]));
    expect(map.package_case.raw_display_value).toBe(pkg);
    expect(map.tolerance_pct.numeric_base_value).toBe(pct);
    expect(map.resistance_ohm.numeric_base_value).toBe(ohms);
    expect(map.tcr_ppm).toBeUndefined();
  });

  it.each([
    '贴片电容 0603 1002 10V', 'PCB FR4 0603FA1002G', '芯片 XRT0603DRE0710KL',
    'WR03X1002FTL', 'WR06X1002FTLXYZ', 'RTT03100FTP', 'RTT071002FTP',
    'CR2032', 'CR0603FA1002GZ', 'CR-04F1002G', 'HP03W5F10T5E', 'CQ06W4F1002T5E',
    'RT0603ZRE0710KL', 'RT0603DRF0710KL', 'RT0603DRE071K2ML', 'RL0603FR-07L',
  ])('does not infer a resistor from unrelated or incomplete codes in %s', (name) => {
    const res = parseSapPartText({ name });
    expect(res.category_code).not.toBe('resistor_smd');
    expect(res.params.some((p) => p.param_key === 'resistance_ohm')).toBe(false);
  });

  it('decodes Chinese/hyphen/paren-bounded resistors and avoids negative false positives', () => {
    const r1 = parseSapPartText({ name: '贴片电阻(4.7K)-0402-1/16W-±1%' });
    const m1 = Object.fromEntries(r1.params.map((p) => [p.param_key, p]));
    expect(m1.resistance_ohm?.numeric_base_value).toBe(4700);
    expect(m1.package_case?.raw_display_value).toBe('0402');
    expect(m1.power_w?.numeric_base_value).toBe(0.0625);
    expect(m1.tolerance_pct?.numeric_base_value).toBe(1);

    const r2 = parseSapPartText({ name: '贴片电阻（10K）0603 1/10W 5%' });
    const m2 = Object.fromEntries(r2.params.map((p) => [p.param_key, p]));
    expect(m2.resistance_ohm?.numeric_base_value).toBe(10000);
    expect(m2.tolerance_pct?.numeric_base_value).toBe(5);

    for (const [text, ohm] of [
      ['贴片电阻100K', 100000],
      ['贴片电阻1M', 1000000],
      ['贴片电阻100R', 100],
      ['贴片电阻0R', 0],
      ['贴片电阻4K7', 4700],
      ['贴片电阻4R7', 4.7],
    ] as const) {
      const r = parseSapPartText({ name: text });
      expect(r.params.find((p) => p.param_key === 'resistance_ohm')?.numeric_base_value, text).toBe(ohm);
    }

    // Negative cases: never mis-parse 10V, 10uF, STM32F103 as resistance
    for (const neg of ['贴片电容 10uF 10V 0603', 'MCU STM32F103C8T6', '稳压芯片 10V']) {
      const r = parseSapPartText({ name: neg });
      expect(r.params.find((p) => p.param_key === 'resistance_ohm'), neg).toBeUndefined();
    }
  });

  it('decodes Samsung CL, Murata GRM, Yageo CC, and FH MLCC ordering codes', () => {
    const mlccCases: Array<[string, string, string, number, number, string, number]> = [
      ['CL10B104KB8NNNC', '三星 (Samsung)', '0603', 1e-7, 50, 'X7R', 10],
      ['GRM188R71C104KA01D', '村田 (Murata)', '0603', 1e-7, 16, 'X7R', 10],
      ['CC0603KRX7R9BB104', '国巨 (YAGEO)', '0603', 1e-7, 50, 'X7R', 10],
      ['0603B104K500NT', '风华高科 (FH)', '0603', 1e-7, 50, 'X7R', 10],
      ['0402CG220J500NT', '风华高科 (FH)', '0402', 2.2e-11, 50, 'C0G/NP0', 5],
    ];
    for (const [mpn, mfr, pkg, capF, voltV, diel, tol] of mlccCases) {
      const res = parseSapPartText({ name: mpn });
      expect(res.category_code, mpn).toBe('capacitor_mlcc');
      expect(res.mfr, mpn).toBe(mfr);
      expect(res.mpn, mpn).toBe(mpn);
      const map = Object.fromEntries(res.params.map((p) => [p.param_key, p]));
      expect(map.package_case?.raw_display_value, mpn).toBe(pkg);
      expect(map.capacitance_f?.numeric_base_value, mpn).toBeCloseTo(capF, 15);
      expect(map.voltage_v?.numeric_base_value, mpn).toBe(voltV);
      expect(map.dielectric?.raw_display_value, mpn).toBe(diel);
      expect(map.tolerance_pct?.numeric_base_value, mpn).toBe(tol);
    }
  });

  it('decodes non-electronic fasteners, standoffs, machined stainless, plastic, and labels', () => {
    const standoff = parseSapPartText({ name: '黄铜六角螺柱 M3*10+6' });
    expect(standoff.category_code).toBe('fastener_mech');
    const stMap = Object.fromEntries(standoff.params.map((p) => [p.param_key, p]));
    expect(stMap.thread_spec?.raw_display_value).toBe('M3');
    expect(stMap.length_mm?.numeric_base_value).toBe(10);
    expect(stMap.standoff_stud_mm?.numeric_base_value).toBe(6);
    expect(stMap.material?.raw_display_value).toBe('黄铜');

    const washer = parseSapPartText({ name: '尼龙垫圈 M12' });
    expect(washer.category_code).toBe('fastener_mech');
    expect(washer.params.find((p) => p.param_key === 'thread_spec')?.raw_display_value).toBe('M12');
    expect(washer.params.find((p) => p.param_key === 'material')?.raw_display_value).toBe('尼龙');

    const machined = parseSapPartText({ name: '不锈钢支架 SUS316 喷砂 120*80*30mm Φ12mm' });
    expect(machined.category_code).toBe('enclosure_machined');
    const mcMap = Object.fromEntries(machined.params.map((p) => [p.param_key, p]));
    expect(mcMap.material?.raw_display_value).toBe('SUS316 不锈钢');
    expect(mcMap.surface_finish?.raw_display_value).toBe('喷砂');
    expect(mcMap.dimensions_mm?.raw_display_value).toBe('120×80×30mm');
    expect(mcMap.diameter_mm?.numeric_base_value).toBe(12);

    const label = parseSapPartText({ name: '设备铭牌标签 50*30mm' });
    expect(label.category_code).toBe('packaging_aux');
    const lbMap = Object.fromEntries(label.params.map((p) => [p.param_key, p]));
    expect(lbMap.aux_type?.raw_display_value).toBe('标签/铭牌');
    expect(lbMap.dimensions_mm?.raw_display_value).toBe('50×30mm');
  });

  it('remains linear-time (ReDoS-safe) on pathological long strings', () => {
    const t0 = Date.now();
    const evil = '贴片电阻-' + '0'.repeat(400) + 'A'.repeat(400) + '-'.repeat(200);
    parseSapPartText({ name: evil });
    expect(Date.now() - t0).toBeLessThan(250);
  });

  it('handles R4 audit regressions across MLCC CBB codes, strain gauges, PCB/stencils, packaging, connectors, and tooling', () => {
    // 1. Yageo MLCC with internal `CBB` substring (voltage C + packing BB) must NOT be excluded as CBB film cap
    const yageoCbb = parseSapPartText({ name: '贴片电容-CC1206KKX7RCBB221-国巨' });
    expect(yageoCbb.category_code).toBe('capacitor_mlcc');
    expect(yageoCbb.mfr).toBe('国巨 (YAGEO)');
    expect(yageoCbb.mpn).toBe('CC1206KKX7RCBB221');
    const yageoMap = Object.fromEntries(yageoCbb.params.map((p) => [p.param_key, p]));
    expect(yageoMap.package_case?.raw_display_value).toBe('1206');
    expect(yageoMap.capacitance_f?.numeric_base_value).toBeCloseTo(2.2e-10, 18);
    expect(yageoMap.voltage_v?.numeric_base_value).toBe(1000);
    expect(yageoMap.dielectric?.raw_display_value).toBe('X7R');
    // Standalone CBB film capacitors are still excluded from MLCC
    for (const filmCap of ['CBB21 电容 100nF 400V', 'CBB22 104J 630V 电容', 'CBB81 电容 10nF 1000V', 'CBB电容 1uF']) {
      expect(parseSapPartText({ name: filmCap }).category_code, filmCap).toBeNull();
    }

    // 2. Strain gauges must NOT be classified as SMD resistors
    for (const gauge of ['电阻应变片-BX120-3AA', '金属箔式应变片 120Ω', '应变计 350Ω']) {
      expect(parseSapPartText({ name: gauge }).category_code, gauge).not.toBe('resistor_smd');
    }

    // 3. PCB / adapter boards / key boards take precedence over sub-keywords; stencils excluded from pcb_board
    for (const board of [
      'PCB-Virtual MIC V1.0',
      'S06-硅麦测试-转接板',
      'PCB-SonoDAO-OLEDMIPI',
      'PCB-按键板',
      'S25-FPC转接板-R/L',
    ]) {
      expect(parseSapPartText({ name: board }).category_code, board).toBe('pcb_board');
    }
    for (const stencil of ['SMT钢网-PCB-主控板', '激光钢网-Virtual MIC']) {
      expect(parseSapPartText({ name: stencil }).category_code, stencil).not.toBe('pcb_board');
    }

    // 4. Packaging / labels / liners take precedence over battery / sensor keywords
    for (const pkg of [
      '包装衬垫（内部）-CRY2831（带电池）-黑色EPE',
      '接触超声传感器主机标签',
      '海外版接触超声传感器主机标签',
    ]) {
      expect(parseSapPartText({ name: pkg }).category_code, pkg).toBe('packaging_aux');
    }

    // 5. Plugs / sockets / connectors take precedence over amplifier keyword
    const ampPlug = parseSapPartText({ name: '前置放大器插头-反装直式-16MF-7A' });
    expect(ampPlug.category_code).toBe('connector');

    // 6. Cutting tools / taps excluded from fasteners; air compressors / pumps / tanks excluded from sensor_module
    for (const tool of ['JEFF机用丝锥 M6*0.5', '硬质合金清角刀 M4*10']) {
      expect(parseSapPartText({ name: tool }).category_code, tool).not.toBe('fastener_mech');
    }
    for (const equip of ['OUTSTANDING无油静音空气压缩机气泵', '无油空压机 气压0.8MPa', '储气罐 气压监测']) {
      expect(parseSapPartText({ name: equip }).category_code, equip).not.toBe('sensor_module');
    }
  });

  it('classifies active filter and analog/interface ICs ahead of Switched Capacitor without affecting ceramic capacitors', () => {
    const lmf = parseSapPartText({
      name: 'Integrated Circuits (ICs) / Interface / Filters - Active 贴片有源滤波器芯片-LMF100CIWM-TI',
      spec: 'Switched Capacitor · 2-Channel · SOIC-20',
    });
    expect(lmf.category_code).toBe('analog_ic');
    expect(lmf.mpn).toBe('LMF100CIWM');
    expect(lmf.mfr).toBe('德州仪器 (TI)');
    expect(lmf.params.find((p) => p.param_key === 'package_case')?.raw_display_value).toBe('SOIC-20');

    for (const icInput of [
      { name: '贴片有源滤波器芯片-LMF100CIWM-TI', spec: 'Switched Capacitor' },
      { name: '滤波芯片 MAX291', spec: 'Switched Capacitor Lowpass Filter' },
      { name: 'Integrated Circuits (ICs) / Interface / Filters - Active', spec: 'Switched Capacitor' },
      { name: 'Integrated Circuits (ICs) / Linear / Amplifiers', spec: 'Capacitor-coupled OpAmp' },
      { name: 'Integrated Circuits (ICs) / Audio / Special Purpose', spec: 'Switched Capacitor' },
    ]) {
      expect(parseSapPartText(icInput).category_code, icInput.name).toBe('analog_ic');
    }

    const ceramicCap = parseSapPartText({
      name: 'Capacitors / Ceramic Capacitors 0402 100nF 16V X7R ±10%',
      spec: 'MLCC Ceramic Capacitor 0402 100nF 16V X7R',
    });
    expect(ceramicCap.category_code).toBe('capacitor_mlcc');
    const capMap = Object.fromEntries(ceramicCap.params.map((p) => [p.param_key, p]));
    expect(capMap.package_case?.raw_display_value).toBe('0402');
    expect(capMap.capacitance_f?.numeric_base_value).toBeCloseTo(1e-7, 15);
    expect(capMap.voltage_v?.numeric_base_value).toBe(16);
    expect(capMap.dielectric?.raw_display_value).toBe('X7R');
  });
});

describe('Parametric Lib — External Catalog SSRF Guard & Exact MPN Verification', () => {
  it('enforces strict SSRF allowlist, exact MPN matching, and honest source attribution', async () => {
    expect(() => assertSafeExternalCatalogUrl('http://127.0.0.1:8080/internal')).toThrow();
    expect(() => assertSafeExternalCatalogUrl(addressFixture('169.254.169.254', '/latest/meta-data', 'http'))).toThrow();
    expect(() => assertSafeExternalCatalogUrl('https://evil.example.com/api')).toThrow();
    expect(() => assertSafeExternalCatalogUrl(['https://reviewer.example.org', 'catalog-c.example.org/v1'].join('@'))).toThrow();
    expect(() => assertSafeExternalCatalogUrl('https://catalog-c.example.org:8443/v1')).toThrow();
    expect(assertSafeExternalCatalogUrl('https://catalog-c.example.org/v1').hostname).toBe('catalog-c.example.org');

    // Unconfigured API key -> honest fallback, zero network calls
    const fetchSpy = vi.fn();
    const res = await lookupExternalCatalogByMpn(
      { mpn: '0805W8F6804T5E', part_name: '贴片电阻-0805W8F6804T5E-厚声' },
      { env: {}, fetchImpl: fetchSpy as any },
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.external_configured).toBe(false);
    expect(res.external_status).toBe('api_key_unconfigured');
    expect(res.notice).toContain('待配置 LCSC/DigiKey API Key');
    expect(res.params.every((p) => p.source === 'auto_parsed')).toBe(true);
    expect(res.params.find((p) => p.param_key === 'resistance_ohm')?.numeric_base_value).toBe(6800000);

    // Empty DigiKey result -> not_found
    const emptyDigiKeyFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ Products: [] }),
    });
    const notFoundRes = await lookupExternalCatalogByMpn(
      { mpn: '0805W8F6804T5E', part_name: '贴片电阻-0805W8F6804T5E-厚声', provider: 'digikey' },
      {
        env: { DIGIKEY_CLIENT_ID: 'test-client', DIGIKEY_ACCESS_TOKEN: 'test-token' },
        fetchImpl: emptyDigiKeyFetch as any,
      },
    );
    expect(notFoundRes.external_status).toBe('not_found');
    expect(notFoundRes.params.every((p) => p.source === 'auto_parsed')).toBe(true);

    // Mismatched MPN returned by DigiKey KeywordSearch -> rejected
    const mismatchedDigiKeyFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        Products: [
          {
            ManufacturerProductNumber: 'RC0805FR-07100RL',
            Manufacturer: { Name: 'YAGEO' },
            DatasheetUrl: 'https://catalog-a.example.org/wrong.pdf',
            Parameters: [{ ParameterText: 'Resistance', ValueText: '100Ω' }],
          },
        ],
      }),
    });
    const mismatchRes = await lookupExternalCatalogByMpn(
      { mpn: '0805W8F6804T5E', part_name: '贴片电阻-0805W8F6804T5E-厚声', provider: 'digikey' },
      {
        env: { DIGIKEY_CLIENT_ID: 'test-client', DIGIKEY_ACCESS_TOKEN: 'test-token' },
        fetchImpl: mismatchedDigiKeyFetch as any,
      },
    );
    expect(mismatchRes.external_status).toBe('not_found');
    expect(mismatchRes.params.find((p) => p.param_key === 'resistance_ohm')?.numeric_base_value).toBe(6800000);

    // Hyphen-shifted distinct MPN (`0805-W8F6804T5E` vs requested `0805W8F-6804T5E`) -> rejected
    const hyphenShiftFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        result: {
          productCode: 'C99998',
          productModel: '0805-W8F6804T5E',
          brandNameEn: 'UNI-ROYAL',
          paramVOList: [{ paramNameEn: 'Resistance', paramValueEn: '100Ω' }],
        },
      }),
    });
    const hyphenRes = await lookupExternalCatalogByMpn(
      { mpn: '0805W8F-6804T5E', part_name: '贴片电阻-0805W8F6804T5E-厚声', provider: 'lcsc' },
      { env: { LCSC_API_KEY: 'test-lcsc-key' }, fetchImpl: hyphenShiftFetch as any },
    );
    expect(hyphenRes.external_status).toBe('not_found');
    expect(hyphenRes.params.find((p) => p.param_key === 'resistance_ohm')?.numeric_base_value).toBe(6800000);

    // Exact MPN match with metadata only -> metadata_only, local params remain auto_parsed
    const metaOnlyFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        result: {
          productCode: 'C17800',
          productModel: '0805W8F6804T5E',
          brandNameEn: 'UNI-ROYAL',
          pdfUrl: 'https://catalog-details.example.org/datasheet/0805.pdf',
          paramVOList: [],
        },
      }),
    });
    const metaRes = await lookupExternalCatalogByMpn(
      { mpn: '0805W8F6804T5E', part_name: '贴片电阻-0805W8F6804T5E-厚声', provider: 'lcsc' },
      { env: { LCSC_API_KEY: 'test-lcsc-key' }, fetchImpl: metaOnlyFetch as any },
    );
    expect(metaRes.external_status).toBe('metadata_only');
    expect(metaRes.datasheet_url).toBe('https://catalog-details.example.org/datasheet/0805.pdf');
    expect(metaRes.params.every((p) => p.source === 'auto_parsed')).toBe(true);

    // Exact MPN match with remote spec -> ONLY remote spec tagged external_catalog
    const realSpecFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        result: {
          productCode: 'C17800',
          productModel: '0805W8F6804T5E',
          brandNameEn: 'UNI-ROYAL',
          pdfUrl: 'https://catalog-details.example.org/datasheet/0805.pdf',
          paramVOList: [{ paramNameEn: 'Resistance', paramValueEn: '6.8MΩ' }],
        },
      }),
    });
    const specRes = await lookupExternalCatalogByMpn(
      { mpn: '0805W8F6804T5E', part_name: '贴片电阻-0805W8F6804T5E-厚声', provider: 'lcsc' },
      { env: { LCSC_API_KEY: 'test-lcsc-key' }, fetchImpl: realSpecFetch as any },
    );
    expect(specRes.external_status).toBe('fetched_specs');
    expect(specRes.params.find((p) => p.param_key === 'resistance_ohm')?.source).toBe('external_catalog');
    expect(specRes.params.find((p) => p.param_key === 'power_w')?.source).toBe('auto_parsed');
  });
});

function addressFixture(hostname: string, pathname: string, scheme: string) {
  const url = new URL('https://example.org/');
  url.protocol = scheme;
  url.hostname = hostname;
  url.pathname = pathname;
  return url.href;
}
