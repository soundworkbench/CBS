import { canPlmAction } from '../rbac-policy';
import type { IpdActor } from '../../shared/ipd';
import { IpdServiceError } from './ipd-error';

// Workbench write grants do not confer approval or gate-reopening rights.
export function hasNodeWriteRole(actor: IpdActor): boolean {
  return canPlmAction('ipd.node.operate', actor.roles ?? []);
}

export function nodeDomainRoles(actor: IpdActor): Set<string> {
  return new Set([actor.role, ...(actor.roles ?? []), ...(actor.authorizedRoles ?? [])]
    .map(role => role.trim()).filter(role => role && role !== 'root'));
}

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
  const roles = nodeDomainRoles(actor);
  const allowed = hasNodeWriteRole(actor) || roles.has(nodeOwnerRole) || canPlmAction('ipd.node.privileged', [...roles]);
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
