import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { QmsPaginatedResult } from '../../shared/types';
import { appendQmsAuditLog, QmsAccessError, redactPiiText, type TrustedQmsActor } from '../access-control';
import { execSql } from '../db';
import { readInspectionRules } from '../platform-settings';

export type Params = Record<string, unknown>;
export const positiveId = z.union([z.number(), z.string().regex(/^[1-9]\d*$/).transform(Number)])
  .pipe(z.number().int().safe().positive());
export const code = (max = 64) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]+$/);
export const text = (max: number) => z.string().trim().max(max).transform(redactPiiText);
export const newCode = (prefix: string) => prefix + '-' + randomUUID();

export function invalid(message: string): never {
  throw new QmsAccessError('VALIDATION_ERROR', 400, message);
}

export function parse<S extends z.ZodTypeAny>(schema: S, raw: unknown): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) invalid('参数不符合要求 ' + result.error.issues[0].path.join('.'));
  return result.data;
}

export function checkVersion(version: number, expected?: number) {
  if (expected !== undefined && version !== expected) {
    throw new QmsAccessError('VERSION_CONFLICT', 409, '记录已更新，请刷新后重试');
  }
}

// Normalize only the outer DB row. JSONB evidence must keep its original keys and types.
export function record<T>(row?: Params): T {
  if (!row) throw new QmsAccessError('NOT_FOUND', 404, '记录不存在');
  // Host timestamps must not override business dates or enter the signed proof payload.
  const { createdAt, updatedAt, ...fields } = row;
  if ('canonical_sha256' in fields) {
    delete fields.created_at;
    delete fields.updated_at;
  }
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => {
    const name = key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
    if (value !== null && (key === 'id' || (key.endsWith('_id') && key !== 'plm_file_id'))) return [name, Number(value)];
    if (value !== null && key.endsWith('_at')) return [name, new Date(String(value instanceof Date ? value.toISOString() : value)).toISOString()];
    return [name, value];
  })) as T;
}

type Table = 'qms_controlled_docs' | 'qms_audits' | 'qms_audit_findings'
  | 'qms_supplier_scorecards' | 'qms_supplier_freezes'
  | 'qms_rma_cases' | 'qms_decision_proofs' | 'qms_inspections' | 'qms_ecn_first_lot_tracks' | 'qms_sip_templates';

interface KeywordSearch {
  columns: readonly ('doc_code' | 'title' | 'proof_code' | 'subject_code' | 'issued_by'
    | 'inspection_code' | 'part_code' | 'part_name' | 'lot_no' | 'supplier_name'
    | 'sip_code' | 'part_category' | 'track_code' | 'ecn_code' | 'capa_code')[];
  labels?: { column: 'decision_type'; values: Readonly<Record<string, string>> };
}

export async function listRecords<T>(
  db: Database, table: Table, query: Params, filters: Record<string, z.ZodTypeAny>,
  search: KeywordSearch | undefined = table === 'qms_controlled_docs' ? { columns: ['doc_code', 'title'] } : undefined,
): Promise<QmsPaginatedResult<T>> {
  const page = parse(positiveId, query.page ?? 1);
  const pageSize = Math.min(100, parse(positiveId, query.pageSize ?? query.limit ?? 50));
  const values: unknown[] = [];
  const conditions: string[] = [];
  for (const [key, schema] of Object.entries(filters)) {
    if (query[key] === undefined || query[key] === '') continue;
    const field = key.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
    values.push(parse(schema, query[key]));
    conditions.push(`${field} = $${values.length}`);
  }
  if (search) {
    const keyword = parse(z.string().trim().max(200), query.keyword ?? '');
    if (keyword) {
      if (search.columns.length) values.push(keyword);
      const needle = 'LOWER($' + values.length + '::text)';
      const matches = search.columns.map(column => `strpos(LOWER(COALESCE(${column}, '')), ${needle}) > 0`);
      if (search.labels) {
        const term = keyword.toLowerCase();
        for (const [value, label] of Object.entries(search.labels.values)) {
          if (!label.toLowerCase().includes(term)) continue;
          values.push(value);
          matches.push(`${search.labels.column} = $${values.length}`);
        }
      }
      if (matches.length > 0) conditions.push('(' + matches.join(' OR ') + ')');
    }
  }
  if (table === 'qms_controlled_docs') {
    const due = parse(z.union([z.boolean(), z.enum(['true', 'false'])]), query.dueReviewOnly ?? false);
    if (due === true || due === 'true') {
      values.push((await readInspectionRules(db)).value.docReviewAlertDays);
      conditions.push(`status='effective' AND next_review_at <= NOW() + $${values.length}::int * INTERVAL '1 day'`);
    }
  }
  const source = table + (conditions.length ? ' WHERE ' + conditions.join(' AND ') : '');
  const [count] = await execSql(db, 'SELECT COUNT(*) AS total FROM ' + source, values);
  const rows = await execSql(db, `SELECT * FROM ${source} ORDER BY id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, pageSize, (page - 1) * pageSize]);
  return { items: rows.map(row => record<T>(row)), page, pageSize, total: Number(count.total) };
}

export async function audit(
  db: Database, tx: unknown, actor: TrustedQmsActor, entityType: Table, entityId: string,
  reason: string, afterJson: Params, beforeJson?: Params,
) {
  await appendQmsAuditLog(db, { actor, eventType: 'sensitive_action', entityType, entityId, reason, afterJson, beforeJson }, tx);
}
