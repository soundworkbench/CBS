import type { IpdActor } from '../../shared/ipd';
import { IpdServiceError } from './ipd-error';

const NODE_PRIVILEGED_ROLES: ReadonlySet<string> = new Set([
  'PMO',
  'PDT经理',
  'LPDT',
  'TR评审专家',
]);

// Workbench write grants do not confer approval or gate-reopening rights.
const NODE_WRITERS = new Set(['rd_line_owner', 'rd_pmo', 'rd_admin', 'rd_member', 'admin', 'root']);

export function hasNodeWriteRole(actor: IpdActor): boolean {
  return actor.roles?.some(role => NODE_WRITERS.has(role)) ?? false;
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
  const allowed = hasNodeWriteRole(actor) || Array.from(nodeDomainRoles(actor)).some(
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
