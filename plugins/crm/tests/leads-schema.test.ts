import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import {
  buildLeadDdlStatements,
  CRM_LEAD_ALL_INDEX_NAMES,
  CRM_LEAD_COLLECTIONS,
} from '../src/server/lead-schema';

const synthPhone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

it('creates crm_leads and crm_lead_events with all-lowercase <=29B explicit indexes and partial unique guards', async () => {
  const expectedNames = [
    'pk_crm_leads',
    'uq_crm_leads_lead_code',
    'uq_crm_leads_phone_normalized',
    'idx_crm_leads_scope_status',
    'pk_crm_lead_events',
    'uq_crm_lead_events_event_key',
    'uq_crm_lead_events_recording',
    'uq_crm_lead_events_conversion',
    'idx_crm_lead_events_timeline',
  ];

  expect(CRM_LEAD_COLLECTIONS.map(c => c.name)).toEqual(['crm_leads', 'crm_lead_events']);
  expect(CRM_LEAD_ALL_INDEX_NAMES).toEqual(expectedNames);
  for (const name of CRM_LEAD_ALL_INDEX_NAMES) {
    expect(name).toBe(name.toLowerCase());
    expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(29);
  }

  const db = new PGlite();
  try {
    const ddl = buildLeadDdlStatements().join(';');
    await db.exec(ddl);
    await db.exec(ddl);

    const indexes = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('crm_leads', 'crm_lead_events')",
    );
    expect(indexes.rows.map(r => r.indexname).sort()).toEqual([...expectedNames].sort());

    // Multiple NULL phones are allowed
    await db.query(
      `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, source_channel, region_code, product_line, department, team, created_by, updated_by)
       VALUES ('LD-NULL-1', 'Alpha Co', NULL, 'voice', 'east', 'alpha', 'sales', 't1', 1, 1),
              ('LD-NULL-2', 'Beta Co', NULL, 'voice', 'east', 'alpha', 'sales', 't1', 1, 1)`,
    );
    expect((await db.query('SELECT id FROM crm_leads')).rows).toHaveLength(2);

    // Non-null phone uniqueness with ON CONFLICT DO NOTHING
    const phone = synthPhone(101);
    await db.query(
      `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, source_channel, region_code, product_line, department, team, created_by, updated_by)
       VALUES ('LD-P-1', 'Gamma Co', $1, 'voice', 'east', 'alpha', 'sales', 't1', 1, 1)
       ON CONFLICT (phone_normalized) WHERE phone_normalized IS NOT NULL DO NOTHING`,
      [phone],
    );
    await db.query(
      `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, source_channel, region_code, product_line, department, team, created_by, updated_by)
       VALUES ('LD-P-2', 'Gamma Co Dup', $1, 'voice', 'east', 'alpha', 'sales', 't1', 1, 1)
       ON CONFLICT (phone_normalized) WHERE phone_normalized IS NOT NULL DO NOTHING`,
      [phone],
    );
    expect((await db.query('SELECT id FROM crm_leads WHERE phone_normalized = $1', [phone])).rows).toHaveLength(1);

    // Partial unique conversion index allows only 1 convert event per lead_id
    const leadId = (await db.query<{ id: string }>('SELECT id FROM crm_leads WHERE phone_normalized = $1', [phone])).rows[0].id;
    await db.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'conv-1', 'convert', 1)
       ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING`,
      [leadId],
    );
    await db.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'conv-2', 'convert', 1)
       ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING`,
      [leadId],
    );
    expect((await db.query("SELECT id FROM crm_lead_events WHERE lead_id = $1 AND kind = 'convert'", [leadId])).rows).toHaveLength(1);
  } finally {
    await db.close();
  }
}, 15000);
