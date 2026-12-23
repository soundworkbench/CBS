import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { PG_BIGINT_MAX, type SafeBigIntId } from '../../shared/ai-prereview/index';
import { hydrateNocoBaseAuthIfNeeded } from '../auth-helpers';

const EMAIL_GLOBAL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CN_PHONE_GLOBAL_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const FEISHU_ID_GLOBAL_RE = /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/g;
const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

/**
 * Strict role display allowlist for `actor_name` (zero-PII guarantee:
 * raw user nicknames / usernames / real human names are NEVER persisted).
 */
const ROLE_DISPLAY_ALLOWLIST: Record<string, string> = {
  root: '系统管理员',
  admin: '系统管理员',
  rd_builder: '研发架构管理员',
  rd_admin: '研发管理员',
  rd_manager: '研发经理',
  rd_pm: '项目经理',
  plm_admin: 'PLM管理员',
  plm_engineer: 'PLM工程师',
  rd_pmo: 'PMO评审员',
  pmo: 'PMO评审员',
  PMO: 'PMO评审员',
  pdt_manager: 'PDT经理',
  PDT经理: 'PDT经理',
  LPDT: 'LPDT负责人',
  TR评审专家: 'TR评审专家',
  qa_lead: '测试负责人',
  quality_admin: '质量负责人',
  rd_engineer: '研发工程师',
  rd_member: '研发成员',
  member: '研发成员',
  研发工程师: '研发工程师',
  产品经理: '产品经理',
  测试负责人: '测试负责人',
  硬件工程师: '硬件工程师',
  结构工程师: '结构工程师',
  嵌入式工程师: '嵌入式工程师',
  software_engineer: '软件工程师',
  软件工程师: '软件工程师',
  采购工程师: '采购工程师',
  制造工程师: '制造工程师',
  安规工程师: '安规工程师',
  合规认证工程师: '合规认证工程师',
  系统架构师: '系统架构师',
  质量工程师: '质量工程师',
  质量负责人: '质量负责人',
  PLM管理员: 'PLM管理员',
  PMO评审员: 'PMO评审员',
  viewer: '研发只读成员',
  rd_viewer: '研发只读成员',
  readonly: '只读观察员',
  planning_lead: '规划负责人',
  rd_lead: '研发负责人',
  procurement_admin: '采购管理员',
  compliance_admin: '合规管理员',
  avl_admin: 'AVL管理员',
  mcp_readonly: '只读集成角色',
};

const ALLOWED_OWNER_ROLE_SET = new Set<string>([
  ...Object.values(ROLE_DISPLAY_ALLOWLIST),
  'PMO',
  'PDT经理',
  'LPDT',
  'TR评审专家',
  '研发工程师',
  '硬件工程师',
  '结构工程师',
  '软件工程师',
  '嵌入式工程师',
  '测试负责人',
  '质量工程师',
  '质量负责人',
  '采购工程师',
  '制造工程师',
  '安规工程师',
  '合规认证工程师',
  '产品经理',
  '系统架构师',
  'PLM管理员',
]);

export interface AiPrereviewActor {
  userId: string;
  numericUserId: SafeBigIntId | null;
  name: string;
  roles: string[];
}

export class AiPrereviewServiceError extends Error {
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
    this.name = 'AiPrereviewServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function toPlain(record: unknown): Record<string, unknown> {
  if (!record || typeof record !== 'object') return {};
  const maybe = record as { toJSON?: () => Record<string, unknown> };
  if (typeof maybe.toJSON === 'function') {
    const out = maybe.toJSON();
    return out && typeof out === 'object' ? out : {};
  }
  return record as Record<string, unknown>;
}

/**
 * Parses a positive BIGINT identifier without losing precision above Number.MAX_SAFE_INTEGER.
 * Returns a JS number when safely representable, or exact canonical decimal string for > 2^53-1.
 */
export function parseSafeBigIntId(raw: unknown): SafeBigIntId | null {
  if (typeof raw === 'bigint') {
    if (raw <= 0n || raw > PG_BIGINT_MAX) return null;
    return raw <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(raw) : raw.toString();
  }
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    try {
      const bi = BigInt(trimmed);
      if (bi <= 0n || bi > PG_BIGINT_MAX) return null;
      return bi <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(bi) : bi.toString();
    } catch {
      return null;
    }
  }
  return null;
}

export function containsPersonalPii(raw: string): boolean {
  EMAIL_GLOBAL_RE.lastIndex = 0;
  CN_PHONE_GLOBAL_RE.lastIndex = 0;
  FEISHU_ID_GLOBAL_RE.lastIndex = 0;
  return (
    EMAIL_GLOBAL_RE.test(raw) ||
    CN_PHONE_GLOBAL_RE.test(raw) ||
    FEISHU_ID_GLOBAL_RE.test(raw)
  );
}

/**
 * Redacts email addresses, CN phone numbers, and Feishu personal open_id/union_id
 * from any free-text evidence / title / brief string before persisting or returning.
 */
export function redactFreeTextPii(raw: string | null | undefined): string {
  const text = String(raw ?? '');
  if (!text) return '';
  return text
    .replace(EMAIL_GLOBAL_RE, '[已脱敏邮箱]')
    .replace(CN_PHONE_GLOBAL_RE, '[已脱敏号码]')
    .replace(FEISHU_ID_GLOBAL_RE, '[已脱敏标识]');
}

/**
 * Strict role-allowlist actor display resolver:
 * NEVER uses raw user.nickname / user.username / real human names.
 */
export function sanitizeAiPrereviewActorName(
  _rawName: string | null | undefined,
  roles: readonly string[],
): string {
  for (const role of roles) {
    const trimmed = role.trim();
    const mapped =
      ROLE_DISPLAY_ALLOWLIST[trimmed] ?? ROLE_DISPLAY_ALLOWLIST[trimmed.toLowerCase()];
    if (mapped) return mapped;
  }
  return '研发评审成员';
}

/**
 * Strict allowlist sanitizer for owner/responsibility role labels pulled from DB rows
 * (`owner_name`, `evaluator`, `applicant`, `bound_by_role`, `checked_by_role`).
 * Any personal name, email, phone, or non-role string falls back to the canonical role.
 */
export function sanitizeOwnerRole(
  rawRole: unknown,
  fallbackRole = '研发工程师',
): string {
  const trimmed = String(rawRole ?? '').trim();
  if (!trimmed || containsPersonalPii(trimmed)) return fallbackRole;
  if (ALLOWED_OWNER_ROLE_SET.has(trimmed)) return trimmed;
  const mapped =
    ROLE_DISPLAY_ALLOWLIST[trimmed] ?? ROLE_DISPLAY_ALLOWLIST[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return fallbackRole;
}

function normalizeRoleList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const item of input) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const name = String(obj.name ?? obj.roleName ?? obj.role_name ?? '').trim();
      if (name) out.push(name);
    }
  }
  return out;
}

/**
 * Queries canonical user roles directly from the database (`rolesUsers` model ->
 * `rolesUsers` repository -> `users` repository with `roles` append).
 * Strictly fail-closed: NEVER trusts client `X-Role`, `ctx.state.currentRole`,
 * or unverified `ctx.state.currentUser.roles`.
 */
export async function queryCanonicalDbRoles(
  lookupDb: Database,
  userId: string,
): Promise<string[]> {
  const dbRoles = new Set<string>();
  const userIdCandidates: Array<string | number> = [userId];
  const parsedId = parseSafeBigIntId(userId);
  if (typeof parsedId === 'number' && String(parsedId) === userId) {
    userIdCandidates.push(parsedId);
  }

  try {
    const rolesUsersCol = lookupDb?.getCollection?.('rolesUsers');
    if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
      for (const uid of userIdCandidates) {
        const rows = await rolesUsersCol.model.findAll({ where: { userId: uid } });
        for (const row of rows) {
          const plain = toPlain(row);
          const name = String(plain.roleName ?? plain.role_name ?? '').trim();
          if (name) dbRoles.add(name);
        }
        if (dbRoles.size > 0) break;
      }
      if (dbRoles.size === 0) {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersCol.model.findAll({ where: { user_id: uid } });
          for (const row of rows) {
            const plain = toPlain(row);
            const name = String(plain.roleName ?? plain.role_name ?? '').trim();
            if (name) dbRoles.add(name);
          }
          if (dbRoles.size > 0) break;
        }
      }
    } else if (typeof lookupDb?.getRepository === 'function') {
      const rolesUsersRepo = lookupDb.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        for (const uid of userIdCandidates) {
          const rows = await rolesUsersRepo.find({ filter: { userId: uid } });
          if (Array.isArray(rows)) {
            for (const row of rows) {
              const plain = toPlain(row);
              const name = String(plain.roleName ?? plain.role_name ?? '').trim();
              if (name) dbRoles.add(name);
            }
          }
          if (dbRoles.size > 0) break;
        }
      }
    }
  } catch {
    // Fall through to users repository fallback; still fail-closed if empty
  }

  if (dbRoles.size === 0 && typeof lookupDb?.getRepository === 'function') {
    try {
      const usersRepo = lookupDb.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        const userRec = await usersRepo.findOne({
          filterByTk: userIdCandidates[userIdCandidates.length - 1],
          appends: ['roles'],
        });
        const plain = toPlain(userRec);
        for (const role of normalizeRoleList(plain.roles)) {
          dbRoles.add(role);
        }
      }
    } catch {
      // Fail closed
    }
  }

  return Array.from(dbRoles);
}

export async function resolveTrustedAiPrereviewActor(
  ctx: ActionContext,
  db: Database,
): Promise<AiPrereviewActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);

  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    throw new AiPrereviewServiceError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效账号后再访问 AI 预审与高管简报服务',
    );
  }

  const rawId =
    user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;
  const rawUsername = String((user as Record<string, unknown>).username ?? '')
    .trim()
    .toLowerCase();

  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    (user as Record<string, unknown>).isGuest === true
  ) {
    throw new AiPrereviewServiceError(
      'UNAUTHORIZED',
      401,
      '访客或匿名会话无权访问 AI 评审预审引擎',
    );
  }

  const lookupDb = (ctx.db as Database | undefined) ?? db;
  const rawDbRoles = await queryCanonicalDbRoles(lookupDb, rawId);
  const nonGuestRoles = rawDbRoles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));

  if (rawDbRoles.length > 0 && nonGuestRoles.length === 0) {
    throw new AiPrereviewServiceError(
      'UNAUTHORIZED',
      401,
      '访客或匿名角色无权访问 AI 评审预审引擎',
    );
  }
  if (nonGuestRoles.length === 0) {
    throw new AiPrereviewServiceError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台数据库角色（或角色表不可用），拒绝访问',
    );
  }

  return {
    userId: rawId,
    numericUserId: parseSafeBigIntId(rawId),
    name: sanitizeAiPrereviewActorName(null, nonGuestRoles),
    roles: nonGuestRoles,
  };
}

export function assertAiPrereviewRole(
  actor: AiPrereviewActor,
  allowedRoles: readonly string[],
  actionLabel: string,
): void {
  const allowedLower = new Set(allowedRoles.map((r) => r.toLowerCase()));
  const matched = actor.roles.some(
    (role) => allowedRoles.includes(role) || allowedLower.has(role.toLowerCase()),
  );
  if (!matched) {
    throw new AiPrereviewServiceError(
      'FORBIDDEN',
      403,
      `当前角色无权执行「${actionLabel}」，请联系 PMO 或研发管理员授权`,
      { requiredRoles: [...allowedRoles] },
    );
  }
}
