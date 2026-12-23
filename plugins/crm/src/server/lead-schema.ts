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

export const CRM_LEAD_UNIQUE_INDEXES = [
  { name: 'uq_crm_leads_lead_code', table: 'crm_leads', partialConvert: false },
  { name: 'uq_crm_leads_phone_normalized', table: 'crm_leads', partialConvert: false },
  { name: 'uq_crm_lead_events_event_key', table: 'crm_lead_events', partialConvert: false },
  { name: 'uq_crm_lead_events_recording', table: 'crm_lead_events', partialConvert: false },
  { name: 'uq_crm_lead_events_conversion', table: 'crm_lead_events', partialConvert: true },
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
      { name: 'intake_modality', type: 'string', allowNull: false },
      { name: 'region_code', type: 'string', allowNull: false },
      { name: 'product_line', type: 'string', allowNull: false },
      { name: 'department', type: 'string', allowNull: false },
      { name: 'team', type: 'string', allowNull: false },
      { name: 'leader_id', type: 'bigInt', allowNull: true },
      { name: 'owner_id', type: 'bigInt', allowNull: false },
      { name: 'original_owner_id', type: 'bigInt', allowNull: true },
      { name: 'status', type: 'string', allowNull: false },
      { name: 'stage', type: 'string', allowNull: false },
      { name: 'score', type: 'integer', allowNull: false },
      { name: 'grade', type: 'string', allowNull: false },
      { name: 'score_factors', type: 'jsonb', allowNull: false },
      { name: 'registry_status', type: 'string', allowNull: false },
      { name: 'registry_payload', type: 'jsonb', allowNull: false },
      { name: 'intent_summary', type: 'text', allowNull: true },
      { name: 'next_followup_at', type: 'date', allowNull: true },
      { name: 'low_confidence_fields', type: 'jsonb', allowNull: false },
      { name: 'proxy_brand_specified', type: 'boolean', allowNull: false },
      { name: 'archive_reason', type: 'string', allowNull: true },
      { name: 'converted_deal_id', type: 'string', allowNull: true },
      { name: 'dispatched_at', type: 'date', allowNull: true },
      { name: 'first_response_at', type: 'date', allowNull: true },
      { name: 'version', type: 'integer', allowNull: false },
      { name: 'created_by', type: 'bigInt', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
      { name: 'updated_at', type: 'date', allowNull: false },
    ],
    indexes: [
      { name: 'uq_crm_leads_lead_code', fields: ['lead_code'], unique: true },
      { name: 'uq_crm_leads_phone_normalized', fields: ['phone_normalized'], unique: true },
      { name: 'idx_crm_leads_scope_status', fields: ['region_code', 'product_line', 'status', 'owner_id'] },
    ],
  },
  {
    name: 'crm_lead_events',
    title: '线索事件流水',
    tableName: 'crm_lead_events',
    createdAt: false,
    updatedAt: false,
    fields: [
      { name: 'lead_id', type: 'bigInt', allowNull: false },
      { name: 'event_key', type: 'string', allowNull: false },
      { name: 'recording_id', type: 'string', allowNull: true },
      { name: 'kind', type: 'string', allowNull: false },
      { name: 'actor_id', type: 'bigInt', allowNull: false },
      { name: 'payload', type: 'jsonb', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
    ],
    indexes: [
      { name: 'uq_crm_lead_events_event_key', fields: ['event_key'], unique: true },
      { name: 'uq_crm_lead_events_recording', fields: ['recording_id'], unique: true },
      { name: 'idx_crm_lead_events_timeline', fields: ['lead_id', 'created_at'] },
    ],
  },
] as const;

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
      intake_modality VARCHAR(32) NOT NULL DEFAULT 'text',
      region_code VARCHAR(80) NOT NULL,
      product_line VARCHAR(80) NOT NULL,
      department VARCHAR(80) NOT NULL,
      team VARCHAR(80) NOT NULL,
      leader_id BIGINT,
      owner_id BIGINT NOT NULL,
      original_owner_id BIGINT,
      status VARCHAR(32) NOT NULL,
      stage VARCHAR(32) NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      grade VARCHAR(8) NOT NULL DEFAULT 'C',
      score_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
      registry_status VARCHAR(32) NOT NULL DEFAULT 'unverified',
      registry_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      intent_summary TEXT,
      next_followup_at TIMESTAMPTZ,
      low_confidence_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
      proxy_brand_specified BOOLEAN NOT NULL DEFAULT FALSE,
      archive_reason VARCHAR(255),
      converted_deal_id VARCHAR(64),
      dispatched_at TIMESTAMPTZ,
      first_response_at TIMESTAMPTZ,
      version INTEGER NOT NULL DEFAULT 1,
      created_by BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_lead_code ON crm_leads (lead_code)',
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_leads_phone_normalized ON crm_leads (phone_normalized)',
    'CREATE INDEX IF NOT EXISTS idx_crm_leads_scope_status ON crm_leads (region_code, product_line, status, owner_id)',
    `CREATE TABLE IF NOT EXISTS crm_lead_events (
      id BIGSERIAL CONSTRAINT pk_crm_lead_events PRIMARY KEY,
      lead_id BIGINT NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
      event_key VARCHAR(128) NOT NULL,
      recording_id VARCHAR(128),
      kind VARCHAR(48) NOT NULL,
      actor_id BIGINT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_event_key ON crm_lead_events (event_key)',
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_recording ON crm_lead_events (recording_id)',
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_lead_events_conversion ON crm_lead_events (lead_id) WHERE kind = 'convert'",
    'CREATE INDEX IF NOT EXISTS idx_crm_lead_events_timeline ON crm_lead_events (lead_id, created_at)',
  ];
}

export interface PgIndexRow {
  indexname: string;
  indexdef: string;
}

function extractQueryRows(result: unknown): PgIndexRow[] | null {
  if (!result) return null;
  if (Array.isArray(result)) {
    const first = result[0];
    if (Array.isArray(first)) return first as PgIndexRow[];
    return result as PgIndexRow[];
  }
  if (typeof result === 'object' && 'rows' in result && Array.isArray((result as { rows: unknown }).rows)) {
    return (result as { rows: PgIndexRow[] }).rows;
  }
  return null;
}

export function assertLeadUniqueIndexes(rows: readonly PgIndexRow[]): void {
  const byName = new Map(rows.map(row => [row.indexname, row.indexdef]));
  for (const spec of CRM_LEAD_UNIQUE_INDEXES) {
    const def = byName.get(spec.name);
    if (!def || !/\bUNIQUE\s+INDEX\b/i.test(def)) {
      throw new Error('CRM_LEAD_UNIQUE_INDEX_MISSING: ' + spec.name);
    }
    if (spec.partialConvert && !/WHERE[\s\S]*kind[\s\S]*'convert'/i.test(def)) {
      throw new Error('CRM_LEAD_CONVERSION_PARTIAL_INDEX_INVALID: ' + spec.name);
    }
  }
}

/**
 * Startup / upgrade schema bootstrap & unique index guard.
 * Never call this inside per-request business write transactions.
 */
export async function ensureLeadSchema(db: Database): Promise<void> {
  await db.sequelize.transaction(async transaction => {
    for (const sql of buildLeadDdlStatements()) {
      await db.sequelize.query(sql, { transaction });
    }
    const raw = await db.sequelize.query(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename IN ('crm_leads', 'crm_lead_events')",
      { transaction },
    );
    const rows = extractQueryRows(raw);
    if (rows !== null) {
      assertLeadUniqueIndexes(rows);
    }
  });
}
