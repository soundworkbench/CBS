import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { softDeleteDdl } from '../src/server/ipd-ops/soft-delete-schema';

it('protects existing ECR department notices from updates and deletes across repeated schema installation', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`CREATE TABLE rd_workbox_audit_logs (action text, detail_json jsonb);
      INSERT INTO rd_workbox_audit_logs VALUES ('ecr_department_notice', '{"departmentCount":2}'), ('other', '{}')`);
    for (const sql of [...softDeleteDdl, ...softDeleteDdl]) await pg.exec(sql);
    const target = "WHERE action = 'ecr_department_notice'";
    await expect(pg.exec(`UPDATE rd_workbox_audit_logs SET action = 'other', detail_json = '{}' ${target}`))
      .rejects.toThrow('immutable ECR department notice');
    await expect(pg.exec(`DELETE FROM rd_workbox_audit_logs ${target}`)).rejects.toThrow('immutable ECR department notice');
    await pg.exec("DELETE FROM rd_workbox_audit_logs WHERE action = 'other'");
    expect((await pg.query('SELECT * FROM rd_workbox_audit_logs')).rows).toEqual([
      { action: 'ecr_department_notice', detail_json: { departmentCount: 2 } },
    ]);
  } finally {
    await pg.close();
  }
});
