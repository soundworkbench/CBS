import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { buildLeadDdlStatements, CRM_LEAD_INDEX_NAMES } from '../src/server/leads-schema';

const phone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

it('creates crm_leads and crm_lead_events with all-lowercase <=29B indexes and idempotent bootstrap', async () => {
  for (const name of CRM_LEAD_INDEX_NAMES) {
    expect(name).toBe(name.toLowerCase());
    expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(29);
  }

  const pg = new PGlite();
  try {
    const ddl = buildLeadDdlStatements().join(';\n');
    await pg.exec(ddl);
    await pg.exec(ddl);

    const idxRes = await pg.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('crm_leads', 'crm_lead_events')",
    );
    expect(idxRes.rows.map(r => r.indexname).sort()).toEqual([...CRM_LEAD_INDEX_NAMES].sort());

    // Multiple NULL phones are allowed; duplicate valid phone is ignored via ON CONFLICT.
    await pg.query(
      `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, source_channel, region_code, product_line, department, team, created_by)
       VALUES ('LD-NULL-1', 'Alpha Co', NULL, 'manual', 'east', 'alpha', 'sales', 'A', '1'),
              ('LD-NULL-2', 'Beta Co', NULL, 'manual', 'east', 'alpha', 'sales', 'A', '1')`,
    );
    const p1 = phone(1);
    await pg.query(
      `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, source_channel, region_code, product_line, department, team, created_by)
       VALUES ('LD-P-1', 'Gamma Co', $1, 'manual', 'east', 'alpha', 'sales', 'A', '1')
       ON CONFLICT (phone_normalized) DO NOTHING`,
      [p1],
    );
    await pg.query(
      `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, source_channel, region_code, product_line, department, team, created_by)
       VALUES ('LD-P-2', 'Gamma Dup', $1, 'manual', 'east', 'alpha', 'sales', 'A', '1')
       ON CONFLICT (phone_normalized) DO NOTHING`,
      [p1],
    );
    const leads = await pg.query('SELECT id, phone_normalized FROM crm_leads ORDER BY id');
    expect(leads.rows).toHaveLength(3);

    // Partial unique index uq_crm_lead_events_conversion allows multiple non-convert events but only one convert event per lead.
    const leadId = (leads.rows[0] as { id: number }).id;
    await pg.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'ev-1', 'create', '1'), ($1, 'ev-2', 'score', '1')`,
      [leadId],
    );
    const conv1 = await pg.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'ev-conv-1', 'convert', '1')
       ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
       RETURNING id`,
      [leadId],
    );
    const conv2 = await pg.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'ev-conv-2', 'convert', '1')
       ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
       RETURNING id`,
      [leadId],
    );
    expect(conv1.rows).toHaveLength(1);
    expect(conv2.rows).toHaveLength(0);
  } finally {
    await pg.close();
  }
}, 15000);
