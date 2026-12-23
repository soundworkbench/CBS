import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAllQmsDdlStatements } from '../src/server/access-control';
import { createQmsActions } from '../src/server/actions';
import { readPlatformConfigWithVersion, readQmsLineCatalog } from '../src/server/platform-settings';
import { verifyProofRecord } from '../src/server/services/decisionProof';
import {
  DEFAULT_INSPECTION_RULES, DEFAULT_QMS_LINES, DEFAULT_QMS_RUNTIME_SETTINGS, DEFAULT_RMA_SLA, DEFAULT_SCORECARD_RULES,
  type QmsRuntimeSettings,
} from '../src/shared/runtimeSettings';
import type {
  QmsControlledDoc, QmsDecisionProof, QmsInspectionAnalytics, QmsInspectionRecord, QmsInspectionSuggestion,
  QmsRmaCase, QmsScarRecord, QmsSupplierFreeze, QmsSupplierScorecard,
} from '../src/shared/types';

const pg = new PGlite();
const grants = ['admin', 'qms_admin', 'qms_viewer', 'qms_qe', 'member'];
const db = {
  getCollection: (name: string) => name === 'rolesUsers' ? {
    model: { findAll: async ({ where }: { where: { userId: number } }) => [{ roleName: grants[where.userId - 1] }] },
  } : undefined,
  sequelize: {
    query: async (sql: string, opts: { bind: unknown[]; transaction?: Pick<PGlite, 'query'> }) => {
      const result = await (opts.transaction ?? pg).query(sql, opts.bind);
      return [result.rows, result];
    },
    transaction: <T>(callback: (tx: unknown) => Promise<T>) => pg.transaction(callback),
  },
} as unknown as Database;
const actions = createQmsActions(db);
type Params = Record<string, unknown>;

async function call<T = unknown>(name: keyof typeof actions, params: Params = {}, status = 200, user = 1) {
  const read = /^(list|get|suggest|inspectionAnalytics|verifyDecisionProof|runtimeSettings)/.test(name);
  const ctx: ActionContext = {
    state: user ? { currentUser: { id: user, roles: ['root'], displayName: '操作员' + user } } : {},
    action: { resourceName: 'qmsWorkbench', actionName: name },
    request: read ? { method: 'GET', query: params } : { method: 'POST', body: params },
    status: 0, body: undefined,
  };
  await actions[name](ctx, async () => {});
  expect(ctx.status, name + ' ' + JSON.stringify(ctx.body)).toBe(status);
  return ctx.body as T;
}

const configTable = `CREATE TABLE wb_platform_configs (id SERIAL PRIMARY KEY, namespace VARCHAR(255) NOT NULL,
  module VARCHAR(255) NOT NULL, version INTEGER NOT NULL, payload JSONB NOT NULL, UNIQUE (namespace, module))`;

async function configure(key: string, payload: unknown, version = 1) {
  const [namespace, module] = key.split('/');
  await pg.query(`INSERT INTO wb_platform_configs (namespace, module, version, payload) VALUES ($1,$2,$3,$4::jsonb)
    ON CONFLICT (namespace, module) DO UPDATE SET version=excluded.version, payload=excluded.payload`,
  [namespace, module, version, JSON.stringify(payload)]);
}

const lineItems = [
  { code: 'ultrasonic', label: '超声', enabled: true, order: 20 },
  { code: 'noise', label: '噪声监测', enabled: true, order: 10 },
  { code: 'daq', label: '数采', enabled: false, order: 5 },
];
const lineCodes = (data: { byProductLine: { productLine: string }[] }) => data.byProductLine.map(line => line.productLine);

let lot = 0;
async function inspect(extra: Params = {}, status = 201) {
  return (await call<{ item: QmsInspectionRecord }>('createInspection', {
    stage: 'iqc', partCode: 'PART-A', lotNo: 'LOT-' + ++lot, sampleQty: 10, ...extra,
  }, status)).item;
}
const analytics = () => call<QmsInspectionAnalytics>('inspectionAnalytics');
const suggest = () => call<QmsInspectionSuggestion>('suggestInspectionMode', { partCode: 'PART-A', stage: 'iqc' });
async function rma(severity: string) {
  return (await call<{ item: QmsRmaCase }>('createRmaCase', {
    title: '现场故障', sourceChannel: 'field_failure', severity, partCode: 'PART-A',
  }, 201)).item;
}
async function verifyingScar(passLots: number) {
  const { rows } = await pg.query<{ id: number }>(`INSERT INTO qms_scar
    (scar_code,supplier_name,status,consecutive_pass_lots) VALUES ($1,'供应商乙','verifying',$2) RETURNING id`,
  ['SCAR-' + ++lot, passLots]);
  return Number(rows[0].id);
}
async function document(extra: Params = {}) {
  return (await call<{ item: QmsControlledDoc }>('createControlledDoc', {
    docCode: 'DOC-' + ++lot, revision: 'A', title: '检验规程', docLevel: 'procedure', ...extra,
  }, 201)).item;
}

const ddl = buildAllQmsDdlStatements().join(';\n');
let schema = 0;
beforeEach(async () => {
  const name = 'config_' + ++schema;
  await pg.exec('CREATE SCHEMA ' + name + '; SET search_path TO ' + name + ';' + ddl);
}, 20_000);
afterAll(async () => { await pg.close(); }, 20_000);

describe('QMS platform configuration', { timeout: 20_000 }, () => {
  it.each(['missing table', 'missing rows', 'invalid rows'])('uses the built-in defaults with %s', async state => {
    if (state !== 'missing table') await pg.exec(configTable);
    if (state === 'invalid rows') {
      await configure('platform/product_lines', { items: [{ code: 'x' }] });
      await configure('qms/rma_sla', { ...DEFAULT_RMA_SLA, exSafetyHours: 500 });
      await configure('qms/scar_verification', { targetPassLots: 0 });
      await configure('qms/supplier_scorecard', { ...DEFAULT_SCORECARD_RULES, dppmScale: 0 });
      await configure('qms/inspection_rules', { ...DEFAULT_INSPECTION_RULES, tightenFailThreshold: 9 });
    }
    expect(await call('runtimeSettings')).toEqual(DEFAULT_QMS_RUNTIME_SETTINGS);
    expect(DEFAULT_QMS_LINES.map(line => line.code))
      .toEqual(['electroacoustic', 'acoustic_imaging', 'noise', 'daq', 'sensor', 'other']);
    for (const [severity, slaHours] of [['ex_safety', 4], ['batch_failure', 24], ['single_unit', 72], ['general', 168]] as const) {
      expect(await rma(severity)).toMatchObject({ slaHours });
    }
    const item = await inspect({ productLine: 'sensor', supplierName: '供应商甲' });
    await inspect({ productLine: 'ultrasonic' }, 400);
    expect(lineCodes(await analytics())).toEqual(['electroacoustic', 'acoustic_imaging', 'noise', 'daq', 'sensor']);
    const { item: proof } = await call<{ item: QmsDecisionProof }>('getDecisionProof', { id: item.proofId });
    expect(proof.checksJson.configVersion).toEqual({ 'platform/product_lines': 0 });
    expect(await call('closeScar', { scarId: await verifyingScar(2) }, 409))
      .toMatchObject({ error: { code: 'INSUFFICIENT_PASS_LOTS', message: expect.stringContaining('2/3 批') } });
    await call('closeScar', { scarId: await verifyingScar(3) });
    expect((await document()).reviewCycleDays).toBe(365);
    await call('listControlledDocs', { dueReviewOnly: true });
    const { items } = await call<{ items: QmsSupplierScorecard[] }>('computeSupplierScorecards',
      { periodKey: new Date().toISOString().slice(0, 7), supplierName: '供应商甲' });
    expect(items).toMatchObject([{
      grade: 'insufficient_sample', compositeScore: 100, snapshotJson: { configVersion: 0, rules: DEFAULT_SCORECARD_RULES },
    }]);
  });

  it('applies the platform line catalog at once and keeps historic lines', async () => {
    await inspect({ productLine: 'daq', defectQty: 2, defectCategory: '划伤' });
    await pg.exec(configTable);
    await configure('platform/product_lines', { items: lineItems }, 4);
    expect(await readQmsLineCatalog(db)).toEqual({
      lines: [{ code: 'noise', label: '噪声监测' }, { code: 'ultrasonic', label: '超声' }], configVersion: 4,
    });

    const item = await inspect({ productLine: 'ultrasonic', defectQty: 6, defectCategory: '气孔' });
    expect(item.productLine).toBe('ultrasonic');
    await inspect({ productLine: 'daq' }, 400);
    await inspect({ productLine: 'other' }, 400);
    const data = await analytics();
    expect(lineCodes(data)).toEqual(['noise', 'ultrasonic', 'daq']);
    expect(data.byProductLine[1]).toMatchObject({ total: 1, defectQty: 6 });
    expect(data.pareto).toMatchObject([
      { defectCategory: '气孔', defectQty: 6, cumulativePct: 75 }, { defectCategory: '划伤', cumulativePct: 100 },
    ]);
    for (const productLine of ['daq', 'ultrasonic']) {
      expect(await call('listInspections', { productLine })).toMatchObject({ total: 1 });
    }
    expect(await call('listInspections', { productLine: 'noise' })).toMatchObject({ total: 0 });
    await call('listInspections', { productLine: 'unknown' }, 400);
    expect((await inspect()).productLine).toBe('other');

    const { item: proof } = await call<{ item: QmsDecisionProof }>('getDecisionProof', { id: item.proofId });
    expect(proof.checksJson.configVersion).toEqual({ 'platform/product_lines': 4 });
    expect(verifyProofRecord(proof).valid).toBe(true);
    expect(await call('verifyDecisionProof', { id: proof.id })).toMatchObject({ valid: true });
    const tampered = { ...proof, checksJson: { ...proof.checksJson, configVersion: { 'platform/product_lines': 5 } } };
    expect(verifyProofRecord(tampered).valid).toBe(false);

    await configure('platform/product_lines', { items: lineItems.map(line => ({ ...line, enabled: false })) }, 5);
    expect(await readQmsLineCatalog(db)).toEqual({ lines: DEFAULT_QMS_LINES, configVersion: 0 });
  });

  it('explains the line restriction of databases created before the shared catalog', async () => {
    await pg.exec(configTable + `;
      ALTER TABLE qms_inspections ADD CHECK (product_line IN ('electroacoustic','acoustic_imaging','noise','daq','sensor','other'))`);
    await configure('platform/product_lines', { items: lineItems });
    expect(await call('createInspection', {
      stage: 'iqc', partCode: 'PART-A', lotNo: 'LOT-X', sampleQty: 1, productLine: 'ultrasonic',
    }, 409)).toMatchObject({ error: { code: 'PRODUCT_LINE_RESTRICTED' } });
    await inspect({ productLine: 'noise' });
    await inspect();
  });

  it('applies RMA, SCAR and document settings to the next action', async () => {
    await pg.exec(configTable);
    await configure('qms/rma_sla', { exSafetyHours: 2, batchFailureHours: 12, singleUnitHours: 12, generalHours: 48 }, 3);
    for (const [severity, slaHours] of [['ex_safety', 2], ['batch_failure', 12], ['single_unit', 12], ['general', 48]] as const) {
      const item = await rma(severity);
      expect(item.slaHours).toBe(slaHours);
      expect(Date.parse(item.slaDueAt) - Date.parse(item.createdAt)).toBe(slaHours * 3600_000);
    }

    const scarId = await verifyingScar(3);
    await configure('qms/scar_verification', { targetPassLots: 4 }, 2);
    expect(await call('closeScar', { scarId }, 409)).toMatchObject({ error: { message: expect.stringContaining('3/4 批') } });
    expect(await call<{ item: QmsScarRecord }>('recordLotResult', { scarId, passed: true, lotNo: 'LOT-V' }))
      .toMatchObject({ item: { consecutivePassLots: 4 } });
    expect(await call('closeScar', { scarId })).toMatchObject({ item: { status: 'closed' } });
    await configure('qms/scar_verification', { targetPassLots: 1 }, 3);
    await call('closeScar', { scarId: await verifyingScar(1) });

    const doc = await document({ reviewCycleDays: 45 });
    await call('publishControlledDoc', { id: doc.id, rowVersion: doc.rowVersion });
    expect(await call('listControlledDocs', { dueReviewOnly: true })).toMatchObject({ total: 0 });
    await configure('qms/inspection_rules', {
      ...DEFAULT_INSPECTION_RULES, docReviewAlertDays: 60, defaultDocReviewCycleDays: 180,
    });
    expect(await call('listControlledDocs', { dueReviewOnly: true })).toMatchObject({ total: 1, items: [{ id: doc.id }] });
    expect((await document()).reviewCycleDays).toBe(180);
  });

  it('applies the sampling thresholds to suggestions and confidence', async () => {
    await pg.exec(configTable);
    await inspect({ defectQty: 1 });
    await inspect();
    await inspect();
    expect(await suggest()).toEqual({
      suggestedMode: 'normal', sampleSize: 3, recentFailCount: 1, trustLevel: 'empirical_estimate',
    });
    expect((await analytics()).trustLevel).toBe('empirical_estimate');
    const rules = { ...DEFAULT_INSPECTION_RULES, minConfidenceLots: 3, tightenFailThreshold: 1 };
    await configure('qms/inspection_rules', rules);
    expect(await suggest()).toMatchObject({ suggestedMode: 'tightened', trustLevel: 'certified_rule' });
    expect((await analytics()).trustLevel).toBe('certified_rule');
    await configure('qms/inspection_rules', { ...rules, tightenWindowLots: 2, reduceConsecutivePassLots: 2 }, 2);
    expect(await suggest()).toMatchObject({ suggestedMode: 'reduced', recentFailCount: 0, sampleSize: 3 });
    // A confidence threshold beyond the other windows must still be reachable.
    await configure('qms/inspection_rules', { ...rules, minConfidenceLots: 12 }, 3);
    for (let n = 0; n < 9; n++) await inspect();
    expect(await suggest()).toMatchObject({ sampleSize: 12, trustLevel: 'certified_rule' });
  });

  it('scores suppliers with the configured rules and signs their version into the freeze proof', async () => {
    await pg.exec(configTable);
    const periodKey = new Date().toISOString().slice(0, 7);
    for (const defectQty of [0, 0, 0, 1]) await inspect({ supplierName: '供应商甲', sampleQty: 1000, defectQty });
    const compute = async () => (await call<{ items: QmsSupplierScorecard[] }>('computeSupplierScorecards', { periodKey })).items[0];
    // 75% of lots passed, 250 DPPM and no SCAR.
    expect(await compute()).toMatchObject({ grade: 'C', snapshotJson: { configVersion: 0 } });

    const rules = {
      lotPassWeight: 0.2, dppmWeight: 0.6, scarTimelyWeight: 0.2, dppmScale: 25,
      minSampleLots: 4, gradeAMin: 99, gradeBMin: 89, gradeCMin: 10,
    };
    await configure('qms/supplier_scorecard', rules, 7);
    const card = await compute();
    expect(card).toMatchObject({ grade: 'B', snapshotJson: { configVersion: 7, rules } });
    expect(card.compositeScore).toBeCloseTo(0.2 * 75 + 0.6 * 90 + 0.2 * 100, 6);
    await configure('qms/supplier_scorecard', { ...rules, minSampleLots: 5 }, 8);
    expect(await compute()).toMatchObject({ grade: 'insufficient_sample', trustLevel: 'empirical_estimate' });

    const { item } = await call<{ item: QmsSupplierFreeze }>('createSupplierFreeze', {
      scorecardId: card.id, supplierCode: 'V-1', targetRiskLevel: 'watch', reason: '测试风险说明',
    }, 201);
    const { item: approved } = await call<{ item: QmsSupplierFreeze }>('decideSupplierFreeze',
      { id: item.id, rowVersion: item.rowVersion, decision: 'approved' }, 200, 2);
    const { item: proof } = await call<{ item: QmsDecisionProof }>('getDecisionProof', { id: approved.proofId });
    expect(proof.checksJson).toEqual({
      decision: 'approved', separateApprover: true, rowVersion: 1, configVersion: { 'qms/supplier_scorecard': 8 },
    });
    expect(await call('verifyDecisionProof', { id: proof.id })).toMatchObject({ valid: true });
  });

  it('returns live settings with versions to QMS readers only', async () => {
    await pg.exec(configTable);
    await configure('platform/product_lines', { items: lineItems }, 2);
    await configure('qms/scar_verification', { targetPassLots: 6 }, 5);
    for (const user of [1, 2, 3, 4]) {
      const settings = await call<QmsRuntimeSettings>('runtimeSettings', {}, 200, user);
      expect(settings).toMatchObject({
        productLines: [{ code: 'noise' }, { code: 'ultrasonic' }], rmaSla: DEFAULT_RMA_SLA,
        scarVerification: { targetPassLots: 6 },
        versions: { productLines: 2, scarVerification: 5, rmaSla: 0, inspectionRules: 0 },
      });
    }
    await call('runtimeSettings', {}, 403, 5);
    await call('runtimeSettings', {}, 401, 0);
    expect(await readPlatformConfigWithVersion(db, 'qms', 'scar_verification', null, () => { throw new Error('broken'); }))
      .toEqual({ value: null, configVersion: 0 });
  });
});
