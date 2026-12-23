import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import {
  CRM_LEAD_COLLECTIONS,
  CRM_LEAD_INDEXES,
  CRM_LEAD_PRIMARY_KEYS,
  ensureLeadSchema,
  ensureLeadWriteGuard,
  type SqlExecutor,
} from '../src/server/leads-schema';

function wrapPglite(db: PGlite): SqlExecutor {
  return {
    query: (sql, params) => db.query(sql, params),
  };
}

it('creates exactly two lead tables with explicit lowercase <=55B (max 29B) indexes and passes repeat upgrade', async () => {
  expect(CRM_LEAD_COLLECTIONS.map(c => c.name)).toEqual(['crm_leads', 'crm_lead_events']);

  const allIndexNames = [...CRM_LEAD_PRIMARY_KEYS, ...CRM_LEAD_INDEXES.map(i => i.name)];
  expect(allIndexNames).toEqual([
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
  expect(new Set(allIndexNames).size).toBe(allIndexNames.length);
  expect(allIndexNames.every(name => name === name.toLowerCase())).toBe(true);
  const maxBytes = Math.max(...allIndexNames.map(name => Buffer.byteLength(name, 'utf8')));
  expect(maxBytes).toBeLessThanOrEqual(29);
  expect(maxBytes).toBeLessThanOrEqual(55);

  const db = new PGlite();
  try {
    const exec = wrapPglite(db);
    // Repeat upgrade is idempotent
    await ensureLeadSchema(exec);
    await ensureLeadSchema(exec);
    await ensureLeadWriteGuard(exec);

    const idxRes = await db.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public' AND tablename IN ('crm_leads', 'crm_lead_events')`,
    );
    expect(idxRes.rows.map(r => r.indexname).sort()).toEqual([...allIndexNames].sort());

    // NULL phone_normalized allows multiple rows without unique violation
    await db.query(
      `INSERT INTO crm_leads (lead_code, phone_normalized, company_name, product_line, region_code, department, team_id, source, created_by)
       VALUES ('LD-NULL-1', NULL, '甲公司', 'alpha', 'east', 'sales', 'A', '电话询盘', 1),
              ('LD-NULL-2', NULL, '乙公司', 'alpha', 'east', 'sales', 'A', '电话询盘', 1)`,
    );
    const leads = await db.query<{ id: number }>(`SELECT id FROM crm_leads`);
    expect(leads.rows).toHaveLength(2);

    // Partial unique index uq_crm_lead_events_conversion enforces single convert per lead
    const leadId = leads.rows[0].id;
    await db.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'ev-c-1', 'convert', 1) ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING`,
      [leadId],
    );
    await db.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'ev-c-2', 'convert', 1) ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING`,
      [leadId],
    );
    const converts = await db.query(`SELECT id FROM crm_lead_events WHERE lead_id = $1 AND kind = 'convert'`, [leadId]);
    expect(converts.rows).toHaveLength(1);
  } finally {
    await db.close();
  }
}, 20000);
