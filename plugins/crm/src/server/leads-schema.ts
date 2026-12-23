import type { Database } from '@nocobase/database';

export interface SqlExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>;
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export function createSequelizeExecutor(db: Database): SqlExecutor {
  const exec = (tx?: object): SqlExecutor => ({
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<T[]> {
      const result = await db.sequelize.query(sql, {
        ...(tx ? { transaction: tx } : {}),
        ...(params.length ? { bind: [...params] } : {}),
      });
      if (Array.isArray(result)) {
        const rows = Array.isArray(result[0]) ? result[0] : result;
        return rows as T[];
      }
      if (result && typeof result === 'object' && 'rows' in result && Array.isArray((result as { rows: unknown[] }).rows)) {
        return (result as { rows: T[] }).rows;
      }
      return [];
    },
    async transaction<T>(fn: (inner: SqlExecutor) => Promise<T>): Promise<T> {
      if (tx) return fn(exec(tx));
      return db.sequelize.transaction(async nextTx => fn(exec(nextTx)));
    },
  });
  return exec();
}

export interface LeadIndexSpec {
  name: string;
  table: 'crm_leads' | 'crm_lead_events';
  columns: readonly string[];
  unique: boolean;
  where?: string;
}

export const LEAD_PRIMARY_KEYS = ['pk_crm_leads', 'pk_crm_lead_events'] as const;

export const LEAD_INDEX_SPECS: readonly LeadIndexSpec[] = [
  { name: 'uq_crm_leads_lead_code', table: 'crm_leads', columns: ['lead_code'], unique: true },
  { name: 'uq_crm_leads_phone_normalized', table: 'crm_leads', columns: ['phone_normalized'], unique: true },
  {
    name: 'idx_crm_leads_scope_status',
    table: 'crm_leads',
    columns: ['region_code', 'product_line', 'status', 'owner_id'],
    unique: false,
  },
  { name: 'uq_crm_lead_events_event_key', table: 'crm_lead_events', columns: ['event_key'], unique: true },
  { name: 'uq_crm_lead_events_recording', table: 'crm_lead_events', columns: ['recording_id'], unique: true },
  {
    name: 'uq_crm_lead_events_conversion',
    table: 'crm_lead_events',
    columns: ['lead_id'],
    unique: true,
    where: "kind = 'convert'",
  },
  { name: 'idx_crm_lead_events_timeline', table: 'crm_lead_events', columns: ['lead_id', 'created_at'], unique: false },
];

export const ALL_LEAD_INDEX_NAMES = [
  ...LEAD_PRIMARY_KEYS,
  ...LEAD_INDEX_SPECS.map(spec => spec.name),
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
      { name: 'phone_raw', type: 'string', allowNull: true },
      { name: 'phone_normalized', type: 'string', allowNull: true },
      { name: 'contact_name', type: 'string', allowNull: false },
      { name: 'terminal_company', type: 'string', allowNull: false },
      { name: 'terminal_company_verified', type: 'boolean', allowNull: false },
      { name: 'terminal_registry_status', type: 'string', allowNull: false },
      { name: 'caller_company', type: 'string', allowNull: false },
      { name: 'is_channel_proxy', type: 'boolean', allowNull: false },
      { name: 'specifies_brand_or_model', type: 'boolean', allowNull: false },
      { name: 'requirement_summary', type: 'text', allowNull: false },
      { name: 'model_interest', type: 'string', allowNull: false },
      { name: 'source_channel', type: 'string', allowNull: false },
      { name: 'field_provenance', type: 'jsonb', allowNull: false },
      { name: 'score_grade', type: 'string', allowNull: false },
      { name: 'score_value', type: 'integer', allowNull: false },
      { name: 'score_factors', type: 'jsonb', allowNull: false },
      { name: 'region_code', type: 'string', allowNull: false },
      { name: 'department_id', type: 'string', allowNull: false },
      { name: 'team_id', type: 'string', allowNull: false },
      { name: 'product_line', type: 'string', allowNull: false },
      { name: 'status', type: 'string', allowNull: false },
      { name: 'stage', type: 'string', allowNull: false },
      { name: 'owner_id', type: 'bigInt', allowNull: false },
      { name: 'leader_id', type: 'bigInt', allowNull: true },
      { name: 'route_reason', type: 'text', allowNull: false },
      { name: 'route_conflict', type: 'boolean', allowNull: false },
      { name: 'next_action', type: 'text', allowNull: false },
      { name: 'next_action_at', type: 'date', allowNull: true },
      { name: 'assigned_at', type: 'date', allowNull: true },
      { name: 'last_followup_at', type: 'date', allowNull: true },
      { name: 'external_ticket_no', type: 'string', allowNull: true },
      { name: 'external_sync_status', type: 'string', allowNull: false },
      { name: 'converted_account_id', type: 'string', allowNull: true },
      { name: 'converted_deal_id', type: 'string', allowNull: true },
      { name: 'archived_reason', type: 'text', allowNull: true },
      { name: 'attachments', type: 'jsonb', allowNull: false },
      { name: 'version', type: 'integer', allowNull: false },
      { name: 'created_by', type: 'bigInt', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
      { name: 'updated_at', type: 'date', allowNull: false },
    ],
    indexes: LEAD_INDEX_SPECS.filter(spec => spec.table === 'crm_leads').map(spec => ({
      name: spec.name,
      fields: [...spec.columns],
      unique: spec.unique,
    })),
  },
  {
    name: 'crm_lead_events',
    title: '线索事件时间轴',
    tableName: 'crm_lead_events',
    createdAt: false,
    updatedAt: false,
    fields: [
      { name: 'lead_id', type: 'bigInt', allowNull: false },
      { name: 'event_key', type: 'string', allowNull: false },
      { name: 'kind', type: 'string', allowNull: false },
      { name: 'recording_id', type: 'string', allowNull: true },
      { name: 'actor_id', type: 'bigInt', allowNull: false },
      { name: 'actor_role', type: 'string', allowNull: false },
      { name: 'delta', type: 'jsonb', allowNull: false },
      { name: 'sync_result', type: 'jsonb', allowNull: false },
      { name: 'created_at', type: 'date', allowNull: false },
    ],
    indexes: LEAD_INDEX_SPECS.filter(spec => spec.table === 'crm_lead_events').map(spec => ({
      name: spec.name,
      fields: [...spec.columns],
      unique: spec.unique,
    })),
  },
];

function createIndexSql(spec: LeadIndexSpec): string {
  const unique = spec.unique ? 'UNIQUE ' : '';
  const where = spec.where ? ` WHERE ${spec.where}` : '';
  return `CREATE ${unique}INDEX IF NOT EXISTS ${spec.name} ON ${spec.table} (${spec.columns.join(', ')})${where}`;
}

export function buildLeadUniqueIndexGuards(): string[] {
  return LEAD_INDEX_SPECS.filter(spec => spec.unique).map(createIndexSql);
}

export function buildLeadDdlStatements(): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS crm_leads (
      id BIGSERIAL,
      lead_code VARCHAR(64) NOT NULL,
      phone_raw VARCHAR(64),
      phone_normalized VARCHAR(32),
      contact_name VARCHAR(128) NOT NULL DEFAULT '',
      terminal_company VARCHAR(255) NOT NULL DEFAULT '',
      terminal_company_verified BOOLEAN NOT NULL DEFAULT FALSE,
      terminal_registry_status VARCHAR(64) NOT NULL DEFAULT 'unverified',
      caller_company VARCHAR(255) NOT NULL DEFAULT '',
      is_channel_proxy BOOLEAN NOT NULL DEFAULT FALSE,
      specifies_brand_or_model BOOLEAN NOT NULL DEFAULT FALSE,
      requirement_summary TEXT NOT NULL DEFAULT '',
      model_interest VARCHAR(128) NOT NULL DEFAULT '',
      source_channel VARCHAR(64) NOT NULL DEFAULT 'direct',
      field_provenance JSONB NOT NULL DEFAULT '{}'::jsonb,
      score_grade VARCHAR(4) NOT NULL DEFAULT 'C',
      score_value INTEGER NOT NULL DEFAULT 0,
      score_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
      region_code VARCHAR(80) NOT NULL,
      department_id VARCHAR(80) NOT NULL,
      team_id VARCHAR(80) NOT NULL,
      product_line VARCHAR(80) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending_triage',
      stage VARCHAR(32) NOT NULL DEFAULT 'to_call',
      owner_id BIGINT NOT NULL,
      leader_id BIGINT,
      route_reason TEXT NOT NULL DEFAULT '',
      route_conflict BOOLEAN NOT NULL DEFAULT FALSE,
      next_action TEXT NOT NULL DEFAULT '',
      next_action_at TIMESTAMPTZ,
      assigned_at TIMESTAMPTZ,
      last_followup_at TIMESTAMPTZ,
      external_ticket_no VARCHAR(128),
      external_sync_status VARCHAR(32) NOT NULL DEFAULT 'none',
      converted_account_id VARCHAR(128),
      converted_deal_id VARCHAR(128),
      archived_reason TEXT,
      attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
      version INTEGER NOT NULL DEFAULT 1,
      created_by BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_crm_leads PRIMARY KEY (id)
    )`,
    `CREATE TABLE IF NOT EXISTS crm_lead_events (
      id BIGSERIAL,
      lead_id BIGINT NOT NULL REFERENCES crm_leads (id) ON DELETE CASCADE,
      event_key VARCHAR(128) NOT NULL,
      kind VARCHAR(32) NOT NULL,
      recording_id VARCHAR(128),
      actor_id BIGINT NOT NULL,
      actor_role VARCHAR(64) NOT NULL DEFAULT '',
      delta JSONB NOT NULL DEFAULT '{}'::jsonb,
      sync_result JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_crm_lead_events PRIMARY KEY (id)
    )`,
    ...LEAD_INDEX_SPECS.map(createIndexSql),
  ];
}

export async function verifyLeadUniqueIndexes(executor: SqlExecutor): Promise<void> {
  const uniqueSpecs = LEAD_INDEX_SPECS.filter(spec => spec.unique);
  for (const sql of buildLeadUniqueIndexGuards()) {
    await executor.query(sql);
  }
  const names = uniqueSpecs.map(spec => spec.name);
  const placeholders = names.map((_, idx) => `$${idx + 1}`).join(', ');
  const rows = await executor.query<{ indexname: string; tablename: string; indexdef: string }>(
    `SELECT indexname, tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (${placeholders})`,
    names,
  );
  const byName = new Map(rows.map(row => [String(row.indexname), row]));
  for (const spec of uniqueSpecs) {
    const found = byName.get(spec.name);
    if (!found) throw new Error(`LEAD_INDEX_MISSING:${spec.name}`);
    const def = String(found.indexdef);
    if (String(found.tablename) !== spec.table || !def.includes('CREATE UNIQUE INDEX')) {
      throw new Error(`LEAD_INDEX_INVALID:${spec.name}`);
    }
    for (const col of spec.columns) {
      if (!def.includes(`(${col})`) && !def.includes(col)) {
        throw new Error(`LEAD_INDEX_COLUMN_MISMATCH:${spec.name}`);
      }
    }
    if (spec.where && (!def.includes('WHERE') || !def.includes('convert'))) {
      throw new Error(`LEAD_INDEX_PREDICATE_MISMATCH:${spec.name}`);
    }
  }
}

export async function ensureLeadSchema(db: Database): Promise<void> {
  const executor = createSequelizeExecutor(db);
  await executor.transaction(async tx => {
    for (const sql of buildLeadDdlStatements()) {
      await tx.query(sql);
    }
    await verifyLeadUniqueIndexes(tx);
  });
}
