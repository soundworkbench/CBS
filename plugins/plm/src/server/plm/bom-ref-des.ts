import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { scanZeroPiiStrict } from '../pii-guard';
import { bomRowKey, lockBomKeys } from '../sap-plm-service';
import { buildLockTxOpts, extractAffectedCount } from '../shared/db-error-utils';
import { PlmServiceError, toPlain } from './common';

const batchSchema = z.object({
  items: z.array(z.object({
    bom_key: z.string().trim().min(1).max(180),
    item_no: z.string().trim().min(1).max(32),
    child_material: z.string().trim().min(1).max(80),
    ref_des: z.string().trim().max(2000).nullable(),
  }).strict()).min(1).max(200),
}).strict();

export async function updateBomRefDes(db: Database, input: unknown) {
  const parsed = batchSchema.safeParse(input);
  if (!parsed.success) throw new PlmServiceError('INVALID_INPUT', 400, '请提交 1 至 200 条有效的 BOM 位号记录');
  const { items } = parsed.data;
  if (scanZeroPiiStrict(items, { skipPhonePatternKeys: new Set(['bom_key', 'item_no', 'child_material']) }).length) {
    throw new PlmServiceError('PII_DETECTED', 422, 'BOM 位号记录包含敏感信息');
  }

  return db.sequelize.transaction(async transaction => {
    const model = db.getCollection('rd_plm_bom_rows')!.model;
    const keys = items.map(({ bom_key, item_no, child_material }) => ({ bom_key, item_no, child_material }));
    await lockBomKeys(db, keys.map(key => key.bom_key), transaction);
    const rows = await model.findAll({
      attributes: ['id', 'bom_key', 'item_no', 'child_material', 'ref_des'],
      where: { [Symbol.for('or')]: keys },
      ...buildLockTxOpts(transaction),
    });
    const matches = new Map<string, { id: number | string; ref_des: string | null } | null>();
    for (const row of rows) {
      const { id, bom_key, item_no, child_material, ref_des } = toPlain(row);
      const key = bomRowKey(bom_key, item_no, child_material);
      // A non-unique key cannot safely target a single engineering row.
      matches.set(key, matches.has(key) ? null : { id, ref_des });
    }
    const result = { updated: 0, skipped: 0, not_found: 0 };
    const seen = new Set<string>();
    for (const { ref_des, ...where } of items) {
      const key = bomRowKey(where.bom_key, where.item_no, where.child_material);
      const match = matches.get(key);
      if (seen.has(key) || match === null) {
        result.skipped++;
        continue;
      }
      seen.add(key);
      if (!match) {
        result.not_found++;
        continue;
      }
      if (match.ref_des === ref_des) {
        result.skipped++;
        continue;
      }
      const affected = await model.update({ ref_des }, {
        where: { ...where, id: match.id, ref_des: match.ref_des },
        transaction,
      });
      if (extractAffectedCount(affected) !== 1) {
        throw new PlmServiceError('OPTIMISTIC_LOCK_CONFLICT', 409, 'BOM 行已变更，请刷新后重试');
      }
      result.updated++;
    }
    await db.getCollection('rd_access_audit_logs')!.model.create({
      event_type: 'sensitive_action',
      actor_role_label: 'PLM',
      target_identifier: 'plmBomRefDesBatchUpdate',
      after_json: result,
      reason: '维护工程 BOM 位号',
      created_at: new Date(),
    }, { transaction });
    return result;
  });
}
