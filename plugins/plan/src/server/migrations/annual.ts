import type { Query } from '../database';

export async function applyAnnualSchema(query: Query) {
  await query(`CREATE UNIQUE INDEX IF NOT EXISTS plan_annual_current ON planning.plan_working_versions (record_id)
    WHERE kind = 'draft' AND stage = 'planning-annual'`);
  await query(`CREATE INDEX IF NOT EXISTS plan_annual_publish_history ON planning.plan_working_versions (record_id, legacy_id DESC)
    WHERE kind = 'snapshot' AND stage = 'planning-annual'`);
  await query(`CREATE OR REPLACE FUNCTION planning.keep_annual_history() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_TABLE_NAME = 'plan_working_versions' THEN
        IF OLD.kind = 'snapshot' AND OLD.stage = 'planning-annual' THEN
          RAISE EXCEPTION 'Published annual planning snapshots are immutable' USING ERRCODE = '55000';
        END IF;
      ELSIF OLD.operation IN ('annual_submit', 'annual_return', 'annual_approve', 'annual_reopen') THEN
        RAISE EXCEPTION 'Annual planning transition audits are immutable' USING ERRCODE = '55000';
      END IF;
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END $$`);
  for (const table of ['plan_working_versions', 'plan_line_owner_audit']) {
    await query(`CREATE OR REPLACE TRIGGER plan_annual_keep_history BEFORE UPDATE OR DELETE
      ON planning.${table} FOR EACH ROW EXECUTE FUNCTION planning.keep_annual_history()`);
  }
}
