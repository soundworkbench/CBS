import type { Database } from '@nocobase/database';
import { CRM_ROLES, ROLE_LABELS } from '../shared/roles';

const sqlTypes = {
  string: 'VARCHAR(255)',
  bigInt: 'BIGINT',
  integer: 'INTEGER',
  jsonb: 'JSONB',
  boolean: 'BOOLEAN',
};

function collection(name: string, title: string, columns: Record<string, keyof typeof sqlTypes>,
  indexes: { name: string; fields: string[]; unique?: boolean }[]) {
  return {
    name, title, tableName: name, createdAt: false, updatedAt: false, indexes,
    fields: Object.entries(columns).map(([name, type]) => ({ name, type, allowNull: false })),
  };
}

// Share the index definitions between NocoBase sync and the SQL bootstrap.
// Existing tables also need unique indexes before any ON CONFLICT upsert.
export const CRM_COLLECTIONS = [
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

export function buildCrmDdlStatements() {
  return CRM_COLLECTIONS.flatMap(({ name, fields, indexes }) => [
    'CREATE TABLE IF NOT EXISTS ' + name + ' (id BIGSERIAL PRIMARY KEY, ' +
      fields.map(field => field.name + ' ' + sqlTypes[field.type] + ' NOT NULL').join(', ') + ')',
    ...indexes.map(index => 'CREATE ' + (index.unique ? 'UNIQUE ' : '') +
      'INDEX IF NOT EXISTS ' + index.name + ' ON ' + name + ' (' + index.fields.join(', ') + ')'),
  ]);
}

const leadSqlTypes = { ...sqlTypes, date: 'TIMESTAMPTZ', text: 'TEXT', decimal: 'NUMERIC', money: 'NUMERIC(14,2)' };
type LeadColumn = keyof typeof leadSqlTypes;

interface LeadIndex {
  name: string;
  fields: string[];
  unique?: boolean;
  where?: Record<string, string | null>;
}

// A trailing question mark marks a nullable column. Without a list of key columns the table gets its own ID.
function leadCollection(name: string, title: string,
  columns: Record<string, LeadColumn | `${LeadColumn}?`>, indexes: LeadIndex[], pkName = 'pk_' + name, pkFields?: string[]) {
  return {
    name, title, pkName, tableName: name, createdAt: false, updatedAt: false, indexes,
    ...(pkFields ? { pkFields, autoGenId: false } : {}),
    fields: Object.entries(columns).map(([name, declared]) => {
      const type = declared.replace('?', '') as LeadColumn;
      return {
        name, type: type === 'money' ? 'decimal' as const : type, allowNull: declared.endsWith('?'),
        ...(type === 'money' ? { precision: 14, scale: 2 } : {}), ...(pkFields?.includes(name) ? { primaryKey: true } : {}),
      };
    }),
  };
}

export const LEAD_COLLECTIONS = [
  leadCollection('crm_leads', '线索', {
    lead_code: 'string', company: 'string', contact_name: 'string?', phone_normalized: 'string?',
    source: 'string', proxy_purchase: 'boolean', designated_brand: 'string?', terminal_company: 'string?',
    region_code: 'string', product_line: 'string', department: 'string', team: 'string',
    owner_id: 'bigInt', leader_id: 'bigInt?', created_by: 'bigInt', status: 'string',
    intent: 'string?', next_follow_at: 'date?', needs_confirmation: 'jsonb', registry_status: 'string',
    score: 'integer', grade: 'string', score_factors: 'jsonb', deal_id: 'string?', version: 'integer',
    status_changed_at: 'date', created_at: 'date', updated_at: 'date',
    requirement_summary: 'text?', recommended_solution: 'text?', first_call_advice: 'text?', account_id: 'bigInt?',
    invalid_reason: 'string?', void_reason: 'string?', deleted_at: 'date?', deleted_by: 'bigInt?',
    contact_title: 'string?', contact_im: 'string?', contact_email: 'string?',
  }, [
    { name: 'uq_crm_leads_lead_code', fields: ['lead_code'], unique: true },
    { name: 'uq_crm_leads_phone_normalized', fields: ['phone_normalized'], unique: true, where: { deleted_at: null } },
    { name: 'idx_crm_leads_scope_status', fields: ['region_code', 'product_line', 'status', 'owner_id'] },
  ]),
  leadCollection('crm_lead_events', '线索事件', {
    // A follow-up confirmed through the work partner belongs to a customer or a deal and has no lead.
    lead_id: 'bigInt?', event_key: 'string', kind: 'string', actor_id: 'bigInt',
    recording_id: 'string?', request_hash: 'string', payload: 'jsonb', created_at: 'date',
    wp_draft_id: 'string?', wp_status: 'string?', wp_undone_at: 'date?',
  }, [
    { name: 'uq_crm_lead_events_event_key', fields: ['event_key'], unique: true },
    { name: 'uq_crm_lead_events_recording', fields: ['recording_id'], unique: true },
    { name: 'uq_crm_lead_events_conversion', fields: ['lead_id'], unique: true, where: { kind: 'convert' } },
    { name: 'idx_crm_lead_events_timeline', fields: ['lead_id', 'created_at'] },
    // Every other event keeps NULL here, and NULL never collides.
    { name: 'uq_crm_wp_event_draft', fields: ['wp_draft_id'], unique: true },
  ]),
];

export const ACCOUNT_COLLECTIONS = [
  leadCollection('crm_accounts', '客户', {
    account_code: 'string', name: 'string', legal_entity_name: 'string', credit_code: 'string?', erp_bp_code: 'string?',
    parent_group_id: 'bigInt?', bg_name: 'string?', bg_region_focus: 'string?', bu_name: 'string?',
    ownership_type: 'string', entity_isolated: 'boolean', grade: 'string', status: 'string',
    region_code: 'string', product_line: 'string', department: 'string', team: 'string', owner_id: 'bigInt',
    historical_deal_amount: 'decimal', active_deal_count: 'integer', last_deal_at: 'date?', has_overseas_deal: 'boolean',
    last_follow_at: 'date?', version: 'integer', merged_into_id: 'bigInt?',
    created_by: 'bigInt', created_at: 'date', updated_at: 'date',
  }, [
    { name: 'uq_crm_accounts_bp', fields: ['erp_bp_code'], unique: true },
    { name: 'uq_crm_accounts_credit', fields: ['credit_code'], unique: true },
    { name: 'idx_crm_accounts_group', fields: ['parent_group_id', 'bg_name', 'bu_name'] },
    { name: 'uq_crm_accounts_code', fields: ['account_code'], unique: true },
  ]),
  leadCollection('crm_contacts', '客户联系人', {
    account_id: 'bigInt', name: 'string', title: 'string?', department: 'string?', decision_role: 'string',
    phone_normalized: 'string?', phone_masked: 'string?', email: 'string?', im_handle: 'string?',
    reports_to_contact_id: 'bigInt?', is_departed: 'boolean', linked_deal_ids: 'jsonb', version: 'integer',
    created_by: 'bigInt', created_at: 'date', updated_at: 'date',
  }, [
    { name: 'uq_crm_contacts_phone', fields: ['account_id', 'phone_normalized'], unique: true },
    { name: 'idx_crm_contacts_acct', fields: ['account_id'] },
  ]),
  leadCollection('crm_account_collaborators', '客户协作成员', {
    account_id: 'bigInt', user_union_id: 'string', user_id: 'bigInt', access_level: 'string',
    granted_by: 'bigInt', created_at: 'date',
  }, [
    { name: 'uq_crm_acct_collab', fields: ['account_id', 'user_union_id'], unique: true },
  ], 'pk_crm_acct_collab'),
  leadCollection('crm_account_links', '客户渠道关系', {
    account_id: 'bigInt', partner_id: 'bigInt', kind: 'string', notes: 'text?', created_by: 'bigInt', created_at: 'date',
  }, [
    { name: 'uq_crm_acct_links', fields: ['account_id', 'partner_id', 'kind'], unique: true },
  ], 'pk_crm_acct_links'),
];

export const DEAL_COLLECTIONS = [
  leadCollection('crm_deals', '商机', {
    deal_code: 'string', name: 'string', account_id: 'bigInt', source_lead_id: 'bigInt?', create_key: 'string?',
    owner_id: 'bigInt', department: 'string', team: 'string', region_code: 'string', product_line: 'string',
    amount: 'money', weighted_amount: 'money', stage: 'string', probability: 'integer', expected_end_date: 'date?',
    stage_entered_at: 'date', next_action: 'string?', next_action_due_at: 'date?',
    control_level: 'string', priority_grade: 'string?', is_key_deal: 'boolean', strategic_tags: 'jsonb',
    milestones_json: 'jsonb', attachments_json: 'jsonb', ai_score: 'integer', ai_score_factors: 'jsonb',
    requirement_summary: 'text?', win_loss_reason: 'string?', review_summary: 'text?', contract_amount: 'money?',
    order_no: 'string?', closed_at: 'date?', health_notified_at: 'date?', version: 'integer',
    created_by: 'bigInt', created_at: 'date', updated_at: 'date', deleted_at: 'date?',
  }, [
    // A deal without a lead keeps NULL here, and NULL never collides.
    { name: 'uq_crm_deals_lead', fields: ['source_lead_id'], unique: true },
    { name: 'idx_crm_deals_pipeline', fields: ['owner_id', 'stage', 'expected_end_date'] },
    { name: 'idx_crm_deals_account', fields: ['account_id'] },
  ]),
  leadCollection('crm_deal_line_items', '商机产品明细', {
    deal_id: 'bigInt', product_line: 'string', product: 'string', spec: 'text?', is_nonstandard: 'boolean',
    quantity: 'integer', unit_price: 'money', subtotal: 'money', created_by: 'bigInt', created_at: 'date',
  }, [
    { name: 'idx_crm_deal_items_deal', fields: ['deal_id'] },
  ], 'pk_crm_deal_items'),
  leadCollection('crm_deal_blockers', '商机工程卡点', {
    deal_id: 'bigInt', title: 'string', description: 'text?', target_department: 'string', assignee_id: 'bigInt',
    due_date: 'date', priority: 'string', status: 'string', resolution: 'text?', resolved_by: 'bigInt?', resolved_at: 'date?',
    nudged_at: 'date?', nudged_by: 'bigInt?', notice_kind: 'string?', notice_due_at: 'date?', version: 'integer',
    created_by: 'bigInt', created_at: 'date', updated_at: 'date',
  }, [
    { name: 'idx_crm_blockers_due', fields: ['assignee_id', 'status', 'due_date'] },
    { name: 'idx_crm_blockers_deal', fields: ['deal_id', 'status'] },
  ]),
  leadCollection('crm_deal_stars', '商机个人收藏', {
    user_union_id: 'string', deal_id: 'bigInt', created_at: 'date',
  }, [], 'pk_crm_deal_stars', ['user_union_id', 'deal_id']),
  leadCollection('crm_deal_contacts', '商机联系人', {
    deal_id: 'bigInt', contact_id: 'bigInt', created_by: 'bigInt', created_at: 'date',
  }, [], 'pk_crm_deal_contacts', ['deal_id', 'contact_id']),
];

// The customer itself stays in crm_accounts. While its record here is available, it has no owner there.
export const POOL_COLLECTIONS = [
  leadCollection('crm_pool_records', '公海状态', {
    account_id: 'bigInt', status: 'string', reason: 'string', entered_at: 'date', entered_by: 'bigInt',
    claimed_by: 'bigInt?', left_at: 'date?', version: 'integer', updated_at: 'date',
  }, [
    { name: 'idx_crm_pool_records_status_time', fields: ['status', 'entered_at'] },
  ], 'pk_crm_pool_records', ['account_id']),
  leadCollection('crm_pool_cooldowns', '公海再领冷却', {
    account_id: 'bigInt', user_id: 'bigInt', claimable_at: 'date', created_at: 'date',
  }, [], 'pk_crm_pool_cooldowns', ['account_id', 'user_id']),
  leadCollection('crm_pool_events', '公海流转事件', {
    event_key: 'string', action: 'string', account_id: 'bigInt', user_id: 'bigInt', actor_id: 'bigInt',
    detail: 'jsonb', created_at: 'date',
  }, [
    { name: 'uq_crm_pool_events_key', fields: ['event_key'], unique: true },
    { name: 'idx_crm_pool_events_action_time', fields: ['action', 'created_at'] },
    { name: 'idx_crm_pool_events_user_time', fields: ['user_id', 'created_at'] },
  ]),
];

export const PARTNER_COLLECTIONS = [
  leadCollection('crm_wp_hmac_nonces', '伙伴请求防重放', {
    client_id: 'string', nonce: 'string', expires_at: 'date',
  }, [
    { name: 'idx_crm_wp_nonce_expiry', fields: ['expires_at'] },
  ], 'pk_crm_wp_hmac_nonces', ['client_id', 'nonce']),
  leadCollection('crm_wp_followup_drafts', '伙伴跟进草稿', {
    draft_id: 'string', client_id: 'string', idempotency_key: 'string', request_hash: 'string', owner_id: 'bigInt', status: 'string',
    content: 'jsonb', account_id: 'bigInt?', deal_id: 'bigInt?', mode: 'string?', followup_id: 'bigInt?',
    created_at: 'date', expires_at: 'date', committed_at: 'date?', updated_at: 'date',
  }, [
    { name: 'uq_crm_wp_draft_request', fields: ['client_id', 'idempotency_key'], unique: true },
    { name: 'idx_crm_wp_draft_expiry', fields: ['expires_at'] },
  ], 'pk_crm_wp_followup_drafts', ['draft_id']),
];

// Together with the one key on the shared events that a confirmed draft relies on.
const PARTNER_KEYS = [
  ...PARTNER_COLLECTIONS,
  leadCollection('crm_lead_events', '线索事件', {}, [{ name: 'uq_crm_wp_event_draft', fields: ['wp_draft_id'], unique: true }]),
];

const ADDED_COLUMNS = ['account_id', 'invalid_reason', 'void_reason', 'deleted_at', 'deleted_by',
  'contact_title', 'contact_im', 'contact_email', 'wp_draft_id', 'wp_status', 'wp_undone_at'];

type CrmCollection = ReturnType<typeof leadCollection>;

function buildDdlStatements(collections: CrmCollection[]) {
  return collections.flatMap(({ name, fields, indexes, pkName, pkFields }) => [
    'CREATE TABLE IF NOT EXISTS ' + name + ' (' + (pkFields ? '' : 'id BIGSERIAL, ') + fields.map(field =>
      field.name + ' ' + leadSqlTypes[field.precision ? 'money' : field.type] + (field.allowNull ? '' : ' NOT NULL')).join(', ') +
      ', CONSTRAINT ' + pkName + ' PRIMARY KEY (' + (pkFields ?? ['id']).join(', ') + '))',
    // Text columns and the listed ones came after the first release, so an existing table gets them here.
    ...fields.filter(field => field.allowNull && (field.type === 'text' || ADDED_COLUMNS.includes(field.name))).map(field =>
      'ALTER TABLE ' + name + ' ADD COLUMN IF NOT EXISTS ' + field.name + ' ' + leadSqlTypes[field.type]),
    // A table first created by the host collection sync carries the default key name.
    "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '" + name + "_pkey' AND conrelid = '" +
      name + "'::regclass) THEN ALTER TABLE " + name + ' RENAME CONSTRAINT ' + name + '_pkey TO ' + pkName +
      '; END IF; END $$',
    // The phone key once covered every row. A soft-deleted lead must not block its number, so replace that form.
    ...indexes.filter(index => index.where && Object.values(index.where).includes(null)).map(index =>
      "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('" + index.name +
      "') AND indpred IS NULL) THEN DROP INDEX " + index.name + '; END IF; END $$'),
    ...indexes.map(index => 'CREATE ' + (index.unique ? 'UNIQUE ' : '') + 'INDEX IF NOT EXISTS ' + index.name +
      ' ON ' + name + ' (' + index.fields.join(', ') + ')' + (index.where
      ? ' WHERE ' + Object.entries(index.where).map(([key, value]) =>
        key + (value === null ? ' IS NULL' : " = '" + value + "'")).join(' AND ') : '')),
  ]);
}

export const buildLeadDdlStatements = () => [
  ...buildDdlStatements(LEAD_COLLECTIONS),
  // Released with a mandatory lead.
  'ALTER TABLE crm_lead_events ALTER COLUMN lead_id DROP NOT NULL',
];
export const buildAccountDdlStatements = () => buildDdlStatements(ACCOUNT_COLLECTIONS);
export const buildDealDdlStatements = () => buildDdlStatements(DEAL_COLLECTIONS);

// Every key an ON CONFLICT may name. A primary key is backed by an index of the same name, so the statement only
// does something where a table came without it.
const uniqueKeys = (collections: CrmCollection[]) => collections.flatMap(({ name, pkName, pkFields, indexes }) =>
  [...(pkFields ? [{ name: pkName, fields: pkFields }] : []), ...indexes.filter(index => index.unique)].map(index =>
    'CREATE UNIQUE INDEX IF NOT EXISTS ' + index.name + ' ON ' + name + ' (' + index.fields.join(', ') + ')'));

export const buildPartnerDdlStatements = () => [...buildDdlStatements(PARTNER_COLLECTIONS), ...uniqueKeys(PARTNER_KEYS)];

const POOL_EVENTS_TRIGGER ='trg_crm_pool_events_append_only';

export const buildPoolDdlStatements = () => [
  ...buildDdlStatements(POOL_COLLECTIONS),
  ...uniqueKeys(POOL_COLLECTIONS),
  'CREATE OR REPLACE FUNCTION crm_pool_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ' +
    "RAISE EXCEPTION 'Pool events are append only' USING ERRCODE = '42501'; END; $$",
  // A trigger per statement also refuses a truncate and a statement that matches no row.
  'CREATE OR REPLACE TRIGGER ' + POOL_EVENTS_TRIGGER + ' BEFORE UPDATE OR DELETE OR TRUNCATE ON crm_pool_events ' +
    'FOR EACH STATEMENT EXECUTE FUNCTION crm_pool_events_append_only()',
];

// Startup guard. IF NOT EXISTS accepts any index of the same name, so compare the actual
// definitions before serving writes that depend on them.
async function verifySchema(db: Database, collections: CrmCollection[], code: string) {
  const names = collections.map(table => "'" + table.name + "'").join(', ');
  const [rows] = await db.sequelize.transaction(transaction => db.sequelize.query(
    `SELECT i.relname AS name, t.relname AS table_name, x.indisunique AS is_unique,
      pg_get_expr(x.indpred, x.indrelid) AS predicate,
      (SELECT string_agg(a.attname::text, ',' ORDER BY k.ord)
        FROM unnest(x.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum) AS columns
    FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid
    WHERE x.indisvalid AND t.relname IN (${names}) AND pg_table_is_visible(t.oid)`,
    { transaction })) as [Record<string, unknown>[]];
  const actual = new Map(rows.map(row => [row.name, row]));
  for (const table of collections) {
    const expected: LeadIndex[] = [{ name: table.pkName, fields: table.pkFields ?? ['id'], unique: true }, ...table.indexes];
    for (const index of expected) {
      const row = actual.get(index.name);
      const predicate = String(row?.predicate ?? '');
      if (!row || row.table_name !== table.name || row.is_unique !== !!index.unique ||
          row.columns !== index.fields.join(',') || !!index.where !== !!predicate ||
          Object.entries(index.where ?? {}).some(([key, value]) =>
            !predicate.includes(key) || !predicate.includes(value === null ? 'IS NULL' : "'" + value + "'"))) {
        throw new Error(code + ': ' + index.name);
      }
    }
  }
}

export const verifyLeadSchema = (db: Database) => verifySchema(db, LEAD_COLLECTIONS, 'CRM_LEAD_SCHEMA_INVALID');
export const verifyAccountSchema = (db: Database) => verifySchema(db, ACCOUNT_COLLECTIONS, 'CRM_ACCOUNT_SCHEMA_INVALID');
export const verifyDealSchema = (db: Database) => verifySchema(db, DEAL_COLLECTIONS, 'CRM_DEAL_SCHEMA_INVALID');

export const verifyPartnerSchema = (db: Database) => verifySchema(db, PARTNER_KEYS, 'CRM_PARTNER_SCHEMA_INVALID');

export async function verifyPoolSchema(db: Database) {
  await verifySchema(db, POOL_COLLECTIONS, 'CRM_POOL_SCHEMA_INVALID');
  // Bits of tgtype: 2 before, 8 delete, 16 update, 32 truncate.
  const [rows] = await db.sequelize.transaction(transaction => db.sequelize.query(
    "SELECT tgname FROM pg_trigger WHERE tgrelid = 'crm_pool_events'::regclass AND tgname = '" + POOL_EVENTS_TRIGGER +
      "' AND tgenabled IN ('O', 'A') AND (tgtype::int & 58) = 58", { transaction })) as [unknown[]];
  if (rows.length !== 1) throw new Error('CRM_POOL_SCHEMA_INVALID: ' + POOL_EVENTS_TRIGGER);
}

// Runs before the first write of a process and outside of any business transaction. Every ON CONFLICT relies on
// these keys, so a missing one is created and a different one of the same name stops the write.
function keyGuard(collections: CrmCollection[], verify: (db: Database) => Promise<void>) {
  const checks = new WeakMap<object, Promise<void>>();
  return async function ensureKeys(db: Database) {
    let pending = checks.get(db.sequelize);
    if (!pending) {
      pending = (async () => {
        await db.sequelize.transaction(async transaction => {
          for (const sql of uniqueKeys(collections)) await db.sequelize.query(sql, { transaction });
        });
        await verify(db);
      })().catch(error => {
        checks.delete(db.sequelize);
        throw error;
      });
      checks.set(db.sequelize, pending);
    }
    await pending;
  };
}

export const ensureDealKeys = keyGuard(DEAL_COLLECTIONS, verifyDealSchema);
export const ensurePoolKeys = keyGuard(POOL_COLLECTIONS, verifyPoolSchema);
export const ensurePartnerKeys = keyGuard(PARTNER_KEYS, verifyPartnerSchema);

export async function ensureCrmSchema(db: Database) {
  await db.sequelize.transaction(async transaction => {
    for (const sql of [...buildCrmDdlStatements(), ...buildLeadDdlStatements(), ...buildAccountDdlStatements(),
      ...buildDealDdlStatements(), ...buildPoolDdlStatements(), ...buildPartnerDdlStatements()]) {
      await db.sequelize.query(sql, { transaction });
    }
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
