export const CONFLICT_STATES = ['new', 'ack', 'assigned', 'resolved'] as const;
export type ConflictState = typeof CONFLICT_STATES[number];
export type Transition = 'ack' | 'assign' | 'resolve' | 'reject' | 'undo';
export const PROJECTION_TYPES = [
  'rd_project', 'business_case', 'hardware_baseline', 'test_station', 'failure_case',
] as const;
export function isProjectionType(type: string) {
  return (PROJECTION_TYPES as readonly string[]).includes(type);
}
export const ENTITY_TYPES = [
  'product_line',
  'product_model',
  'cbb_module',
  'core_component',
  'industry_scenario',
  'organization',
  'customer',
  'channel',
  'metric_definition',
  ...PROJECTION_TYPES,
] as const;
export type EntityType = typeof ENTITY_TYPES[number];
export const RESOLUTION_ACTIONS = [
  'merge_into_entity',
  'create_master_entity',
  'link_crosswalk',
  'ignore_false_positive',
] as const;
export type ResolutionAction = typeof RESOLUTION_ACTIONS[number];
export type MatchRoute = 'exact_match' | 'conflict' | 'new_entity';
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface OntologyEntity {
  id: string;
  entity_id: string;
  entity_type: EntityType;
  canonical_code: string;
  display_name: string;
  owner_line: string | null;
  status: string;
  attrs_json: JsonObject;
  valid_at: string;
  invalid_at: string | null;
  created_at: string;
  expired_at: string | null;
  provenance_json: JsonObject;
  lock_version: number;
}

export const directoryFields = ['entity_id', 'canonical_code', 'display_name', 'entity_type', 'owner_line', 'status'] as const;
export type DirectoryEntity = Pick<OntologyEntity, typeof directoryFields[number]>;

export interface EntityRelation {
  id: string;
  from_entity_id: string;
  relation_type: string;
  to_entity_id: string;
  attrs_json: JsonObject;
  valid_at: string;
  invalid_at: string | null;
  created_at: string;
  expired_at: string | null;
  provenance_json: JsonObject;
  lock_version: number;
}

export interface SyncRun {
  id: string;
  source_system: string;
  entity_type: EntityType;
  status: 'running' | 'completed' | 'failed';
  watermark_value: string | null;
  scanned_count: number;
  upserted_count: number;
  linked_count: number;
  conflict_count: number;
  error_summary: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface Entity360Relation extends EntityRelation {
  from_display_name: string | null;
  from_canonical_code: string | null;
  to_display_name: string | null;
  to_canonical_code: string | null;
}

export interface Entity360 {
  entity: OntologyEntity;
  crosswalks: Crosswalk[];
  outgoing_relations: Entity360Relation[];
  incoming_relations: Entity360Relation[];
  open_conflicts: Conflict[];
  recent_audit: AuditEntry[];
}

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
  total?: number;
  nextOffset: number | null;
}

export const EVIDENCE_GRADE = ['constitution_proved', 'certified_rule', 'empirical_estimate'] as const;
export type EvidenceGrade = typeof EVIDENCE_GRADE[number];
export type Graded<T> = T & { evidence_grade: EvidenceGrade };

export const NODE_KINDS = ['entity', 'rule', 'metric'] as const;
export interface NodeTarget {
  target_kind: typeof NODE_KINDS[number];
  target_key: string;
}
export interface LockedNode extends NodeTarget {
  id: string;
  lock_reason: string;
  locked_by: string;
  locked_at: string;
  active: boolean;
  lock_version: number;
}
export interface SetNodeLockInput extends NodeTarget {
  lock_reason?: string;
  active: boolean;
  lock_version?: number;
}
export interface ListLockedNodesInput extends Partial<NodeTarget> {
  active?: boolean;
  limit?: number;
  offset?: number;
}
export interface PreviewDraftImpactInput {
  draft_id: string;
}
export interface DraftImpact {
  draft_id: string;
  risk_level: 'low' | 'medium' | 'high';
  locked_targets: Pick<LockedNode, 'target_kind' | 'target_key' | 'lock_reason'>[];
  affected_entities_count: number;
  affected_relations_count: number;
  affected_metrics: Pick<MetricView, 'metric_code' | 'display_name'>[];
  modeled_override_count: number;
  summary: {
    domain_id: string;
    snippet_key: string;
    scope: 'entity' | 'domain';
    layer: KnowledgeLayer;
    affected_metrics_count: number;
    locked_targets_count: number;
  };
}

export type KnowledgeLayer = 'modeled' | 'learned';
export type KnowledgeDraftStatus = 'draft' | 'approved' | 'rejected' | 'archived';
export type KnowledgeFeedbackRefType = 'entity' | 'snippet' | 'metric';
export type DraftReviewAction = 'approve' | 'reject' | 'archive';

export interface KnowledgeSnippet {
  id: string;
  snippet_key: string;
  domain_id: string;
  entity_ref: string | null;
  title: string;
  content: string;
  layer: KnowledgeLayer;
  status: KnowledgeDraftStatus;
  visibility_roles_json: string[];
  provenance_json: JsonObject;
  created_by: string;
  reviewed_by: string | null;
  review_note: string | null;
  superseded_by: string | null;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeCitation {
  ref_type: KnowledgeFeedbackRefType;
  ref_id: string;
  displayName?: string;
  trustTier?: EvidenceGrade | null;
  authorityLevel?: EvidenceGrade | null;
  citations: number;
  usefulCount: number;
  usefulRate: number;
}

export interface StaleKnowledgeSnippet {
  id: string;
  snippet_key: string;
  title: string;
}

export interface KnowledgeHealth {
  pendingDraftCount: number;
  approvedModeledCount: number;
  approvedLearnedCount: number;
  topCited: KnowledgeCitation[];
  frequentlyCorrected: KnowledgeCitation[];
  zeroCitationStale: StaleKnowledgeSnippet[];
}

export interface MetricView {
  id: string;
  metric_code: string;
  display_name: string;
  domain_id: string;
  description: string;
  measure_spec_json: JsonObject;
  allowed_dimensions_json: string[];
  source_view_key: string;
  visibility_roles_json: string[];
  status: 'active' | 'deprecated';
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface MetricQueryRow {
  source_state?: string;
  dimensions: Record<string, string | null>;
  value: number;
}

export interface MetricQueryResult {
  evidence_grade: EvidenceGrade;
  metric_code: string;
  display_name: string;
  dimensions: string[];
  rows: Graded<MetricQueryRow>[];
}

type KnowledgeHit<T> = Graded<T> & { citationCount?: number | null; referenceCount?: number | null };

export interface KnowledgeSearchResult {
  entities: KnowledgeHit<DirectoryEntity>[];
  snippets: KnowledgeHit<KnowledgeSnippet>[];
  metrics: KnowledgeHit<MetricView>[];
  nextOffset: number | null;
}

export interface SearchKnowledgeInput {
  query?: string;
  domain_id?: string;
  limit?: number;
  offset?: number;
}

export interface ProposeDraftInput {
  target_entity_id?: string;
  scope?: 'entity' | 'domain';
  snippet_key: string;
  domain_id: string;
  entity_ref?: string | null;
  title: string;
  content: string;
  visibility_roles_json: string[];
  provenance_json?: JsonObject;
}

export interface ListDraftsInput {
  domain_id?: string;
  limit?: number;
  offset?: number;
}

export interface ReviewDraftInput {
  override_lock?: boolean;
  id: string;
  action: DraftReviewAction;
  lock_version: number;
  review_note?: string | null;
}

export interface SubmitFeedbackInput {
  ref_type: KnowledgeFeedbackRefType;
  ref_id: string;
  tool_name: string;
  useful: boolean;
  note?: string | null;
}

export interface ListKnowledgeHealthInput {
  domain_id?: string;
  limit?: number;
}

export interface ListMetricsInput {
  domain_id?: string;
  limit?: number;
  offset?: number;
}

export interface UpsertMetricViewInput {
  override_lock?: boolean;
  metric_code: string;
  display_name: string;
  domain_id: string;
  description?: string;
  measure_spec_json?: JsonObject;
  allowed_dimensions_json?: string[];
  source_view_key: string;
  visibility_roles_json: string[];
  status?: 'active' | 'deprecated';
  lock_version?: number;
}

export interface QueryMetricInput {
  metric_code: string;
  dimensions?: string[];
}
