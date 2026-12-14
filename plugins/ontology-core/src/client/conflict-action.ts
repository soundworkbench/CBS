import type { Conflict, Transition } from '../contracts';
import type { WorkbenchApi } from './host-api';
import type { Decision } from './DirectDecision';

export type Session = { actor: { id: string; roles: string[] }; confirmationRequired: boolean };

export function available(row: Conflict, session?: Session): Transition[] {
  if (!session) return [];
  const { id, roles } = session.actor;
  const isSteward = roles.some(role => role === 'root' || role === 'ontology_steward');
  const system = row.created_by_user_id.startsWith('system:') ||
    row.provenance_json.submitted_by_role === 'ontology_integration';
  const assigned = (isSteward || roles.includes('ontology_reviewer')) &&
    ((row.assignee_role && roles.includes(row.assignee_role)) || (system && (roles.includes('root') || !row.assignee_role)));
  if (row.state === 'new' && isSteward) return ['ack'];
  if (row.state === 'ack' && isSteward) return ['assign'];
  if (row.state === 'assigned' && assigned && row.created_by_user_id !== id) return ['resolve', 'reject'];
  if (row.state === 'resolved' && assigned && row.decided_by_user_id === id) return ['undo'];
  return [];
}

// Bind the whole operation (including subsequent rows) to the initiating login.
export function conflictWriter(api: WorkbenchApi, session: Session) {
  const viewer = api.viewer?.();
  const current = () => api.viewer?.() === viewer && !api.signedOut?.() &&
    (!viewer || (!viewer.signal.aborted && viewer.isCurrent()));

  async function apply(row: Conflict, transition: Transition, resolution?: Decision | { reason: string }, role?: string) {
    if (!current() || !available(row, session).includes(transition)) return;
    const payload = {
      id: row.id, lock_version: row.lock_version, statement_hash: row.statement_hash, transition,
      ...(transition === 'assign' && { assignee_role: role }),
      ...(resolution && { resolution_payload_json: resolution }),
    };
    let confirmation: string | undefined;
    if (session.confirmationRequired) {
      const response = await api.call<{ token: string }>('issueConfirmation', { operation: 'applyConflictAction', payload });
      if (!current() || !response?.token) return;
      confirmation = response.token;
    }
    const saved = await api.call<Conflict>('applyConflictAction', { payload, ...(confirmation && { confirmation }) });
    if (!current() || saved?.id !== row.id || saved.lock_version !== row.lock_version + 1) return;
    if ((transition === 'resolve' || transition === 'reject') &&
        (saved.state !== 'resolved' || saved.decision_action !== transition)) return;
    return saved;
  }

  return { current, apply };
}
