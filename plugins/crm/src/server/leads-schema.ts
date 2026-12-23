import type { Database } from '@nocobase/database';

export interface SqlQueryResult<Row = Record<string, unknown>> {
  rows: Row[];
}

export interface SqlExecutor {
  query<Row = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<SqlQueryResult<Row>>;
  transaction?<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export interface LeadIndexSpec {
  table: 'crm_leads' | 'crm_lead_events';
  name: string;
  unique: boolean;
  columns: string;
  where?: string;
  requiredDefTokens: string[];
}

export const CRM_LEAD_PRIMARY_KEYS = [
  'pk_crm_leads',
  'pk_crm_lead_events',
] as const;

export const CRM_LEAD_INDEXES: readonly LeadIndexSpec[] = [
  {
    table: 'crm_leads',
    name: 'uq_crm_leads_lead_code',
    unique: true,
    columns: '(lead_code)',
    requiredDefTokens: ['UNIQUE INDEX', 'ON public.crm_leads', '(lead_code)'],
  },
  {
    table: 'crm_leads',
    name: 'uq_crm_leads_phone_normalized',
    unique: true,
    columns: '(phone_normalized)',
    requiredDefTokens: ['UNIQUE INDEX', 'ON public.crm_leads', '(phone_normalized)'],
  },
  {
    table: 'crm_leads',
    name: 'idx_crm_leads_scope_status',
    unique: false,
    columns: '(region_code, product_line, status, owner_id)',
    requiredDefTokens: ['INDEX', 'ON public.crm_leads', '(region_code, product_line, status, owner_id)'],
  },
  {
    table: 'crm_lead_events',
    name: 'uq_crm_lead_events_event_key',
    unique: true,
    columns: '(event_key)',
    requiredDefTokens: ['UNIQUE INDEX', 'ON public.crm_lead_events', '(event_key)'],
  },
  {
    table: 'crm_lead_events',
    name: 'uq_crm_lead_events_recording',
    unique: true,
    columns: '(recording_id)',
    requiredDefTokens: ['UNIQUE INDEX', 'ON public.crm_lead_events', '(recording_id)'],
  },
  {
    table: 'crm_lead_events',
    name: 'uq_crm_lead_events_conversion',
    unique: true,
    columns: '(lead_id)',
    where: "kind = 'convert'",
    requiredDefTokens: ['UNIQUE INDEX', 'ON public.crm_lead_events', '(lead_id)', 'WHERE'],
  },
  {
    table: 'crm_lead_events',
    name: 'idx_crm_lead_events_timeline',
    unique: false,
    columns: '(lead_id, created_at)',
    requiredDefTokens: ['INDEX', 'ON public.crm_lead_events', '(lead_id, created_at)'],
  },
];

export const CRM_LEAD_COLLECTIONS = [
  {
    name: 'crm_leads',
    title: '销售线索',
    tableName: 'crm_leads',
    createdAt: false,
    updatedAt: false,
    fields: [
      { name: 'lead_code', type: 'string', allowNull: false },
      { name: 'phone_normalized', type: 'string', allowNull: true },
      { name: 'phone_display', type: 'string', allowNull: true },
      { name: 'company_name', type: 'string', allowNull: false },
      { name: 'company_verified', type: 'boolean', allowNull: false },
      { name: 'terminal_company', type: 'string', allowNull: true },
      { name: 'caller_company', type: 'string', allowNull: true },
      { name: 'is_channel_proxy', type: 'boolean', allowNull: false },
      { name: 'brand_or_model_specified', type: 'boolean', allowNull: false },
      { name: 'contact_name', type: 'string', allowNull: true },
      { name: 'requirement', type: 'text', allowNull: true },
      { name: 'product_line', type: 'string', allowNull: false },
      { name: 'model_hint', type: 'string', allowNull: true },
      { name: 'region_code', type: 'string', allowNull: false },
      { name: 'department', type: 'string', allowNull: false },
      { name: 'team_id', type: 'string', allowNull: false },
      { name: 'source', type: 'string', allowNull: false },
      { name: 'field_sources', type: 'jsonb', allowNull: false },
      { name: 'registry_status', type: 'string', allowNull: false },
      { name: 'registry_snapshot', type: 'jsonb', allowNull: true },
      { name: 'score_grade', type: 'string', allowNull: false },
      { name: 'score_total', type: 'integer', allowNull: false },
      { name: 'score_factors', type: 'jsonb', allowNull: false },
      { name: 'status', type: 'string', allowNull: false },
      { name: 'stage', type: 'string', allowNull: false },
      { name: 'owner_id', type: 'bigInt', allowNull: true },
      { name: 'owner_locked', type: 'boolean', allowNull: false },
      { name: 'leader_id', type: 'bigInt', allowNull: true },
      { name: 'routed_owner_id', type: 'bigInt', allowNull: true },
      { name: 'route_reason', type: 'string', allowNull: true },
      { name: 'route_conflict', type: 'boolean', allowNull: false },
      { name: 'next_action', type: 'string', allowNull: true },
      { name: 'next_action_at', type: 'date', allowNull: true },
      { name: 'external_code', type: 'string', allowNull: true },
      { name: 'converted_account_id', type: 'bigInt', allowNull: true },
      { name: 'converted_deal_id', type: 'bigInt', allowNull: true },
      { name: 'attachments', type: 'jsonb', allowNull: false },
      { name: 'assigned_at', type: 'date', allowNull: true },
      { name: 'first_followup_at', type: 'date', allowNull: true },
      { name: 'created_by', type: 'bigInt', allowNull: false },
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
    title: '线索事件流水',
    tableName: 'crm_lead_events',
    createdAt: false,
    updatedAt: false,
    fields: [
      { name: 'lead_id', type: 'bigInt', allowNull: false },
      { name: 'event_key', type: 'string', allowNull: false },
      { name: 'kind', type: 'string', allowNull: false },
      { name: 'recording_id', type: 'string', allowNull: true },
      { name: 'actor_id', type: 'bigInt', allowNull: false },
      { name: 'delta', type: 'jsonb', allowNull: false },
      { name: 'sync_status', type: 'string', allowNull: false },
      { name: 'sync_detail', type: 'jsonb', allowNull: true },
      { name: 'created_at', type: 'date', allowNull: false },
    ],
    indexes: [
      { name: 'uq_crm_lead_events_event_key', fields: ['event_key'], unique: true },
      { name: 'uq_crm_lead_events_recording', fields: ['recording_id'], unique: true },
      { name: 'uq_crm_lead_events_conversion', fields: ['lead_id'], unique: true, where: { kind: 'convert' } },
      { name: 'idx_crm_lead_events_timeline', fields: ['lead_id', 'created_at'] },
    ],
  },
];

export function buildLeadIndexSql(spec: LeadIndexSpec): string {
  const unique = spec.unique ? 'UNIQUE ' : '';
  const where = spec.where ? ` WHERE ${spec.where}` : '';
  return `CREATE ${unique}INDEX IF NOT EXISTS ${spec.name} ON ${spec.table} ${spec.columns}${where}`;
}

export function buildLeadUniqueIndexGuards(): string[] {
  return CRM_LEAD_INDEXES.filter(spec => spec.unique).map(buildLeadIndexSql);
}

export function buildLeadDdlStatements(): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS crm_leads (
      id BIGSERIAL,
      lead_code VARCHAR(64) NOT NULL,
      phone_normalized VARCHAR(32) NULL,
      phone_display VARCHAR(32) NULL,
      company_name VARCHAR(255) NOT NULL,
      company_verified BOOLEAN NOT NULL DEFAULT FALSE,
      terminal_company VARCHAR(255) NULL,
      caller_company VARCHAR(255) NULL,
      is_channel_proxy BOOLEAN NOT NULL DEFAULT FALSE,
      brand_or_model_specified BOOLEAN NOT NULL DEFAULT FALSE,
      contact_name VARCHAR(128) NULL,
      requirement TEXT NULL,
      product_line VARCHAR(80) NOT NULL,
      model_hint VARCHAR(128) NULL,
      region_code VARCHAR(80) NOT NULL,
      department VARCHAR(80) NOT NULL,
      team_id VARCHAR(80) NOT NULL,
      source VARCHAR(64) NOT NULL,
      field_sources JSONB NOT NULL DEFAULT '{}'::jsonb,
      registry_status VARCHAR(32) NOT NULL DEFAULT 'unverified',
      registry_snapshot JSONB NULL,
      score_grade VARCHAR(8) NOT NULL DEFAULT 'C',
      score_total INTEGER NOT NULL DEFAULT 0,
      score_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
      status VARCHAR(32) NOT NULL DEFAULT 'pending_triage',
      stage VARCHAR(32) NOT NULL DEFAULT 'awaiting_first_call',
      owner_id BIGINT NULL,
      owner_locked BOOLEAN NOT NULL DEFAULT FALSE,
      leader_id BIGINT NULL,
      routed_owner_id BIGINT NULL,
      route_reason VARCHAR(255) NULL,
      route_conflict BOOLEAN NOT NULL DEFAULT FALSE,
      next_action VARCHAR(255) NULL,
      next_action_at TIMESTAMPTZ NULL,
      external_code VARCHAR(128) NULL,
      converted_account_id BIGINT NULL,
      converted_deal_id BIGINT NULL,
      attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
      assigned_at TIMESTAMPTZ NULL,
      first_followup_at TIMESTAMPTZ NULL,
      created_by BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      version INTEGER NOT NULL DEFAULT 1,
      CONSTRAINT pk_crm_leads PRIMARY KEY (id)
    )`,
    `CREATE TABLE IF NOT EXISTS crm_lead_events (
      id BIGSERIAL,
      lead_id BIGINT NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
      event_key VARCHAR(128) NOT NULL,
      kind VARCHAR(40) NOT NULL,
      recording_id VARCHAR(128) NULL,
      actor_id BIGINT NOT NULL,
      delta JSONB NOT NULL DEFAULT '{}'::jsonb,
      sync_status VARCHAR(32) NOT NULL DEFAULT 'none',
      sync_detail JSONB NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_crm_lead_events PRIMARY KEY (id)
    )`,
    ...CRM_LEAD_INDEXES.map(buildLeadIndexSql),
  ];
}

export function createSequelizeSqlExecutor(db: Database): SqlExecutor {
  const runQuery = async <Row = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
    transaction?: object,
  ): Promise<SqlQueryResult<Row>> => {
    const options: Record<string, unknown> = { bind: params };
    if (transaction) options.transaction = transaction;
    const raw = await db.sequelize.query(sql, options as { transaction: object });
    if (Array.isArray(raw)) {
      const first = raw[0];
      return { rows: Array.isArray(first) ? (first as Row[]) : [] };
    }
    return { rows: [] };
  };

  return {
    query: (sql, params) => runQuery(sql, params),
    transaction: async fn => db.sequelize.transaction(async tx =>
      fn({
        query: (sql, params) => runQuery(sql, params, tx),
      }),
    ),
  };
}

export async function verifyLeadUniqueIndexes(executor: SqlExecutor): Promise<void> {
  const result = await executor.query<{ indexname: string; indexdef: string }>(
    `SELECT indexname, indexdef
     FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename IN ('crm_leads', 'crm_lead_events')`,
  );
  const byName = new Map(result.rows.map(row => [row.indexname, row.indexdef]));
  for (const spec of CRM_LEAD_INDEXES.filter(item => item.unique)) {
    const def = byName.get(spec.name);
    if (!def) {
      throw new Error(`MISSING_UNIQUE_INDEX:${spec.name}`);
    }
    for (const token of spec.requiredDefTokens) {
      if (!def.includes(token)) {
        throw new Error(`INVALID_UNIQUE_INDEX_DEF:${spec.name}`);
      }
    }
  }
}

export async function ensureLeadWriteGuard(executor: SqlExecutor): Promise<void> {
  for (const sql of buildLeadUniqueIndexGuards()) {
    await executor.query(sql);
  }
  await verifyLeadUniqueIndexes(executor);
}

export async function ensureLeadSchema(executorOrDb: SqlExecutor | Database): Promise<void> {
  const executor: SqlExecutor = 'query' in executorOrDb
    ? executorOrDb
    : createSequelizeSqlExecutor(executorOrDb);

  const run = async (exec: SqlExecutor) => {
    for (const sql of buildLeadDdlStatements()) {
      await exec.query(sql);
    }
    await ensureLeadWriteGuard(exec);
  };

  if (executor.transaction) {
    await executor.transaction(run);
  } else {
    await run(executor);
  }
}
