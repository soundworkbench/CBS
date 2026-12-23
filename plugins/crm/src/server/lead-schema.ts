import type { Database } from '@nocobase/database';

export interface LeadIndexSpec {
  name: string;
  fields: string[];
  unique?: boolean;
  where?: string;
}

export interface LeadCollectionSpec {
  name: string;
  title: string;
  tableName: string;
  createdAt: boolean;
  updatedAt: boolean;
  primaryKeyName: string;
  fields: Array<{ name: string; type: string; sqlType: string; allowNull: boolean; defaultSql?: string }>;
  indexes: LeadIndexSpec[];
}

export const CRM_LEAD_COLLECTIONS: LeadCollectionSpec[] = [
  {
    name: 'crm_leads',
    title: '销售线索',
    tableName: 'crm_leads',
    createdAt: false,
    updatedAt: false,
    primaryKeyName: 'pk_crm_leads',
    fields: [
      { name: 'lead_code', type: 'string', sqlType: 'VARCHAR(64)', allowNull: false },
      { name: 'company_name', type: 'string', sqlType: 'VARCHAR(255)', allowNull: false },
      { name: 'company_name_manual', type: 'boolean', sqlType: 'BOOLEAN', allowNull: false, defaultSql: 'FALSE' },
      { name: 'contact_name', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'phone_raw', type: 'string', sqlType: 'VARCHAR(64)', allowNull: true },
      { name: 'phone_normalized', type: 'string', sqlType: 'VARCHAR(32)', allowNull: true },
      { name: 'email', type: 'string', sqlType: 'VARCHAR(255)', allowNull: true },
      { name: 'wechat', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'source_channel', type: 'string', sqlType: 'VARCHAR(64)', allowNull: false },
      { name: 'source_detail', type: 'string', sqlType: 'VARCHAR(255)', allowNull: true },
      { name: 'intent_summary', type: 'text', sqlType: 'TEXT', allowNull: true },
      { name: 'next_followup_at', type: 'date', sqlType: 'TIMESTAMPTZ', allowNull: true },
      { name: 'low_confidence_fields', type: 'jsonb', sqlType: 'JSONB', allowNull: false, defaultSql: "'[]'::jsonb" },
      { name: 'attachments', type: 'jsonb', sqlType: 'JSONB', allowNull: false, defaultSql: "'[]'::jsonb" },
      { name: 'registry_status', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'unverified'" },
      { name: 'registry_snapshot', type: 'jsonb', sqlType: 'JSONB', allowNull: true },
      { name: 'dedup_summary', type: 'jsonb', sqlType: 'JSONB', allowNull: true },
      { name: 'score_total', type: 'integer', sqlType: 'INTEGER', allowNull: false, defaultSql: '0' },
      { name: 'score_grade', type: 'string', sqlType: 'VARCHAR(8)', allowNull: false, defaultSql: "'C'" },
      { name: 'score_factors', type: 'jsonb', sqlType: 'JSONB', allowNull: false, defaultSql: "'[]'::jsonb" },
      { name: 'region_code', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'product_line', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'department', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'team', type: 'string', sqlType: 'VARCHAR(80)', allowNull: false },
      { name: 'leader_id', type: 'bigInt', sqlType: 'BIGINT', allowNull: true },
      { name: 'owner_id', type: 'bigInt', sqlType: 'BIGINT', allowNull: true },
      { name: 'owner_manual', type: 'boolean', sqlType: 'BOOLEAN', allowNull: false, defaultSql: 'FALSE' },
      { name: 'proxy_from_owner_id', type: 'bigInt', sqlType: 'BIGINT', allowNull: true },
      { name: 'routing_reason', type: 'string', sqlType: 'VARCHAR(255)', allowNull: true },
      { name: 'is_proxy_purchase', type: 'boolean', sqlType: 'BOOLEAN', allowNull: false, defaultSql: 'FALSE' },
      { name: 'specified_brand', type: 'boolean', sqlType: 'BOOLEAN', allowNull: false, defaultSql: 'FALSE' },
      { name: 'status', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'pending_triage'" },
      { name: 'stage', type: 'string', sqlType: 'VARCHAR(32)', allowNull: false, defaultSql: "'pending_triage'" },
      { name: 'converted_deal_id', type: 'string', sqlType: 'VARCHAR(64)', allowNull: true },
      { name: 'converted_at', type: 'date', sqlType: 'TIMESTAMPTZ', allowNull: true },
      { name: 'last_callback_at', type: 'date', sqlType: 'TIMESTAMPTZ', allowNull: true },
      { name: 'created_by', type: 'bigInt', sqlType: 'BIGINT', allowNull: false },
      { name: 'updated_by', type: 'bigInt', sqlType: 'BIGINT', allowNull: false },
      { name: 'version', type: 'integer', sqlType: 'INTEGER', allowNull: false, defaultSql: '1' },
      { name: 'created_at', type: 'date', sqlType: 'TIMESTAMPTZ', allowNull: false, defaultSql: 'NOW()' },
      { name: 'updated_at', type: 'date', sqlType: 'TIMESTAMPTZ', allowNull: false, defaultSql: 'NOW()' },
    ],
    indexes: [
      { name: 'uq_crm_leads_lead_code', fields: ['lead_code'], unique: true },
      { name: 'uq_crm_leads_phone_normalized', fields: ['phone_normalized'], unique: true, where: 'phone_normalized IS NOT NULL' },
      { name: 'idx_crm_leads_scope_status', fields: ['region_code', 'product_line', 'status', 'owner_id'] },
    ],
  },
  {
    name: 'crm_lead_events',
    title: '线索事件流水',
    tableName: 'crm_lead_events',
    createdAt: false,
    updatedAt: false,
    primaryKeyName: 'pk_crm_lead_events',
    fields: [
      { name: 'lead_id', type: 'bigInt', sqlType: 'BIGINT', allowNull: false },
      { name: 'event_key', type: 'string', sqlType: 'VARCHAR(128)', allowNull: false },
      { name: 'kind', type: 'string', sqlType: 'VARCHAR(64)', allowNull: false },
      { name: 'recording_id', type: 'string', sqlType: 'VARCHAR(128)', allowNull: true },
      { name: 'actor_id', type: 'bigInt', sqlType: 'BIGINT', allowNull: false },
      { name: 'payload', type: 'jsonb', sqlType: 'JSONB', allowNull: false, defaultSql: "'{}'::jsonb" },
      { name: 'created_at', type: 'date', sqlType: 'TIMESTAMPTZ', allowNull: false, defaultSql: 'NOW()' },
    ],
    indexes: [
      { name: 'uq_crm_lead_events_event_key', fields: ['event_key'], unique: true },
      { name: 'uq_crm_lead_events_recording', fields: ['recording_id'], unique: true, where: 'recording_id IS NOT NULL' },
      { name: 'uq_crm_lead_events_conversion', fields: ['lead_id'], unique: true, where: "kind = 'convert'" },
      { name: 'idx_crm_lead_events_timeline', fields: ['lead_id', 'created_at'] },
    ],
  },
];

export const CRM_LEAD_ALL_INDEX_NAMES = CRM_LEAD_COLLECTIONS.flatMap(table => [
  table.primaryKeyName,
  ...table.indexes.map(index => index.name),
]);

export function buildLeadDdlStatements(): string[] {
  return CRM_LEAD_COLLECTIONS.flatMap(table => {
    const columnDefs = [
      `id BIGSERIAL CONSTRAINT ${table.primaryKeyName} PRIMARY KEY`,
      ...table.fields.map(field => {
        const parts = [field.name, field.sqlType];
        if (!field.allowNull) parts.push('NOT NULL');
        if (field.defaultSql !== undefined) parts.push(`DEFAULT ${field.defaultSql}`);
        return parts.join(' ');
      }),
    ];
    const createTable = `CREATE TABLE IF NOT EXISTS ${table.name} (${columnDefs.join(', ')})`;
    const createIndexes = table.indexes.map(index =>
      `CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${index.name} ON ${table.name} (${index.fields.join(', ')})`
      + (index.where ? ` WHERE ${index.where}` : ''),
    );
    return [createTable, ...createIndexes];
  });
}

// DDL is strictly restricted to schema bootstrap/upgrade; business write transactions never issue DDL.
export async function ensureLeadSchema(db: Database): Promise<void> {
  await db.sequelize.transaction(async transaction => {
    for (const sql of buildLeadDdlStatements()) {
      await db.sequelize.query(sql, { transaction });
    }
  });
}
