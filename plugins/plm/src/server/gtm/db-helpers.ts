import type { Database } from '@nocobase/database';
import type { ZodIssue, ZodType, ZodTypeDef } from 'zod';
import { GtmServiceError } from './guards';

export interface GtmCollectionModel {
  findAll(opts?: Record<string, unknown>): Promise<unknown[]>;
  findOne(opts?: Record<string, unknown>): Promise<unknown | null>;
  create(values: Record<string, unknown>, opts?: Record<string, unknown>): Promise<unknown>;
  update(
    values: Record<string, unknown>,
    opts?: Record<string, unknown>,
  ): Promise<[number, unknown[]] | [number] | number>;
}

export function requireGtmModel(db: Database, name: string): GtmCollectionModel {
  const col = db?.getCollection?.(name) as { model?: GtmCollectionModel } | undefined;
  if (!col?.model) {
    throw new GtmServiceError(
      'GTM_COLLECTION_UNAVAILABLE',
      503,
      `GTM 数据表 ${name} 尚未注册或数据库未就绪`,
      { collection: name },
    );
  }
  return col.model;
}

export async function runInGtmTransaction<T>(
  db: Database,
  work: (tx: unknown | undefined) => Promise<T>,
): Promise<T> {
  const seq = db?.sequelize as
    | { transaction?: <R>(cb: (tx: unknown) => Promise<R>) => Promise<R> }
    | undefined;
  if (seq && typeof seq.transaction === 'function') {
    return seq.transaction((tx) => work(tx));
  }
  return work(undefined);
}

export function txOpts(tx: unknown | undefined): Record<string, unknown> {
  return tx ? { transaction: tx } : {};
}

export function extractAffectedRows(
  res: [number, unknown[]] | [number] | number | unknown,
): number {
  if (typeof res === 'number') return res;
  if (Array.isArray(res) && typeof res[0] === 'number') return res[0];
  return 0;
}

export function assertCasUpdated(
  res: [number, unknown[]] | [number] | number | unknown,
  entityLabel: string,
  id: number,
  expectedLockVersion: number,
): void {
  const affected = extractAffectedRows(res);
  if (affected !== 1) {
    throw new GtmServiceError(
      'LOCK_VERSION_CONFLICT',
      409,
      `${entityLabel} #${id} 已被其他成员更新（期望版本 ${expectedLockVersion}），请刷新后重试`,
      { id, expected_lock_version: expectedLockVersion },
    );
  }
}

export function assertGtmSnapshotVersion(
  row: Record<string, unknown>,
  entityLabel: string,
  id: number,
  expectedVersion: number,
): void {
  assertCasUpdated(Number(row.lock_version) === expectedVersion ? 1 : 0, entityLabel, id, expectedVersion);
}

export function gtmValidationMessage(issue: ZodIssue | undefined, fallback: string): string {
  switch (issue?.code) {
    case 'invalid_type':
    case 'too_big':
    case 'too_small':
      return issue.message;
    default:
      return fallback;
  }
}

export function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

export function toNullableIsoString(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return val.toISOString();
  return typeof val === 'string' ? val : null;
}

export function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function toNullableString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function parseJsonObject<T>(val: unknown): T | null {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val as T;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function projectJsonArray<T>(value: unknown, schema: ZodType<T, ZodTypeDef, unknown>): T[] {
  return parseJsonArray<unknown>(value).flatMap((entry) => {
    const result = schema.safeParse(entry);
    return result.success ? [result.data] : [];
  });
}

export function projectJsonObject<T>(value: unknown, schema: ZodType<T, ZodTypeDef, unknown>): T | null {
  const result = schema.safeParse(parseJsonObject<unknown>(value));
  return result.success ? result.data : null;
}
