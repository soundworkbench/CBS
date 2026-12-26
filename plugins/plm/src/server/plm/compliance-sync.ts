import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { PLM_CERT_TYPES, safeReportLink } from '../../shared/plm/certReports';
import { scanZeroPiiStrict } from '../pii-guard';
import { isPostgresDb } from '../sap-plm-service';
import { PlmServiceError, toPlain } from './common';
import { reportExpiry } from './compliance-service';

export async function ensureComplianceSyncSchema(db: Database) {
  // Existing installations have NOT NULL columns and a unique manual certificate number.
  await db.sequelize.transaction(async transaction => {
    await db.sequelize.query(`ALTER TABLE rd_plm_compliance_certs
      ALTER COLUMN cert_no DROP NOT NULL, ALTER COLUMN material DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS source_system VARCHAR(255),
      ADD COLUMN IF NOT EXISTS external_table_id VARCHAR(255),
      ADD COLUMN IF NOT EXISTS external_record_id VARCHAR(255),
      ADD COLUMN IF NOT EXISTS external_cert_no VARCHAR(255),
      ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS report_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS report_subtype VARCHAR(255),
      ADD COLUMN IF NOT EXISTS object_category VARCHAR(255),
      ADD COLUMN IF NOT EXISTS supplier_or_client VARCHAR(255),
      ADD COLUMN IF NOT EXISTS source_channel VARCHAR(255),
      ADD COLUMN IF NOT EXISTS external_url TEXT,
      ADD COLUMN IF NOT EXISTS attachments_json JSONB`, { transaction });
    await db.sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_certs_source_record
      ON rd_plm_compliance_certs (source_system, external_table_id, external_record_id)`, { transaction });
    // NocoBase can reload the old field options even after the columns become nullable.
    await db.sequelize.query(`DO $$
      BEGIN
        IF to_regclass('fields') IS NOT NULL THEN
          UPDATE "fields"
          SET "options" = jsonb_set(COALESCE("options"::jsonb, '{}'), '{allowNull}', 'true')
          WHERE "collectionName" = 'rd_plm_compliance_certs'
            AND "name" IN ('cert_no', 'material')
            AND "options"::jsonb -> 'allowNull' IS DISTINCT FROM 'true'::jsonb;
        END IF;
      END $$`, { transaction });
  });
  // Refresh the already loaded model only after the schema transaction commits.
  const attributes = db.getCollection('rd_plm_compliance_certs')?.model.rawAttributes;
  for (const field of ['cert_no', 'material']) {
    if (attributes?.[field]) attributes[field].allowNull = true;
  }
}

const text = z.string().trim().max(255).regex(/^[^\u0000-\u001f]*$/);
const identifier = text.min(1).max(128);
const link = z.string().trim().max(2048).refine(safeReportLink);
const attachment = z.object({
  name: text.min(1),
  size: z.number().int().nonnegative().safe().optional(),
  mimeType: text.min(1).optional(),
  url: link.optional(),
}).strict();

const report = z.object({
  externalRecordId: identifier,
  reportName: text.min(1),
  certType: z.enum(PLM_CERT_TYPES),
  reportSubtype: text.nullish(),
  objectCategory: z.enum(['成品', '物料', '线材']),
  supplierOrClient: text.nullish(),
  sourceChannel: text.nullish(),
  externalUrl: link.nullish(),
  fileId: z.number().int().positive().safe().optional(),
  attachments: z.array(attachment).max(30).default([]),
  material: text.max(80).nullish(),
  certNo: text.nullish(),
  productName: text.nullish(),
  authority: text.nullish(),
  issuedAt: z.string().date().nullish(),
  expiresAt: z.string().date().nullish(),
  longTerm: z.boolean().optional(),
}).strict().refine(r => r.expiresAt ? !r.longTerm :
  r.longTerm ?? r.certType === '厂商声明'
).refine(r => !r.issuedAt || !r.expiresAt || r.issuedAt <= r.expiresAt);

const batch = z.object({
  sourceSystem: identifier,
  externalTableId: identifier,
  items: z.array(report).max(500),
}).strict().refine(b => new Set(b.items.map(r => r.externalRecordId)).size === b.items.length);

export async function syncComplianceCerts(db: Database, input: unknown, actorId: string | number = 0) {
  const parsed = batch.safeParse(input);
  if (!parsed.success || scanZeroPiiStrict(parsed.data).length) {
    throw new PlmServiceError('INVALID_COMPLIANCE_BATCH', 400, '报告字段、有效期或来源标识无效');
  }
  const { sourceSystem, externalTableId, items } = parsed.data;
  const scope = { source_system: sourceSystem, external_table_id: externalTableId };
  const certs = db.getCollection('rd_plm_compliance_certs')!.model;
  const audit = db.getCollection('rd_workbox_audit_logs')!.model;
  return db.sequelize.transaction(async transaction => {
    // Serialize even the first import, when there are no rows to lock.
    if (isPostgresDb(db)) {
      await db.sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', {
        bind: [JSON.stringify(['plmComplianceSync', sourceSystem, externalTableId])], transaction,
      });
    }
    // Sync supplies numeric primary keys. Vault reads require the stable file_id.
    const ids = [...new Set(items.flatMap(item => item.fileId === undefined ? [] : [item.fileId]))];
    const fileIds = new Map<number, string>();
    if (ids.length) {
      const files = await db.getCollection('rd_plm_files')!.model.findAll({
        where: { id: ids, file_category: 'cert' }, transaction,
        order: [['id', 'ASC']], lock: transaction.LOCK?.SHARE ?? 'SHARE',
      });
      for (const file of files.map(toPlain)) {
        if (file.file_category !== 'cert' || !['WIP', '已发布'].includes(file.lifecycle) ||
            file.signoff_locked || file.drawing_package_id || file.superseded_by_file_id ||
            !file.file_id?.trim() || !file.storage_key?.trim() || file.storage_key.startsWith('seed/') ||
            !(Number(file.size_bytes) > 0) || !/^[a-f0-9]{64}$/i.test(file.sha256)) continue;
        fileIds.set(Number(file.id), file.file_id);
      }
      if (ids.some(id => !fileIds.has(id))) {
        throw new PlmServiceError('INVALID_COMPLIANCE_FILE', 400, '认证原件不存在或不可用');
      }
    }
    const now = new Date();
    const rows = await certs.findAll({ where: scope, transaction, lock: transaction.LOCK?.UPDATE ?? 'UPDATE' });
    const prior = new Map<string, Record<string, any>>();
    for (const row of rows.map(toPlain)) {
      if (row.source_system === sourceSystem && row.external_table_id === externalTableId && row.external_record_id) {
        prior.set(row.external_record_id, row);
      }
    }
    const summary = { inserted: 0, updated: 0, removed: 0, expired: 0 };
    const additions = [];
    const remove = async (id: string) => {
      summary.removed += await certs.destroy({ where: { ...scope, external_record_id: id }, transaction });
    };
    for (const item of items) {
      const key = { ...scope, external_record_id: item.externalRecordId };
      const existing = prior.get(item.externalRecordId);
      prior.delete(item.externalRecordId);
      const { status } = reportExpiry(item.expiresAt, now.getTime());
      if (status === 'expired') {
        summary.expired++;
        if (existing) await remove(item.externalRecordId);
        continue;
      }
      const values = {
        // Manual edits and CSV imports address cert_no. External numbers can repeat across tables.
        external_cert_no: item.certNo || null, cert_type: item.certType,
        product_name: item.productName || null, authority: item.authority || null,
        report_name: item.reportName, report_subtype: item.reportSubtype || null,
        object_category: item.objectCategory, supplier_or_client: item.supplierOrClient || null,
        source_channel: item.sourceChannel || null, external_url: item.externalUrl || null,
        ...(item.fileId !== undefined && { file_id: fileIds.get(item.fileId) }),
        attachments_json: item.attachments, synced_at: now, status,
        issued_at: item.issuedAt ? new Date(item.issuedAt) : null,
        expires_at: item.expiresAt ? new Date(item.expiresAt) : null,
      };
      const material = item.material || null;
      if (existing) {
        // Avoid revalidating unchanged nulls on replay, but still clear obsolete values.
        await certs.update({
          ...values,
          ...(existing.cert_no != null && { cert_no: null }),
          ...(existing.material !== material && { material }),
        }, { where: key, transaction });
        summary.updated++;
      } else {
        additions.push({ ...key, ...values, cert_no: null, material });
      }
    }
    if (additions.length) await certs.bulkCreate(additions, { transaction });
    summary.inserted = additions.length;
    // A page may omit active records. Sweep only expired rows within this source table.
    for (const [id, row] of prior) {
      if (reportExpiry(row.expires_at, now.getTime()).status === 'expired') await remove(id);
    }
    await audit.create({
      action: 'plmComplianceSync', actor_user_id: actorId, actor_name: '同步服务',
      created_at: now, detail_json: { sourceSystem, externalTableId, ...summary },
    }, { transaction });
    return { ok: true, ...summary, syncedAt: now.toISOString() };
  });
}
