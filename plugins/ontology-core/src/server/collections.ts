interface Field {
  name: string;
  type: string;
  allowNull?: boolean;
  primaryKey?: boolean;
  unique?: boolean;
  autoIncrement?: boolean;
  defaultValue?: string | number | boolean;
  length?: number;
}
interface Index {
  name: string;
  fields: string[];
  unique?: boolean;
}

export const TABLE = {
  models: 'ont_product_models',
  links: 'ont_product_sku_links',
  crosswalk: 'ont_entity_urn_crosswalk',
  conflicts: 'ont_entity_conflict_queue',
  audit: 'ont_action_audit_logs',
  confirmations: 'ont_mcp_confirmations',
  entities: 'ont_entities',
  relations: 'ont_entity_relations',
  syncRuns: 'ont_sync_runs',
  snippets: 'ont_knowledge_snippets',
  feedback: 'ont_knowledge_feedback',
  metrics: 'ont_metric_views',
  lockedNodes: 'ont_locked_nodes',
} as const;
export type TableName = typeof TABLE[keyof typeof TABLE];
export const NATIVE_COLLECTIONS = new Set<string>(Object.values(TABLE));

const field = (name: string, type = 'string', allowNull = false): Field => ({ name, type, allowNull });
const id = (): Field => ({ ...field('id', 'uuid'), primaryKey: true });
const hash = (name: string, nullable = false): Field => ({ ...field(name, 'string', nullable), length: 64 });
const urn = (name: string): Field => ({ ...field(name), length: 255 });
const version = (): Field => ({ ...field('lock_version', 'integer'), defaultValue: 0 });
const temporal = () => [
  field('valid_at', 'date'), field('invalid_at', 'date', true),
  field('created_at', 'date'), field('expired_at', 'date', true),
];
const provenance = () => field('provenance_json', 'json');
const index = (name: string, ...fields: string[]): Index => ({ name, fields });
const unique = (name: string, ...fields: string[]): Index => ({ name, fields, unique: true });

function collection(name: TableName, fields: Field[], indexes: Index[] = []) {
  return {
    name,
    tableName: name,
    autoGenId: false,
    timestamps: false,
    createdAt: false,
    updatedAt: false,
    fields,
    indexes,
  };
}

export const ONTOLOGY_COLLECTIONS = [
  collection(TABLE.models, [
    id(), field('entity_id', 'uuid'), field('sap_code', 'string', true),
    field('planning_node_key', 'string', true), field('rd_product_tree_key', 'string', true),
    field('model_code'), field('product_line'), field('status'), ...temporal(), provenance(), version(),
  ], [unique('ont_model_revision', 'entity_id', 'lock_version'), index('ont_model_active', 'entity_id', 'expired_at'),
    index('ont_model_sap', 'sap_code'), index('ont_model_planning', 'planning_node_key'),
    index('ont_model_rd', 'rd_product_tree_key'), index('ont_model_code', 'model_code')]),
  collection(TABLE.links, [
    id(), field('model_id', 'uuid'), field('source_system'), field('source_sku'),
    field('sap_code', 'string', true), field('match_confidence', 'double'), field('match_method'),
    provenance(), ...temporal(),
  ], [index('ont_sku_model', 'model_id', 'expired_at'), index('ont_sku_source', 'source_system', 'source_sku', 'expired_at'),
    index('ont_sku_sap', 'sap_code')]),
  collection(TABLE.crosswalk, [
    id(), { ...urn('urn'), unique: true }, field('entity_id', 'uuid'), field('entity_type'),
    field('source_system'), field('native_id'), field('is_primary', 'boolean'),
  ], [index('ont_urn_entity', 'entity_type', 'entity_id'), unique('ont_urn_native_id', 'entity_type', 'source_system', 'native_id')]),
  collection(TABLE.conflicts, [
    id(), { ...field('state'), defaultValue: 'new' }, field('conflict_kind'), field('entity_type'),
    urn('candidate_a_urn'), urn('candidate_b_urn'), field('match_probability', 'double'),
    field('waterfall_weights_json', 'json'), provenance(), hash('statement_hash'),
    field('assignee_role', 'string', true), field('created_by_user_id'),
    field('decided_by_user_id', 'string', true), field('decision_action', 'string', true),
    field('resolution_payload_json', 'json', true), version(),
  ], [index('ont_conflict_facets', 'state', 'entity_type', 'conflict_kind'), index('ont_conflict_statement', 'statement_hash')]),
  collection(TABLE.audit, [
    { ...field('seq_id', 'bigInt'), primaryKey: true },
    field('action_name'), field('actor_user_id'), field('target_entity_type'), field('target_entity_id'),
    field('before_json', 'json', true), field('after_json', 'json', true), field('decision_trace_json', 'json'),
    hash('prev_hash', true), { ...hash('entry_hash'), unique: true },
  ], [index('ont_audit_target', 'target_entity_type', 'target_entity_id', 'seq_id')]),
  collection(TABLE.confirmations, [
    { ...hash('token_hash'), primaryKey: true }, field('owner_id'), field('operation'), field('target_ref'),
    hash('payload_hash'), field('expires_at', 'date'), field('consumed_at', 'date', true), field('status'),
  ], [index('ont_confirmation_expiry', 'owner_id', 'status', 'expires_at')]),
  collection(TABLE.entities, [
    id(), field('entity_id', 'uuid'), field('entity_type'), field('canonical_code'),
    field('display_name'), field('owner_line', 'string', true), field('status'),
    field('attrs_json', 'json'), ...temporal(), provenance(), version(),
  ], [
    unique('ont_entity_revision', 'entity_id', 'lock_version'),
    index('ont_entity_active', 'entity_id', 'expired_at'),
    index('ont_entity_type_code', 'entity_type', 'canonical_code', 'expired_at'),
  ]),
  collection(TABLE.relations, [
    id(), field('from_entity_id', 'uuid'), field('relation_type'), field('to_entity_id', 'uuid'),
    field('attrs_json', 'json'), ...temporal(), provenance(), version(),
  ], [
    index('ont_rel_from', 'from_entity_id', 'relation_type', 'expired_at'),
    index('ont_rel_to', 'to_entity_id', 'relation_type', 'expired_at'),
  ]),
  collection(TABLE.syncRuns, [
    id(), field('source_system'), field('entity_type'), field('status'),
    field('watermark_value', 'string', true),
    { ...field('scanned_count', 'integer'), defaultValue: 0 },
    { ...field('upserted_count', 'integer'), defaultValue: 0 },
    { ...field('linked_count', 'integer'), defaultValue: 0 },
    { ...field('conflict_count', 'integer'), defaultValue: 0 },
    field('error_summary', 'string', true),
    field('started_at', 'date'), field('finished_at', 'date', true),
  ], [
    index('ont_sync_source_type', 'source_system', 'entity_type', 'started_at'),
  ]),
  collection(TABLE.snippets, [
    id(), field('snippet_key'), field('layer'), field('status'), field('domain_id'),
    field('entity_ref', 'string', true), field('title'), field('content', 'text'),
    field('visibility_roles_json', 'json'), provenance(), field('created_by'),
    field('reviewed_by', 'string', true), field('review_note', 'text', true),
    field('superseded_by', 'uuid', true), version(), field('created_at', 'date'), field('updated_at', 'date'),
  ], [
    index('ont_snippet_domain', 'status', 'layer', 'domain_id'),
    index('ont_snippet_key', 'snippet_key', 'status'),
    index('ont_snippet_entity', 'entity_ref', 'status'),
  ]),
  collection(TABLE.feedback, [
    id(), field('ref_type'), field('ref_id'), field('tool_name'), field('useful', 'boolean'),
    field('actor_user_id'), field('note', 'text', true), field('created_at', 'date'),
  ], [index('ont_feedback_ref', 'ref_type', 'ref_id', 'created_at')]),
  collection(TABLE.metrics, [
    id(), { ...field('metric_code'), unique: true }, field('display_name'), field('domain_id'),
    field('description', 'text'), field('measure_spec_json', 'json'), field('allowed_dimensions_json', 'json'),
    field('source_view_key'), field('visibility_roles_json', 'json'), field('status'), version(),
    field('created_at', 'date'), field('updated_at', 'date'),
  ], [index('ont_metric_domain', 'domain_id', 'status')]),
  collection(TABLE.lockedNodes, [
    id(), field('target_kind'), field('target_key'), { ...field('lock_reason'), length: 500 },
    field('locked_by'), field('locked_at', 'date'), { ...field('active', 'boolean'), defaultValue: true }, version(),
  ], [unique('ont_locked_target', 'target_kind', 'target_key')]),
];
