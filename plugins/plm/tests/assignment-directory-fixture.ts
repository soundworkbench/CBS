import { PGlite } from '@electric-sql/pglite';
import { ensureOrgDirectory } from '../src/server/plm/org-directory';

// Exercise the real directory SQL and transaction rollback alongside the in-memory work item models.
export async function withAssignmentDirectory(db: any, names: string[], run: (pg: PGlite) => Promise<void>) {
  const pg = new PGlite();
  try {
    db.sequelize = {
      getDialect: () => 'postgres',
      transaction: pg.transaction.bind(pg),
      query: async (sql: string, { bind, transaction = pg, replacements }: any = {}) => {
        if (replacements?.lockKey) return [(await transaction.query(sql.replace(':lockKey', '$1'), [replacements.lockKey])).rows];
        return [(await transaction.query(sql, bind)).rows];
      },
    };
    await ensureOrgDirectory(db);
    await pg.exec('CREATE TABLE users (id int, nickname text)');
    for (const { id, nickname } of await db.getCollection('users').model.findAll()) {
      await pg.query('INSERT INTO users VALUES ($1,$2)', [id, nickname]);
    }
    for (const [i, name] of names.entries()) {
      await pg.query("INSERT INTO rd_org_directory_members VALUES ($1,$2,'测试组',true,NULL)",
        [String.fromCharCode(97 + i).repeat(64), name]);
    }
    await run(pg);
  } finally {
    await pg.close();
  }
}
