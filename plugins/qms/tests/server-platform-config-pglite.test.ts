import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAllQmsDdlStatements } from '../src/server/access-control';
import { createQmsActions } from '../src/server/actions';
import { createQmsMcpPolicyMiddleware, createQmsMcpProvider } from '../src/server/mcp/qmsMcpProvider';
import { readPlatformConfigWithVersion, readQmsLineCatalog, readRbacPolicies } from '../src/server/platform-settings';
import { verifyProofRecord } from '../src/server/services/decisionProof';
import { rethrowLineConstraint } from '../src/server/services/inspections';
import { createMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { computeQmsCapabilities, type QmsCapabilities, type QmsPolicyAction } from '../src/shared/roles';
import {
  DEFAULT_INSPECTION_RULES, DEFAULT_QMS_LINES, DEFAULT_QMS_RUNTIME_SETTINGS, DEFAULT_RMA_SLA, DEFAULT_SCORECARD_RULES,
  type QmsRuntimeSettings,
} from '../src/shared/runtimeSettings';
import type {
  QmsControlledDoc, QmsDecisionProof, QmsInspectionAnalytics, QmsInspectionRecord, QmsInspectionSuggestion,
  QmsNcrRecord, QmsRmaCase, QmsScarRecord, QmsSupplierFreeze, QmsSupplierScorecard,
} from '../src/shared/types';

const pg = new PGlite();
const grants = ['admin', 'qms_admin', 'qms_viewer', 'qms_qe', 'member', 'qms_qa_mgr', 'qms_engineer'];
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
  const read = /^(access$|list|get|suggest|inspectionAnalytics|verifyDecisionProof|runtimeSettings)/.test(name);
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

  it.each([null, undefined, 'failed', 7, {}, { parent: null }, new Error('failed')])(
    'rethrows %s unchanged when it is not a line restriction', error => {
      let caught: unknown = 'nothing thrown';
      try { rethrowLineConstraint(error); } catch (e) { caught = e; }
      expect(caught).toBe(error);
    });

  it('recognizes the line restriction in a wrapped database error', () => {
    expect(() => rethrowLineConstraint({ parent: { constraint: 'qms_inspections_product_line_check' } }))
      .toThrowError(expect.objectContaining({ code: 'PRODUCT_LINE_RESTRICTED', status: 409 }));
  });
});

const grant = (action: QmsPolicyAction, ...allowedRoles: string[]) => ({ domain: 'qms', action, allowedRoles });
const setPolicy = (...rules: ReturnType<typeof grant>[]) => configure('platform/rbac_policies', { rules });
const capabilitiesOf = async (user: number) =>
  (await call<{ capabilities: QmsCapabilities }>('access', {}, 200, user)).capabilities;
async function ncr(user: number, extra: Params = {}, status = 201) {
  return (await call<{ item: QmsNcrRecord }>('createNcr',
    { title: '来料不良', partCode: 'PART-A', ...extra }, status, user)).item;
}
const inspection = () => ({ stage: 'iqc', partCode: 'PART-A', lotNo: 'LOT-' + ++lot, sampleQty: 10 });

describe('QMS access policies', { timeout: 20_000 }, () => {
  it.each(['missing table', 'missing row', 'invalid payload'])('uses the default policy with %s', async state => {
    if (state !== 'missing table') await pg.exec(configTable);
    if (state === 'invalid payload') await configure('platform/rbac_policies', { rules: [{ domain: 'qms', action: 'ncr.write' }] });
    expect(await readRbacPolicies(db)).toBeNull();
    for (const user of [1, 2, 3, 4, 6, 7]) {
      expect(await capabilitiesOf(user)).toEqual(computeQmsCapabilities([grants[user - 1]]));
    }
    await call('access', {}, 403, 5);
    await ncr(4);
    await ncr(3, {}, 403);
    await call('createInspection', inspection(), 201, 7);
    await call('createInspection', inspection(), 403, 6);
    // Inspection readers enter the workbench, but do not see the other records.
    await call('listInspections', {}, 200, 7);
    await call('listNcr', {}, 403, 7);
    await call('listNcr', {}, 200, 4);
  });

  it('grants and revokes actions with the next request', async () => {
    await pg.exec(configTable);
    await ncr(4);
    await setPolicy(grant('ncr.write', 'root', 'admin', 'qms_admin', 'qms_qa_mgr'),
      grant('inspection.write', 'qms_qa_mgr'));
    await ncr(4, {}, 403);
    expect(await capabilitiesOf(4)).toMatchObject({ canManageNcr: false, canManageCapa: true });
    await ncr(6);
    await call('createInspection', inspection(), 201, 6);
    expect(await capabilitiesOf(6)).toMatchObject({ canManageInspections: true });
    // The stored rule replaces the default, so it can exclude administrators as well.
    await call('createInspection', inspection(), 403, 1);
    expect(await capabilitiesOf(1)).toMatchObject({ canManageInspections: false, canManageNcr: true });

    await setPolicy(grant('ncr.write'));
    for (const user of [1, 2, 4, 6]) await ncr(user, {}, 403);
    await setPolicy();
    await ncr(4);
    await call('createInspection', inspection(), 403, 6);
  });

  it('closes the workbench when its access rule is empty', async () => {
    await pg.exec(configTable);
    await setPolicy(grant('workbench.access'));
    for (const user of [1, 3, 7]) {
      await call('access', {}, 403, user);
      await call('runtimeSettings', {}, 403, user);
      await call('listNcr', {}, 403, user);
    }
  });

  it('refuses requests instead of restoring the defaults when the policy cannot be read', async () => {
    await pg.exec('CREATE TABLE wb_platform_configs (namespace TEXT, module TEXT)');
    await expect(readRbacPolicies(db)).rejects.toMatchObject({ code: 'POLICY_UNAVAILABLE' });
    expect(await call('access', {}, 503)).toMatchObject({ error: { code: 'POLICY_UNAVAILABLE' } });
    await ncr(1, {}, 503);
  });

  it('applies mcp.read to tool discovery and execution', async () => {
    await pg.exec(configTable);
    const registry = createMcpRegistry();
    registry.register(createQmsMcpProvider(db));
    const middleware = createQmsMcpPolicyMiddleware(db);
    const actor = (...roles: string[]): McpToolActor =>
      ({ userId: '1', numericUserId: 1, displayName: '', roles, keyId: '', keyPrefix: '', keyName: '' });
    async function visible(role: string, actionName = 'mcp') {
      let count = -1;
      await middleware({ action: { resourceName: 'workbenchShell', actionName }, state: {}, status: 0, body: undefined },
        async () => { await Promise.resolve(); count = registry.listToolsForActor(actor(role)).length; });
      return count;
    }
    const tool = registry.resolveTool('qms_dashboard_summary', actor('qms_viewer'));
    if (tool.status !== 'ok') throw new Error(tool.status);
    const run = (role: string) => tool.tool.execute({}, { actor: actor(role), signal: new AbortController().signal });

    expect([await visible('qms_viewer'), await visible('qms_qe')]).toEqual([17, 0]);
    await run('qms_viewer');
    await expect(run('qms_qe')).rejects.toMatchObject({ status: 403 });

    await setPolicy(grant('mcp.read', 'qms_qe'));
    expect([await visible('qms_viewer'), await visible('qms_qe'), await visible('qms_qe', 'mcpCatalog')]).toEqual([0, 17, 17]);
    await run('qms_qe');
    await expect(run('qms_viewer')).rejects.toMatchObject({ status: 403 });

    await setPolicy(grant('mcp.read'));
    for (const role of ['root', 'admin', 'qms_admin', 'qms_qe', 'qms_viewer']) {
      expect(await visible(role)).toBe(0);
      await expect(run(role)).rejects.toMatchObject({ status: 403 });
    }

    // Tools of other domains use the same gateway and must stay available.
    await pg.exec('ALTER TABLE wb_platform_configs DROP COLUMN payload');
    expect(await visible('admin')).toBe(0);
    await expect(run('admin')).rejects.toMatchObject({ code: 'POLICY_UNAVAILABLE' });
  });

  it('keeps the explosion-proof lock for reviewers without the concession permission', async () => {
    await pg.exec(configTable);
    const review = { decision: 'concession', exDualSigned: true, dualSignReason: '双方已复核确认', summary: '让步接收' };
    const item = await ncr(1, { isExplosionProof: true });
    expect(await call('submitMrbReview', { ncrId: item.id, ...review }, 403, 6))
      .toMatchObject({ error: { code: 'EX_CONCESSION_FORBIDDEN' } });
    expect(await call('updateNcr', { id: item.id, isExplosionProof: false }, 403, 6))
      .toMatchObject({ error: { code: 'EX_FLAG_LOCKED' } });

    // Being granted the action does not replace the second signature.
    await setPolicy(grant('ex.concession.approve', 'qms_qa_mgr'));
    expect(await call('submitMrbReview', { ncrId: item.id, ...review, exDualSigned: false }, 400, 6))
      .toMatchObject({ error: { code: 'EX_DUAL_SIGN_REQUIRED' } });
    await call('submitMrbReview', { ncrId: item.id, ...review }, 403, 1);
    await call('submitMrbReview', { ncrId: item.id, ...review }, 200, 6);

    await pg.query('INSERT INTO qms_ncr (ncr_code,title,part_code,is_explosion_proof,plm_ex_locked) VALUES ($1,$2,$3,true,true)',
      ['NCR-LOCKED', '防爆件', 'PART-B']);
    const { rows: [locked] } = await pg.query<{ id: number }>("SELECT id FROM qms_ncr WHERE ncr_code='NCR-LOCKED'");
    expect(await call('updateNcr', { id: locked.id, isExplosionProof: false }, 200, 6))
      .toMatchObject({ item: { isExplosionProof: true } });
  });

  it('never lets a requester approve their own supplier freeze', async () => {
    await pg.exec(configTable);
    const request = async (user: number) => (await call<{ item: QmsSupplierFreeze }>('createSupplierFreeze', {
      supplierCode: 'V-1', supplierName: '供应商甲', targetRiskLevel: 'frozen', reason: '测试风险说明',
    }, 201, user)).item;
    const decide = (item: QmsSupplierFreeze, user: number, status: number) => call<{ item: QmsSupplierFreeze }>(
      'decideSupplierFreeze', { id: item.id, rowVersion: item.rowVersion, decision: 'approved' }, status, user);
    const own = await request(1);
    await decide(own, 1, 403);
    await decide(own, 6, 403);

    await setPolicy(grant('supplier.freeze.approve', 'qms_qa_mgr'), grant('inspection.write', 'qms_admin', 'qms_qa_mgr'));
    const item = await request(6);
    await decide(item, 6, 403);
    await decide(item, 2, 403);
    expect(await decide(own, 6, 200)).toMatchObject({ item: { status: 'approved' } });
  });
});
