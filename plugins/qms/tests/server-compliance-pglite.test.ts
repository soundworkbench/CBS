import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { buildAllQmsDdlStatements } from '../src/server/access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from '../src/server/actions';
import { createQmsMcpProvider } from '../src/server/mcp/qmsMcpProvider';
import type {
  QmsAudit, QmsAuditFinding, QmsAuditReadOnlyPack, QmsCapaRecord, QmsControlledDoc, QmsInspectionRecord,
} from '../src/shared/types';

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
const actions = createQmsActions(db);
type Values = Record<string, unknown>;
type Item<T> = { item: T };
async function call<T = unknown>(name: keyof typeof actions, input: Values = {}, status = 200, user = 4): Promise<T> {
  const ctx: ActionContext = {
    state: user ? { currentUser: { id: user, roles: ['root'], displayName: '操作员' + user } } : {},
    request: /^(list|get)/.test(name) ? { method: 'GET', query: input } : { method: 'POST', body: input },
    action: { resourceName: 'qmsWorkbench' }, status: 0, body: undefined,
  };
  await actions[name](ctx, async () => {});
  expect(ctx.status, name + JSON.stringify(ctx.body)).toBe(status);
  expect(ctx.withoutDataWrapping).toBe(true);
  return ctx.body as T;
}

const draft = { docCode: 'DOC-A', revision: 'A', title: '受控规程', docLevel: 'procedure' };
const plan = { title: '体系审核', auditType: 'external_surveillance', standardSet: 'combined', plannedDate: '2026-12-01' };
const marker = 'PRIVATE-FIXTURE';
async function createDoc(extra: Values = {}) {
  return (await call<Item<QmsControlledDoc>>('createControlledDoc', { ...draft, ...extra }, 201)).item;
}
async function publish(doc: QmsControlledDoc, extra: Values = {}, user = 3) {
  return call<Item<QmsControlledDoc> & { training: { dispatchedCount: number; tasks: { id: number }[] } }>(
    'publishControlledDoc', { id: doc.id, rowVersion: doc.rowVersion, ...extra }, 200, user);
}
async function createPlan(extra: Values = {}) {
  return (await call<Item<QmsAudit>>('createAudit', { ...plan, ...extra }, 201)).item;
}
async function addFinding(audit: QmsAudit, extra: Values = {}) {
  return (await call<Item<QmsAuditFinding>>('createAuditFinding', {
    auditId: audit.id, clauseCode: audit.checklistJson[0].clauseCode,
    description: '记录缺失', severity: 'major_nc', ...extra,
  }, 201)).item;
}
let schema = 0;
const ddl = buildAllQmsDdlStatements().join(';\n');
const testTimeout = 20_000;
beforeEach(async () => {
  const name = 'compliance_' + ++schema;
  await pg.exec(`CREATE SCHEMA ${name}; SET search_path TO ${name}; ${ddl}`);
}, testTimeout);
afterAll(async () => { await pg.close(); }, testTimeout);

describe('QMS compliance', { timeout: testTimeout }, () => {
  it('checks live roles, named writes, short indexes and native REST for all three collections', async () => {
    await pg.exec(ddl);
    const next = vi.fn(async () => {});
    const guard = createQmsRestGuardMiddleware(db);
    for (const resourceName of ['qms_controlled_docs', 'qms_audits', 'qms_audit_findings']) {
      const indexes = await pg.query<{ indexname: string }>(
        'SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND tablename=$1', [resourceName]);
      expect(indexes.rows.length).toBeGreaterThan(1);
      for (const row of indexes.rows) expect(Buffer.byteLength(row.indexname)).toBeLessThanOrEqual(55);
      if (resourceName === 'qms_controlled_docs') expect(indexes.rows).toContainEqual({ indexname: 'idx_qms_cdoc_code_rev' });
      for (const actionName of ['list', 'create', 'update', 'destroy']) {
        const ctx: ActionContext = {
          action: { resourceName, actionName }, state: { currentUser: { id: 1 } }, status: 0, body: undefined,
        };
        await guard(ctx, next);
        expect(ctx.status).toBe(403);
      }
    }
    expect(next).not.toHaveBeenCalled();
    for (let user = 0; user <= 7; user++) {
      const denied = !user ? 401 : 403;
      for (const name of ['listControlledDocs', 'listAudits', 'listAuditFindings'] as const) {
        await call(name, {}, user && user < 7 ? 200 : denied, user);
      }
      if (user >= 1 && user <= 4) {
        const { item } = await call<Item<QmsControlledDoc>>('createControlledDoc', { ...draft, revision: String(user) }, 201, user);
        if (user <= 3) expect((await publish(item, {}, user)).item.approvedBy).toBe('操作员' + user);
        else await call('publishControlledDoc', { id: item.id, rowVersion: 1 }, 403, user);
      } else {
        for (const name of ['createControlledDoc', 'publishControlledDoc', 'createAudit', 'updateAuditChecklist',
          'createAuditFinding', 'escalateFindingToCapa'] as const) await call(name, {}, denied, user);
      }
    }
    roles[3] = 'member';
    try {
      await call('listAudits', {}, 403);
      await call('getAuditReadOnlyPack', {}, 403);
    } finally {
      roles[3] = 'qms_engineer';
    }
  });

  it('publishes with training, blocks obsolete text and points past multiple revisions to the current one', async () => {
    const first = await createDoc({ ownerName: 'fake', status: 'effective', contentSummary: marker,
      plmFileId: 'FILE-A', plmDocRev: 'A.1', reviewCycleDays: 30 });
    expect(first).toMatchObject({ ownerName: '操作员4', status: 'draft', rowVersion: 1, plmFileId: 'FILE-A' });
    await call('createControlledDoc', draft, 409);
    await call('publishControlledDoc', { id: first.id, rowVersion: 2 }, 409, 3);
    await call('upsertTrainingSubscription', { docPattern: 'DOC-*', targetGroup: '岗位甲', assigneeUserIds: ['5'] }, 200, 3);
    const { item, training } = await publish(first, { triggerTraining: true, approvedBy: 'fake' });
    const library = await call('listControlledDocs', { keyword: 'doc-a', includeBaseline: 'true' }, 200, 5);
    expect(library).toMatchObject({ total: 1, items: [{ plmFileId: 'FILE-A', plmDocRev: 'A.1' }] });
    expect(JSON.stringify(library)).not.toContain(marker);
    expect(await call('listControlledDocs', { keyword: '%' })).toMatchObject({ total: 0 });
    expect(item).toMatchObject({ status: 'effective', trainingTriggered: true, approvedBy: '操作员3', rowVersion: 2 });
    expect(Date.parse(item.nextReviewAt!) - Date.parse(item.effectiveAt!)).toBe(30 * 86400000);
    expect(training.dispatchedCount).toBe(1);
    const taskId = training.tasks[0].id;
    await call('signTrainingTask', { taskId }, 403, 3);
    expect(await call('signTrainingTask', { taskId }, 200, 5)).toMatchObject({ item: { status: 'signed' } });
    expect(await call('listControlledDocs', { dueReviewOnly: 'true', docLevel: 'procedure' })).toMatchObject({ total: 1 });
    await publish(await createDoc({ revision: 'B' }));
    const latest = await publish(await createDoc({ revision: 'C' }));
    expect(latest.item.reviewCycleDays).toBe(365);
    expect(await call('listControlledDocs', { dueReviewOnly: true })).toMatchObject({ total: 0 });
    await pg.exec("UPDATE qms_controlled_docs SET next_review_at=NOW()-INTERVAL '1 day' WHERE revision='C'");
    expect(await call('listControlledDocs', { dueReviewOnly: true })).toMatchObject({ items: [{ revision: 'C' }] });
    const list = await call('listControlledDocs', { status: 'obsolete' }, 200, 6);
    expect(list).toMatchObject({ total: 2 });
    const retired = await call('listControlledDocs', { status: 'obsolete', includeBaseline: true }, 200, 6);
    expect(JSON.stringify(retired)).not.toMatch(/plmFileId|plmDocRev|contentSummary/);
    expect(JSON.stringify(list)).not.toContain(marker);
    for (const user of [4, 5, 6]) {
      const view = await call('getControlledDoc', { id: first.id }, 200, user);
      expect(view).toMatchObject({ obsoleteBlocked: true, replacement: { id: latest.item.id, revision: 'C' } });
      expect(JSON.stringify(view)).not.toMatch(/contentSummary|plmFileId|plmDocRev|PRIVATE-FIXTURE/);
    }
    expect(await call('getControlledDoc', { id: first.id }, 200, 3)).toMatchObject({
      item: { status: 'obsolete', contentSummary: marker, obsoletedAt: expect.any(String), supersededById: expect.any(Number) },
    });
    const logs = await pg.query("SELECT id FROM qms_audit_logs WHERE entity_type='qms_controlled_docs'");
    expect(logs.rows).toHaveLength(8);
  });

  it('rolls back retirement, publication and audit together if training cannot publish', async () => {
    const old = await createDoc();
    await publish(old);
    const next = await createDoc({ revision: 'B' });
    await call('publishTrainingDoc', { docCode: draft.docCode, docVersion: 'B', docName: draft.title }, 201, 3);
    expect(await call('publishControlledDoc', { id: next.id, rowVersion: 1, triggerTraining: true }, 409, 3))
      .toMatchObject({ error: { code: 'DUPLICATE_TRAINING_DOC' } });
    expect(await call('getControlledDoc', { id: old.id })).toMatchObject({ item: { status: 'effective', rowVersion: 2 } });
    expect(await call('getControlledDoc', { id: next.id })).toMatchObject({ item: { status: 'draft', rowVersion: 1 } });
    expect((await pg.query("SELECT id FROM qms_audit_logs WHERE entity_type='qms_controlled_docs'")).rows).toHaveLength(3);
  });

  it('seeds distinct templates and recomputes closure from live CAPA state without duplicate escalation', async () => {
    const iso = await createPlan({ standardSet: 'iso9001', auditType: 'internal' });
    const ex = await createPlan({ standardSet: 'ex_gb3836' });
    const audit = await createPlan({ leadAuditor: 'fake' });
    expect(audit.leadAuditor).toBe('操作员4');
    expect(audit.checklistJson).toEqual([...iso.checklistJson, ...ex.checklistJson]);
    expect(iso.checklistJson[0]).toMatchObject({ result: 'pending', clauseCode: '7.5' });
    expect(ex.checklistJson[0].clauseCode).toMatch(/^EX-/);
    const id = audit.id;
    const clauseCode = audit.checklistJson[0].clauseCode;
    const update = { id, rowVersion: 1, checklistJson: [{ clauseCode, result: 'major_nc', note: '待整改' }] };
    expect(await call('updateAuditChecklist', update)).toMatchObject({ item: { rowVersion: 2, status: 'in_progress' } });
    await call('updateAuditChecklist', update, 409);
    await call('updateAuditChecklist', { id, rowVersion: 2, checklistJson: [{ clauseCode: 'bad', result: 'conform' }] }, 400);
    const finding = await addFinding(audit, { createdBy: 'fake' });
    expect(finding).toMatchObject({ createdBy: '操作员4', auditCode: audit.auditCode, status: 'open' });
    const request = { findingId: finding.id, rowVersion: 1 };
    await call('escalateFindingToCapa', { ...request, rowVersion: 2 }, 409);
    const { item, capa } = await call<Item<QmsAuditFinding> & { capa: QmsCapaRecord }>('escalateFindingToCapa', request, 201);
    expect(item).toMatchObject({ linkedCapaId: capa.id, linkedCapaCode: capa.capaCode, status: 'capa_linked' });
    expect(capa.title).toContain(audit.auditCode + ' ' + clauseCode);
    expect(capa.occurrenceCause).toBe(finding.description);
    expect(await call('escalateFindingToCapa', request, 409)).toMatchObject({ error: { code: 'ALREADY_ESCALATED' } });
    expect((await pg.query('SELECT id FROM qms_capa')).rows).toHaveLength(1);
    expect(await call('getAudit', { id })).toMatchObject({ item: { closureRatePct: 0 }, findings: [item] });
    await call('updateCapa', { id: capa.id, expectedVersion: 1, permanentActions: '补充记录', effectivenessNote: '已复核' }, 200, 3);
    await call('closeCapa', { capaId: capa.id, expectedVersion: 2 }, 200, 3);
    expect(await call('getAudit', { id })).toMatchObject({ item: { closureRatePct: 100 } });
    await addFinding(audit, { severity: 'minor_nc' });
    expect(await call('listAudits', { standardSet: 'combined' })).toMatchObject({
      total: 1, items: [{ id, findingCount: 2, closedFindingCount: 1, closureRatePct: 50 }],
    });
  });

  it('limits each pack to its own findings and explicitly selected live documents and proof metadata', async () => {
    const audit = await createPlan();
    const id = audit.id;
    await call('getAuditReadOnlyPack', { id }, 403, 6);
    await publish(await createDoc({ contentSummary: marker }));
    await publish(await createDoc({ revision: 'B', contentSummary: '现行正文', plmFileId: marker, plmDocRev: '1' }));
    await publish(await createDoc({ docCode: 'DOC-AB', contentSummary: marker }));
    await createDoc({ docCode: 'DOC-DRAFT', contentSummary: marker });
    const inspection = { stage: 'iqc', partCode: marker, lotNo: 'LOT-A', sampleQty: 2 };
    const { item: allowed } = await call<Item<QmsInspectionRecord>>('createInspection', inspection, 201);
    const { item: hidden } = await call<Item<QmsInspectionRecord>>('createInspection', inspection, 201);
    const enabled = { id, rowVersion: 1, readOnlyPackEnabled: true,
      packEvidenceCodesJson: ['DOC-A', 'DOC-DRAFT', allowed.proofCode, '*'] };
    await call('updateAuditChecklist', enabled, 403, 6);
    await call('updateAuditChecklist', enabled);
    await addFinding(audit);
    await addFinding(await createPlan(), { description: marker });
    expect(await call('listAudits', { readOnlyPackEnabled: 'true' }, 200, 6))
      .toMatchObject({ total: 1, items: [{ id }] });
    expect(await call('listAuditFindings', { auditId: id }, 200, 6))
      .toMatchObject({ total: 1, items: [{ auditId: id, description: '记录缺失' }] });
    const pack = await call<QmsAuditReadOnlyPack>('getAuditReadOnlyPack', { id, packEvidenceCodesJson: [hidden.proofCode] }, 200, 6);
    expect(pack.audit.checklistJson).toEqual(audit.checklistJson);
    expect(pack.findings).toHaveLength(1);
    expect(pack.documents).toMatchObject([{ docCode: 'DOC-A', revision: 'B', contentSummary: '现行正文' }]);
    expect(pack.decisionProofs).toMatchObject([{ proofCode: allowed.proofCode, canonicalSha256: expect.any(String) }]);
    expect(JSON.stringify(pack)).not.toMatch(/PRIVATE-FIXTURE|inputSnapshotJson|packEvidenceCodesJson|createdBy|leadAuditor/);
    expect(JSON.stringify(pack)).not.toContain(hidden.proofCode!);
    await call('updateAuditChecklist', { id, rowVersion: 3, packEvidenceCodesJson: [] });
    expect(await call('getAuditReadOnlyPack', { id }, 200, 6)).toMatchObject({ documents: [], decisionProofs: [] });
    await call('updateAuditChecklist', { id, rowVersion: 4, readOnlyPackEnabled: false });
    await call('getAuditReadOnlyPack', { id }, 403, 1);
  });

  it('executes four strict read tools without raw text, identities or whitelist data', async () => {
    const doc = await createDoc({ title: marker, contentSummary: marker, reviewCycleDays: 10 });
    await publish(doc);
    await createDoc({ revision: 'B' });
    const audit = await createPlan({ title: marker, packEvidenceCodesJson: [marker] });
    const finding = await addFinding(audit, { description: marker });
    const registry = serverMcpRegistry({ resourceManager: {} });
    const unregister = registry.register(createQmsMcpProvider(db));
    const actor: McpToolActor = {
      userId: '6', numericUserId: 6, displayName: marker, roles: ['qms_auditor'], keyId: '', keyPrefix: '', keyName: '',
    };
    const tools = registry.listToolsForActor(actor);
    expect(tools).toHaveLength(17);
    const cases = [
      ['qms_list_controlled_docs', { docLevel: 'procedure' }, 2, { status: 'draft' }],
      ['qms_list_due_review_docs', {}, 1, { id: doc.id, status: 'effective' }],
      ['qms_list_audits', { auditType: 'external_surveillance' }, 1, { id: audit.id, closureRatePct: 0 }],
      ['qms_list_audit_findings', { auditId: audit.id }, 1, { id: finding.id, severity: 'major_nc' }],
    ] as const;
    for (const [name, args, total, first] of cases) {
      const tool = tools.find(t => t.name === name)!;
      expect(tool.tier).toBe('read');
      const run = (args: Values) => tool.execute(args, { actor, signal: new AbortController().signal });
      const output = await run({ ...args, pageSize: 1 });
      expect(output).toMatchObject({ total, items: [first] });
      expect(JSON.stringify(output)).not.toMatch(/PRIVATE-FIXTURE|操作员|checklistJson|packEvidenceCodesJson|plmFileId/);
      await expect(run({ readOnlyPackEnabled: true })).rejects.toThrow();
      await expect(run({ pageSize: 101 })).rejects.toThrow();
      actor.roles = ['member'];
      await expect(run({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
      actor.roles = ['qms_auditor'];
    }
    unregister();
  });
});
