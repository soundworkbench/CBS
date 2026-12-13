import type { Conflict, JsonObject } from '../contracts';
import { ActionError, requireRole, ROLE, type Actor } from './authorization';
import { digest } from './integrity';
import type { MutationPayload } from './validation';

type Input = MutationPayload<'applyConflictAction'>;

export function isSystemConflict(row: Pick<Conflict, 'created_by_user_id' | 'provenance_json'>): boolean {
  return row.created_by_user_id.startsWith('system:') ||
    row.provenance_json?.submitted_by_role === ROLE.integration;
}

export function conflictTransition(actor: Actor, row: Conflict, input: Input): Conflict {
  if (row.lock_version !== input.lock_version || row.statement_hash !== input.statement_hash ||
    row.statement_hash !== statementHash(row)) {
    throw new ActionError(409, 'Evidence or decision changed. Reload before continuing');
  }

  const systemOwned = isSystemConflict(row);
  const next = { ...row, lock_version: row.lock_version + 1 };
  switch (input.transition) {
    case 'ack':
      requireRole(actor, ROLE.steward, ROLE.admin);
      if (row.state === 'new') return { ...next, state: 'ack' };
      break;
    case 'assign':
      requireRole(actor, ROLE.steward, ROLE.admin);
      if (row.state === 'ack') return { ...next, state: 'assigned', assignee_role: input.assignee_role };
      break;
    case 'resolve':
    case 'reject':
      requireRole(actor, ROLE.reviewer, ROLE.steward, ROLE.admin);
      if (row.created_by_user_id === actor.id) {
        throw new ActionError(403, 'The submitter cannot decide this conflict');
      }
      if (!systemOwned) {
        if (!row.assignee_role || !actor.roles.includes(row.assignee_role)) {
          throw new ActionError(403, 'The assigned role must decide this conflict');
        }
        if (row.state === 'assigned') {
          return {
            ...next, state: 'resolved', decision_action: input.transition, decided_by_user_id: actor.id,
            resolution_payload_json: input.resolution_payload_json as JsonObject,
          };
        }
      } else {
        const roleAllowed = actor.roles.includes(ROLE.admin) ||
          !row.assignee_role ||
          actor.roles.includes(row.assignee_role);
        if (!roleAllowed) {
          throw new ActionError(403, 'The assigned role must decide this conflict');
        }
        if (row.state === 'assigned' || row.state === 'new' || row.state === 'ack') {
          return {
            ...next, state: 'resolved', decision_action: input.transition, decided_by_user_id: actor.id,
            resolution_payload_json: input.resolution_payload_json as JsonObject,
          };
        }
      }
      break;
    case 'undo':
      requireRole(actor, ROLE.reviewer, ROLE.steward, ROLE.admin);
      if (row.state === 'resolved') {
        const roleAllowed = systemOwned
          ? (actor.roles.includes(ROLE.admin) || !row.assignee_role || actor.roles.includes(row.assignee_role))
          : Boolean(row.assignee_role && actor.roles.includes(row.assignee_role));
        if (row.decided_by_user_id !== actor.id || !roleAllowed) {
          throw new ActionError(403, 'Only the decision maker in the assigned role may undo the decision');
        }
        return { ...next, state: 'assigned', decided_by_user_id: null, decision_action: null, resolution_payload_json: null };
      }
  }
  throw new ActionError(409, 'This decision is unavailable in the current state');
}

export function statementHash(row: Pick<Conflict, 'entity_type' | 'conflict_kind' | 'candidate_a_urn' |
  'candidate_b_urn' | 'match_probability' | 'waterfall_weights_json' | 'provenance_json'>) {
  const { entity_type, conflict_kind, candidate_a_urn, candidate_b_urn, match_probability,
    waterfall_weights_json, provenance_json } = row;
  return digest({ entity_type, conflict_kind, candidate_a_urn, candidate_b_urn, match_probability,
    waterfall_weights_json, provenance_json });
}
