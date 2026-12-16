import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { runPgSelect } from '../sap-plm-service';
import { PlmServiceError } from '../plm/common';
import { catalogText } from '../part-selector/projection';

export const code = z.string().trim().min(1).max(80).regex(/^[^\s/\\<>:]+$/);
export const positive = z.number().int().positive().safe();
export const cleanText = (limit: number) => z.string().trim().max(limit)
  .refine(value => catalogText(value, limit) === value && !/(?:https?:|data:|<[^>]*>)/i.test(value));
export type Actor = { userId: string; roles: string[]; name: string };

export function fail(status: number, key: string, message: string): never {
  throw new PlmServiceError(key, status, message);
}

export async function readPart(db: Database, sap: string, tx?: unknown) {
  const [part] = await runPgSelect(db, `SELECT sap_code,name,spec,product_type,lifecycle,eng_lock_version,sap_deletion_flag
    FROM rd_plm_parts WHERE sap_code=$1${tx ? ' FOR UPDATE' : ''}`, [sap], tx);
  if (!part) fail(404, 'PART_NOT_FOUND', '物料不存在');
  if (tx && (part.sap_deletion_flag || part.lifecycle?.startsWith('已停用'))) {
    fail(409, 'PART_FROZEN', '物料已停用');
  }
  return part;
}

export async function audit(db: Database, tx: unknown, actor: Actor, sap: string, reason: string,
  before: Record<string, unknown>, after: Record<string, unknown>) {
  const fields = Object.keys(after).filter(k => before[k] !== after[k]);
  const diff = fields.map(field => ({ field, before: before[field] ?? null, after: after[field] }));
  await runPgSelect(db, `INSERT INTO rd_plm_part_audit_logs
    (sap_code, source, actor_user_id, actor_name, reason, before_json, after_json, changed_fields_json,
     diff_json, lock_version_before, lock_version_after, "createdAt", "updatedAt", changed_at)
    VALUES ($1,'manual',$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,now(),now(),now())`,
  [sap, actor.userId, actor.name, reason, JSON.stringify(before), JSON.stringify(after),
    JSON.stringify(fields), JSON.stringify(diff), before.lock_version ?? 0, after.lock_version ?? 1], tx);
}
