import type { IpdTaskRecord } from '../../shared/ipd-ops/index';
import { IpdOpsServiceError } from './errors';

export const MAX_WBS_DEPTH = 16;

export function computeAncestorDepth(
  tasksById: Map<number, Pick<IpdTaskRecord, 'id' | 'parentTaskId'>>,
  startParentId: number | null,
): number {
  let depth = 0;
  let cursor = startParentId;
  const seen = new Set<number>();
  while (cursor !== null) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    depth += 1;
    if (depth > MAX_WBS_DEPTH) return depth;
    const node = tasksById.get(cursor);
    cursor = node ? node.parentTaskId : null;
  }
  return depth;
}

function computeSubtreeHeight(
  tasksById: Map<number, Pick<IpdTaskRecord, 'id' | 'parentTaskId'>>,
  rootId: number,
): number {
  const childrenMap = new Map<number, number[]>();
  for (const t of tasksById.values()) {
    if (t.parentTaskId !== null) {
      const list = childrenMap.get(t.parentTaskId) ?? [];
      list.push(t.id);
      childrenMap.set(t.parentTaskId, list);
    }
  }
  const walk = (id: number, seen: Set<number>): number => {
    const kids = childrenMap.get(id) ?? [];
    let maxH = 0;
    for (const k of kids) {
      if (seen.has(k)) continue;
      const next = new Set(seen);
      next.add(k);
      maxH = Math.max(maxH, 1 + walk(k, next));
    }
    return maxH;
  };
  return walk(rootId, new Set([rootId]));
}

/**
 * Pure cycle & depth validator for parent-child WBS reparenting.
 * Rejects self-parenting and ancestor cycles with 400 TASK_CYCLE_DETECTED,
 * and excessive nesting with 400 TASK_DEPTH_EXCEEDED.
 */
export function assertNoTaskCycle(
  tasksById: Map<number, Pick<IpdTaskRecord, 'id' | 'parentTaskId'>>,
  taskId: number,
  proposedParentId: number | null,
): void {
  if (proposedParentId === null) return;
  if (proposedParentId === taskId) {
    throw new IpdOpsServiceError(
      'TASK_CYCLE_DETECTED',
      400,
      `任务 #${taskId} 不能将自身设为父任务`,
      { taskId, proposedParentId },
    );
  }

  const visited = new Set<number>([taskId]);
  let cursor: number | null = proposedParentId;
  let ancestorHops = 0;

  while (cursor !== null) {
    if (visited.has(cursor)) {
      throw new IpdOpsServiceError(
        'TASK_CYCLE_DETECTED',
        400,
        `检测到 WBS 父子循环依赖（任务 #${taskId} -> 父任务 #${proposedParentId}）`,
        { taskId, proposedParentId, cycleNodeId: cursor },
      );
    }
    visited.add(cursor);
    ancestorHops += 1;
    if (ancestorHops > MAX_WBS_DEPTH) {
      throw new IpdOpsServiceError(
        'TASK_DEPTH_EXCEEDED',
        400,
        `WBS 任务层级超过最大限制（${MAX_WBS_DEPTH} 层）`,
        { taskId, proposedParentId, maxDepth: MAX_WBS_DEPTH },
      );
    }
    const parent = tasksById.get(cursor);
    cursor = parent ? parent.parentTaskId : null;
  }

  const subtreeHeight = computeSubtreeHeight(tasksById, taskId);
  if (ancestorHops + subtreeHeight > MAX_WBS_DEPTH) {
    throw new IpdOpsServiceError(
      'TASK_DEPTH_EXCEEDED',
      400,
      `调整父任务后 WBS 层级将超过最大限制（${MAX_WBS_DEPTH} 层）`,
      { taskId, proposedParentId, maxDepth: MAX_WBS_DEPTH },
    );
  }
}
