import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { buildAllQmsDdlStatements } from '../src/server/access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from '../src/server/actions';
import { createQmsMcpProvider } from '../src/server/mcp/qmsMcpProvider';
import type { PlmBridge } from '../src/server/plm-bridge';
import { verifyProofRecord } from '../src/server/services/decisionProof';
import type { QmsCapaRecord, QmsDecisionProof, QmsRmaCase, QmsRmaExternalReport } from '../src/shared/types';

const pg = new PGlite();
const grants = ['root', 'admin', 'qms_admin', 'qms_engineer', 'qms_viewer', 'qms_auditor', 'member'];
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

const time = '2026-01-01T00:00:00.000Z';
const bridge = vi.fn<PlmBridge>(async (name, params) => {
  if (name === 'qmsPartSafetyProfile') return { isExProof: params.sapCode === 'EX' };
  if (name === 'plmWhereUsed') return { usedInProducts: ['TOP-A'] };
  if (name === 'qmsEscalatedIssuesSince') {
    const event = { issueCode: 'QI-A', status: 'pending_qms_sync', reason: '测试异常', targetFlow: '8d' };
    return { ok: true, items: params.since ? [] : [event, event], nextSince: time, hasMore: false };
  }
  if (name === 'qmsCapaBackfillIssue') return { ok: true, idempotent: false };
  throw new Error('unavailable');
});
const actions = createQmsActions(db, () => bridge);
const offline = createQmsActions(db);
const sample = {
  title: '现场故障', sourceChannel: 'field_failure', severity: 'single_unit', partCode: 'EX',
  partName: '组件', lotNo: 'LOT-A', serialNo: 'SN-A', customerRef: 'C-A', internalMemo: 'PRIVATE-MARKER',
};
const image = {
  id: 'img', kind: 'image', title: '外观', caption: 'PRIVATE-MARKER', locked: true,
  capturedAt: time, previewDataUrl: 'data:image/png;base64,AAAA',
};
const statements = { rootCauseSummary: '装配偏差', preventiveAction: '更新规范' };
type Params = Record<string, unknown>;
type Item = { item: QmsRmaCase };

async function call<T = unknown>(name: keyof typeof actions, params: Params = {}, expected = 200, user = 3, api = actions) {
  const ctx: ActionContext = {
    state: user ? { currentUser: { id: user, roles: ['root'], displayName: '操作员' + user } } : {},
    action: { resourceName: 'qmsWorkbench', actionName: name },
    request: /^(list|get|verify)/.test(name) ? { method: 'GET', query: params } : { method: 'POST', body: params },
    status: 0, body: undefined,
  };
  await api[name](ctx, async () => {});
  expect(ctx.status, name + ' ' + JSON.stringify(ctx.body)).toBe(expected);
  expect(ctx.withoutDataWrapping).toBe(true);
  return ctx.body as T;
}

async function create(extra: Params = {}) {
  return (await call<Item>('createRmaCase', { ...sample, ...extra }, 201)).item;
}

const ddl = buildAllQmsDdlStatements().join(';\n');
let schema = 0;
beforeEach(async () => {
  bridge.mockClear();
  const name = 'rma_' + ++schema;
  await pg.exec('CREATE SCHEMA ' + name + '; SET search_path TO ' + name + ';' + ddl);
}, 20_000);
afterAll(async () => { await pg.close(); }, 20_000);

describe('RMA', { timeout: 20_000 }, () => {
  it('checks live grants for six roles, blocks native REST and registers short indexes idempotently', async () => {
    await pg.exec(ddl);
    const guard = createQmsRestGuardMiddleware(db);
    const next = vi.fn(async () => {});
    for (const resourceName of ['qms_rma_cases', 'qms_rma_sync_events']) {
      const indexes = await pg.query<{ indexname: string }>(
        'SELECT indexname FROM pg_indexes WHERE schemaname=current_schema() AND tablename=$1', [resourceName]);
      expect(indexes.rows.length).toBeGreaterThan(1);
      for (const index of indexes.rows) expect(Buffer.byteLength(index.indexname)).toBeLessThanOrEqual(55);
      for (const actionName of ['list', 'get', 'create', 'update', 'destroy']) {
        const ctx: ActionContext = {
          action: { resourceName, actionName }, state: { currentUser: { id: 1 } }, status: 0, body: undefined,
        };
        await guard(ctx, next);
        expect(ctx.status).toBe(403);
      }
    }
    expect(next).not.toHaveBeenCalled();
    for (let id = 0; id <= grants.length; id++) {
      const read = !id ? 401 : id > 6 ? 403 : 200;
      const write = !id ? 401 : id > 4 ? 403 : 201;
      await call('listRmaCases', {}, read, id);
      await call('createRmaCase', sample, write, id);
      if (write !== 201) {
        for (const action of ['escalateRmaToCapa', 'recordRmaStatusSync', 'generateRmaExternalReport',
          'updateRmaTeardown', 'syncPlmEscalatedIssues', 'backfillPlmQualityIssue'] as const) {
          await call(action, {}, write, id);
        }
      }
    }
    grants[3] = 'member';
    try { await call('getRmaCase', { id: 1 }, 403, 4); } finally { grants[3] = 'qms_engineer'; }
  });

  it('derives SLA, identity, safety and affected products on the server and filters the list', async () => {
    for (const [severity, slaHours] of Object.entries({ ex_safety: 4, batch_failure: 24, single_unit: 72, general: 168 })) {
      const item = await create({ severity, slaHours: 99, exProof: false, ownerName: 'fake', createdBy: 'fake' });
      expect(item).toMatchObject({ slaHours, exProof: true, affectedProductsJson: ['TOP-A'], rowVersion: 1,
        ownerName: '操作员3', createdBy: '操作员3', status: 'open' });
      expect(Date.parse(item.slaDueAt) - Date.parse(item.createdAt)).toBe(slaHours * 3600_000);
    }
    expect(bridge).toHaveBeenCalledWith('plmWhereUsed', { sap: 'EX', refresh: 'true' });
    expect(await call('listRmaCases', {
      keyword: 'sn-a', severity: 'general', status: 'open', blameCategory: 'pending', pageSize: '1',
    })).toMatchObject({ total: 1, items: [{ severity: 'general' }] });
    for (const customerRef of ['fixture@example.com', '13' + '8'.repeat(9), '1-234-567-8901']) {
      await call('createRmaCase', { ...sample, customerRef }, 400);
    }
    for (const media of [[{ ...image, id: '../a' }], [{ ...image, title: '%2e%2e%2f' }],
      [{ ...image, previewDataUrl: 'data:image/png;base64,' + 'A'.repeat(204800) }],
      [{ ...image, previewDataUrl: 'file:../a' }], Array.from({ length: 11 }, (_, n) => ({ ...image, id: 'i' + n }))]) {
      await call('createRmaCase', { ...sample, evidenceMediaJson: media }, 400);
    }
  });

  it('prevents concurrent overwrites, evidence changes and duplicate CAPA escalation', async () => {
    const { id } = await create();
    await call('updateRmaTeardown', { id, teardownNotes: 'x' }, 400);
    await call('updateRmaTeardown', { id, rowVersion: 1, exProof: false }, 400);
    const media = [image, { id: 'wave', title: '波形', kind: 'waveform', capturedAt: time },
      { id: 'doc', title: '报告', kind: 'pdf', capturedAt: time, previewDataUrl: 'data:application/pdf;base64,AAAA' }];
    expect(await call('updateRmaTeardown', { id, rowVersion: 1, status: 'teardown', blameCategory: 'design_defect',
      teardownNotes: '装配偏差', evidenceMediaJson: media })).toMatchObject({ item: { rowVersion: 2, evidenceMediaJson: media } });
    await call('updateRmaTeardown', { id, rowVersion: 1, teardownNotes: 'old' }, 409);
    await call('updateRmaTeardown', { id, rowVersion: 2, evidenceMediaJson: [] }, 400);
    const { item, capa } = await call<Item & { capa: QmsCapaRecord }>('escalateRmaToCapa', { id, rowVersion: 2 }, 201);
    expect(capa).toMatchObject({ partCode: 'EX', serialNo: 'SN-A', lotNo: 'LOT-A', exProof: true, occurrenceCause: '装配偏差' });
    expect(item).toMatchObject({ linkedCapaCode: capa.capaCode, linkedCapaId: capa.id, status: 'capa_linked' });
    expect(await call('escalateRmaToCapa', { id, rowVersion: 2 }, 409)).toMatchObject({ error: { code: 'ALREADY_ESCALATED' } });
    expect((await pg.query('SELECT id FROM qms_capa')).rows).toHaveLength(1);
    await call('recordRmaStatusSync', { id, summary: '处理中', replacementProgress: '已换机', actorName: 'fake' });
    expect(await call('getRmaCase', { rmaCode: item.rmaCode })).toMatchObject({ syncEvents: [
      { eventType: 'escalate_capa' }, { actorName: '操作员3', eventType: 'status_sync', payloadJson: { replacementProgress: '已换机' } },
    ] });
    await expect(pg.exec('DELETE FROM qms_rma_sync_events')).rejects.toMatchObject({ code: '42501' });
    await expect(pg.exec("UPDATE qms_rma_sync_events SET summary='x'")).rejects.toMatchObject({ code: '42501' });
  });

  it('issues only the external fields, verifies offline, and distinguishes manual flags from PLM verification', async () => {
    for (const partCode of ['EX', 'REG']) {
      const item = await create({ partCode, exProof: true });
      const result = await call<{ report: QmsRmaExternalReport; proofId: number }>('generateRmaExternalReport', {
        id: item.id, ...statements, internalMemo: sample.internalMemo, supplierPrice: 5, employeeContact: sample.internalMemo,
      });
      expect(result.report).toEqual({ ...statements, issuedAt: expect.any(String), partName: sample.partName,
        serialNo: sample.serialNo, blameCategory: 'pending', rmaCode: item.rmaCode });
      expect(JSON.stringify(result)).not.toContain(sample.internalMemo);
      const { item: proof } = await call<{ item: QmsDecisionProof }>('getDecisionProof', { id: result.proofId });
      expect(proof).toMatchObject({ decisionType: 'rma_external_report', inputSnapshotJson: result.report,
        trustLevel: partCode === 'EX' ? 'constitutional_proven' : 'certified_rule' });
      expect(verifyProofRecord(proof).valid).toBe(true);
      expect(verifyProofRecord({ ...proof, inputSnapshotJson: { ...result.report, serialNo: 'changed' } }).valid).toBe(false);
      expect(await call('getRmaCase', { id: item.id })).toMatchObject({
        item: { status: 'report_ready', externalReportJson: result.report, proofCode: proof.proofCode },
        syncEvents: [{ eventType: 'external_report_issued' }],
      });
      await call('updateRmaTeardown', { id: item.id, rowVersion: 2, status: 'closed' });
    }
  });

  it('rolls back CAPA, proof and event writes on audit failure', async () => {
    const { id } = await create();
    await pg.exec("ALTER TABLE qms_audit_logs ADD CONSTRAINT fail_audit CHECK (reason='登记客退')");
    await call('escalateRmaToCapa', { id }, 500);
    await call('generateRmaExternalReport', { id, ...statements }, 500);
    await call('recordRmaStatusSync', { id, summary: '换机' }, 500);
    for (const table of ['qms_capa', 'qms_decision_proofs', 'qms_rma_sync_events']) {
      expect((await pg.query('SELECT id FROM ' + table)).rows).toEqual([]);
    }
    expect(await call('getRmaCase', { id })).toMatchObject({ item: { rowVersion: 1, status: 'open' } });
  });

  it('consumes the RD cursor once, uses persisted closure data and defers when RD is unavailable', async () => {
    expect(await call('syncPlmEscalatedIssues', {}, 200, 3, offline)).toMatchObject({ deferred: true });
    expect(await call('syncPlmEscalatedIssues')).toMatchObject({ createdCount: 1 });
    expect(await call('syncPlmEscalatedIssues')).toMatchObject({ createdCount: 0 });
    expect(bridge).toHaveBeenCalledWith('qmsEscalatedIssuesSince', { since: time });
    expect((await pg.query("SELECT row_version FROM qms_plm_sync_cursors WHERE cursor_key='rd_escalated_issues'")).rows)
      .toEqual([{ row_version: 1 }]);
    const { items: [capa], total } = await call<{ items: QmsCapaRecord[]; total: number }>('listCapa');
    expect(total).toBe(1);
    expect(capa.linkedPlmIssueCode).toBe('QI-A');
    const capaId = capa.id;
    await call('backfillPlmQualityIssue', { capaId }, 409);
    await call('updateCapa', { id: capaId, permanentActions: '修订', effectivenessNote: '已核验' });
    expect(await call('closeCapa', { capaId, backfillPlm: true })).toMatchObject({ backfill: { deferred: false } });
    expect(await call('backfillPlmQualityIssue', { capaId, issueCode: 'fake' })).toMatchObject({ deferred: false });
    const writes = bridge.mock.calls.filter(([name]) => name === 'qmsCapaBackfillIssue');
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual(writes[1]);
    expect(writes[0][1]).toMatchObject({ capaNo: capa.capaCode, issueCode: 'QI-A', source: 'customer_rma',
      idempotencyKey: expect.any(String), closureStatus: 'closed', closureSummary: '已核验' });
    bridge.mockRejectedValueOnce(new Error('unavailable'));
    expect(await call('backfillPlmQualityIssue', { capaId })).toMatchObject({ deferred: true });
  });

  it('projects both MCP tools onto read-only metadata and excludes private text and previews', async () => {
    const { id } = await create({ evidenceMediaJson: [image] });
    await call('recordRmaStatusSync', { id, summary: sample.internalMemo });
    const registry = serverMcpRegistry({ resourceManager: {} });
    const unregister = registry.register(createQmsMcpProvider(db));
    const actor: McpToolActor = {
      userId: '5', numericUserId: 5, displayName: '测试', roles: ['qms_viewer'], keyId: '', keyPrefix: '', keyName: '',
    };
    for (const name of ['qms_list_rma', 'qms_get_rma']) {
      const resolved = registry.resolveTool(name, actor);
      if (resolved.status !== 'ok') throw new Error(resolved.status);
      expect(resolved.tool.tier).toBe('read');
      const ctx = { actor, signal: new AbortController().signal };
      const args = name === 'qms_list_rma' ? { severity: 'single_unit' } : { id };
      const result = await resolved.tool.execute(args, ctx);
      const item = { id, evidenceMediaJson: [{ title: '外观', kind: 'image' }] };
      expect(result).toMatchObject(name === 'qms_list_rma' ? { items: [item] } : { item });
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE-MARKER|internalMemo|previewDataUrl|base64|caption|操作员/);
      await expect(resolved.tool.execute({ ...args, internalMemo: true }, ctx)).rejects.toThrow();
      expect(registry.resolveTool(name, { ...actor, roles: ['member'] }).status).toBe('denied');
    }
    unregister();
  });
});
