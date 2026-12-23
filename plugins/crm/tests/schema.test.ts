import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { expect, it } from 'vitest';
import {
  buildCrmDdlStatements,
  CRM_BASE_COLLECTIONS,
  CRM_COLLECTIONS,
  CRM_LEAD_COLLECTIONS,
  ensureLeadUniqueIndexes,
} from '../src/server/schema';

function createPgliteDb(pg: PGlite): Database {
  return {
    sequelize: {
      transaction: async <T>(fn: (tx: object) => Promise<T>) => fn({}),
      query: async (sql: string, options?: { bind?: unknown[] }) => {
        const res = await pg.query(sql, options?.bind ?? []);
        return [res.rows, res];
      },
    },
  } as unknown as Database;
}

it('preserves Batch 1 four collections/seven indexes and bootstraps Batch 2 two lead tables idempotently', async () => {
  const baseNames = [
    'uq_crm_user_scope_ext_user_id', 'idx_crm_user_scope_ext_region', 'uq_crm_org_norm_pattern_region',
    'idx_crm_org_norm_dept_id', 'uq_crm_routing_rules_code', 'idx_crm_routing_rules_type_prio',
    'uq_crm_pool_rules_policy_code',
  ];
  const leadIndexNames = [
    'uq_crm_leads_lead_code',
    'uq_crm_leads_phone_normalized',
    'idx_crm_leads_scope_status',
    'uq_crm_lead_events_event_key',
    'uq_crm_lead_events_recording',
    'uq_crm_lead_events_conversion',
    'idx_crm_lead_events_timeline',
  ];
  const allIndexNames = [...baseNames, ...leadIndexNames];

  expect(CRM_BASE_COLLECTIONS.map(c => c.name)).toEqual([
    'crm_user_scope_ext', 'crm_org_norm_rules', 'crm_routing_rules', 'crm_pool_rules',
  ]);
  expect(CRM_BASE_COLLECTIONS.flatMap(c => c.indexes.map(i => i.name))).toEqual(baseNames);
  expect(CRM_LEAD_COLLECTIONS.map(c => c.name)).toEqual(['crm_leads', 'crm_lead_events']);
  expect(CRM_LEAD_COLLECTIONS.flatMap(c => c.indexes.map(i => i.name))).toEqual(leadIndexNames);
  expect(CRM_COLLECTIONS.map(c => c.name)).toEqual([
    'crm_user_scope_ext', 'crm_org_norm_rules', 'crm_routing_rules', 'crm_pool_rules',
    'crm_leads', 'crm_lead_events',
  ]);
  expect(allIndexNames.every(name => Buffer.byteLength(name) <= 55)).toBe(true);
  expect(leadIndexNames.every(name => name === name.toLowerCase() && Buffer.byteLength(name) <= 29)).toBe(true);

  const db = new PGlite();
  try {
    const sql = buildCrmDdlStatements().join(';');
    await db.exec(sql);
    await db.exec(sql);

    const pkResult = await db.query<{ conname: string }>(
      "SELECT conname FROM pg_constraint WHERE contype = 'p' AND conname IN ('pk_crm_leads', 'pk_crm_lead_events') ORDER BY conname",
    );
    expect(pkResult.rows.map(r => r.conname)).toEqual(['pk_crm_lead_events', 'pk_crm_leads']);

    const result = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname NOT LIKE '%_pkey' AND indexname NOT LIKE 'pk_%'",
    );
    expect(result.rows.map(r => r.indexname).sort()).toEqual([...allIndexNames].sort());

    const adapter = createPgliteDb(db);
    await expect(ensureLeadUniqueIndexes(adapter, undefined, { requireCatalogRows: true })).resolves.toBeUndefined();

    // Verify Batch 1 ON CONFLICT upsert behavior remains intact.
    for (const table of CRM_BASE_COLLECTIONS) {
      const index = table.indexes.find(i => i.unique)!;
      const values = table.fields.map(({ type }) => ({
        jsonb: "'[]'", string: "'alpha'", text: "'alpha'", bigInt: '1', integer: '1', boolean: 'TRUE', date: 'NOW()',
      })[type]);
      const insert = 'INSERT INTO ' + table.name + ' (' + table.fields.map(f => f.name).join() +
        ') VALUES (' + values.join() + ') ON CONFLICT (' + index.fields.join() + ') DO NOTHING';
      await db.exec(insert);
      await db.exec(insert);
      expect((await db.query('SELECT * FROM ' + table.name)).rows).toHaveLength(1);
    }

    // Verify write-before guard fails closed if a unique index is replaced by a non-unique index.
    await db.exec('DROP INDEX uq_crm_lead_events_conversion');
    await db.exec("CREATE INDEX uq_crm_lead_events_conversion ON crm_lead_events (lead_id) WHERE kind = 'convert'");
    await expect(ensureLeadUniqueIndexes(adapter, undefined, { requireCatalogRows: true }))
      .rejects.toThrow('CRM_SCHEMA_GUARD_FAILED');
  } finally {
    await db.close();
  }
}, 20000);
