export const CONFLICT_STATES = ['new', 'ack', 'assigned', 'resolved'] as const;
export type ConflictState = typeof CONFLICT_STATES[number];
export type Transition = 'ack' | 'assign' | 'resolve' | 'reject' | 'undo';
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface ConflictEvidence {
  entity_type: string;
  conflict_kind: 'time_varying' | 'fixed';
  candidate_a_urn: string;
  candidate_b_urn: string;
  match_probability: number;
  waterfall_weights_json: Record<string, number>;
  provenance_json: JsonObject;
}

export interface Conflict extends ConflictEvidence {
  id: string;
  state: ConflictState;
  statement_hash: string;
  assignee_role: string | null;
  created_by_user_id: string;
  decided_by_user_id: string | null;
  decision_action: 'resolve' | 'reject' | null;
  resolution_payload_json: JsonObject | null;
  lock_version: number;
}

export interface Crosswalk {
  id: string;
  urn: string;
  entity_id: string;
  entity_type: string;
  source_system: string;
  native_id: string;
  is_primary: boolean;
}

export interface AuditEntry {
  seq_id: string;
  action_name: string;
  actor_user_id: string;
  target_entity_type: string;
  target_entity_id: string;
  before_json: Json;
  after_json: Json;
  decision_trace_json: JsonObject;
  prev_hash: string | null;
  entry_hash: string;
}

export interface Page<T> {
  items: T[];
  nextOffset: number | null;
}
