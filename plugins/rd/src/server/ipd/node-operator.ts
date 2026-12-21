import type { IpdActor } from '../../shared/ipd';
import { IpdServiceError } from './ipd-error';

const NODE_PRIVILEGED_ROLES: ReadonlySet<string> = new Set([
  'PMO',
  'PDT经理',
  'LPDT',
  'TR评审专家',
]);

export function assertAuthenticatedNodeOperator(
  actor: IpdActor,
  nodeOwnerRole: string,
  actionLabel: string,
): string {
  const userId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!userId) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHENTICATED',
      403,
      `${actionLabel}需要有效的已认证内部用户标识（userId 不可为空）`,
    );
  }
  const roles = new Set<string>(
    [actor.role, ...(actor.authorizedRoles ?? [])].map((r) => r.trim()).filter((r) => r && r !== 'root'),
  );
  const allowed = Array.from(roles).some(
    (r) => (nodeOwnerRole && r === nodeOwnerRole) || NODE_PRIVILEGED_ROLES.has(r),
  );
  if (!allowed) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHORIZED',
      403,
      `角色「${actor.role}」无权对责任角色为「${nodeOwnerRole || '未指定'}」的节点执行${actionLabel}`,
      { actorRole: actor.role, nodeOwnerRole },
    );
  }
  return userId;
}
