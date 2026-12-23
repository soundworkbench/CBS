import type { Database } from '@nocobase/database';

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

export const CRM_LEAD_COLLECTIONS = [
  {
    name: 'crm_leads',
    title: '销售线索',
    tableName: 'crm_leads',
    createdAt: false,
    updatedAt: false,
    fields: [
      { name: 'lead_code', type: 'string', allowNull: false },
      { name: 'company_name', type: 'string', allowNull: false },
      { name: 'company_name_manual', type: 'boolean', allowNull: false },
      { name: 'contact_name', type: 'string', allowNull: true },
      { name: 'phone_normalized', type: 'string', allowNull: true },
      { name: 'source_channel', type: 'string', allowNull: false },
      { name: 'region_code', type: 'string', allowNull: false },
      { name: 'product_line', type: 'string', allowNull: false },
      { name: 'department', type: 'string', allowNull: false },
      { name: 'team', type: 'string', allowNull: false },
      { name: 'status', type: 'string', allowNull: false },
      { name: 'owner_id', type: 'string', allowNull: true },
      { name: 'owner_manual', type: 'boolean', allowNull: false },
      { name: 'leader_id', type: 'string', allowNull: true },
      { name: 'is_proxy_purchase', type: 'boolean', allowNull: false },
      { name: 'proxy_brand', type: 'string', allowNull: true },
      { name: 'proxy_end_customer', type: 'string', allowNull: true },
      { name: 'registry_status', type: 'string', allowNull: false },
      { name: 'registry_snapshot', type: 'jsonb', allowNull: false },
      { name: 'score', type: 'integer', allowNull: false },
      { name: 'grade', type: 'string', allowNull: false },
      { name: 'score_factors', type: 'jsonb', allowNull: false },
      { name: 'intent_summary', type: 'text', allowNull: true },
      { name: 'next_followup_at', type: 'date', allowNull: true },
      { name: 'captured_payload', type: 'jsonb', allowNull: false },
      { name: 'converted_deal_id', type: 'string', allowNull: true },
      { name: 'created_by', type: 'string', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
      { name: 'updated_at', type: 'date', allowNull: false },
      { name: 'version', type: 'integer', allowNull: false },
    ],
    indexes: [
      { name: 'uq_crm_leads_lead_code', fields: ['lead_code'], unique: true },
      { name: 'uq_crm_leads_phone_normalized', fields: ['phone_normalized'], unique: true },
      { name: 'idx_crm_leads_scope_status', fields: ['region_code', 'product_line', 'status', 'owner_id'] },
    ],
  },
  {
    name: 'crm_lead_events',
    title: '销售线索事件',
    tableName: 'crm_lead_events',
    createdAt: false,
    updatedAt: false,
    fields: [
      { name: 'lead_id', type: 'bigInt', allowNull: false },
      { name: 'event_key', type: 'string', allowNull: false },
      { name: 'kind', type: 'string', allowNull: false },
      { name: 'recording_id', type: 'string', allowNull: true },
      { name: 'actor_id', type: 'string', allowNull: false },
      { name: 'payload', type: 'jsonb', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
    ],
    indexes: [
      { name: 'uq_crm_lead_events_event_key', fields: ['event_key'], unique: true },
      { name: 'uq_crm_lead_events_recording', fields: ['recording_id'], unique: true },
      { name: 'idx_crm_lead_events_timeline', fields: ['lead_id', 'created_at'] },
    ],
  },
];

export function buildLeadDdlStatements(): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS crm_leads (
      id BIGSERIAL CONSTRAINT pk_crm_leads PRIMARY KEY,
      lead_code VARCHAR(64) NOT NULL,
      company_name VARCHAR(255) NOT NULL,
      company_name_manual BOOLEAN NOT NULL DEFAULT FALSE,
      contact_name VARCHAR(120),
      phone_normalized VARCHAR(32),
      source_channel VARCHAR(64) NOT NULL,
      region_code VARCHAR(80) NOT NULL,
      product_line VARCHAR(80) NOT NULL,
      department VARCHAR(80) NOT NULL,
      team VARCHAR(80) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending_triage',
      owner_id VARCHAR(64),
      owner_manual BOOLEAN NOT NULL DEFAULT FALSE,
      leader_id VARCHAR(64),
      is_proxy_purchase BOOLEAN NOT NULL DEFAULT FALSE,
      proxy_brand VARCHAR(120),
      proxy_end_customer VARCHAR(255),
      registry_status VARCHAR(32) NOT NULL DEFAULT 'unverified',
      registry_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
      score INTEGER NOT NULL DEFAULT 0,
      grade VARCHAR(4) NOT NULL DEFAULT 'C',
      score_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
      intent_summary TEXT,
      next_followup_at TIMESTAMPTZ,
      captured_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      converted_deal_id VARCHAR(64),
      created_by VARCHAR(64) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      version INTEGER NOT NULL DEFAULT 1
    )`,
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_lead_code ON crm_leads (lead_code)',
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_phone_normalized ON crm_leads (phone_normalized)',
    'CREATE INDEX IF NOT EXISTS idx_crm_leads_scope_status ON crm_leads (region_code, product_line, status, owner_id)',
    `CREATE TABLE IF NOT EXISTS crm_lead_events (
      id BIGSERIAL CONSTRAINT pk_crm_lead_events PRIMARY KEY,
      lead_id BIGINT NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
      event_key VARCHAR(128) NOT NULL,
      kind VARCHAR(40) NOT NULL,
      recording_id VARCHAR(128),
      actor_id VARCHAR(64) NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_event_key ON crm_lead_events (event_key)',
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_recording ON crm_lead_events (recording_id)',
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_conversion ON crm_lead_events (lead_id) WHERE kind = 'convert'",
    'CREATE INDEX IF NOT EXISTS idx_crm_lead_events_timeline ON crm_lead_events (lead_id, created_at)',
  ];
}

// Executed only during startup/upgrade schema bootstrap; never inside business write transactions.
export async function ensureLeadSchema(db: Database) {
  await db.sequelize.transaction(async transaction => {
    for (const sql of buildLeadDdlStatements()) {
      await db.sequelize.query(sql, { transaction });
    }
  });
}
