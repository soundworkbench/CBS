import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { ensureCrmWriteIndexes, lookupIndexes, tables, uniqueIndexes, upgradeCrm } from '../src/server/schema';
import type { CrmDatabase } from '../src/server/host';
import { authorizeCrm } from '../src/server/auth';

it('limits DDL to four private tables and seven short, lowercase index names', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(file => /\.[jt]sx?$/.test(file));
  const src = files.map(file => readFileSync(join('src', file), 'utf8')).join('\n');
  expect([...src.matchAll(/create\s+table\s+(?:if not exists\s+)?["`]?([\w.]+)/gi)].map(m => m[1]).sort())
    .toEqual(['crm_org_norm_rules', 'crm_pool_rules', 'crm_routing_rules', 'crm_user_scope_ext']);
  expect(src).not.toMatch(/\b(?:defineCollection|collection)\s*\(/);
  expect(tables).toHaveLength(4);
  const indexes = [...uniqueIndexes, ...lookupIndexes].map(sql => sql.split('IF NOT EXISTS ')[1].split(' ')[0]);
  expect(indexes).toHaveLength(7);
  expect(new Set(indexes).size).toBe(7);
  for (const name of indexes) {
    expect(name).toMatch(/^crm_[a-z_]+$/);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(55);
  }
});

it('upgrades twice, preserves host roles, restores uniqueness before writes and applies live grants', async () => {
  const pg = new PGlite();
  const roles = new Map([['crm_sales', '原有标题']]);
  const db: CrmDatabase = {
    getRepository: () => ({ find: async () => [{ roleName: 'crm_sales' }] }),
    getCollection: () => ({ model: { async findOrCreate(options) {
      const { name, title } = (options as { defaults: { name: string; title: string } }).defaults;
      if (!roles.has(name)) roles.set(name, title);
    } } }),
    sequelize: {
      transaction: fn => pg.transaction(fn),
      async query(sql, opts) {
        const engine = (opts?.transaction ?? pg) as Pick<PGlite, 'query'>;
        const result = await engine.query(sql, opts?.bind);
        return [result.rows, result];
      },
    },
  };
  try {
    await upgradeCrm(db);
    await upgradeCrm(db);
    expect(roles.size).toBe(9);
    expect(roles.get('crm_sales')).toBe('原有标题');
    await pg.exec('DROP INDEX crm_scope_grant_uq');
    await db.sequelize.transaction(tx => ensureCrmWriteIndexes(db, tx));
    const indexes = await pg.query("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname NOT LIKE '%_pkey'");
    expect(indexes.rows).toHaveLength(7);
    const insert = `INSERT INTO crm_user_scope_ext (user_id, role_name, product_line, department, team, enabled)
      VALUES (7, 'crm_sales', 'alpha', '甲', '一组', true)
      ON CONFLICT (user_id, role_name, product_line, department, team) DO NOTHING`;
    await pg.exec(insert);
    await pg.exec(insert);
    expect((await pg.query('SELECT id FROM crm_user_scope_ext')).rows).toHaveLength(1);
    const check = () => authorizeCrm(db, { currentUser: { id: 7 }, currentRole: 'crm_sales' }, {
      action: 'read', target: { productLine: 'alpha', department: '甲', team: '一组', ownerId: 7 },
    });
    await check();
    await pg.exec('UPDATE crm_user_scope_ext SET enabled = false');
    await expect(check()).rejects.toMatchObject({ status: 403 });
  } finally {
    await pg.close();
  }
}, 15000);
