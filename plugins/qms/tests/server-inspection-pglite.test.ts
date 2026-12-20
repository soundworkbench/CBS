import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAllQmsDdlStatements } from '../src/server/access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from '../src/server/actions';
import { canonicalizeJson, computeProofSha256, verifyProofRecord } from '../src/server/services/decisionProof';
import type { QmsDecisionProof, QmsInspectionAnalytics, QmsInspectionRecord } from '../src/shared/types';

const pg = new PGlite();
const roles = ['root', 'admin', 'qms_admin', 'qms_engineer', 'qms_viewer', 'qms_auditor', 'member'];
const db = {
  getCollection: (name: string) => name === 'rolesUsers' ? {
    model: { findAll: async ({ where }: { where: { userId: number } }) => [{ roleName: roles[where.userId - 1] }] },
  } : undefined,
  sequelize: {
    query: async (sql: string, opts: { bind: unknown[]; transaction?: Pick<PGlite, 'query'> }) => {
      const result = await (opts.transaction ?? pg).query(sql, opts.bind);
      return [result.rows, result];
    },
    transaction: <T>(callback: (tx: unknown) => Promise<T>) => pg.transaction(callback),
  },
} as unknown as Database;
const actions = createQmsActions(db, () => async (name, params) => {
  if (name === 'qmsPartSafetyProfile' && params.sapCode === 'EX') return { isExProof: true };
  throw new Error('offline');
});
const local = createQmsActions(db);
type Name = keyof typeof actions;
type Values = Record<string, unknown>;
const sample = { stage: 'iqc', partCode: 'PART-A', lotNo: 'LOT-A', sampleQty: 10 };
const template = {
  partCode: sample.partCode, stage: sample.stage, itemsJson: [{ name: '长度', spec: '9-11', minVal: 9, maxVal: 11 }],
};

async function call<T = unknown>(name: Name, values: Values = {}, status = 200, user = 4, handlers = actions): Promise<T> {
  const read = /^(access|list|get|suggest|inspectionAnalytics|verifyDecisionProof)/.test(name);
  const ctx: ActionContext = {
    state: user ? { currentUser: { id: user, roles: ['root'], displayName: '操作员' + user } } : {},
    request: read ? { method: 'GET', query: values } : { method: 'POST', body: values },
    action: { resourceName: 'qmsWorkbench' }, status: 0, body: undefined,
  };
  await handlers[name](ctx, async () => {});
  expect(ctx.status, name + JSON.stringify(ctx.body)).toBe(status);
  expect(ctx.withoutDataWrapping).toBe(true);
  return ctx.body as T;
}

async function inspect(extra: Values = {}) {
  return (await call<{ item: QmsInspectionRecord }>('createInspection', { ...sample, ...extra }, 201)).item;
}

let schema = 0;
const ddl = buildAllQmsDdlStatements().join(';\n');
beforeEach(async () => {
  const name = 'inspection_' + ++schema;
  await pg.exec(`CREATE SCHEMA ${name}; SET search_path TO ${name}; ${ddl}`);
}, 20_000);
afterAll(async () => { await pg.close(); }, 20_000);

describe('QMS inspections and decisions', { timeout: 20_000 }, () => {
  it('checks live grants on every request and closes native REST for all four collections', async () => {
    await pg.exec(ddl);
    const tables = ['qms_sip_templates', 'qms_inspections', 'qms_decision_proofs', 'qms_ecn_first_lot_tracks'];
    const guard = createQmsRestGuardMiddleware(db);
    const next = vi.fn(async () => {});
    for (const resourceName of tables) {
      const indexes = await pg.query<{ indexname: string }>(
        'SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND tablename=$1', [resourceName]);
      expect(indexes.rows.length).toBeGreaterThan(1);
      for (const row of indexes.rows) expect(Buffer.byteLength(row.indexname)).toBeLessThanOrEqual(55);
      for (const actionName of ['list', 'create', 'update', 'destroy']) {
        const ctx: ActionContext = {
          action: { resourceName, actionName }, state: { currentUser: { id: 1 } }, status: 0, body: undefined,
        };
        await guard(ctx, next);
        expect(ctx.status).toBe(403);
      }
    }
    expect(next).not.toHaveBeenCalled();
    for (let id = 0; id <= 7; id++) {
      const read = !id ? 401 : id === 7 ? 403 : 200;
      const write = !id ? 401 : id > 4 ? 403 : 201;
      await call('access', {}, read, id);
      for (const action of ['listInspections', 'listSipTemplates', 'listFirstLotTracks', 'listDecisionProofs', 'inspectionAnalytics'] as const) {
        await call(action, {}, read, id);
      }
      await call('createInspection', sample, write, id);
      if (write !== 201) {
        for (const action of ['createSipTemplate', 'updateSipTemplate', 'createFirstLotTrack',
          'verifyFirstLotTrack', 'escalateInspectionToNcr'] as const) await call(action, {}, write, id);
      }
    }
    roles[3] = 'qms_viewer';
    try {
      await call('createInspection', sample, 403);
    } finally {
      roles[3] = 'qms_engineer';
    }
    expect(await call('listInspections')).toMatchObject({ total: 4 });
    const ctx: ActionContext = { state: { currentUser: { id: 1 } }, request: { method: 'POST' }, status: 0, body: undefined };
    await actions.verifyDecisionProof(ctx, next);
    expect(ctx.status).toBe(405);
  });

  it('uses versioned SIP limits, blocks reduced Ex inspection, and verifies immutable evidence offline', async () => {
    const reduced = { inspectionMode: 'reduced', exProofRequired: true };
    expect(await call('createSipTemplate', { ...template, ...reduced }, 400)).toMatchObject({ error: { code: 'EX_PROOF_NO_REDUCED' } });
    const { item } = await call<{ item: { id: number } }>('createSipTemplate', { ...template, createdBy: '伪造' }, 201);
    expect(item).toMatchObject({ rowVersion: 1, createdBy: '操作员4' });
    const edit = { id: item.id, expectedVersion: 1 };
    await call('updateSipTemplate', { ...edit, ...reduced }, 400);
    await call('updateSipTemplate', { ...edit, inspectionMode: 'tightened' });
    await call('updateSipTemplate', edit, 409);
    expect(await call('listSipTemplates', { partCode: sample.partCode })).toMatchObject({ items: [{ rowVersion: 2 }] });
    await call('createInspection', { ...sample, sipId: item.id }, 400);
    await call('createInspection', { ...sample, partCode: 'EX', ruleMode: 'reduced' }, 400);
    const measure = { name: '长度', actual: '12.5', pass: true, spec: '伪造' };
    const failed = await inspect({ sipId: item.id, measurementsJson: [measure], inspectorName: '伪造', verdict: 'pass' });
    expect(failed).toMatchObject({
      inspectorName: '操作员4', ruleMode: 'tightened', verdict: 'fail', defectQty: 1,
      measurementsJson: [{ spec: '9-11', pass: false }],
    });
    const passed = await inspect({ sipId: item.id, measurementsJson: [{ ...measure, actual: 9, pass: false }] });
    expect(passed.verdict).toBe('pass');
    const { item: proof } = await call<{ item: QmsDecisionProof }>('getDecisionProof', { proofCode: failed.proofCode }, 200, 6);
    expect(proof).toMatchObject({
      id: failed.proofId, decisionType: 'inspection_release', issuedBy: '操作员4', ruleVersion: 'qms-rule-v2.0.0',
      trustLevel: 'constitutional_proven', verdict: 'blocked', subjectId: failed.id,
    });
    expect(canonicalizeJson({ b: [{ z: 2, a: null }], a: true })).toBe('{"a":true,"b":[{"a":null,"z":2}]}');
    const { id, canonicalSha256, ...payload } = proof;
    expect(canonicalSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(createHash('sha256').update(canonicalizeJson(payload)).digest('hex')).toBe(canonicalSha256);
    expect(computeProofSha256(proof)).toBe(canonicalSha256);
    expect(await call('verifyDecisionProof', { id }, 200, 5)).toMatchObject({
      valid: true, expectedSha256: canonicalSha256, actualSha256: canonicalSha256, trustLevel: 'constitutional_proven',
    });
    expect(verifyProofRecord({ ...proof, inputSnapshotJson: { ...proof.inputSnapshotJson, defectQty: 0 } }).valid).toBe(false);
    expect(verifyProofRecord({ ...proof, verdict: 'pass' }).valid).toBe(false);
    await expect(pg.exec("UPDATE qms_decision_proofs SET verdict='pass'")).rejects.toMatchObject({ code: '42501' });
    await expect(pg.exec('DELETE FROM qms_decision_proofs')).rejects.toMatchObject({ code: '42501' });
  });

  it('counts real distinct lots in the rolling stage windows and never relaxes Ex', async () => {
    const group = { partCode: sample.partCode, stage: sample.stage };
    const suggest = () => call('suggestInspectionMode', group);
    await inspect({ defectQty: 1 });
    await inspect({ defectQty: 1 });
    expect(await suggest()).toMatchObject({ sampleSize: 1, trustLevel: 'empirical_estimate', suggestedMode: 'normal' });
    await inspect({ lotNo: 'LOT-B', defectQty: 1 });
    await inspect({ lotNo: 'LOT-C', stage: 'ipqc' });
    expect(await suggest()).toMatchObject({ sampleSize: 2, recentFailCount: 2, suggestedMode: 'tightened' });
    for (let i = 0; i < 10; i++) await inspect({ lotNo: 'PASS-' + i });
    expect(await suggest()).toMatchObject({ sampleSize: 10, suggestedMode: 'reduced', trustLevel: 'certified_rule' });
    await call('createSipTemplate', { ...template, exProofRequired: true }, 201);
    expect(await suggest()).toMatchObject({ suggestedMode: 'normal' });
    await call('createInspection', { ...sample, ruleMode: 'reduced' }, 400);
  });

  it('transfers defects and the PLM lock to exactly one NCR and signs only accepted MRB decisions', async () => {
    const inspection = await inspect({
      partCode: 'EX', exProof: false, defectQty: 2, measurementsJson: [{ name: '外观', actual: '裂缝', pass: false }],
    });
    expect(inspection.exProof).toBe(true);
    const request = { inspectionId: inspection.id, expectedVersion: 1 };
    const { ncr } = await call<{ ncr: { id: number; ncrCode: string } }>('escalateInspectionToNcr', request, 201);
    expect(ncr).toMatchObject({
      partCode: 'EX', lotNo: sample.lotNo, defectQty: 2, isExplosionProof: true, plmExLocked: true,
      description: expect.stringContaining('外观'), ownerName: '操作员4',
    });
    expect(await call('escalateInspectionToNcr', request, 409)).toMatchObject({ error: { code: 'ALREADY_ESCALATED' } });
    expect(await call('getInspection', request)).toMatchObject({ item: { linkedNcrCode: ncr.ncrCode, linkedNcrId: ncr.id, rowVersion: 2 } });
    expect((await pg.query('SELECT id FROM qms_ncr')).rows).toHaveLength(1);
    const mrb = { ncrId: ncr.id, decision: 'concession', summary: '复核通过' };
    await call('submitMrbReview', mrb, 400, 3);
    const filter = { decisionType: 'mrb_ex_release', subjectCode: ncr.ncrCode };
    expect(await call('listDecisionProofs', filter)).toMatchObject({ total: 0 });
    await call('submitMrbReview', { ...mrb, exDualSigned: true, dualSignReason: '双签复核通过' }, 200, 3);
    expect(await call('listDecisionProofs', filter)).toMatchObject({
      total: 1, items: [{ trustLevel: 'constitutional_proven', verdict: 'pass', issuedBy: '操作员3' }],
    });
  });

  it('applies the saved ECN gate and binds the first lot to the correct inspection', async () => {
    const ecnCode = 'ECN-A';
    const { item: capa } = await call<{ item: { id: number; capaCode: string } }>('createCapa', {
      title: '整改验证', requiresEcn: true, linkedEcnCode: ecnCode, occurrenceCause: '偏移', partCode: sample.partCode,
      permanentActions: '校准', effectivenessNote: '复检合格',
    }, 201, 3);
    const close = { id: capa.id, status: 'closed' };
    await call('updateCapa', { ...close, requiresEcn: false, linkedEcnStatus: 'released' }, 409, 3, local);
    await call('updateCapa', { id: capa.id, linkedEcnStatus: 'released' }, 200, 3, local);
    await call('updateCapa', close, 200, 3, local);
    expect(await call('listDecisionProofs', { decisionType: 'capa_ecn_close' })).toMatchObject({
      total: 1, items: [{ subjectCode: capa.capaCode, verdict: 'pass', trustLevel: 'constitutional_proven' }],
    });
    const { item } = await call<{ item: { id: number } }>('createFirstLotTrack', {
      ...sample, ecnCode, capaId: capa.id, verifiedBy: '伪造',
    }, 201);
    expect(item).toMatchObject({ verdict: 'pending', verifiedBy: null, capaCode: capa.capaCode });
    const other = await inspect({ lotNo: 'LOT-B' });
    await call('verifyFirstLotTrack', { trackId: item.id, inspectionId: other.id }, 400);
    const inspection = await inspect({ defectQty: 2 });
    const verify = { trackId: item.id, inspectionId: inspection.id, verifiedBy: '伪造', passRatePct: 100 };
    await call('verifyFirstLotTrack', verify);
    await call('verifyFirstLotTrack', verify, 409);
    expect(await call('listFirstLotTracks', { ecnCode })).toMatchObject({
      total: 1, items: [{ verifiedBy: '操作员4', verdict: 'failed', rowVersion: 2, passRatePct: 80 }],
    });
  });

  it('aggregates actual unit yield, batch pass rate, UTC trends and ordered Pareto totals', async () => {
    expect(await call('inspectionAnalytics')).toMatchObject({
      total: 0, passRatePct: null, yieldPct: null, trustLevel: 'empirical_estimate', monthlyTrend: [], pareto: [],
    });
    const first = await inspect({ productLine: 'sensor', defectQty: 1, defectCategory: '外观' });
    await inspect({ productLine: 'sensor', lotNo: 'LOT-B' });
    await inspect({ stage: 'oqc', productLine: 'noise', defectQty: 3, defectCategory: '尺寸' });
    await inspect({ stage: 'ipqc', productLine: 'daq' });
    const result = await call<QmsInspectionAnalytics>('inspectionAnalytics');
    expect(result).toMatchObject({ total: 4, sampleQty: 40, defectQty: 4, yieldPct: 90, passRatePct: 50 });
    expect(result.byStage[0]).toMatchObject({ stage: 'iqc', passRatePct: 50, trustLevel: 'empirical_estimate' });
    expect(result.byProductLine).toHaveLength(5);
    expect(result.byProductLine.find(x => x.productLine === 'sensor')).toMatchObject({ yieldPct: 95 });
    expect(result.monthlyTrend).toContainEqual(expect.objectContaining({ stage: 'iqc', month: first.inspectedAt.slice(0, 7) }));
    expect(result.pareto).toMatchObject([
      { defectCategory: '尺寸', defectQty: 3, cumulativePct: 75 }, { defectCategory: '外观', defectQty: 1, cumulativePct: 100 },
    ]);
    expect(await call('getDecisionProof', { id: first.proofId })).toMatchObject({ item: { trustLevel: 'certified_rule' } });
  });

  it('rolls back business data and proof when audit persistence fails', async () => {
    await pg.exec("ALTER TABLE qms_audit_logs ADD CONSTRAINT reject_test CHECK (entity_type <> 'qms_inspections')");
    await call('createInspection', sample, 500);
    for (const table of ['qms_inspections', 'qms_decision_proofs', 'qms_audit_logs']) {
      expect((await pg.query('SELECT id FROM ' + table)).rows).toEqual([]);
    }
  });
});
