import type { Database } from '@nocobase/database';
import { CRM_ROLES, ROLE_LABELS } from '../shared/roles';
import { extractSqlRows } from './db-adapter';

const sqlTypes = {
  string: 'VARCHAR(255)',
  text: 'TEXT',
  bigInt: 'BIGINT',
  integer: 'INTEGER',
  jsonb: 'JSONB',
  boolean: 'BOOLEAN',
  date: 'TIMESTAMPTZ',
};

type ColumnType = keyof typeof sqlTypes;

export interface CrmIndexSpec {
  name: string;
  fields: string[];
  unique?: boolean;
  where?: string;
}

export interface CrmFieldSpec {
  name: string;
  type: ColumnType;
  allowNull: boolean;
  sqlType?: string;
  defaultSql?: string;
  references?: string;
}

export interface CrmCollectionSpec {
  name: string;
  title: string;
  tableName: string;
  createdAt: boolean;
  updatedAt: boolean;
  primaryKeyName?: string;
  indexes: CrmIndexSpec[];
  fields: CrmFieldSpec[];
}

function collection(
  name: string,
  title: string,
  columns: Record<string, ColumnType>,
  indexes: CrmIndexSpec[],
): CrmCollectionSpec {
  return {
    name, title, tableName: name, createdAt: false, updatedAt: false, indexes,
    fields: Object.entries(columns).map(([fieldName, type]) => ({ name: fieldName, type, allowNull: false })),
  };
}

// Batch 1 collections (frozen: 4 tables, 7 indexes).
export const CRM_BASE_COLLECTIONS: CrmCollectionSpec[] = [
  collection('crm_user_scope_ext', '销售成员范围', {
    user_id: 'bigInt', region: 'string', org_path: 'string', team_id: 'string',
    product_lines: 'jsonb', enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_user_scope_ext_user_id', fields: ['user_id'], unique: true },
    { name: 'idx_crm_user_scope_ext_region', fields: ['region'] },
  ]),
  collection('crm_org_norm_rules', '组织归一规则', {
    pattern: 'string', region: 'string', dept_id: 'string', enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_org_norm_pattern_region', fields: ['pattern', 'region'], unique: true },
    { name: 'idx_crm_org_norm_dept_id', fields: ['dept_id'] },
  ]),
  collection('crm_routing_rules', '线索分派规则', {
    code: 'string', type: 'string', priority: 'integer', conditions: 'jsonb',
    target: 'jsonb', enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_routing_rules_code', fields: ['code'], unique: true },
    { name: 'idx_crm_routing_rules_type_prio', fields: ['type', 'priority'] },
  ]),
  collection('crm_pool_rules', '公海策略', {
    policy_code: 'string', protection_days: 'integer', claim_quota: 'integer',
    enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_pool_rules_policy_code', fields: ['policy_code'], unique: true },
  ]),
];

// Batch 2 Phase 1A collections: 2 PG16 lead tables with explicit lowercase <= 29B indexes.
export const CRM_LEAD_COLLECTIONS: CrmCollectionSpec[] = [
  {
    name: 'crm_leads',
    title: '销售线索',
    tableName: 'crm_leads',
    createdAt: false,
    updatedAt: false,
    primaryKeyName: 'pk_crm_leads',
    fields: [
      { name: 'lead_code', type: 'string', sqlType: 'VARCHAR(64)', allowNull: false },
      { name: 'phone_normalized', type: 'string', sqlType: 'VARCHAR(32)', allowNull: true },
      { name: 'phone_raw', type: 'string', sqlType: 'VARCHAR(64)', allowNull: true },
      { name: 'terminal_company', type: 'string', sqlType: 'VARCHAR(255)', allowNull: true },
      { name: 'terminal_contact', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'caller_company', type: 'string', sqlType: 'VARCHAR(255)', allowNull: true },
      { name: 'caller_contact', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'caller_role', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'unknown'" },
      { name: 'brand_model_specified', type: 'boolean', allowNull: false, defaultSql: 'FALSE' },
      { name: 'source', type: 'string', sqlType: 'VARCHAR(64)', allowNull: false, defaultSql: "'其他'" },
      { name: 'source_channel', type: 'string', sqlType: 'VARCHAR(64)', allowNull: true },
      { name: 'intent_summary', type: 'text', allowNull: true },
      { name: 'score', type: 'integer', allowNull: false, defaultSql: '0' },
      { name: 'score_grade', type: 'string', sqlType: 'VARCHAR(8)', allowNull: false, defaultSql: "'C'" },
      { name: 'score_factors', type: 'jsonb', allowNull: false, defaultSql: "'[]'::jsonb" },
      { name: 'registry_status', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'unverified'" },
      { name: 'registry_snapshot', type: 'jsonb', allowNull: true },
      { name: 'dedup_status', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'clean'" },
      { name: 'dedup_summary', type: 'jsonb', allowNull: true },
      { name: 'region_code', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'product_line', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'department', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'team', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'leader_id', type: 'bigInt', allowNull: true },
      { name: 'owner_id', type: 'bigInt', allowNull: true },
      { name: 'created_by', type: 'bigInt', allowNull: false },
      { name: 'status', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'pending_triage'" },
      { name: 'stage', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'pending_triage'" },
      { name: 'next_step', type: 'text', allowNull: true },
      { name: 'next_follow_up_at', type: 'date', allowNull: true },
      { name: 'last_activity_at', type: 'date', allowNull: false, defaultSql: 'NOW()' },
      { name: 'external_ref', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'deal_id', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'version', type: 'integer', allowNull: false, defaultSql: '1' },
      { name: 'created_at', type: 'date', allowNull: false, defaultSql: 'NOW()' },
      { name: 'updated_at', type: 'date', allowNull: false, defaultSql: 'NOW()' },
    ],
    indexes: [
      { name: 'uq_crm_leads_lead_code', fields: ['lead_code'], unique: true },
      { name: 'uq_crm_leads_phone_normalized', fields: ['phone_normalized'], unique: true },
      { name: 'idx_crm_leads_scope_status', fields: ['region_code', 'product_line', 'status', 'owner_id'] },
    ],
  },
  {
    name: 'crm_lead_events',
    title: '线索事件时间轴',
    tableName: 'crm_lead_events',
    createdAt: false,
    updatedAt: false,
    primaryKeyName: 'pk_crm_lead_events',
    fields: [
      { name: 'lead_id', type: 'bigInt', allowNull: false, references: 'crm_leads(id)' },
      { name: 'kind', type: 'string', sqlType: 'VARCHAR(64)', allowNull: false },
      { name: 'event_key', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'recording_id', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'actor_id', type: 'bigInt', allowNull: false },
      { name: 'payload', type: 'jsonb', allowNull: false, defaultSql: "'{}'::jsonb" },
      { name: 'sync_status', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'local_only'" },
      { name: 'sync_result', type: 'jsonb', allowNull: true },
      { name: 'created_at', type: 'date', allowNull: false, defaultSql: 'NOW()' },
    ],
    indexes: [
      { name: 'uq_crm_lead_events_event_key', fields: ['event_key'], unique: true },
      { name: 'uq_crm_lead_events_recording', fields: ['recording_id'], unique: true },
      { name: 'uq_crm_lead_events_conversion', fields: ['lead_id'], unique: true, where: "kind = 'convert'" },
      { name: 'idx_crm_lead_events_timeline', fields: ['lead_id', 'created_at'] },
    ],
  },
];

export const CRM_COLLECTIONS: CrmCollectionSpec[] = [
  ...CRM_BASE_COLLECTIONS,
  ...CRM_LEAD_COLLECTIONS,
];

function buildIndexSql(tableName: string, index: CrmIndexSpec): string {
  const base = 'CREATE ' + (index.unique ? 'UNIQUE ' : '') +
    'INDEX IF NOT EXISTS ' + index.name + ' ON ' + tableName + ' (' + index.fields.join(', ') + ')';
  return index.where ? base + ' WHERE ' + index.where : base;
}

function buildColumnSql(field: CrmFieldSpec): string {
  const parts = [field.name, field.sqlType ?? sqlTypes[field.type]];
  if (!field.allowNull) parts.push('NOT NULL');
  if (field.defaultSql !== undefined) parts.push('DEFAULT ' + field.defaultSql);
  if (field.references) parts.push('REFERENCES ' + field.references);
  return parts.join(' ');
}

function buildCollectionDdl(spec: CrmCollectionSpec): string[] {
  const idColumn = spec.primaryKeyName
    ? 'id BIGSERIAL CONSTRAINT ' + spec.primaryKeyName + ' PRIMARY KEY'
    : 'id BIGSERIAL PRIMARY KEY';
  return [
    'CREATE TABLE IF NOT EXISTS ' + spec.name + ' (' + idColumn + ', ' +
      spec.fields.map(buildColumnSql).join(', ') + ')',
    ...spec.indexes.map(index => buildIndexSql(spec.name, index)),
  ];
}

export function buildCrmDdlStatements(): string[] {
  return CRM_COLLECTIONS.flatMap(buildCollectionDdl);
}

export function buildLeadUniqueIndexStatements(): Array<{ table: string; index: CrmIndexSpec; sql: string }> {
  return CRM_LEAD_COLLECTIONS.flatMap(table =>
    table.indexes
      .filter(index => index.unique)
      .map(index => ({ table: table.name, index, sql: buildIndexSql(table.name, index) })),
  );
}

function verifyIndexDefinition(table: string, index: CrmIndexSpec, indexdef: string): boolean {
  const normalized = indexdef.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!normalized.startsWith('create unique index ' + index.name + ' on ')) return false;
  if (!normalized.includes(table + ' using ')) return false;
  for (const field of index.fields) {
    if (!normalized.includes('(' + field) && !normalized.includes(', ' + field)) return false;
  }
  if (index.where) {
    const whereIndex = normalized.indexOf(' where ');
    if (whereIndex < 0) return false;
    const predicate = normalized.slice(whereIndex);
    if (!predicate.includes('kind') || !predicate.includes("'convert'")) return false;
  } else if (normalized.includes(' where ')) {
    return false;
  }
  return true;
}

/**
 * Upgrade-time and write-before guard: ensures all unique indexes on crm_leads
 * and crm_lead_events exist via CREATE UNIQUE INDEX IF NOT EXISTS and verifies
 * their live definitions in pg_indexes.
 */
export async function ensureLeadUniqueIndexes(
  db: Database,
  transaction?: object,
  options: { requireCatalogRows?: boolean } = {},
): Promise<void> {
  const required = buildLeadUniqueIndexStatements();
  for (const item of required) {
    await db.sequelize.query(item.sql, transaction ? { transaction } : undefined);
  }
  const raw = await db.sequelize.query(
    "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename IN ('crm_leads', 'crm_lead_events')",
    transaction ? { transaction } : undefined,
  );
  if (raw === undefined && !options.requireCatalogRows) return;
  const rows = extractSqlRows(raw);
  const defs = new Map<string, string>();
  for (const row of rows) {
    if (typeof row.indexname === 'string' && typeof row.indexdef === 'string') {
      defs.set(row.indexname, row.indexdef);
    }
  }
  for (const { table, index } of required) {
    const def = defs.get(index.name);
    if (!def || !verifyIndexDefinition(table, index, def)) {
      throw Object.assign(new Error('CRM_SCHEMA_GUARD_FAILED: ' + index.name), {
        status: 500,
        code: 'CRM_SCHEMA_GUARD_FAILED',
      });
    }
  }
}

export async function ensureCrmSchema(db: Database) {
  await db.sequelize.transaction(async transaction => {
    for (const sql of buildCrmDdlStatements()) await db.sequelize.query(sql, { transaction });
    await ensureLeadUniqueIndexes(db, transaction);
    const roles = db.getRepository('roles');
    for (const name of CRM_ROLES) {
      if (await roles.findOne({ filter: { name }, transaction })) continue;
      await roles.create({
        values: { name, title: ROLE_LABELS[name], default: false, allowConfigure: false, allowNewMenu: false },
        transaction,
      });
    }
  });
}
