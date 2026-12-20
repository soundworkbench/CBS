import type { DraftImpact, JsonObject, LockedNode, NodeTarget } from '../contracts';
import { ActionError, ROLE, type Actor } from './authorization';
import { TABLE } from './collections';
import { scanRows, type Reader } from './store';

type LockedTarget = DraftImpact['locked_targets'][number];

export async function activeLocks(reader: Reader, target_kind: NodeTarget['target_kind'], keys: Set<string>) {
  const locks: LockedTarget[] = [];
  const values = [...keys];
  for (let i = 0; i < values.length; i += 500) {
    const where = { target_kind, target_key: values.slice(i, i + 500), active: true };
    for await (const { target_key, lock_reason } of scanRows<LockedNode>(reader, TABLE.lockedNodes, where)) {
      locks.push({ target_kind, target_key, lock_reason });
    }
  }
  return locks;
}

export function checkLocks(actor: Actor, locks: LockedTarget[], override: boolean): JsonObject {
  const first = locks[0];
  if (!first) return {};
  if (!override || !actor.roles.includes(ROLE.admin)) {
    throw new ActionError(409, `Locked ${first.target_kind} ${first.target_key}: ${first.lock_reason}`);
  }
  return { override_lock: true, locked_targets: locks.map(({ target_kind, target_key }) => ({ target_kind, target_key })) };
}
