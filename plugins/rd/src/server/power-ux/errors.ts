import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { hydrateNocoBaseAuthIfNeeded } from '../auth-helpers';

export class PowerUxServiceError extends Error {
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
    this.name = 'PowerUxServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface PowerUxActor {
  sourceChannel?: 'workbench' | 'mcp';
  userId: string;
  ownerUserId: number;
  name: string;
  roles: string[];
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CN_PHONE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const FEISHU_ID_PATTERN = /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/g;

export function toPlain(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? (row as any).toJSON()
    : { ...(row as Record<string, any>) };
}

export function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function sanitizeZeroPiiText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(EMAIL_PATTERN, '[已脱敏]')
    .replace(CN_PHONE_PATTERN, '[已脱敏]')
    .replace(FEISHU_ID_PATTERN, '[已脱敏]')
    .trim();
}

export function normalizeRoleList(rawRoles: readonly unknown[] | undefined | null): string[] {
  if (!Array.isArray(rawRoles)) return [];
  const out = new Set<string>();
  for (const r of rawRoles) {
    if (typeof r === 'string' && r.trim()) {
      out.add(r.trim());
    } else if (r && typeof r === 'object' && typeof (r as any).name === 'string') {
      const name = String((r as any).name).trim();
      if (name) out.add(name);
    }
  }
  return Array.from(out);
}

export function parseOwnerUserId(rawUserId: string | number | null | undefined): number {
  const str = rawUserId !== null && rawUserId !== undefined ? String(rawUserId).trim() : '';
  if (!/^[1-9]\d{0,17}$/.test(str)) {
    throw new PowerUxServiceError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效账号后再执行此操作',
    );
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new PowerUxServiceError(
      'UNAUTHORIZED',
      401,
      '当前登录账号标识无效，请重新登录后重试',
    );
  }
  return num;
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  const name = String(e.name ?? '');
  const code = String(e.code ?? e.original?.code ?? e.parent?.code ?? '');
  const msg = String(e.message ?? '');
  return (
    name === 'SequelizeUniqueConstraintError' ||
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /unique constraint|duplicate key/i.test(msg)
  );
}

export function isAdminRoleSet(roles: readonly string[]): boolean {
  const adminSet = new Set(['root', 'admin', 'rd_admin']);
  return roles.some((r) => adminSet.has(r.toLowerCase()));
}

/**
 * Resolves the authenticated actor and canonical DB-backed roles.
 * Strictly fail-closed:
 * - Rejects unauthenticated, anonymous, guest, or non-integer user IDs with 401.
 * - NEVER trusts client-supplied `X-Role` headers or unverified `ctx.state.currentRole`.
 * - Queries canonical roles from `rolesUsers` / `users` DB tables whenever available.
 */
export async function resolveTrustedPowerUxActor(
  ctx: ActionContext,
  db: Database,
): Promise<PowerUxActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new PowerUxServiceError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }

  const rawId =
    user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String((user as any).username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as any).isGuest === true
  ) {
    throw new PowerUxServiceError('UNAUTHORIZED', 401, '访客或匿名会话无权执行此操作，请先登录');
  }

  const ownerUserId = parseOwnerUserId(rawId);

  const dbRoles = new Set<string>();
  let hasDbRoleSource = false;
  let dbRoleLookupFailed = false;
  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const userIdCandidates: Array<string | number> = [rawId, ownerUserId];

  const collectRolesFromRows = (rows: unknown) => {
    if (!Array.isArray(rows)) return;
    for (const r of rows) {
      const p = toPlain(r);
      const roleName = String(p.roleName ?? p.role_name ?? '').trim();
      if (roleName) dbRoles.add(roleName);
    }
  };

  let rolesUsersCol: any = null;
  try {
    rolesUsersCol = lookupDb?.getCollection?.('rolesUsers') ?? null;
  } catch {
    dbRoleLookupFailed = true;
  }

  if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
    hasDbRoleSource = true;
    try {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        collectRolesFromRows(rows);
        if (dbRoles.size > 0) break;
      }
    } catch {
      dbRoleLookupFailed = true;
    }

    if (dbRoles.size === 0) {
      try {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          collectRolesFromRows(rows);
          if (dbRoles.size > 0) break;
        }
      } catch {
        dbRoleLookupFailed = true;
      }
    }
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        hasDbRoleSource = true;
        try {
          for (const uid of userIdCandidates) {
            const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
            collectRolesFromRows(rows);
            if (dbRoles.size > 0) break;
          }
        } catch {
          dbRoleLookupFailed = true;
        }
        if (dbRoles.size === 0) {
          try {
            for (const uid of userIdCandidates) {
              const rows = await rolesUsersRepo.find({ filter: { user_id: uid } });
              collectRolesFromRows(rows);
              if (dbRoles.size > 0) break;
            }
          } catch {
            dbRoleLookupFailed = true;
          }
        }
      }
    } catch {
      dbRoleLookupFailed = true;
    }
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        hasDbRoleSource = true;
        const userRec = await usersRepo.findOne({
          filterByTk: ownerUserId,
          appends: ['roles'],
        });
        const plain = toPlain(userRec);
        for (const r of normalizeRoleList(plain.roles)) {
          dbRoles.add(r);
        }
      }
    } catch {
      dbRoleLookupFailed = true;
    }
  }

  const rawRoles =
    hasDbRoleSource || dbRoleLookupFailed
      ? Array.from(dbRoles)
      : normalizeRoleList((user as any).roles);
  const nonGuestRoles = rawRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  if (rawRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new PowerUxServiceError('UNAUTHORIZED', 401, '访客或匿名角色无权执行此操作');
  }

  // Zero-PII: never read email as actor display name
  const rawName =
    (typeof (user as any).nickname === 'string' && (user as any).nickname.trim()) ||
    (typeof (user as any).username === 'string' && (user as any).username.trim()) ||
    '';
  const safeName = sanitizeZeroPiiText(rawName) || `研发成员#${ownerUserId}`;

  return {
    userId: String(ownerUserId),
    ownerUserId,
    name: safeName,
    roles: nonGuestRoles,
  };
}

export function assertPowerUxHasRole(
  actor: PowerUxActor,
  allowedRoles: readonly string[],
  actionLabel: string,
): void {
  const allowedLower = new Set(allowedRoles.map((r) => r.toLowerCase()));
  const permitted = actor.roles.some((r) => allowedLower.has(r.toLowerCase()));
  if (!permitted) {
    throw new PowerUxServiceError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」所需的受控成员权限`,
      { requiredRoles: [...allowedRoles] },
    );
  }
}

const localLockQueues = new Map<string, Promise<void>>();

async function withLocalKeyMutex<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = localLockQueues.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => gate);
  localLockQueues.set(lockKey, tail);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (localLockQueues.get(lockKey) === tail) {
      localLockQueues.delete(lockKey);
    }
  }
}

export async function runInPowerUxTransaction<T>(
  db: Database,
  advisoryLockKey: string,
  fn: (transaction?: unknown) => Promise<T>,
): Promise<T> {
  const seq = (db as any)?.sequelize;
  const dialect = typeof seq?.getDialect === 'function' ? String(seq.getDialect()) : '';

  const execute = async () => {
    if (seq && typeof seq.transaction === 'function') {
      return seq.transaction(async (transaction: unknown) => {
        if (dialect === 'postgres' && typeof seq.query === 'function') {
          await seq.query('SELECT pg_advisory_xact_lock(hashtext($1))', {
            bind: [advisoryLockKey],
            transaction,
          });
        }
        return fn(transaction);
      });
    }
    return fn(undefined);
  };

  if (dialect === 'postgres') {
    return execute();
  }
  return withLocalKeyMutex(advisoryLockKey, execute);
}
