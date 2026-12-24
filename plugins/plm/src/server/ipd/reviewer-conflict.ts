import type { Database } from '@nocobase/database';
import {
  formatReviewerConflict,
  type IpdReviewerConflictDisclosure,
  type IpdReviewerConflictReason,
  type IpdRoleAssessment,
} from '../../shared/ipd';
import { sanitizeEmployeeDisplayName } from './employee-directory-service';
import { IpdServiceError, requireCollection, toPlainRow } from './ipd-error';

/** Account keys as stored by either string or numeric id columns. */
export function accountKeys(ids: readonly string[]) {
  return [...ids, ...ids.map(Number).filter(Number.isSafeInteger)];
}

/** Prefers the account name, then the name submitted with the role, then the account number. */
export async function reviewerNames(db: Database, ids: readonly string[],
  roles: readonly IpdRoleAssessment[], transaction?: unknown) {
  const names = new Map(ids.map(id => [id, '账号 ' + id]));
  if (!ids.length) return names;
  for (const ref of roles.flatMap(role => role.reviewers)) {
    if (ref.userId && ref.displayName && names.has(ref.userId)) names.set(ref.userId, ref.displayName);
  }
  const model = requireCollection(db, 'users').model;
  if (model.rawAttributes && !('nickname' in model.rawAttributes)) return names;
  const users = await model.findAll({ where: { id: accountKeys(ids) }, attributes: ['id', 'nickname'], transaction });
  for (const user of users.map(toPlainRow)) {
    const name = sanitizeEmployeeDisplayName(user.nickname);
    if (name && names.has(String(user.id))) names.set(String(user.id), name);
  }
  return names;
}

export async function collectReviewerConflicts(db: Database, input: {
  sources: Record<IpdReviewerConflictReason, readonly unknown[]>;
  assignedIds: readonly string[];
  roles: readonly IpdRoleAssessment[];
}, transaction: unknown): Promise<IpdReviewerConflictDisclosure[]> {
  const reasons = new Map<string, IpdReviewerConflictReason[]>();
  for (const reason of ['initiator', 'deliverable_uploader', 'veto_checker'] as const) {
    for (const id of new Set(input.sources[reason].map(value => String(value ?? '').trim()))) {
      if (id) reasons.set(id, [...(reasons.get(id) ?? []), reason]);
    }
  }
  const reviewers = new Set([...input.roles.flatMap(role => role.reviewerIds), ...input.assignedIds]);
  const ids = [...reviewers].filter(id => reasons.has(id));
  const names = await reviewerNames(db, ids, input.roles, transaction);
  return ids.map(userId => {
    const roles = input.roles.filter(role => role.reviewerIds.includes(userId));
    return {
      userId,
      displayName: names.get(userId)!,
      reasons: reasons.get(userId)!,
      roleKeys: roles.map(role => role.roleKey),
      roleNames: roles.map(role => role.roleName),
    };
  });
}

export function reviewerConflictError(conflictDisclosures: IpdReviewerConflictDisclosure[]) {
  return new IpdServiceError('REVIEWER_CONFLICT', 409,
    '存在职责冲突，请调整对应角色评审人：' + conflictDisclosures.map(formatReviewerConflict).join('、'),
    { conflictDisclosures });
}
