import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureQmsTables } from '../src/server/access-control';
import { createQmsActions } from '../src/server/actions';
import type { QmsAudit, QmsAuditFinding, QmsCapaRecord, QmsRmaCase } from '../src/shared/types';

const pg = new PGlite();
const db = {
  getCollection: (name: string) => name === 'rolesUsers' ? {
    model: { findAll: async () => [{ roleName: 'qms_admin' }] },
  } : undefined,
  sequelize: {
    getDialect: () => 'postgres',
    query: async (sql: string, opts?: { bind?: unknown[]; transaction?: Pick<PGlite, 'query'> }) => {
      const result = await (opts?.transaction ?? pg).query(sql, opts?.bind);
      return [result.rows, result];
    },
    transaction: <T>(callback: (tx: unknown) => Promise<T>) => pg.transaction(callback),
  },
} as unknown as Database;

const actions = createQmsActions(db, ctx => ctx.action?.actionName === 'syncPlmEscalatedIssues'
  ? async () => ({
    ok: true, hasMore: false, nextSince: '2026-01-01T00:00:00.000Z',
    items: [{ issueCode: 'QI-A', reason: '测试异常', targetFlow: '8d', status: 'pending_qms_sync' }],
  }) : undefined);

async function post<T>(name: keyof typeof actions, body: Record<string, unknown>, status = 201) {
  const ctx: ActionContext = {
    state: { currentUser: { id: 3, displayName: '测试员' } },
    action: { resourceName: 'qmsWorkbench', actionName: name },
    request: { method: 'POST', body }, status: 0, body: undefined,
  };
  await actions[name](ctx, async () => {});
  expect(ctx.status, name + ' ' + JSON.stringify(ctx.body)).toBe(status);
  return ctx.body as T;
}

const defaults = () => pg.query(`SELECT column_default FROM information_schema.columns
  WHERE table_schema=current_schema() AND table_name='qms_capa'
    AND column_name IN ('created_at','updated_at','createdAt','updatedAt') AND is_nullable='NO'`);

let schema = 0;
beforeEach(async () => {
  const name = 'timestamps_' + ++schema;
  await pg.exec(`CREATE SCHEMA ${name}; SET search_path TO ${name};
    CREATE TABLE qms_capa (
      id BIGSERIAL PRIMARY KEY, capa_code VARCHAR(64) NOT NULL, title TEXT NOT NULL, mode TEXT NOT NULL,
      part_code TEXT, lot_no TEXT, occurrence_cause TEXT, owner_user_id BIGINT, owner_name TEXT,
      source_ncr_id BIGINT, status TEXT NOT NULL DEFAULT 'open', linked_ecn_code TEXT,
      requires_ecn BOOLEAN NOT NULL DEFAULT FALSE, linked_ecn_status TEXT NOT NULL DEFAULT 'none',
      created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
      "createdAt" TIMESTAMPTZ NOT NULL, "updatedAt" TIMESTAMPTZ NOT NULL
    )`);
}, 20_000);
afterAll(async () => { await pg.close(); }, 20_000);

describe('Sequelize timestamp compatibility', { timeout: 20_000 }, () => {
  it('repairs only missing defaults in the current schema and performs no repairs on restart', async () => {
    await pg.exec(`CREATE TABLE qms_extra (created_at TIMESTAMPTZ DEFAULT clock_timestamp(), "updatedAt" TIMESTAMPTZ);
      CREATE TABLE other_table (created_at TIMESTAMPTZ);
      CREATE TABLE public.qms_extra (created_at TIMESTAMPTZ)`);
    expect((await defaults()).rows).toEqual(Array(4).fill({ column_default: null }));
    await ensureQmsTables(db);
    expect((await defaults()).rows).toEqual(Array(4).fill({ column_default: 'now()' }));
    const extra = await pg.query(`SELECT table_schema, table_name, column_name, column_default
      FROM information_schema.columns WHERE table_name IN ('qms_extra','other_table')`);
    expect(extra.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ column_default: 'clock_timestamp()' }),
      expect.objectContaining({ column_name: 'updatedAt', column_default: 'now()' }),
      expect.objectContaining({ table_name: 'other_table', column_default: null }),
      expect.objectContaining({ table_schema: 'public', column_default: null }),
    ]));
    const restart = await ensureQmsTables(db);
    expect(restart.statements.filter(sql => sql.includes('SET DEFAULT NOW()'))).toEqual([]);
  });

  it('persists RMA, PLM and audit finding escalations even without any timestamp defaults', async () => {
    await ensureQmsTables(db);
    // Exercise the write layer independently of the DDL repair.
    await pg.exec(`ALTER TABLE qms_capa ALTER COLUMN created_at DROP DEFAULT, ALTER COLUMN updated_at DROP DEFAULT,
      ALTER COLUMN "createdAt" DROP DEFAULT, ALTER COLUMN "updatedAt" DROP DEFAULT`);
    const { item: rma } = await post<{ item: QmsRmaCase }>('createRmaCase', {
      title: '现场故障', sourceChannel: 'field_failure', severity: 'single_unit', partCode: 'PART-A', serialNo: 'SN-A',
    });
    const { capa: fromRma } = await post<{ capa: QmsCapaRecord }>('escalateRmaToCapa', { id: rma.id, rowVersion: 1 });
    expect(await post('syncPlmEscalatedIssues', {}, 200)).toMatchObject({ createdCount: 1, deferred: false });
    const { item: audit } = await post<{ item: QmsAudit }>('createAudit', {
      title: '体系审核', auditType: 'external_surveillance', standardSet: 'combined', plannedDate: '2026-12-01',
    });
    const { item: finding } = await post<{ item: QmsAuditFinding }>('createAuditFinding', {
      auditId: audit.id, clauseCode: audit.checklistJson[0].clauseCode, description: '记录缺失', severity: 'major_nc',
    });
    const { capa: fromFinding } = await post<{ capa: QmsCapaRecord }>('escalateFindingToCapa', {
      findingId: finding.id, rowVersion: finding.rowVersion,
    });
    const stored = await pg.query(`SELECT c.capa_code, c.linked_plm_issue_code, c.occurrence_cause, c.serial_no,
      r.rma_code, f.finding_code, c.created_at = c.updated_at AND c.created_at = c."createdAt"
        AND c.created_at = c."updatedAt" AS stamped
      FROM qms_capa c LEFT JOIN qms_rma_cases r ON r.linked_capa_id=c.id
      LEFT JOIN qms_audit_findings f ON f.linked_capa_id=c.id ORDER BY c.id`);
    expect(stored.rows).toMatchObject([
      { capa_code: fromRma.capaCode, serial_no: 'SN-A', rma_code: rma.rmaCode, stamped: true },
      { linked_plm_issue_code: 'QI-A', occurrence_cause: '测试异常', stamped: true },
      { capa_code: fromFinding.capaCode, finding_code: finding.findingCode, occurrence_cause: '记录缺失', stamped: true },
    ]);
    expect((await pg.query("SELECT id FROM qms_audit_logs WHERE entity_type='qms_capa'")).rows).toHaveLength(3);
  });

  it('refreshes the column list for snake_case-only tables', async () => {
    await pg.exec('ALTER TABLE qms_capa DROP COLUMN "createdAt", DROP COLUMN "updatedAt"');
    await ensureQmsTables(db);
    expect(await post('syncPlmEscalatedIssues', {}, 200)).toMatchObject({ createdCount: 1 });
    expect((await pg.query('SELECT linked_plm_issue_code FROM qms_capa')).rows).toEqual([{ linked_plm_issue_code: 'QI-A' }]);
  });
});
