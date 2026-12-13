import organization from '../../shared/default-organization.json';

function lineConstraint(column: 'view' | 'product_line', field: 'view' | 'code') {
  const values = organization.lines.map(line => line[field]);
  if (!values.length || new Set(values).size !== values.length ||
      values.some(value => !/^[a-zA-Z0-9_-]{1,64}$/.test(value))) {
    throw new Error('Invalid planning line configuration');
  }
  return column + " IN ('" + values.join("', '") + "')";
}

export const planningSchema = 'planning';

type Kind = 'text' | 'integer' | 'bigInt' | 'boolean' | 'jsonb' | 'date' | 'dateOnly';
type Field = { kind: Kind; nullable?: boolean; defaultSql?: string; identity?: boolean };
type Fields = Record<string, Field>;
type Index = { fields: string[]; unique?: boolean };

const field = (kind: Kind, defaultSql?: string): Field => ({ kind, defaultSql });
const text = field('text');
const int = field('integer');
const bigint = field('bigInt');
const timestamp = field('date');
const now = field('date', 'CURRENT_TIMESTAMP');
const json = field('jsonb');
const array = field('jsonb', "'[]'::jsonb");
const object = field('jsonb', "'{}'::jsonb");
const zero = field('bigInt', '0');
const empty = field('text', "''");
const id: Field = { kind: 'bigInt', identity: true };
const optional = (value: Field): Field => ({ ...value, nullable: true });
const index = (...fields: string[]): Index => ({ fields });
const unique = (...fields: string[]): Index => ({ fields, unique: true });
const section = { scope: text, section_number: text };
const version = { revision: zero, ops: array, updated_at: now, updated_by: optional(text) };
const versionAudit = {
  union_id: text, actor_name: text, mode: text, before_ops: json, after_ops: json,
  revision: bigint, created_at: now,
};

function definition<Name extends string>(name: Name, key: string[], columns: Fields, indexes: Index[] = [], checks: string[] = []) {
  const primary = key.length === 1 ? key[0] : '_row_id';
  const fields: Fields = key.length === 1 ? columns : { _row_id: id, ...columns };
  return { name, key, primary, columns, fields, indexes: key.length === 1 ? indexes : [unique(...key), ...indexes], checks };
}

export const tables = [
  definition('planning_lines', ['line_id'], {
    line_id: text, record_id: text, product_line_id: optional(text), name: text, aliases: array,
    covered_product_line_ids: array, status: text, position: int, is_active: field('boolean', 'true'),
    source_records: array, line_values: optional(json), mcp_index: optional(json), mcp_plan: optional(json),
  }, [unique('record_id'), index('is_active', 'status', 'position')], [
    "status IN ('active', 'company', 'archived', 'sales', 'research', 'function')",
    "(status IN ('company', 'sales', 'research', 'function')) = (product_line_id IS NULL)",
  ]),
  definition('plan_line_owners', ['product_line_id', 'union_id'], { product_line_id: text, union_id: text }, [index('union_id')]),
  definition('plan_provider_editors', ['provider', 'union_id'], { provider: text, union_id: text }, [index('union_id')]),
  definition('plan_line_owner_state', ['product_line_id'], {
    product_line_id: text, revision: zero, confirmed_sections: array, question_answers: object,
    market_positions: object, updated_at: now, planning_confirmed_sections: array,
  }, [], ['revision >= 0']),
  definition('plan_line_owner_audit', ['id'], {
    id, product_line_id: text, union_id: text, actor_name: text, operation: text,
    section_number: text, row_ids: array, before_value: json, after_value: json,
    revision: bigint, created_at: now,
  }, [index('product_line_id', 'created_at')]),
  definition('plan_sections', ['scope', 'section_number'], {
    ...section, title: text, kind: text, stage: text, group_name: text, position: int, tables: array,
    guidance_markdown: text, providers: array, deadline: optional(field('dateOnly')), status: text,
    source_type: text, source_url: optional(text), source_path: text, source_hash: text, updated_at: now,
  }),
  definition('plan_section_methods', ['scope', 'section_number'], {
    ...section, title: text, topic_ids: array, sources: array, questions_markdown: empty,
    thinking_markdown: empty, criteria_markdown: empty, mistakes_markdown: empty,
    related_markdown: empty, position: int, updated_at: now,
  }),
  definition('plan_method_topics', ['topic_id'], {
    topic_id: text, name: text, scopes: array, sources: array, body_markdown: text, position: int, updated_at: now,
  }),
  definition('plan_section_revisions', ['revision_id'], {
    revision_id: id, change_hash: text, ...section, before_body: optional(json), after_body: json,
    source_hash: text, created_at: now,
  }, [unique('change_hash', 'scope', 'section_number')]),
  definition('plan_section_statuses', ['product_line_id', 'section_number'], {
    product_line_id: text, ...section, status: text, updated_at: now,
  }, [index('scope', 'section_number')]),
  definition('plan_table_contents', ['line_id', 'scope', 'section_number', 'table_index'], {
    line_id: text, ...section, table_index: int, revision: zero, rows: array, updated_at: now,
  }, [], ['table_index BETWEEN 0 AND 31', 'revision >= 0', "jsonb_typeof(rows) = 'array'"]),
  definition('plan_table_content_audit', ['id'], {
    id, line_id: text, ...section, table_index: int, source: text, union_id: optional(text), actor_name: text,
    operation: text, before_value: json, after_value: json, revision: bigint, batch_id: optional(text), created_at: now,
  }, [index('line_id', 'scope', 'section_number', 'table_index', 'revision')]),
  definition('plan_items', ['record_id', 'business_key'], {
    record_id: text, kind: text, business_key: text, position: int, body: json, key_order: json,
  }, [unique('record_id', 'kind', 'position')], ['position >= 0']),
  definition('plan_working_versions', ['kind', 'legacy_id'], {
    kind: text, legacy_id: bigint, record_id: optional(text), product_line_id: optional(text), union_id: optional(text),
    credential_id: optional(text), stage: optional(text), status: optional(text), resolution_note: optional(text),
    body: json, created_at: now, workflow_execution_id: optional(bigint),
  }, [index('record_id', 'created_at'), index('product_line_id', 'status')], ["kind IN ('draft', 'snapshot')"]),
  definition('plan_assets', ['kind', 'legacy_key'], {
    kind: text, legacy_key: text, title: text, markdown: optional(text), updated_by: optional(text),
    updated_at: now, created_at: optional(timestamp), uploaded_by: optional(text), table_key: optional(text),
    template_scope: optional(text), product_line_id: optional(text), unit_id: optional(text),
    content_type: optional(text), size_bytes: optional(int), sha256: optional(text), status: optional(text),
    processing_note: optional(text), transfer_status: optional(text), upload_request_id: optional(text),
    attachment_id: optional(bigint), projection: optional(json),
  }, [index('product_line_id', 'template_scope', 'updated_at')], ["kind IN ('document', 'attachment', 'compatibility')"]),
  definition('plan_architecture_versions', ['line_id', 'view'], {
    line_id: text, view: text, ...version, baseline: optional(json),
  }, [], [lineConstraint('view', 'view'), 'revision >= 0']),
  definition('plan_architecture_audit', ['id'], { id, line_id: text, view: text, ...versionAudit }, [index('line_id', 'view', 'revision')]),
  definition('plan_catalog_versions', ['line_id', 'product_line'], {
    line_id: text, product_line: text, ...version, baseline: optional(json),
  }, [], [lineConstraint('product_line', 'code'), 'revision >= 0']),
  definition('plan_catalog_audit', ['id'], { id, line_id: text, product_line: text, ...versionAudit }, [index('line_id', 'product_line', 'revision')]),
  definition('base_sync_runs', ['id'], {
    id, table_id: text, started_at: timestamp, finished_at: now, api_total: optional(int),
    fetched_rows: field('integer', '0'), status: text, error_summary: optional(text),
  }, [index('table_id', 'finished_at')], ["status IN ('ok', 'failed')"]),
  definition('base_sync_records', ['table_id', 'record_id'], {
    table_id: text, record_id: text, fields: json, run_id: bigint,
  }, [index('run_id')], ["jsonb_typeof(fields) = 'object'"]),
  definition('base_unit_map', ['business_unit'], {
    business_unit: text, kind: text, line_id: optional(text), position: int,
  }, [], ["kind IN ('line', 'research', 'function', 'sales')", "(kind = 'line') = (line_id IS NOT NULL)"]),
  definition('plan_credentials', ['id'], {
    id: text, union_id: text, label: empty, token_hash: text, created_at: now, revoked_at: optional(timestamp),
  }, [unique('token_hash')], ["token_hash ~ '^[0-9a-f]{64}$'", "btrim(union_id) <> ''"]),
  definition('plan_call_logs', ['id'], {
    id, credential_id: optional(text), union_id: optional(text), tool: text, status: text,
    duration_ms: optional(int), error_code: optional(text), created_at: now,
  }, [index('credential_id', 'created_at')], ["status IN ('success', 'error', 'denied')", 'duration_ms >= 0']),
] as const;

export type Table = typeof tables[number];
export const quote = (identifier: string) => '"' + identifier.replaceAll('"', '""') + '"';
export const relation = (name: string) => `${quote(planningSchema)}.${quote(name)}`;

export const planningCollections = tables.map((table) => ({
  name: table.name,
  tableName: table.name,
  schema: planningSchema,
  autoGenId: false,
  timestamps: false,
  createdAt: false,
  updatedAt: false,
  filterTargetKey: table.primary,
  fields: Object.entries(table.fields).map(([name, config]) => ({
    name,
    type: config.kind === 'dateOnly' ? 'dateOnly' : config.kind,
    primaryKey: name === table.primary,
    allowNull: !!config.nullable,
    autoIncrement: !!config.identity,
  })),
  indexes: table.indexes.map((item, i) => ({ ...item, name: `${table.name}_w1_${i + 1}` })),
}));
