import { fixedRoles, policyAllows, policyRoles } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import {
  STANDARD_WORKBENCH_ROLES,
  isForbiddenPrivilegedRole,
  normalizeStandardRole,
  type AccessMemberRecord,
  type AccessMemberRolesUpdateInput,
  type AccessMemberRolesUpdateResult,
  type AccessMembersListResponse,
  type StandardWorkbenchRole,
} from '../../shared/access-control/index';
import { isPostgresDb } from '../sap-plm-service';
import { SENSITIVE_CONTACT_TEXT } from '../part-selector/projection';
import {
  AccessControlError,
  buildTxOpts,
  clampPagination,
  parseOptionalNumericId,
  parseSafeEntityId,
  redactSensitivePiiText,
  runInAccessTransaction,
  sanitizePlainText,
  toNullableIsoTimestamp,
  toPlainRow,
  type AccessControlActor,
} from './errors';
import { appendAccessAuditLog, loadAuditPrivacy } from './audit-log-service';

const PROTECTED_HOST_ROLES = fixedRoles('protectedHost');

/**
 * Fixed PostgreSQL transaction advisory lock keys serializing role-governance writes
 * across concurrent connections/replicas so the last two `rd_builder` admins can never
 * be revoked concurrently.
 */
export const ACCESS_ROLE_GOVERNANCE_LOCK_NS = 227201;
export const ACCESS_ROLE_GOVERNANCE_LOCK_KEY = 1001;

let roleGovernanceMutexTail: Promise<void> = Promise.resolve();

async function withInProcessRoleGovernanceMutex<T>(fn: () => Promise<T>): Promise<T> {
  const prev = roleGovernanceMutexTail;
  let release!: () => void;
  roleGovernanceMutexTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export interface AccessMembersListFilter {
  role?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

function maskUsernameForDisplay(rawUsername: unknown, userId: string): string {
  const cleaned = sanitizePlainText(String(rawUsername ?? '')).slice(0, 120);
  if (!cleaned) return `user_${userId}`;
  return redactSensitivePiiText(cleaned);
}

function memberDisplayName(nickname: unknown, username: string): string {
  const name = typeof nickname === 'string'
    ? sanitizePlainText(nickname.replace(/[\p{Cc}\p{Cf}]/gu, ''))
    : '';
  const safeName = name && !SENSITIVE_CONTACT_TEXT.test(name.normalize('NFKC')) ? name : username;
  return Array.from(safeName).slice(0, 64).join('').trimEnd();
}

function extractSafeEmployeeNo(userRow: Record<string, any>): string | null {
  const raw = userRow.employee_no ?? userRow.employeeNo ?? null;
  if (typeof raw !== 'string') return null;
  const cleaned = sanitizePlainText(raw).slice(0, 64);
  if (!cleaned) return null;
  return redactSensitivePiiText(cleaned);
}

function deriveMemberStatus(userRow: Record<string, any>): 'active' | 'disabled' {
  const rawStatus = String(userRow.status ?? '').trim().toLowerCase();
  if (
    rawStatus === 'disabled' ||
    rawStatus === 'inactive' ||
    rawStatus === 'locked' ||
    userRow.disabled === true ||
    userRow.is_active === false ||
    userRow.isActive === false
  ) {
    return 'disabled';
  }
  return 'active';
}

async function loadAllUsers(db: Database, tx?: unknown): Promise<Array<Record<string, any>>> {
  const txOpts = buildTxOpts(tx);
  const usersCol = db.getCollection?.('users');
  if (usersCol?.model && typeof usersCol.model.findAll === 'function') {
    const rows = await usersCol.model.findAll({ ...txOpts });
    return (Array.isArray(rows) ? rows : []).map(toPlainRow);
  }
  const usersRepo = typeof db.getRepository === 'function' ? db.getRepository('users') : null;
  if (usersRepo && typeof usersRepo.find === 'function') {
    const rows = await usersRepo.find({ ...txOpts });
    return (Array.isArray(rows) ? rows : []).map(toPlainRow);
  }
  throw new AccessControlError(
    'USERS_COLLECTION_UNAVAILABLE',
    503,
    'NocoBase 原生用户表 users 不可用，无法读取成员台账',
  );
}

async function findSingleUser(
  db: Database,
  userId: string,
  tx?: unknown,
): Promise<Record<string, any> | null> {
  const txOpts = buildTxOpts(tx);
  const numericId = parseOptionalNumericId(userId);
  const candidates: Array<string | number> = numericId !== null ? [numericId, userId] : [userId];

  const usersCol = db.getCollection?.('users');
  if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
    for (const id of candidates) {
      const found = await usersCol.model.findOne({ where: { id }, ...txOpts });
      if (found) return toPlainRow(found);
    }
    return null;
  }
  const usersRepo = typeof db.getRepository === 'function' ? db.getRepository('users') : null;
  if (usersRepo && typeof usersRepo.findOne === 'function') {
    for (const id of candidates) {
      const found = await usersRepo.findOne({ filterByTk: id, ...txOpts });
      if (found) return toPlainRow(found);
    }
    return null;
  }
  throw new AccessControlError(
    'USERS_COLLECTION_UNAVAILABLE',
    503,
    'NocoBase 原生用户表 users 不可用',
  );
}

async function loadAllRoleBindings(
  db: Database,
  tx?: unknown,
): Promise<Array<{ userId: string; roleName: string; isDefault: boolean }>> {
  const txOpts = buildTxOpts(tx);
  let rawRows: unknown[] = [];

  const rolesUsersCol = db.getCollection?.('rolesUsers');
  if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
    const rows = await rolesUsersCol.model.findAll({ ...txOpts });
    rawRows = Array.isArray(rows) ? rows : [];
  } else {
    const rolesUsersRepo =
      typeof db.getRepository === 'function' ? db.getRepository('rolesUsers') : null;
    if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
      const rows = await rolesUsersRepo.find({ ...txOpts });
      rawRows = Array.isArray(rows) ? rows : [];
    } else {
      throw new AccessControlError(
        'ROLES_USERS_UNAVAILABLE',
        503,
        'NocoBase 原生角色关联表 rolesUsers 不可用',
      );
    }
  }

  const bindings: Array<{ userId: string; roleName: string; isDefault: boolean }> = [];
  for (const row of rawRows) {
    const plain = toPlainRow(row);
    const uid = plain.userId ?? plain.user_id;
    const roleName = String(plain.roleName ?? plain.role_name ?? '').trim();
    if (uid !== undefined && uid !== null && String(uid).trim() && roleName) {
      bindings.push({
        userId: String(uid).trim(),
        roleName,
        isDefault: Boolean(plain.default),
      });
    }
  }
  return bindings;
}

async function removeUserRoleBinding(
  db: Database,
  userId: string,
  roleName: string,
  tx: unknown,
): Promise<void> {
  const txOpts = buildTxOpts(tx);
  const numericId = parseOptionalNumericId(userId);
  const idCandidates: Array<string | number> = numericId !== null ? [numericId, userId] : [userId];

  const rolesUsersCol = db.getCollection?.('rolesUsers');
  if (rolesUsersCol?.model && typeof rolesUsersCol.model.destroy === 'function') {
    for (const uid of idCandidates) {
      const removed = await rolesUsersCol.model.destroy({
        where: { userId: uid, roleName },
        ...txOpts,
      });
      if (Number(removed) > 0) return;
    }
    for (const uid of idCandidates) {
      const removed = await rolesUsersCol.model.destroy({
        where: { user_id: uid, role_name: roleName },
        ...txOpts,
      });
      if (Number(removed) > 0) return;
    }
    return;
  }

  const rolesUsersRepo =
    typeof db.getRepository === 'function' ? db.getRepository('rolesUsers') : null;
  if (rolesUsersRepo && typeof rolesUsersRepo.destroy === 'function') {
    await rolesUsersRepo.destroy({
      filter: { userId: numericId ?? userId, roleName },
      ...txOpts,
    });
    return;
  }

  throw new AccessControlError(
    'ROLES_USERS_WRITE_UNAVAILABLE',
    503,
    'rolesUsers 数据表不支持删除角色绑定操作',
  );
}

async function addUserRoleBinding(
  db: Database,
  userId: string,
  roleName: StandardWorkbenchRole,
  isDefault: boolean,
  tx: unknown,
): Promise<void> {
  const txOpts = buildTxOpts(tx);
  const numericId = parseOptionalNumericId(userId);
  const storedUserId = numericId ?? userId;

  const rolesUsersCol = db.getCollection?.('rolesUsers');
  if (rolesUsersCol?.model && typeof rolesUsersCol.model.create === 'function') {
    await rolesUsersCol.model.create(
      {
        userId: storedUserId,
        roleName,
        default: isDefault,
      },
      txOpts,
    );
    return;
  }

  const rolesUsersRepo =
    typeof db.getRepository === 'function' ? db.getRepository('rolesUsers') : null;
  if (rolesUsersRepo && typeof rolesUsersRepo.create === 'function') {
    await rolesUsersRepo.create({
      values: {
        userId: storedUserId,
        roleName,
        default: isDefault,
      },
      ...txOpts,
    });
    return;
  }

  throw new AccessControlError(
    'ROLES_USERS_WRITE_UNAVAILABLE',
    503,
    'rolesUsers 数据表不支持写入角色绑定操作',
  );
}

export async function listMentionCandidates(db: Database, currentUserId: string) {
  const bindings = await loadAllRoleBindings(db);
  const eligible = new Set(bindings.filter(b => normalizeStandardRole(b.roleName)?.startsWith('rd_'))
    .map(b => b.userId));
  eligible.delete(currentUserId);
  const users = await loadAllUsers(db);
  return users.flatMap(user => {
    const userId = String(user.id ?? '');
    if (!eligible.has(userId) || deriveMemberStatus(user) !== 'active') return [];
    return [{ userId, displayName: memberDisplayName(user.nickname, maskUsernameForDisplay(user.username, userId)) }];
  });
}

export async function listAccessMembers(
  db: Database,
  filter: AccessMembersListFilter = {},
): Promise<AccessMembersListResponse> {
  const [userRows, roleBindings] = await Promise.all([
    loadAllUsers(db),
    loadAllRoleBindings(db),
  ]);

  const bindingsByUser = new Map<string, string[]>();
  for (const b of roleBindings) {
    const list = bindingsByUser.get(b.userId) ?? [];
    list.push(b.roleName);
    bindingsByUser.set(b.userId, list);
  }

  const roleCounts: Record<StandardWorkbenchRole, number> = {
    rd_builder: 0,
    rd_pmo: 0,
    plm_admin: 0,
    doc_control: 0,
    rd_member: 0,
    rd_viewer: 0,
  };

  const allMembers: AccessMemberRecord[] = [];
  for (const u of userRows) {
    const rawId = u.id !== undefined && u.id !== null ? String(u.id).trim() : '';
    if (!rawId) continue;

    const rawUserRoles = bindingsByUser.get(rawId) ?? [];
    const stdSet = new Set<StandardWorkbenchRole>();
    let hasProtectedHostRole = false;

    for (const r of rawUserRoles) {
      if (PROTECTED_HOST_ROLES.has(r.toLowerCase())) {
        hasProtectedHostRole = true;
      }
      const std = normalizeStandardRole(r);
      if (std) stdSet.add(std);
    }

    const orderedRoles = STANDARD_WORKBENCH_ROLES.filter((code) => stdSet.has(code));
    for (const role of orderedRoles) {
      roleCounts[role] += 1;
    }

    const username = maskUsernameForDisplay(u.username, rawId);
    allMembers.push({
      userId: rawId,
      username,
      displayName: memberDisplayName(u.nickname, username),
      employeeNo: extractSafeEmployeeNo(u),
      roles: orderedRoles,
      hasProtectedHostRole,
      status: deriveMemberStatus(u),
      lastLoginAt: toNullableIsoTimestamp(
        u.last_login_at ?? u.lastLoginAt ?? u.updated_at ?? u.updatedAt,
      ),
      createdAt: toNullableIsoTimestamp(u.created_at ?? u.createdAt),
    });
  }

  const roleFilterRaw = filter.role?.trim() || '';
  const roleFilter = roleFilterRaw ? normalizeStandardRole(roleFilterRaw) : null;
  const statusFilter = filter.status?.trim().toLowerCase() || '';
  const searchFilter = filter.search?.trim().toLowerCase() || '';

  let filtered = allMembers;
  if (roleFilter) {
    filtered = filtered.filter((m) => m.roles.includes(roleFilter));
  }
  if (statusFilter === 'active' || statusFilter === 'disabled') {
    filtered = filtered.filter((m) => m.status === statusFilter);
  }
  if (searchFilter) {
    filtered = filtered.filter(
      (m) =>
        m.userId.toLowerCase().includes(searchFilter) ||
        m.displayName.toLowerCase().includes(searchFilter) ||
        m.username.toLowerCase().includes(searchFilter) ||
        (m.employeeNo && m.employeeNo.toLowerCase().includes(searchFilter)),
    );
  }

  filtered.sort((a, b) => {
    const aNum = parseOptionalNumericId(a.userId) ?? Number.MAX_SAFE_INTEGER;
    const bNum = parseOptionalNumericId(b.userId) ?? Number.MAX_SAFE_INTEGER;
    return aNum - bNum || a.userId.localeCompare(b.userId);
  });

  const { page, pageSize, offset } = clampPagination(filter.page, filter.pageSize);
  const pagedItems = filtered.slice(offset, offset + pageSize);

  return {
    items: pagedItems,
    total: filtered.length,
    page,
    pageSize,
    roleCounts,
  };
}

export async function updateAccessMemberRoles(
  db: Database,
  input: AccessMemberRolesUpdateInput,
  actor: AccessControlActor,
): Promise<AccessMemberRolesUpdateResult> {
  const targetUserId = parseSafeEntityId(input.userId, '成员用户 ID');
  if (!Array.isArray(input.roles)) {
    throw new AccessControlError('INVALID_ROLES_PAYLOAD', 400, 'roles 字段必须为角色名称数组');
  }

  const targetStandardSet = new Set<StandardWorkbenchRole>();
  for (const rawRole of input.roles) {
    const roleStr = String(rawRole ?? '').trim();
    if (!roleStr) continue;
    if (isForbiddenPrivilegedRole(roleStr)) {
      throw new AccessControlError(
        'PRIVILEGED_ROLE_FORBIDDEN',
        403,
        '安全护栏严禁通过权限治理台授予或变更宿主特权角色 root / admin',
        { forbiddenRole: roleStr.toLowerCase() },
      );
    }
    const normalized = normalizeStandardRole(roleStr);
    if (!normalized) {
      throw new AccessControlError(
        'INVALID_WORKBENCH_ROLE',
        400,
        `角色「${roleStr}」不在研发工作台标准 6 角色白名单内`,
        { allowedRoles: [...STANDARD_WORKBENCH_ROLES], invalidRole: roleStr },
      );
    }
    targetStandardSet.add(normalized);
  }

  return withInProcessRoleGovernanceMutex(() =>
    runInAccessTransaction(db, async (tx) => {
      // Serialize concurrent role-governance transactions at PostgreSQL level before reading bindings
      if (isPostgresDb(db) && typeof db.sequelize?.query === 'function') {
        await db.sequelize.query(
          `SELECT pg_advisory_xact_lock(${ACCESS_ROLE_GOVERNANCE_LOCK_NS}, ${ACCESS_ROLE_GOVERNANCE_LOCK_KEY})`,
          buildTxOpts(tx),
        );
      }

      const userRow = await findSingleUser(db, targetUserId, tx);
      if (!userRow) {
        throw new AccessControlError(
          'MEMBER_NOT_FOUND',
          404,
          `未找到用户 ID 为 ${targetUserId} 的成员记录`,
        );
      }

      const allBindings = await loadAllRoleBindings(db, tx);

      // Re-verify caller still holds rd_builder/admin inside the serialized lock
      const actorStillAuthorized = allBindings.some(
        (b) =>
          b.userId === actor.userId &&
          policyAllows([b.roleName.trim().toLowerCase()], 'access.manage'),
      );
      if (!actorStillAuthorized) {
        throw new AccessControlError(
          'FORBIDDEN',
          403,
          '当前操作人治理权限已失效，拒绝执行角色变更',
          { requiredRoles: [...policyRoles('access.manage')] },
        );
      }

      const privacy = await loadAuditPrivacy(db, tx);
      const reason = privacy.validateReason(input.reason);
      const targetBindings = allBindings.filter((b) => b.userId === targetUserId);

    const beforeStdSet = new Set<StandardWorkbenchRole>();
    const existingRawNames = new Set<string>();
    let hasExistingDefault = false;

    for (const b of targetBindings) {
      existingRawNames.add(b.roleName);
      if (b.isDefault) hasExistingDefault = true;
      const std = normalizeStandardRole(b.roleName);
      if (std) beforeStdSet.add(std);
    }

    // Anti-self-lockout guard: NEVER allow removing `rd_builder` from the last `rd_builder`
    if (beforeStdSet.has('rd_builder') && !targetStandardSet.has('rd_builder')) {
      const builderUserIds = new Set<string>();
      for (const b of allBindings) {
        if (b.roleName.trim().toLowerCase() === 'rd_builder') {
          builderUserIds.add(b.userId);
        }
      }
      if (builderUserIds.size <= 1) {
        throw new AccessControlError(
          'LAST_RD_BUILDER_LOCKOUT',
          409,
          '防自锁护栏拦截：系统至少需保留一名系统管理员（rd_builder），严禁移除最后一名系统管理员权限',
          { targetUserId, remainingBuilderCount: builderUserIds.size },
        );
      }
    }

    // Never touch root/admin or non-workbench host roles; only mutate the 6 standard roles (+ legacy pmo)
    const rawNamesToRemove: string[] = [];
    for (const rawName of existingRawNames) {
      if (PROTECTED_HOST_ROLES.has(rawName.toLowerCase())) continue;
      const std = normalizeStandardRole(rawName);
      if (!std) continue;
      if (!targetStandardSet.has(std)) {
        rawNamesToRemove.push(rawName);
      } else if (rawName.toLowerCase() === 'pmo') {
        // Canonicalize legacy `pmo` alias into `rd_pmo`
        rawNamesToRemove.push(rawName);
      }
    }

    const stdRolesToAdd: StandardWorkbenchRole[] = [];
    for (const stdRole of STANDARD_WORKBENCH_ROLES) {
      if (!targetStandardSet.has(stdRole)) continue;
      if (!existingRawNames.has(stdRole)) {
        stdRolesToAdd.push(stdRole);
      }
    }

    for (const rawName of rawNamesToRemove) {
      await removeUserRoleBinding(db, targetUserId, rawName, tx);
    }

    let defaultAssigned = hasExistingDefault;
    for (const stdRole of stdRolesToAdd) {
      await addUserRoleBinding(db, targetUserId, stdRole, !defaultAssigned, tx);
      defaultAssigned = true;
    }

    const beforeRoles = STANDARD_WORKBENCH_ROLES.filter((r) => beforeStdSet.has(r));
    const afterRoles = STANDARD_WORKBENCH_ROLES.filter((r) => targetStandardSet.has(r));
    const addedRoles = afterRoles.filter((r) => !beforeStdSet.has(r));
    const removedRoles = beforeRoles.filter((r) => !targetStandardSet.has(r));

    const eventType =
      removedRoles.length > 0 && addedRoles.length === 0 ? 'role_revoked' : 'role_assigned';

    const auditLogId = await appendAccessAuditLog(
      db,
      {
        eventType,
        actor,
        targetUserId,
        targetIdentifier: `user:${targetUserId}`,
        beforeJson: { roles: beforeRoles },
        afterJson: { roles: afterRoles, addedRoles, removedRoles },
        reason: reason || (eventType === 'role_revoked' ? '回收标准角色' : '调整标准角色'),
      },
      tx,
      privacy,
    );

      return {
        userId: targetUserId,
        roles: afterRoles,
        addedRoles,
        removedRoles,
        auditLogId,
      };
    }),
  );
}
