import type {
  ActionContext,
  NocoBaseAuthManager,
  NocoBaseDatabase,
  NocoBaseLogger,
} from '@nocobase/server';
import { WorkbenchOidcAuth } from './auth-type';
import { AUTH_TYPE } from './constants';
import { deterministicOidcUsername, type VerifiedIdTokenUser } from './oidc';
import type { TicketUserSummary } from './ticket-store';

export interface ProvisionResult {
  token: string;
  user: TicketUserSummary;
  created: boolean;
  roleAssigned: string | null;
}

const PRIVILEGED_ROLES = new Set(['root', 'admin']);
const PRIVILEGED_USERNAMES = new Set(['root', 'admin', 'nocobase']);

export class OidcProvisionError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'OidcProvisionError';
    this.code = code;
    this.status = status;
  }
}

function readRecordString(record: Record<string, unknown>, key: string): string {
  const val = record[key];
  return typeof val === 'string' ? val : '';
}

function requireUserId(userRecord: Record<string, unknown>): number | string {
  const { id } = userRecord;
  if (typeof id !== 'number' && typeof id !== 'string') {
    throw new Error('NOCOBASE_USER_ID_MISSING');
  }
  return id;
}

async function collectUserRoleNames(
  db: NocoBaseDatabase,
  userRecord: Record<string, unknown>,
  userId: number | string,
  transaction?: object,
): Promise<Set<string>> {
  const names = new Set<string>();

  if (Array.isArray(userRecord.roles)) {
    for (const role of userRecord.roles) {
      if (typeof role === 'string' && role.trim()) {
        names.add(role.trim());
      } else if (role && typeof role === 'object') {
        const name = (role as Record<string, unknown>).name;
        if (typeof name === 'string' && name.trim()) {
          names.add(name.trim());
        }
      }
    }
  }

  const rolesUsersRepo = db.getRepository('rolesUsers');
  if (rolesUsersRepo?.find) {
    const bindings = await rolesUsersRepo.find({
      filter: { userId },
      transaction,
    });
    if (Array.isArray(bindings)) {
      for (const row of bindings) {
        const roleName = readRecordString(row, 'roleName').trim();
        if (roleName) {
          names.add(roleName);
        }
      }
    }
  }

  return names;
}

function hasPrivilegedRoleOrUsername(
  userRecord: Record<string, unknown>,
  roleNames: Set<string>,
): boolean {
  for (const role of roleNames) {
    if (PRIVILEGED_ROLES.has(role.toLowerCase())) {
      return true;
    }
  }
  const username = readRecordString(userRecord, 'username').trim().toLowerCase();
  if (username && PRIVILEGED_USERNAMES.has(username)) {
    return true;
  }
  return false;
}

async function signUserSessionToken(
  deps: {
    db: NocoBaseDatabase;
    authManager: NocoBaseAuthManager;
    ctx?: ActionContext;
    logger?: NocoBaseLogger;
  },
  userId: number | string,
): Promise<string> {
  const extractToken = (value: unknown): string | null => {
    if (typeof value === 'string' && value) return value;
    if (value && typeof value === 'object') {
      const candidate = (value as Record<string, unknown>).token;
      if (typeof candidate === 'string' && candidate) return candidate;
    }
    return null;
  };

  // Prefer NocoBase BaseAuth.signNewToken(userId) so tokenController policy (jti/renewal/expiry) applies
  if (deps.ctx && typeof deps.authManager.get === 'function') {
    try {
      const authInstance = await Promise.resolve(deps.authManager.get(AUTH_TYPE, deps.ctx));
      if (authInstance && typeof authInstance.signNewToken === 'function') {
        const signed = extractToken(await Promise.resolve(authInstance.signNewToken(userId)));
        if (signed) return signed;
      }
    } catch (err) {
      deps.logger?.warn?.(
        '[workbench-oidc] authManager.get(workbench-oidc) failed; trying direct BaseAuth instance',
        err,
      );
    }
  }

  if (deps.ctx) {
    try {
      const directAuth = new WorkbenchOidcAuth({
        authenticator: { name: AUTH_TYPE, authType: AUTH_TYPE, options: {} },
        ctx: deps.ctx,
        userCollection: deps.db.getCollection?.('users'),
      });
      if (typeof directAuth.signNewToken === 'function') {
        const signed = extractToken(await Promise.resolve(directAuth.signNewToken(userId)));
        if (signed) return signed;
      }
    } catch (err) {
      deps.logger?.warn?.(
        '[workbench-oidc] direct WorkbenchOidcAuth.signNewToken unavailable; falling back to authManager.jwt.sign',
        err,
      );
    }
  }

  // Fallback only when signNewToken is unavailable (e.g., minimal runtime or mock)
  const fallback = extractToken(await Promise.resolve(deps.authManager.jwt.sign({ userId })));
  if (!fallback) {
    throw new Error('NOCOBASE_JWT_SIGN_FAILED');
  }
  return fallback;
}

export async function provisionAndSignNocoBaseUser(
  deps: {
    db: NocoBaseDatabase;
    authManager: NocoBaseAuthManager;
    ctx?: ActionContext;
    logger?: NocoBaseLogger;
  },
  verified: VerifiedIdTokenUser,
  defaultRole: string,
): Promise<ProvisionResult> {
  const usersRepo = deps.db.getRepository('users');
  if (!usersRepo) {
    throw new Error('NOCOBASE_USERS_REPO_UNAVAILABLE');
  }

  const username = deterministicOidcUsername(verified.unionId);
  const verifiedEmail =
    verified.emailVerified && verified.email ? verified.email.trim().toLowerCase() : null;

  let userRecord: Record<string, unknown> | null = await usersRepo.findOne({
    filter: { username },
    appends: ['roles'],
  });
  let matchedByEmailOnly = false;

  if (!userRecord && verifiedEmail) {
    userRecord = await usersRepo.findOne({
      filter: { email: verifiedEmail },
      appends: ['roles'],
    });
    if (userRecord) {
      matchedByEmailOnly = true;
    }
  }

  const created = !userRecord;
  let roleAssigned: string | null = null;
  if (!userRecord) {
    const sequelize = deps.db.sequelize;
    if (typeof sequelize?.transaction !== 'function') {
      throw new OidcProvisionError(
        'OIDC_PROVISIONING_TRANSACTION_REQUIRED',
        503,
        '数据库暂时无法使用事务开通账号，请联系管理员处理。',
      );
    }

    const values: Record<string, unknown> = {
      username,
      nickname: verified.name || username,
    };
    if (verifiedEmail) {
      values.email = verifiedEmail;
    }

    const provisioned = await sequelize.transaction(async (transaction) => {
      const newUser = await usersRepo.create({ values, transaction });
      const userId = requireUserId(newUser);
      if (!defaultRole) return { user: newUser, roleAssigned: null };

      const existingRoles = await collectUserRoleNames(deps.db, newUser, userId, transaction);
      if (existingRoles.has(defaultRole)) return { user: newUser, roleAssigned: null };

      const rolesRepo = deps.db.getRepository('roles');
      if (rolesRepo && !(await rolesRepo.findOne({ filter: { name: defaultRole }, transaction }))) {
        throw new OidcProvisionError(
          'OIDC_DEFAULT_ROLE_UNAVAILABLE',
          503,
          '默认角色尚未配置，暂时无法开通账号，请联系管理员处理。',
        );
      }

      const rolesUsersRepo = deps.db.getRepository('rolesUsers');
      if (rolesUsersRepo) {
        const setAsDefault =
          existingRoles.size === 0 ||
          (existingRoles.size === 1 && existingRoles.has('member'));
        await rolesUsersRepo.create({
          values: {
            userId,
            roleName: defaultRole,
            default: setAsDefault,
          },
          transaction,
        });
      } else if (usersRepo.update) {
        await usersRepo.update({
          filterByTk: userId,
          values: { roles: [...existingRoles, defaultRole] },
          transaction,
        });
      } else {
        throw new Error('NOCOBASE_ROLE_BINDING_UNAVAILABLE');
      }

      return { user: newUser, roleAssigned: defaultRole };
    });
    userRecord = provisioned.user;
    roleAssigned = provisioned.roleAssigned;
  }

  const userId = requireUserId(userRecord);

  // Existing accounts keep their roles. Email-only matches still require a privileged-account check.
  if (matchedByEmailOnly) {
    const existingRoles = await collectUserRoleNames(deps.db, userRecord, userId);
    if (hasPrivilegedRoleOrUsername(userRecord, existingRoles)) {
      throw new OidcProvisionError(
        'OIDC_ADMIN_EMAIL_LINK_FORBIDDEN',
        403,
        '安全策略禁止仅凭邮箱自动关联管理员账号，请联系管理员处理。',
      );
    }
  }

  const token = await signUserSessionToken(deps, userId);

  const userSummary: TicketUserSummary = {
    id: userId,
    username: readRecordString(userRecord, 'username') || username,
    nickname: readRecordString(userRecord, 'nickname') || verified.name || username,
    email: readRecordString(userRecord, 'email') || verifiedEmail,
  };

  return { token, user: userSummary, created, roleAssigned };
}
