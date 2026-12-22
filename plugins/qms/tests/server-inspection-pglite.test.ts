import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { createQmsMcpProvider } from '../src/server/mcp/qmsMcpProvider';
import { buildAllQmsDdlStatements } from '../src/server/access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from '../src/server/actions';
import { listRecords } from '../src/server/services/inspectionDb';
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
  it('finds last-page inspections, templates and first lots before counting and paging', async () => {
    await pg.exec(`INSERT INTO qms_inspections
      (inspection_code, stage, part_code, part_name, lot_no, supplier_name, product_line,
       sample_qty, defect_qty, defect_category, measurements_json, verdict, rule_mode, ex_proof, inspector_name, inspected_at)
      SELECT 'INS-' || n, 'iqc', 'PART-' || n, '名称-' || n, 'LOT-' || n,
        CASE WHEN n = 1 THEN 'Target_A%' ELSE 'Other' END, 'other',
        10, 0, '', '[]', 'pass', 'normal', n = 1, '测试员', now()
      FROM generate_series(1, 25) AS n ORDER BY n;
      INSERT INTO qms_sip_templates
      (sip_code, part_code, part_category, stage, aql_level, inspection_mode, ex_proof_required, items_json, status, created_by)
      SELECT 'SIP-' || n, 'PART-' || n, CASE WHEN n = 1 THEN 'Target_A%' ELSE 'Other' END,
        'iqc', '', 'normal', false, '[]', 'active', '测试员'
      FROM generate_series(1, 25) AS n ORDER BY n;
      INSERT INTO qms_ecn_first_lot_tracks (track_code, ecn_code, part_code, lot_no, capa_code, verdict, notes)
      SELECT 'TRACK-' || n, 'ECN-' || n, 'PART-' || n, 'LOT-' || n,
        CASE WHEN n = 1 THEN 'Target_A%' END, 'pending', ''
      FROM generate_series(1, 25) AS n ORDER BY n`);

    const page = { page: 1, pageSize: 10 };
    for (const [action, filters] of [
      ['listInspections', { stage: 'iqc', verdict: 'pass', exProof: 'true' }],
      ['listSipTemplates', { stage: 'iqc', status: 'active' }],
      ['listFirstLotTracks', { verdict: 'pending' }],
    ] as const) {
      const list = (query: Values) => call<{ items: Values[]; total: number }>(action, { ...page, ...query });
      const last = await list({ page: 3 });
      expect(last.total).toBe(25);
      expect(last.items.at(-1)?.partCode).toBe('PART-1');
      for (const params of [{}, filters]) {
        const result = await list({ ...params, keyword: '  tArGeT_a%  ' });
        expect(result.total).toBe(1);
        expect(result.items).toHaveLength(1);
        expect(result.items[0].partCode).toBe('PART-1');
        expect(await list({ ...params, keyword: 'missing' })).toMatchObject({ items: [], total: 0 });
      }
      expect(await list({ partCode: 'PART-2', keyword: 'target' })).toMatchObject({ items: [], total: 0 });
    }

    for (const exProof of [true, 'true']) {
      expect(await call('listInspections', { ...page, exProof, keyword: '名称' }))
        .toMatchObject({ total: 1, items: [{ inspectionCode: 'INS-1', exProof: true }] });
    }
    for (const exProof of [false, 'false']) {
      expect(await call('listInspections', { ...page, exProof })).toMatchObject({ total: 24 });
      expect(await call('listInspections', { ...page, exProof, keyword: 'target' }))
        .toMatchObject({ items: [], total: 0 });
    }
    await call('listInspections', { exProof: 'yes' }, 400);
  });

  it('omits an empty keyword condition and its unused bind when no search columns or labels match', async () => {
    const item = await inspect();
    const result = await listRecords(db, 'qms_inspections', { keyword: 'unused' }, {}, { columns: [] });
    expect(result).toMatchObject({ total: 1, items: [{ id: item.id }] });
    const labels = { column: 'decision_type', values: { inspection_release: '放行' } } as const;
    for (const keyword of ['unused', '放行']) {
      expect(await listRecords(db, 'qms_decision_proofs', { keyword }, {}, { columns: [], labels }))
        .toMatchObject({ total: 1, items: [{ id: item.proofId }] });
    }
  });

  it('filters proofs before counting and paging, including literal keywords and decision labels', async () => {
    await pg.exec(`INSERT INTO qms_decision_proofs
      (proof_code, decision_type, subject_type, subject_id, subject_code, rule_version, trust_level,
       verdict, input_snapshot_json, checks_json, canonical_sha256, issued_by, issued_at)
      SELECT 'PRF-' || n, CASE WHEN n = 3 THEN 'mrb_ex_release' ELSE 'inspection_release' END,
        'inspection', n, CASE WHEN n <= 3 THEN 'LOT-Match-' ELSE 'LOT-' END || n, 'v1',
        CASE WHEN n = 2 THEN 'empirical_estimate' ELSE 'certified_rule' END,
        'pass', '{}', '{}', repeat('a', 64), CASE WHEN n = 1 THEN 'Team_A%' ELSE 'Team' END, now()
      FROM generate_series(1, 25) AS n ORDER BY n`);
    const list = (params: Values) => call<{ items: QmsDecisionProof[]; total: number }>(
      'listDecisionProofs', { page: 1, pageSize: 10, ...params },
    );
    const last = await list({ page: 3 });
    expect(last.total).toBe(25);
    expect(last.items.at(-1)?.proofCode).toBe('PRF-1');
    const filters = { decisionType: 'inspection_release', trustLevel: 'certified_rule' };
    const result = await list({ ...filters, keyword: '  mATch  ' });
    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].proofCode).toBe('PRF-1');
    expect(await list({ ...filters, keyword: 'missing' })).toMatchObject({ items: [], total: 0 });
    expect(await list({ keyword: '检验批次' })).toMatchObject({ total: 24 });
    expect(await list({ keyword: '放行' })).toMatchObject({ total: 25 });
    expect(await list({ ...filters, keyword: 'mrb' })).toMatchObject({ items: [], total: 0 });
    expect(await list({ keyword: 'prf-25' })).toMatchObject({ total: 1, items: [{ proofCode: 'PRF-25' }] });
    expect(await list({ keyword: '_a%' })).toMatchObject({ total: 1, items: [{ proofCode: 'PRF-1' }] });
    expect(await list({ keyword: '%' })).toMatchObject({ total: 1 });
    expect(await list({
      ...filters, subjectType: 'inspection', subjectId: '1', subjectCode: 'LOT-Match-1',
      proofCode: 'PRF-1', keyword: '检验',
    })).toMatchObject({ total: 1, items: [{ proofCode: 'PRF-1' }] });
    await call('listDecisionProofs', { trustLevel: 'unknown' }, 400);
    await call('listDecisionProofs', { keyword: 'a'.repeat(201) }, 400);
  });

  it('writes host timestamps without changing the proof payload or requiring camelCase on NCR and audit logs', async () => {
    await pg.exec(`ALTER TABLE qms_inspections ADD COLUMN "createdAt" TIMESTAMPTZ NOT NULL;
      ALTER TABLE qms_decision_proofs ADD COLUMN created_at TIMESTAMPTZ NOT NULL,
        ADD COLUMN updated_at TIMESTAMPTZ NOT NULL, ADD COLUMN "createdAt" TIMESTAMPTZ NOT NULL,
        ADD COLUMN "updatedAt" TIMESTAMPTZ NOT NULL;
      ALTER TABLE qms_audit_logs DROP COLUMN "createdAt", ALTER COLUMN created_at DROP DEFAULT;
      ALTER TABLE qms_ncr DROP COLUMN "createdAt", DROP COLUMN "updatedAt",
        ALTER COLUMN created_at DROP DEFAULT, ALTER COLUMN updated_at DROP DEFAULT`);
    const inspection = await inspect({ defectQty: 1 });
    expect(await call('verifyDecisionProof', { id: inspection.proofId })).toMatchObject({ valid: true });
    await call('escalateInspectionToNcr', { inspectionId: inspection.id, expectedVersion: 1 }, 201);
    expect((await pg.query('SELECT id FROM qms_ncr')).rows).toHaveLength(1);
  });

  it('runs all nine MCP reads with scoped training and no free text, identities or raw evidence', async () => {
    const marker = 'SYNTHETIC-PRIVATE-FIELD';
    const inspection = await inspect({
      defectQty: 1, defectCategory: marker, exProof: true, supplierName: marker,
      measurementsJson: [{ name: '外观', actual: marker, pass: false }],
    });
    await call('escalateInspectionToNcr', { inspectionId: inspection.id, expectedVersion: 1 }, 201);
    await call('createCapa', { title: marker, requiresEcn: true }, 201, 3);
    await call('createScar', { title: marker, supplierName: marker, problemDescription: marker, partCode: 'PART-A' }, 201, 3);
    await call('publishTrainingDoc', {
      docName: marker, docCode: 'DOC-A', docVersion: '1', assigneeUserIds: ['5', '6'],
    }, 201, 3);

    const registry = serverMcpRegistry({ resourceManager: {} });
    const unregister = registry.register(createQmsMcpProvider(db));
    const actor: McpToolActor = {
      userId: '5', numericUserId: 5, displayName: marker, roles: ['qms_viewer'], keyId: '', keyPrefix: '', keyName: '',
    };
    const run = async (name: string, args: Values = {}) => {
      const result = registry.resolveTool(name, actor);
      if (result.status !== 'ok') throw new Error(result.status);
      const data = await result.tool.execute(args, { actor, signal: new AbortController().signal });
      expect(JSON.stringify(data)).not.toContain(marker);
      expect(JSON.stringify(data)).not.toMatch(/操作员|UserId|Name|issuedBy|inputSnapshotJson|checksJson|measurementsJson|path|token/i);
      return data;
    };
    expect(await run('qms_dashboard_summary')).toMatchObject({
      totalNcrCount: 1, totalCapaCount: 1, totalScarCount: 1, pendingTrainingCount: 2,
    });
    for (const name of ['qms_list_ncr', 'qms_list_capa', 'qms_list_scar', 'qms_list_training_tasks']) {
      expect(await run(name, { pageSize: 5 })).toMatchObject({ total: 1, page: 1, pageSize: 5, items: [{ id: expect.any(Number) }] });
    }
    actor.userId = '3';
    actor.numericUserId = 3;
    actor.roles = ['qms_admin'];
    expect(await run('qms_list_training_tasks')).toMatchObject({ total: 0 });
    await expect(run('qms_list_training_tasks', { scope: 'all' })).rejects.toThrow();
    await expect(run('qms_list_ncr', { pageSize: 101 })).rejects.toThrow();
    await expect(run('qms_verify_decision_proof', {})).rejects.toThrow();
    expect(await run('qms_list_inspections')).toMatchObject({ items: [{ verdict: 'fail', proofId: inspection.proofId }] });
    expect(await run('qms_inspection_analytics')).toMatchObject({ total: 1, defectQty: 1, passed: 0 });
    expect(await run('qms_list_decision_proofs')).toMatchObject({ items: [{ id: inspection.proofId, verdict: 'blocked' }] });
    expect(await run('qms_verify_decision_proof', { id: inspection.proofId })).toMatchObject({ valid: true });
    unregister();
  });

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

  it('rejects incomplete free inspections and never issues a passing proof for a failed item', async () => {
    const appearance = { name: '外观', actual: '', pass: false };
    const input = { ...sample, verdict: 'pass', defectQty: 0, measurementsJson: [appearance] };
    expect(await call('createInspection', input, 400)).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    await call('createInspection', { ...input, measurementsJson: [{ ...appearance, actual: '  ', pass: true }] }, 400);
    const measurementsJson = [{ ...appearance, actual: '划痕' }];
    expect(await call('createInspection', { ...input, measurementsJson }, 400))
      .toMatchObject({ error: { code: 'DEFECT_QTY_REQUIRED' } });
    expect(await call('listInspections')).toMatchObject({ total: 0 });
    expect(await call('listDecisionProofs')).toMatchObject({ total: 0 });

    const saved = await inspect({ ...input, measurementsJson, defectQty: 1 });
    expect(saved).toMatchObject({ verdict: 'fail', measurementsJson, defectQty: 1 });
    expect(await call('getDecisionProof', { id: saved.proofId })).toMatchObject({
      item: { verdict: 'blocked', inputSnapshotJson: { measurementsJson }, checksJson: { failedItems: ['外观'] } },
    });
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
    const outside = { sipId: item.id, measurementsJson: [measure], inspectorName: '伪造', verdict: 'pass' };
    expect(await call('createInspection', { ...sample, ...outside }, 400))
      .toMatchObject({ error: { code: 'DEFECT_QTY_REQUIRED' } });
    const failed = await inspect({ ...outside, defectQty: 1 });
    expect(failed).toMatchObject({
      inspectorName: '操作员4', ruleMode: 'tightened', verdict: 'fail', defectQty: 1,
      measurementsJson: [{ spec: '9-11', pass: false }],
    });
    const flagged = { sipId: item.id, measurementsJson: [{ ...measure, actual: 9, pass: false }] };
    await call('createInspection', { ...sample, ...flagged }, 400);
    expect(await inspect({ ...flagged, defectQty: 1 })).toMatchObject({ verdict: 'fail', measurementsJson: [{ pass: false }] });
    const passed = await inspect({ sipId: item.id, measurementsJson: [{ name: measure.name, actual: 9 }] });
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
