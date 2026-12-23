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
  createdAt: false;
  updatedAt: false;
  primaryKeyConstraint: string;
  indexes: LeadIndexSpec[];
  fields: Array<{
    name: string;
    type: 'string' | 'text' | 'bigInt' | 'integer' | 'jsonb' | 'boolean' | 'date';
    allowNull: boolean;
  }>;
}

export const CRM_LEAD_INDEX_NAMES = [
  'pk_crm_leads',
  'uq_crm_leads_lead_code',
  'uq_crm_leads_phone_normalized',
  'idx_crm_leads_scope_status',
  'pk_crm_lead_events',
  'uq_crm_lead_events_event_key',
  'uq_crm_lead_events_recording',
  'uq_crm_lead_events_conversion',
  'idx_crm_lead_events_timeline',
] as const;

export const CRM_LEAD_COLLECTIONS: LeadCollectionSpec[] = [
  {
    name: 'crm_leads',
    title: '销售线索',
    tableName: 'crm_leads',
    createdAt: false,
    updatedAt: false,
    primaryKeyConstraint: 'pk_crm_leads',
    indexes: [
      { name: 'uq_crm_leads_lead_code', fields: ['lead_code'], unique: true },
      { name: 'uq_crm_leads_phone_normalized', fields: ['phone_normalized'], unique: true, where: 'phone_normalized IS NOT NULL' },
      { name: 'idx_crm_leads_scope_status', fields: ['region_code', 'product_line', 'status', 'owner_id'] },
    ],
    fields: [
      { name: 'lead_code', type: 'string', allowNull: false },
      { name: 'company_name', type: 'string', allowNull: false },
      { name: 'company_name_manual', type: 'boolean', allowNull: false },
      { name: 'contact_name', type: 'string', allowNull: false },
      { name: 'phone_raw', type: 'string', allowNull: true },
      { name: 'phone_normalized', type: 'string', allowNull: true },
      { name: 'source_channel', type: 'string', allowNull: false },
      { name: 'is_proxy_purchase', type: 'boolean', allowNull: false },
      { name: 'specified_brand', type: 'string', allowNull: true },
      { name: 'end_customer_name', type: 'string', allowNull: true },
      { name: 'intent_summary', type: 'text', allowNull: false },
      { name: 'next_follow_at', type: 'date', allowNull: true },
      { name: 'low_confidence_fields', type: 'jsonb', allowNull: false },
      { name: 'attachments', type: 'jsonb', allowNull: false },
      { name: 'registry_status', type: 'string', allowNull: false },
      { name: 'registry_snapshot', type: 'jsonb', allowNull: false },
      { name: 'score_total', type: 'integer', allowNull: false },
      { name: 'score_grade', type: 'string', allowNull: false },
      { name: 'score_factors', type: 'jsonb', allowNull: false },
      { name: 'status', type: 'string', allowNull: false },
      { name: 'region_code', type: 'string', allowNull: false },
      { name: 'product_line', type: 'string', allowNull: false },
      { name: 'department', type: 'string', allowNull: false },
      { name: 'team', type: 'string', allowNull: false },
      { name: 'owner_id', type: 'bigInt', allowNull: false },
      { name: 'owner_manual', type: 'boolean', allowNull: false },
      { name: 'leader_id', type: 'bigInt', allowNull: true },
      { name: 'proxy_from_owner_id', type: 'bigInt', allowNull: true },
      { name: 'route_reason', type: 'string', allowNull: false },
      { name: 'converted_deal_id', type: 'string', allowNull: true },
      { name: 'created_by', type: 'bigInt', allowNull: false },
      { name: 'version', type: 'integer', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
      { name: 'updated_at', type: 'date', allowNull: false },
    ],
  },
  {
    name: 'crm_lead_events',
    title: '销售线索事件',
    tableName: 'crm_lead_events',
    createdAt: false,
    updatedAt: false,
    primaryKeyConstraint: 'pk_crm_lead_events',
    indexes: [
      { name: 'uq_crm_lead_events_event_key', fields: ['event_key'], unique: true },
      { name: 'uq_crm_lead_events_recording', fields: ['recording_id'], unique: true, where: 'recording_id IS NOT NULL' },
      { name: 'uq_crm_lead_events_conversion', fields: ['lead_id'], unique: true, where: "kind = 'convert'" },
      { name: 'idx_crm_lead_events_timeline', fields: ['lead_id', 'created_at'] },
    ],
    fields: [
      { name: 'lead_id', type: 'bigInt', allowNull: false },
      { name: 'event_key', type: 'string', allowNull: false },
      { name: 'kind', type: 'string', allowNull: false },
      { name: 'recording_id', type: 'string', allowNull: true },
      { name: 'actor_id', type: 'bigInt', allowNull: false },
      { name: 'payload', type: 'jsonb', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
    ],
  },
];

// All DDL statements execute strictly during ensureLeadSchema / upgrade / startup guard,
// never inside business write transactions.
export function buildLeadDdlStatements(): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS crm_leads (
      id BIGSERIAL CONSTRAINT pk_crm_leads PRIMARY KEY,
      lead_code VARCHAR(64) NOT NULL,
      company_name VARCHAR(255) NOT NULL,
      company_name_manual BOOLEAN NOT NULL DEFAULT FALSE,
      contact_name VARCHAR(120) NOT NULL DEFAULT '',
      phone_raw VARCHAR(64),
      phone_normalized VARCHAR(32),
      source_channel VARCHAR(64) NOT NULL DEFAULT 'direct',
      is_proxy_purchase BOOLEAN NOT NULL DEFAULT FALSE,
      specified_brand VARCHAR(120),
      end_customer_name VARCHAR(255),
      intent_summary TEXT NOT NULL DEFAULT '',
      next_follow_at TIMESTAMPTZ,
      low_confidence_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
      attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
      registry_status VARCHAR(32) NOT NULL DEFAULT 'unverified',
      registry_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
      score_total INTEGER NOT NULL DEFAULT 0,
      score_grade VARCHAR(8) NOT NULL DEFAULT 'C',
      score_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
      status VARCHAR(32) NOT NULL DEFAULT 'triage',
      region_code VARCHAR(80) NOT NULL,
      product_line VARCHAR(80) NOT NULL,
      department VARCHAR(80) NOT NULL,
      team VARCHAR(80) NOT NULL,
      owner_id BIGINT NOT NULL,
      owner_manual BOOLEAN NOT NULL DEFAULT FALSE,
      leader_id BIGINT,
      proxy_from_owner_id BIGINT,
      route_reason VARCHAR(255) NOT NULL DEFAULT '',
      converted_deal_id VARCHAR(128),
      created_by BIGINT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_lead_code ON crm_leads (lead_code)',
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_phone_normalized ON crm_leads (phone_normalized) WHERE phone_normalized IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS idx_crm_leads_scope_status ON crm_leads (region_code, product_line, status, owner_id)',
    `CREATE TABLE IF NOT EXISTS crm_lead_events (
      id BIGSERIAL CONSTRAINT pk_crm_lead_events PRIMARY KEY,
      lead_id BIGINT NOT NULL REFERENCES crm_leads (id),
      event_key VARCHAR(128) NOT NULL,
      kind VARCHAR(48) NOT NULL,
      recording_id VARCHAR(128),
      actor_id BIGINT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_event_key ON crm_lead_events (event_key)',
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_recording ON crm_lead_events (recording_id) WHERE recording_id IS NOT NULL',
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_conversion ON crm_lead_events (lead_id) WHERE kind = 'convert'",
    'CREATE INDEX IF NOT EXISTS idx_crm_lead_events_timeline ON crm_lead_events (lead_id, created_at)',
  ];
}

export async function ensureLeadSchema(db: Database): Promise<void> {
  await db.sequelize.transaction(async transaction => {
    for (const sql of buildLeadDdlStatements()) {
      await db.sequelize.query(sql, { transaction });
    }
  });
}
