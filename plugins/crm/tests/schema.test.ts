import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { buildCrmDdlStatements, CRM_COLLECTIONS } from '../src/server/schema';

it('maintains exactly four collections and seven matching indexes on repeat bootstrap', async () => {
  const names = [
    'uq_crm_user_scope_ext_user_id', 'idx_crm_user_scope_ext_region', 'uq_crm_org_norm_pattern_region',
    'idx_crm_org_norm_dept_id', 'uq_crm_routing_rules_code', 'idx_crm_routing_rules_type_prio',
    'uq_crm_pool_rules_policy_code',
  ];
  expect(CRM_COLLECTIONS.map(c => c.name)).toEqual([
    'crm_user_scope_ext', 'crm_org_norm_rules', 'crm_routing_rules', 'crm_pool_rules',
  ]);
  expect(CRM_COLLECTIONS.flatMap(c => c.indexes.map(i => i.name))).toEqual(names);
  expect(names.every(name => Buffer.byteLength(name) <= 55)).toBe(true);
  const db = new PGlite();
  try {
    const sql = buildCrmDdlStatements().join(';');
    await db.exec(sql);
    await db.exec(sql);
    const result = await db.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname NOT LIKE '%_pkey'");
    expect(result.rows.map(r => r.indexname).sort()).toEqual(names.sort());
    for (const table of CRM_COLLECTIONS) {
      const index = table.indexes.find(i => i.unique)!;
      const values = table.fields.map(({ type }) => ({
        jsonb: "'[]'", string: "'alpha'", bigInt: '1', integer: '1', boolean: 'TRUE',
      })[type]);
      const insert = 'INSERT INTO ' + table.name + ' (' + table.fields.map(f => f.name).join() +
        ') VALUES (' + values.join() + ') ON CONFLICT (' + index.fields.join() + ') DO NOTHING';
      await db.exec(insert);
      await db.exec(insert);
      expect((await db.query('SELECT * FROM ' + table.name)).rows).toHaveLength(1);
    }
  } finally {
    await db.close();
  }
}, 15000);
