import type { Database } from '@nocobase/database';
import { createLeadStore, type Tx } from '../../lead-store';

const tables = {
  crm_quotes: `
    quote_no text NOT NULL, version_no integer NOT NULL CHECK (version_no > 0),
    lock_version integer NOT NULL DEFAULT 1, deal_id bigint NOT NULL REFERENCES crm_deals(id),
    product_line text NOT NULL, created_by bigint NOT NULL, submitted_by bigint,
    status text NOT NULL CHECK (status IN ('draft','pending','approved','expired','void')),
    expires_at timestamptz NOT NULL, currency text NOT NULL, tax_included boolean NOT NULL,
    net_total numeric NOT NULL, gross_total numeric NOT NULL, approval_level integer NOT NULL,
    policy_version integer NOT NULL, workflow_id bigint, instance_id bigint, decision_node bigint,
    notified_node bigint, deal_version integer, deal_cents bigint NOT NULL, reason text, approved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()`,
  crm_quote_items: `
    quote_id bigint NOT NULL REFERENCES crm_quotes(id), line_no integer NOT NULL,
    product_code text, product_snapshot jsonb, spec text, qty numeric NOT NULL, unit_price numeric NOT NULL,
    discount numeric NOT NULL, tax_rate numeric NOT NULL, subtotal numeric NOT NULL,
    net numeric NOT NULL, gross numeric NOT NULL`,
  crm_channel_registrations: `
    customer_name text NOT NULL, norm_customer text NOT NULL, country_raw text NOT NULL, country_code text NOT NULL,
    province text NOT NULL, city text NOT NULL, city_norm text NOT NULL, product_raw text NOT NULL, product_code text NOT NULL,
    product_line text NOT NULL, owner_id bigint NOT NULL, department text NOT NULL, team text NOT NULL, region_code text NOT NULL,
    amount numeric(14,2) NOT NULL, status text NOT NULL CHECK (status IN ('pending','approved','rejected','expired')),
    reason text, starts_at timestamptz, expires_at timestamptz NOT NULL, reminded_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), decided_by bigint`,
};

type Index = [table: keyof typeof tables, name: string, columns: string, kind?: 'primary' | 'unique'];
export const quoteIndexes: Index[] = [
  ['crm_quotes', 'pk_crm_q_quotes', 'id', 'primary'],
  ['crm_quotes', 'uq_crm_q_no', 'quote_no,version_no', 'unique'],
  ['crm_quotes', 'idx_crm_q_deal_status', 'deal_id,status'],
  ['crm_quote_items', 'pk_crm_q_items', 'id', 'primary'],
  ['crm_quote_items', 'idx_crm_q_items_quote', 'quote_id,line_no'],
  ['crm_channel_registrations', 'pk_crm_q_chreg', 'id', 'primary'],
  ['crm_channel_registrations', 'idx_crm_q_chreg_4d', 'norm_customer,country_code,city_norm,product_code'],
  ['crm_channel_registrations', 'idx_crm_q_chreg_owner', 'owner_id,status,expires_at'],
];
export const privateTables = new Set(Object.keys(tables));

async function ensureIndexes(db: Database, tx: Tx, upgrade: boolean) {
  const { run } = createLeadStore(db);
  for (const [table, name, columns, kind] of quoteIndexes) {
    if (kind === 'primary') {
      if (upgrade) await run(`CREATE TABLE IF NOT EXISTS ${table} (id bigserial CONSTRAINT ${name} PRIMARY KEY,
        ${tables[table]})`, [], tx);
    } else if (upgrade || kind === 'unique') {
      await run(`CREATE ${kind ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${name} ON ${table} (${columns})`, [], tx);
    }
  }
  const rows = await run(`SELECT i.relname AS name,t.relname AS relation,x.indisunique AS uniq,x.indisprimary AS pk,
    (SELECT string_agg(a.attname::text, ',' ORDER BY k.ord)
      FROM unnest(x.indkey::int2[]) WITH ORDINALITY k(num,ord)
      JOIN pg_attribute a ON a.attrelid=x.indrelid AND a.attnum=k.num) AS cols
    FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_class t ON t.oid=x.indrelid
    WHERE i.relname=ANY($1::text[]) AND pg_table_is_visible(t.oid) AND pg_table_is_visible(i.oid)
    AND x.indisvalid AND x.indisready AND x.indimmediate AND x.indpred IS NULL AND x.indexprs IS NULL
    AND x.indnatts=x.indnkeyatts`, [quoteIndexes.map(index => index[1])], tx);
  for (const [table, name, columns, kind] of quoteIndexes) {
    const actual = rows.find(row => row.name === name);
    if (!actual || actual.relation !== table || actual.uniq !== !!kind || actual.pk !== (kind === 'primary') ||
      actual.cols !== columns) throw new Error('CRM_QUOTE_SCHEMA_INVALID ' + name);
  }
}

export const upgradeQuotes = (db: Database) => db.sequelize.transaction(tx => ensureIndexes(db, tx, true));
export const guardQuoteWrites = (db: Database, authorize?: (tx: Tx) => Promise<void>) =>
  db.sequelize.transaction(async tx => {
    await authorize?.(tx);
    await ensureIndexes(db, tx, false);
  });
