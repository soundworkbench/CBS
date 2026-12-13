import type { Database } from '@nocobase/database';
import { scanMeegleSyncPii } from '../pii-guard';

export class DefectFeishuError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DefectFeishuError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function toPlain(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? (row as any).toJSON()
    : { ...(row as Record<string, any>) };
}

export function toIso(value: unknown, fallbackNowMs?: number): string {
  if (!value) return new Date(fallbackNowMs ?? Date.now()).toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function nextSeqNumber(existingCodes: string[], pattern: RegExp): number {
  let maxSeq = 0;
  for (const code of existingCodes) {
    const match = pattern.exec(code);
    if (!match) continue;
    const num = Number.parseInt(match[1] ?? '0', 10);
    if (Number.isFinite(num) && num > maxSeq) {
      maxSeq = num;
    }
  }
  return maxSeq + 1;
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (e.name === 'SequelizeUniqueConstraintError') return true;
  if (e.original?.code === '23505' || e.parent?.code === '23505' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint|duplicate key/i.test(e.message);
}

/**
 * Enforces zero email / phone / personal-ID PII in persisted free-text fields.
 */
export function assertNoPiiText(value: string, fieldLabel: string): void {
  if (!value) return;
  const violations = scanMeegleSyncPii({ text: value });
  if (violations.length > 0) {
    throw new DefectFeishuError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel} 禁止包含邮箱、手机号或个人标识（${violations[0]?.detail ?? 'PII 拦截'}）`,
      { field: fieldLabel, violations: violations.slice(0, 4) },
    );
  }
}

export function validateDecidedByName(rawName: string): string {
  const clean = rawName.trim();
  if (!clean) {
    throw new DefectFeishuError('INVALID_DECIDER_NAME', 400, '审批人称谓不可为空');
  }
  assertNoPiiText(clean, '审批人称谓 (decided_by_name)');
  return clean;
}

/**
 * Safely sanitizes fallback display names (e.g., `actor.name` when auth-helpers falls back
 * to `user.email`): strips PII and falls back to a neutral role label instead of persisting PII.
 */
export function sanitizeActorDisplayName(rawName: unknown, fallback = '研发工程师'): string {
  const clean = typeof rawName === 'string' ? rawName.trim() : '';
  if (!clean) return fallback;
  const violations = scanMeegleSyncPii({ text: clean });
  return violations.length > 0 ? fallback : clean;
}

export function buildRowLockOpts(transaction: unknown): Record<string, unknown> {
  if (!transaction) return {};
  const lockMode = (transaction as any)?.LOCK?.UPDATE ?? 'UPDATE';
  return { transaction, lock: lockMode };
}

export function buildTxOpts(transaction: unknown): Record<string, unknown> {
  return transaction ? { transaction } : {};
}

const localMutexes = new Map<string, Promise<void>>();

async function withLocalMutex<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = localMutexes.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  localMutexes.set(lockKey, tail);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (localMutexes.get(lockKey) === tail) {
      localMutexes.delete(lockKey);
    }
  }
}

export async function runInDefectFeishuTx<T>(
  db: Database,
  lockKey: string,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  const seq = (db as any)?.sequelize;
  const dialect = typeof seq?.getDialect === 'function' ? String(seq.getDialect()) : '';

  const run = async (): Promise<T> => {
    if (seq && typeof seq.transaction === 'function') {
      return seq.transaction(async (transaction: unknown) => {
        if (dialect === 'postgres' && typeof seq.query === 'function') {
          await seq.query('SELECT pg_advisory_xact_lock(hashtext(:lockKey))', {
            replacements: { lockKey },
            transaction,
          });
        }
        return fn(transaction);
      });
    }
    return fn(undefined);
  };

  if (dialect === 'postgres') {
    return run();
  }
  return withLocalMutex(lockKey, run);
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

export function normalizeRoleList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    const name =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item === 'object' && typeof (item as any).name === 'string'
          ? String((item as any).name).trim()
          : '';
    if (name && !GUEST_IDENTIFIERS.has(name.toLowerCase())) out.add(name);
  }
  return Array.from(out);
}

export interface DbResolvedActorIdentity {
  userId: string;
  existsInUsersTable: boolean;
  hasUsersSource: boolean;
  hasDbRoleSource: boolean;
  roles: string[];
  candidateNames: string[];
}

/**
 * Canonical fail-closed DB lookup for a user's existence, display names, and roles.
 * Never trusts client headers (`X-Role`) or unverified request payload claims.
 */
export async function resolveDbUserAndRoles(
  db: Database,
  userId: string,
): Promise<DbResolvedActorIdentity> {
  const cleanUid = userId.trim();
  const uidCandidates: Array<string | number> = [cleanUid];
  const numId = Number(cleanUid);
  if (Number.isSafeInteger(numId) && String(numId) === cleanUid) {
    uidCandidates.push(numId);
  }

  const dbRoles = new Set<string>();
  const candidateNames = new Set<string>();
  let hasDbRoleSource = false;
  let hasUsersSource = false;
  let existsInUsersTable = false;

  try {
    const usersCol = db?.getCollection?.('users');
    if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
      hasUsersSource = true;
      for (const uid of uidCandidates) {
        const uRow = await usersCol.model.findOne({ where: { id: uid } });
        if (uRow) {
          existsInUsersTable = true;
          const p = toPlain(uRow);
          if (typeof p.nickname === 'string' && p.nickname.trim()) candidateNames.add(p.nickname.trim());
          if (typeof p.username === 'string' && p.username.trim()) candidateNames.add(p.username.trim());
          for (const r of normalizeRoleList(p.roles)) dbRoles.add(r);
          break;
        }
      }
    } else if (typeof db?.getRepository === 'function') {
      const usersRepo = db.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        hasUsersSource = true;
        hasDbRoleSource = true;
        const userRec = await usersRepo.findOne({
          filterByTk: uidCandidates[uidCandidates.length - 1],
          appends: ['roles'],
        });
        if (userRec) {
          existsInUsersTable = true;
          const plain = toPlain(userRec);
          if (typeof plain.nickname === 'string' && plain.nickname.trim()) {
            candidateNames.add(plain.nickname.trim());
          }
          if (typeof plain.username === 'string' && plain.username.trim()) {
            candidateNames.add(plain.username.trim());
          }
          for (const r of normalizeRoleList(plain.roles)) dbRoles.add(r);
        }
      }
    }
  } catch {
    // Fail closed
  }

  try {
    const rolesUsersCol = db?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      hasDbRoleSource = true;
      for (const uid of uidCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        for (const r of rows) {
          const p = toPlain(r);
          const roleName = String(p.roleName ?? p.role_name ?? '').trim();
          if (roleName && !GUEST_IDENTIFIERS.has(roleName.toLowerCase())) dbRoles.add(roleName);
        }
        if (dbRoles.size > 0) break;
      }
      if (dbRoles.size === 0) {
        for (const uid of uidCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          for (const r of rows) {
            const p = toPlain(r);
            const roleName = String(p.roleName ?? p.role_name ?? '').trim();
            if (roleName && !GUEST_IDENTIFIERS.has(roleName.toLowerCase())) dbRoles.add(roleName);
          }
          if (dbRoles.size > 0) break;
        }
      }
    } else if (typeof db?.getRepository === 'function') {
      const repo = db.getRepository('rolesUsers');
      if (repo && typeof repo.find === 'function') {
        hasDbRoleSource = true;
        for (const uid of uidCandidates) {
          const rows = await repo.find({ filter: { userId: uid } });
          if (Array.isArray(rows)) {
            for (const r of rows) {
              const p = toPlain(r);
              const roleName = String(p.roleName ?? p.role_name ?? '').trim();
              if (roleName && !GUEST_IDENTIFIERS.has(roleName.toLowerCase())) dbRoles.add(roleName);
            }
          }
          if (dbRoles.size > 0) break;
        }
      }
    }
  } catch {
    // Fail closed
  }

  return {
    userId: cleanUid,
    existsInUsersTable,
    hasUsersSource,
    hasDbRoleSource,
    roles: Array.from(dbRoles),
    candidateNames: Array.from(candidateNames),
  };
}

// Includes live Feishu OIDC roles (`rd_builder`, `rd_member`) per P1-1
export const DEFECT_SYNC_ALLOWED_ROLES: ReadonlySet<string> = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_member',
  'rd_pmo',
  'pmo',
  'pdt_manager',
  'lpdt',
  'rd_engineer',
  'hw_engineer',
  'me_engineer',
  'sw_engineer',
  'qa_lead',
  'quality_engineer',
  'plm_engineer',
  'plm_admin',
]);

export const FEISHU_DISPATCH_ALLOWED_ROLES: ReadonlySet<string> = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'pmo',
  'pdt_manager',
  'lpdt',
  'plm_admin',
  'plm_engineer',
  'qa_lead',
]);

export const PLM_APPROVAL_ALLOWED_ROLES: ReadonlySet<string> = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'pmo',
  'pdt_manager',
  'lpdt',
  'plm_admin',
  'plm_engineer',
  'qa_lead',
  'ccb_reviewer',
]);
