import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import { ensureComplianceSyncSchema, syncComplianceCerts } from '../src/server/plm/compliance-sync';
import { listComplianceCerts, reportExpiry } from '../src/server/plm/compliance-service';
import { uploadVaultFile } from '../src/server/plm/vault-upload-service';
import { downloadVaultFile } from '../src/server/plm/vault-version-service';

const report = { externalRecordId: 'sample', reportName: '样例声明', certType: '厂商声明', objectCategory: '物料' };

function syncFixture() {
  const files: Record<string, unknown>[] = [];
  const certs: Record<string, unknown>[] = [];
  const transaction = { LOCK: { SHARE: 'SHARE', UPDATE: 'UPDATE' } };
  const audit = vi.fn();
  const findFiles = vi.fn(async ({ where }: { where: { id: number[] } }) =>
    files.filter(row => where.id.includes(Number(row.id))));
  const collections: Record<string, unknown> = {
    rd_plm_files: {
      create: async (data: object) => {
        const file = { ...data, id: files.length + 1 };
        files.push(file);
        return file;
      },
      findAll: findFiles,
      findOne: async ({ where }: { where: { file_id: string } }) => files.find(row => row.file_id === where.file_id),
    },
    rd_plm_compliance_certs: {
      findAll: async () => certs,
      bulkCreate: async (rows: Record<string, unknown>[]) => certs.push(...rows),
      update: async (values: object) => Object.assign(certs[0], values),
    },
    rd_workbox_audit_logs: { create: audit },
  };
  const db = {
    getCollection: (name: string) => ({ model: collections[name] }),
    sequelize: { transaction: (run: Function) => run(transaction) },
  } as any;
  const sync = (...items: object[]) => syncComplianceCerts(db, { sourceSystem: 'sample', externalTableId: 'reports', items });
  return { db, sync, transaction, findFiles, audit, files, certs };
}

it('resolves uploaded numeric keys to previewable vault IDs and preserves them on metadata replay', async () => {
  const { db, sync, transaction, findFiles, files, certs, audit } = syncFixture();
  const actor = { userId: '1', name: '样例', roles: ['rd_builder'] };
  const upload = (name: string) => uploadVaultFile(db, {
    fileName: name, sapCode: 'M1', fileCategory: 'cert', contentBase64: Buffer.from('%PDF-1.4').toString('base64'),
  }, actor);
  const first = await upload('first.pdf');
  expect(first).toMatchObject({ standaloneCert: true, lifecycle: 'WIP' });
  expect(await sync({ ...report, fileId: first.id })).toMatchObject({ inserted: 1 });
  expect(findFiles).toHaveBeenCalledWith(expect.objectContaining({ transaction, lock: 'SHARE' }));
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'plmComplianceSync' }), { transaction });
  expect(certs[0].file_id).toBe(first.fileId);
  await sync(report);
  const saved = (await listComplianceCerts(db)).items[0];
  expect(saved.fileId).toBe(first.fileId);
  const preview = () => downloadVaultFile(db, saved.fileId!, true, undefined, { ...actor, roles: ['rd_member'] }, true);
  expect((await preview()).buffer.toString()).toBe('%PDF-1.4');
  files[0].signoff_locked = true;
  await expect(preview()).rejects.toMatchObject({ code: 'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD' });
  const second = await upload('replacement.pdf');
  expect(await sync({ ...report, fileId: second.id })).toMatchObject({ updated: 1 });
  expect(certs[0].file_id).toBe(second.fileId);
});

it('rejects invalid file identifiers, unsafe URLs and tokens before any writes', async () => {
  const { sync, audit, files, certs } = syncFixture();
  for (const fields of [
    ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', null].map(fileId => ({ fileId })),
    { file_token: 'invalid' }, { attachments: [{ name: 'a.pdf', file_token: 'invalid' }] },
    { externalUrl: 'https://example.org/?signature=invalid' },
    { attachments: [{ name: 'a.pdf', url: 'javascript:void(0)' }] },
  ]) {
    await expect(sync({ ...report, ...fields })).rejects.toMatchObject({ code: 'INVALID_COMPLIANCE_BATCH' });
  }
  const file = { id: 1, file_category: 'cert', lifecycle: 'WIP', file_id: 'VLT-1',
    size_bytes: 20, storage_key: 'sample.pdf', sha256: 'a'.repeat(64) };
  files.push(file);
  for (const invalid of [null, { file_category: 'pdf_2d' }, { lifecycle: '已作废' }, { storage_key: '' },
    { signoff_locked: true }, { drawing_package_id: 'PKG' }, { sha256: '' }]) {
    if (invalid) files[1] = { ...file, id: 2, ...invalid };
    await expect(sync({ ...report, fileId: 1 }, { ...report, externalRecordId: 'other', fileId: 2 }))
      .rejects.toMatchObject({ code: 'INVALID_COMPLIANCE_FILE' });
  }
  expect(certs).toHaveLength(0);
  expect(audit).not.toHaveBeenCalled();
});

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
