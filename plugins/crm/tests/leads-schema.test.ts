import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import {
  buildLeadDdlStatements,
  CRM_LEAD_COLLECTIONS,
  CRM_LEAD_INDEX_NAMES,
} from '../src/server/leads-schema';
import { CRM_COLLECTIONS } from '../src/server/schema';

const synthPhone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

it('keeps Batch 1 collections intact and enforces <=29B lowercase PG16 indexes for lead tables', async () => {
  expect(CRM_COLLECTIONS.map(c => c.name)).toEqual([
    'crm_user_scope_ext',
    'crm_org_norm_rules',
    'crm_routing_rules',
    'crm_pool_rules',
  ]);
  expect(CRM_LEAD_COLLECTIONS.map(c => c.name)).toEqual(['crm_leads', 'crm_lead_events']);

  for (const idx of CRM_LEAD_INDEX_NAMES) {
    expect(idx).toBe(idx.toLowerCase());
    expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(29);
  }

  const db = new PGlite();
  try {
    const sql = buildLeadDdlStatements().join(';');
    await db.exec(sql);
    await db.exec(sql);

    const indexes = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'",
    );
    expect(indexes.rows.map(r => r.indexname).sort()).toEqual([...CRM_LEAD_INDEX_NAMES].sort());

    // Multiple NULL phones are allowed without conflict.
    await db.query(
      `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, region_code, product_line, department, team, owner_id, created_by)
       VALUES ('LD-NULL-1', 'Alpha Co', NULL, 'east', 'alpha', 'sales', 'A', 11, 11),
              ('LD-NULL-2', 'Beta Co', NULL, 'east', 'alpha', 'sales', 'A', 11, 11)`,
    );
    const nullRows = await db.query('SELECT id FROM crm_leads WHERE phone_normalized IS NULL');
    expect(nullRows.rows).toHaveLength(2);

    // Non-null phone enforces uq_crm_leads_phone_normalized via ON CONFLICT DO NOTHING.
    const phone = synthPhone(101);
    const insertPhone = `INSERT INTO crm_leads (lead_code, company_name, phone_normalized, region_code, product_line, department, team, owner_id, created_by)
      VALUES ($1, 'Gamma Co', $2, 'east', 'alpha', 'sales', 'A', 11, 11)
      ON CONFLICT (phone_normalized) WHERE phone_normalized IS NOT NULL DO NOTHING`;
    await db.query(insertPhone, ['LD-P1', phone]);
    await db.query(insertPhone, ['LD-P2', phone]);
    const phoneRows = await db.query<{ id: string }>('SELECT id FROM crm_leads WHERE phone_normalized = $1', [phone]);
    expect(phoneRows.rows).toHaveLength(1);
    const leadId = phoneRows.rows[0].id;

    // uq_crm_lead_events_conversion allows multiple non-convert events, but at most one convert event per lead.
    await db.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
       VALUES ($1, 'ev-1', 'create', 11), ($1, 'ev-2', 'score', 11)`,
      [leadId],
    );
    const convSql = `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id)
      VALUES ($1, $2, 'convert', 11)
      ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING`;
    await db.query(convSql, [leadId, 'conv-1']);
    await db.query(convSql, [leadId, 'conv-2']);
    const convRows = await db.query<{ event_key: string }>(
      "SELECT event_key FROM crm_lead_events WHERE lead_id = $1 AND kind = 'convert'",
      [leadId],
    );
    expect(convRows.rows).toHaveLength(1);
    expect(convRows.rows[0].event_key).toBe('conv-1');
  } finally {
    await db.close();
  }
}, 15000);
