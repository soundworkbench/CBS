import type { Handler } from '@nocobase/server';
import type { AccountStore } from '../../account-store';

export const snapshotGuard: Handler = async (ctx, next) => {
  if (ctx.action?.resourceName?.split('.').includes('crm_account_merge_snapshots')) {
    if (!ctx.state.currentUser?.id) ctx.throw(401, 'UNAUTHENTICATED');
    ctx.throw(403, 'CRM_ACCESS_DENIED');
  }
  return next();
};

export async function ensureSnapshots({ transact, run }: AccountStore) {
  await transact(async tx => {
    const sql = (statement: string) => run(statement, [], tx);
    await sql(`CREATE TABLE IF NOT EXISTS crm_account_merge_snapshots (
      id BIGSERIAL, target_account_id BIGINT NOT NULL, merged_at TIMESTAMPTZ NOT NULL,
      audit_id BIGINT NOT NULL, snapshot JSONB NOT NULL, CONSTRAINT pk_crm_ag_merges PRIMARY KEY (id))`);
    await sql('CREATE INDEX IF NOT EXISTS idx_crm_ag_merge_target ON crm_account_merge_snapshots (target_account_id, merged_at)');
    const indexes = await sql(`SELECT c.relname, i.indisprimary, i.indisunique, i.indisvalid AND i.indisready
      AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnatts = i.indnkeyatts AND am.amname = 'btree'
      AND 0 = ALL(i.indoption::int2[]) AS valid,
      (SELECT string_agg(pg_get_indexdef(i.indexrelid, n, true), ',' ORDER BY n)
        FROM generate_series(1, i.indnkeyatts::int) n) AS fields
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am am ON c.relam = am.oid
      WHERE i.indrelid = 'crm_account_merge_snapshots'::regclass`);
    const matches = (name: string, primary: boolean, fields: string) => indexes.some(row =>
      row.valid === true && row.relname === name && row.indisprimary === primary && row.indisunique === primary && row.fields === fields);
    if (indexes.length !== 2 || !matches('pk_crm_ag_merges', true, 'id') ||
      !matches('idx_crm_ag_merge_target', false, 'target_account_id,merged_at')) throw new Error('CRM_MERGE_SCHEMA_INVALID');
    await sql(`CREATE OR REPLACE FUNCTION crm_ag_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'CRM_MERGE_IMMUTABLE' USING ERRCODE = '42501'; END; $$`);
    await sql(`CREATE OR REPLACE TRIGGER trg_crm_ag_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
      ON crm_account_merge_snapshots FOR EACH STATEMENT EXECUTE FUNCTION crm_ag_append_only()`);
  });
}
