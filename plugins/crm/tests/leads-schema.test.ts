import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import {
  ALL_LEAD_INDEX_NAMES,
  CRM_LEAD_COLLECTIONS,
  LEAD_INDEX_SPECS,
  buildLeadDdlStatements,
  verifyLeadUniqueIndexes,
  type SqlExecutor,
} from '../src/server/leads-schema';

function pgliteExecutor(db: PGlite): SqlExecutor {
  const exec: SqlExecutor = {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      const res = await db.query<T>(sql, [...params]);
      return res.rows;
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      return fn(exec);
    },
  };
  return exec;
}

it('defines exactly 2 lead tables with 9 lowercase explicit index/pk names <= 29B (<= 55B)', async () => {
  expect(CRM_LEAD_COLLECTIONS.map(c => c.name)).toEqual(['crm_leads', 'crm_lead_events']);
  expect(ALL_LEAD_INDEX_NAMES).toEqual([
    'pk_crm_leads',
    'pk_crm_lead_events',
    'uq_crm_leads_lead_code',
    'uq_crm_leads_phone_normalized',
    'idx_crm_leads_scope_status',
    'uq_crm_lead_events_event_key',
    'uq_crm_lead_events_recording',
    'uq_crm_lead_events_conversion',
    'idx_crm_lead_events_timeline',
  ]);
  expect(new Set(ALL_LEAD_INDEX_NAMES).size).toBe(9);
  for (const name of ALL_LEAD_INDEX_NAMES) {
    expect(name).toBe(name.toLowerCase());
    expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(29);
    expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(55);
  }

  const db = new PGlite();
  try {
    const sql = buildLeadDdlStatements().join(';\n');
    // Repeat upgrade must be idempotent
    await db.exec(sql);
    await db.exec(sql);

    const exec = pgliteExecutor(db);
    await expect(verifyLeadUniqueIndexes(exec)).resolves.toBeUndefined();

    const indexes = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('crm_leads', 'crm_lead_events')",
    );
    expect(indexes.rows.map(r => r.indexname).sort()).toEqual([...ALL_LEAD_INDEX_NAMES].sort());

    // Multiple NULL phones are allowed
    await db.exec(`
      INSERT INTO crm_leads (lead_code, phone_normalized, region_code, department_id, team_id, product_line, owner_id, created_by)
      VALUES ('LD-NULL-1', NULL, 'east', 'sales', 'A', 'alpha', 1, 1),
             ('LD-NULL-2', NULL, 'east', 'sales', 'A', 'alpha', 1, 1)
    `);
    const nullRows = await db.query('SELECT id FROM crm_leads');
    expect(nullRows.rows).toHaveLength(2);

    // Partial unique index uq_crm_lead_events_conversion allows multiple non-convert events but only one convert per lead
    const leadId = (nullRows.rows[0] as { id: number }).id;
    await db.query(
      "INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id) VALUES ($1, 'ev-1', 'create', 1), ($1, 'ev-2', 'stage_move', 1)",
      [leadId],
    );
    await db.query(
      "INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id) VALUES ($1, 'ev-conv-1', 'convert', 1) ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING",
      [leadId],
    );
    const secondConvert = await db.query(
      "INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id) VALUES ($1, 'ev-conv-2', 'convert', 1) ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING RETURNING id",
      [leadId],
    );
    expect(secondConvert.rows).toHaveLength(0);
    expect(LEAD_INDEX_SPECS.filter(s => s.unique)).toHaveLength(5);
  } finally {
    await db.close();
  }
}, 15000);
