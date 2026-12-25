import { canPlmAction } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { userId } from '../../../../workbench-shell/src/shared/notifications';
import { AI_PREREVIEW_STAGE_CODES, type ReviewNodeKey } from '../../shared/ai-prereview';
import {
  DEFAULT_IPD_NODE_REVIEW_ROLES,
  DEFAULT_IPD_REVIEW_ROLES,
  DEFAULT_REQUIRE_FULL_ROLE_SIGNOFF_WITHOUT_REJECT,
  DEFAULT_REVIEWER_CONFLICT_POLICY,
  type IpdActor,
  type IpdPresetRoleReviewers,
  type IpdReviewRoleDef,
  type IpdReviewRolePolicy,
  type IpdRoleReviewerRef,
} from '../../shared/ipd';
import { CONFIG, HISTORY } from '../admin-config/collections';
import { fillAccountIds } from './employee-directory-service';
import {
  assertZeroPiiPayload,
  IpdServiceError,
  parseJsonObject,
  requireCollection,
  runInTransaction,
  toIsoString,
  toPlainRow,
} from './ipd-error';

export const REVIEW_ROLE_POLICY_MODULE = 'ipd_review_role_policy';
export const PROJECT_TEAM_COLLECTION = 'rd_ipd_project_team_members';

const roleKeySchema = z.string().trim().min(1).max(80).regex(/^[a-zA-Z0-9_.:-]+$/);
const roleDefSchema = z.object({
  roleKey: roleKeySchema,
  roleName: z.string().trim().min(1).max(80),
  enabled: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(10000).optional(),
}).strict();

const nodePoliciesSchema = z.record(z.string(), z.array(roleKeySchema).max(64));
const conflictPolicySchema = z.enum(['allow_with_notice', 'strict_block']);

const savePolicyInputSchema = z.object({
  roles: z.array(roleDefSchema).min(1).max(100),
  nodePolicies: nodePoliciesSchema,
  reviewerConflictPolicy: conflictPolicySchema.optional(),
  requireFullRoleSignoffWithoutReject: z.boolean().optional(),
  expectedVersion: z.number().int().nonnegative().max(2147483646).optional(),
}).strict();

function defaultRoles(): IpdReviewRoleDef[] {
  return DEFAULT_IPD_REVIEW_ROLES.map(r => ({ ...r }));
}

function defaultNodePolicies(): Record<ReviewNodeKey, string[]> {
  const out = {} as Record<ReviewNodeKey, string[]>;
  for (const code of AI_PREREVIEW_STAGE_CODES) {
    out[code] = [...DEFAULT_IPD_NODE_REVIEW_ROLES[code]];
  }
  return out;
}

export function canManageReviewRolePolicy(actor: IpdActor): boolean {
  const roles = [actor.role, ...(actor.roles ?? []), ...(actor.authorizedRoles ?? [])]
    .map(r => String(r ?? '').trim())
    .filter(Boolean);
  return canPlmAction('ipd.review.admin', roles);
}

function normalizeStoredPolicy(
  rawPayload: unknown,
  version: number,
): IpdReviewRolePolicy {
  const payload = parseJsonObject<{
    roles?: unknown;
    nodePolicies?: unknown;
    reviewerConflictPolicy?: unknown;
    requireFullRoleSignoffWithoutReject?: unknown;
    updatedAt?: unknown;
    updatedBy?: unknown;
  }>(rawPayload);

  const fallbackRoles = defaultRoles();
  let roles: IpdReviewRoleDef[] = fallbackRoles;
  if (Array.isArray(payload?.roles) && payload.roles.length > 0) {
    const parsedRoles: IpdReviewRoleDef[] = [];
    const seen = new Set<string>();
    payload.roles.forEach((item, idx) => {
      const parsed = roleDefSchema.safeParse(item);
      if (parsed.success && !seen.has(parsed.data.roleKey)) {
        seen.add(parsed.data.roleKey);
        parsedRoles.push({
          roleKey: parsed.data.roleKey,
          roleName: parsed.data.roleName,
          enabled: parsed.data.enabled,
          sortOrder: parsed.data.sortOrder ?? (idx + 1) * 10,
        });
      }
    });
    if (parsedRoles.length > 0) {
      roles = parsedRoles.sort((a, b) => a.sortOrder - b.sortOrder);
    }
  }

  const validKeys = new Set(roles.map(r => r.roleKey));
  const defaults = defaultNodePolicies();
  const storedMap = parseJsonObject<Record<string, unknown>>(payload?.nodePolicies);
  const nodePolicies = {} as Record<ReviewNodeKey, string[]>;
  for (const code of AI_PREREVIEW_STAGE_CODES) {
    const rawList = storedMap?.[code];
    if (Array.isArray(rawList)) {
      const deduped: string[] = [];
      const seen = new Set<string>();
      for (const item of rawList) {
        const key = String(item ?? '').trim();
        if (key && validKeys.has(key) && !seen.has(key)) {
          seen.add(key);
          deduped.push(key);
        }
      }
      nodePolicies[code] = deduped;
    } else {
      nodePolicies[code] = defaults[code].filter(k => validKeys.has(k));
    }
  }

  return {
    version,
    roles,
    nodePolicies,
    reviewerConflictPolicy: conflictPolicySchema.catch(DEFAULT_REVIEWER_CONFLICT_POLICY)
      .parse(payload?.reviewerConflictPolicy),
    requireFullRoleSignoffWithoutReject:
      typeof payload?.requireFullRoleSignoffWithoutReject === 'boolean'
        ? payload.requireFullRoleSignoffWithoutReject
        : DEFAULT_REQUIRE_FULL_ROLE_SIGNOFF_WITHOUT_REJECT,
    updatedAt: typeof payload?.updatedAt === 'string' ? payload.updatedAt : null,
    updatedBy: typeof payload?.updatedBy === 'string' ? payload.updatedBy : null,
  };
}

export async function getReviewRolePolicy(
  db: Database,
  transaction?: unknown,
): Promise<IpdReviewRolePolicy> {
  const configCol = db.getCollection?.(CONFIG);
  if (configCol?.model && typeof configCol.model.findOne === 'function') {
    const row = await configCol.model.findOne({
      where: { module: REVIEW_ROLE_POLICY_MODULE },
      ...(transaction ? { transaction } : {}),
    });
    if (row) {
      const plain = toPlainRow(row);
      return normalizeStoredPolicy(plain.payload, Number(plain.version ?? 0));
    }
  }
  return {
    version: 0,
    roles: defaultRoles(),
    nodePolicies: defaultNodePolicies(),
    reviewerConflictPolicy: DEFAULT_REVIEWER_CONFLICT_POLICY,
    requireFullRoleSignoffWithoutReject: DEFAULT_REQUIRE_FULL_ROLE_SIGNOFF_WITHOUT_REJECT,
    updatedAt: null,
    updatedBy: null,
  };
}

export async function saveReviewRolePolicy(
  db: Database,
  raw: unknown,
  actor: IpdActor,
): Promise<IpdReviewRolePolicy> {
  const actorParsed = userId.safeParse(actor.userId);
  if (!actorParsed.success || !canManageReviewRolePolicy(actor)) {
    throw new IpdServiceError('REVIEW_POLICY_FORBIDDEN', 403, '仅管理员或 PMO 可修改评审角色配置');
  }
  const parsed = savePolicyInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_INPUT',
      400,
      '评审角色配置格式无效：' + (parsed.error.issues[0]?.message ?? '请核对角色字典与节点配置'),
    );
  }
  const input = parsed.data;
  const seenRoleKeys = new Set<string>();
  const normalizedRoles: IpdReviewRoleDef[] = input.roles.map((r, idx) => {
    if (seenRoleKeys.has(r.roleKey)) {
      throw new IpdServiceError('INVALID_INPUT', 400, `角色编码重复：${r.roleKey}`);
    }
    seenRoleKeys.add(r.roleKey);
    assertZeroPiiPayload(r.roleName, '评审角色名称');
    return {
      roleKey: r.roleKey,
      roleName: r.roleName,
      enabled: r.enabled,
      sortOrder: r.sortOrder ?? (idx + 1) * 10,
    };
  });

  const allowedNodeKeys = new Set<string>(AI_PREREVIEW_STAGE_CODES);
  for (const nodeKey of Object.keys(input.nodePolicies)) {
    if (!allowedNodeKeys.has(nodeKey)) {
      throw new IpdServiceError('INVALID_INPUT', 400, `不支持的评审节点：${nodeKey}`);
    }
    for (const rk of input.nodePolicies[nodeKey] ?? []) {
      if (!seenRoleKeys.has(rk)) {
        throw new IpdServiceError('INVALID_INPUT', 400, `节点 ${nodeKey} 引用了未定义的角色：${rk}`);
      }
    }
  }

  const configModel = requireCollection(db, CONFIG).model;
  const historyModel = db.getCollection?.(HISTORY)?.model;
  const actorUid = actorParsed.data;

  return runInTransaction(db, async transaction => {
    const existingRow = await configModel.findOne({
      where: { module: REVIEW_ROLE_POLICY_MODULE },
      transaction,
    });
    const existing = existingRow ? toPlainRow(existingRow) : null;
    const currentVersion = Number(existing?.version ?? 0);
    if (input.expectedVersion !== undefined && input.expectedVersion !== currentVersion) {
      throw new IpdServiceError('VERSION_CONFLICT', 409, '评审角色配置已被更新，请刷新后重试');
    }

    const previous = existing
      ? normalizeStoredPolicy(existing.payload, currentVersion)
      : {
          version: 0,
          roles: defaultRoles(),
          nodePolicies: defaultNodePolicies(),
          reviewerConflictPolicy: DEFAULT_REVIEWER_CONFLICT_POLICY,
          requireFullRoleSignoffWithoutReject: DEFAULT_REQUIRE_FULL_ROLE_SIGNOFF_WITHOUT_REJECT,
          updatedAt: null,
          updatedBy: null,
        };

    const mergedNodePolicies = {} as Record<ReviewNodeKey, string[]>;
    for (const code of AI_PREREVIEW_STAGE_CODES) {
      if (Object.prototype.hasOwnProperty.call(input.nodePolicies, code)) {
        mergedNodePolicies[code] = Array.from(new Set(input.nodePolicies[code] ?? []));
      } else {
        mergedNodePolicies[code] = (previous.nodePolicies[code] ?? []).filter(k => seenRoleKeys.has(k));
      }
    }

    // Older clients omit these fields. Keep the saved choices instead of resetting them.
    const reviewerConflictPolicy = input.reviewerConflictPolicy ?? previous.reviewerConflictPolicy;
    const requireFullRoleSignoffWithoutReject =
      input.requireFullRoleSignoffWithoutReject ?? previous.requireFullRoleSignoffWithoutReject;
    const nextVersion = currentVersion + 1;
    const nowIso = new Date().toISOString();
    const payload = {
      roles: normalizedRoles,
      nodePolicies: mergedNodePolicies,
      reviewerConflictPolicy,
      requireFullRoleSignoffWithoutReject,
      updatedAt: nowIso,
      updatedBy: actorUid,
    };

    if (existing) {
      const [updated] = await configModel.update(
        { version: nextVersion, payload },
        { where: { module: REVIEW_ROLE_POLICY_MODULE, version: currentVersion }, transaction },
      );
      if (updated !== 1) {
        throw new IpdServiceError('VERSION_CONFLICT', 409, '评审角色配置已被更新，请刷新后重试');
      }
    } else {
      await configModel.create(
        { module: REVIEW_ROLE_POLICY_MODULE, version: nextVersion, payload },
        { transaction },
      );
    }

    if (historyModel && typeof historyModel.create === 'function') {
      await historyModel.create(
        {
          module: REVIEW_ROLE_POLICY_MODULE,
          version: nextVersion,
          previous: {
            roles: previous.roles,
            nodePolicies: previous.nodePolicies,
            reviewerConflictPolicy: previous.reviewerConflictPolicy,
            requireFullRoleSignoffWithoutReject: previous.requireFullRoleSignoffWithoutReject,
          },
          payload,
          operation: '保存评审角色配置',
          actor: actorUid,
          time: nowIso,
        },
        { transaction },
      );
    }

    return {
      version: nextVersion,
      roles: normalizedRoles,
      nodePolicies: mergedNodePolicies,
      reviewerConflictPolicy,
      requireFullRoleSignoffWithoutReject,
      updatedAt: nowIso,
      updatedBy: actorUid,
    };
  });
}

export async function resolvePresetRoleReviewers(
  db: Database,
  projectId: string,
  nodeKey: ReviewNodeKey,
  transaction?: unknown,
): Promise<IpdPresetRoleReviewers[]> {
  const policy = await getReviewRolePolicy(db, transaction);
  const roleMap = new Map(policy.roles.map(r => [r.roleKey, r]));
  const nodeRoleKeys = policy.nodePolicies[nodeKey] ?? [];

  const team = await projectRoleMembers(db, projectId, transaction);

  return nodeRoleKeys.map(roleKey => {
    const def = roleMap.get(roleKey);
    const roleName = def?.roleName ?? roleKey;
    const matched: IpdRoleReviewerRef[] = [];
    const seen = new Set<string>();
    for (const member of team) {
      if (member.roleKey !== roleKey && member.roleName !== roleName) continue;
      const { userId: uid, memberId: mid, displayName } = member;
      const dedupeKey = uid ? `u:${uid}` : mid ? `m:${mid}` : `n:${displayName}`;
      if (!displayName || seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      matched.push({ userId: uid, memberId: mid, displayName });
    }
    return {
      roleKey,
      roleName,
      reviewers: matched,
    };
  });
}

export function formatTeamUpdatedAt(value: unknown): string {
  return toIsoString(value);
}

export async function projectRoleMembers(db: Database, projectId: string, transaction?: unknown) {
  const teamCol = db.getCollection?.(PROJECT_TEAM_COLLECTION);
  const teamRows = teamCol?.model && typeof teamCol.model.findAll === 'function'
    ? (await teamCol.model.findAll({
        where: { project_id: projectId },
        order: [['sort_order', 'ASC'], ['id', 'ASC']],
        ...(transaction ? { transaction } : {}),
      })).map(toPlainRow)
    : [];

  const text = (value: unknown) => String(value ?? '').trim();
  return fillAccountIds(db, teamRows.map(row => ({
    roleKey: text(row.role_key), roleName: text(row.role_name),
    userId: text(row.user_id) || null, memberId: text(row.member_id) || null, displayName: text(row.display_name),
  })), transaction);
}
