import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { ensureComplianceSyncSchema } from '../src/server/plm/compliance-sync';
import { reportExpiry } from '../src/server/plm/compliance-service';

it('changes the expiry warning at business midnight', () => {
  const midnight = Date.parse('2030-01-01T16:00:00Z');
  expect(reportExpiry('2030-01-01', midnight - 1).daysRemaining).toBe(0);
  expect(reportExpiry('2030-01-01', midnight).status).toBe('expired');
  expect(reportExpiry('2030-04-02', midnight).status).toBe('expiring_soon');
  expect(reportExpiry('2030-04-03', midnight).status).toBe('valid');
});

it('upgrades the old table twice and enforces external identity and manual uniqueness', async () => {
  const pg = new PGlite();
  const db = { getCollection: () => undefined, sequelize: {
    transaction: (run: () => Promise<void>) => pg.transaction(run),
    query: (sql: string, options: { transaction: PGlite }) => options.transaction.query(sql),
  } };
  try {
    await pg.exec(`CREATE TABLE rd_plm_compliance_certs (cert_no TEXT NOT NULL UNIQUE, material TEXT NOT NULL);
      INSERT INTO rd_plm_compliance_certs VALUES ('manual','item')`);
    await ensureComplianceSyncSchema(db as any);
    await ensureComplianceSyncSchema(db as any);
    const insert = `INSERT INTO rd_plm_compliance_certs (source_system,external_table_id,external_record_id)
      VALUES ('sample','reports','one')`;
    await pg.exec(insert);
    await expect(pg.exec(insert)).rejects.toThrow(/unique/i);
    await expect(pg.exec("INSERT INTO rd_plm_compliance_certs (cert_no) VALUES ('manual')")).rejects.toThrow(/unique/i);
    expect((await pg.query('SELECT material FROM rd_plm_compliance_certs WHERE cert_no IS NOT NULL')).rows)
      .toEqual([{ material: 'item' }]);
  } finally {
    await pg.close();
  }
});
