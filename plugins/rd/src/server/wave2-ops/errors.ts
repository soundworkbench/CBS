export class Wave2OpsError extends Error {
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
    this.name = 'Wave2OpsError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface Wave2AuthenticatedActor {
  userId: string | null;
  name: string;
  roles?: readonly string[];
}

export const WAVE2_RECONCILE_ALLOWED_ROLES = [
  'root',
  'admin',
  'rd_admin',
  'pmo',
  'rd_pmo',
  'planning_lead',
  'rd_lead',
  'rd_meegle_sync',
] as const;

const QUALITY_IMPORT_ROLES = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'quality_admin',
  'plm_admin',
] as const;

export const WAVE2_CERT_IMPORT_ALLOWED_ROLES = [
  ...QUALITY_IMPORT_ROLES,
  'qa_lead',
  'compliance_admin',
] as const;

export const WAVE2_AVL_IMPORT_ALLOWED_ROLES = [
  ...QUALITY_IMPORT_ROLES,
  'procurement_admin',
  'avl_admin',
] as const;

const GUEST_ROLE_SET = new Set(['anonymous', 'guest']);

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

export function assertWave2Authenticated(
  actor: Wave2AuthenticatedActor | null | undefined,
  operation: 'import' | 'reconcile' = 'reconcile',
): asserts actor is Wave2AuthenticatedActor & { userId: string; roles: string[] } {
  const userId = actor?.userId != null ? String(actor.userId).trim() : '';
  const nameLower = String(actor?.name ?? '').trim().toLowerCase();
  const roles = normalizeRoleList(actor?.roles);
  const nonGuestRoles = roles.filter((r) => !GUEST_ROLE_SET.has(r.toLowerCase()));
  const hasOnlyGuestRoles = roles.length > 0 && nonGuestRoles.length === 0;

  if (!userId || GUEST_ROLE_SET.has(userId.toLowerCase()) || GUEST_ROLE_SET.has(nameLower) ||
      (hasOnlyGuestRoles && operation !== 'import')) {
    throw new Wave2OpsError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }
  if (hasOnlyGuestRoles) {
    throw new Wave2OpsError('FORBIDDEN', 403, '当前账号缺少批量导入权限');
  }
}

export function assertWave2HasAllowedRole(
  actor: Wave2AuthenticatedActor | null | undefined,
  allowedRoles: readonly string[],
  actionLabel: string,
  operation: 'import' | 'reconcile' = 'reconcile',
): { userId: string; name: string; roles: string[] } {
  assertWave2Authenticated(actor, operation);
  const roles = normalizeRoleList(actor.roles).filter(
    (r) => !GUEST_ROLE_SET.has(r.toLowerCase()),
  );
  const allowedLower = new Set(allowedRoles.map((r) => r.toLowerCase()));
  const permitted = roles.some((role) => allowedLower.has(role.toLowerCase()));
  if (!permitted) {
    throw new Wave2OpsError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」所需的受控角色权限`,
      { requiredRoles: [...allowedRoles] },
    );
  }
  return {
    userId: actor.userId,
    name: actor.name?.trim() || `用户#${actor.userId}`,
    roles,
  };
}

export function isWave2UniqueConstraintError(err: unknown): boolean {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return false;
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
