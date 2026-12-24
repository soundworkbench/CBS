import type { CollectionFieldOptions } from '@nocobase/database';
import { complaintKeys, complaintLabels, type ComplaintKey } from '../../shared/ipd-ops/complaints';

export const column = (name: ComplaintKey) => name.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
const existing = ['projectId', 'productCode', 'title', 'severity', 'status', 'rootCause', 'reproSteps'];
const additions: Record<string, string> = {
  ...Object.fromEntries(complaintKeys.filter(k => !existing.includes(k)).map(k => [column(k), complaintLabels[k]])),
  owner_user_id: '客诉责任人 ID', external_table_key: '外部表键', external_record_id: '外部记录键',
  external_revision: '外部修订号',
};
const json = {
  follow_up_names: '多维表跟进人姓名',
  remote_collaborators: '远端协同人员快照',
  custom_fields: '产线扩展字段', collaborators: '协同人员',
};
export const complaintColumns: CollectionFieldOptions[] = [
  ...Object.entries(additions).map(([name, title]) => ({
    name, type: 'text', interface: 'textarea', allowNull: true,
    uiSchema: { title, type: 'string', readOnly: true },
  })),
  ...Object.entries(json).map(([name, title]) => ({
    name, type: 'jsonb', interface: 'json', allowNull: true,
    uiSchema: { title, type: name === 'custom_fields' ? 'object' : 'array', readOnly: true },
  })),
];

// The issue itself is the coalesced queue. Only a lease and its immutable snapshot
// live outside it. No worker, rule or audit table is exposed through native REST.
export const complaintDdl = [
  // The issue collection registers these shared fields through workItemTrackingFields & softDeleteFields.
  // Older 8D installations already have local_edited_fields without a default, and may lack soft-delete columns.
  `ALTER TABLE IF EXISTS rd_ipd_issues
    ADD COLUMN IF NOT EXISTS history_json JSONB,
    ADD COLUMN IF NOT EXISTS created_by_user_id VARCHAR(255),
    ADD COLUMN IF NOT EXISTS deleted_by_user_id VARCHAR(255),
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`,
  `ALTER TABLE IF EXISTS rd_ipd_issues ADD COLUMN IF NOT EXISTS local_edited_fields jsonb DEFAULT '[]'::jsonb`,
  `ALTER TABLE IF EXISTS rd_ipd_issues ALTER COLUMN local_edited_fields SET DEFAULT '[]'::jsonb`,
  'ALTER TABLE IF EXISTS rd_ipd_issues ' + complaintColumns.map(f =>
    'ADD COLUMN IF NOT EXISTS "' + f.name + '" ' + f.type).join(', '),
  `DO $$ BEGIN IF to_regclass('rd_ipd_issues') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS rd_complaint_external ON rd_ipd_issues(external_table_key,external_record_id);
  END IF; END $$`,
  `CREATE TABLE IF NOT EXISTS rd_complaint_policy (
    id smallint PRIMARY KEY CHECK(id=1), enabled boolean NOT NULL DEFAULT false,
    dry_run boolean NOT NULL DEFAULT true, hour smallint NOT NULL DEFAULT 9 CHECK(hour BETWEEN 0 AND 23),
    writeback boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 0, last_day date)`,
  'INSERT INTO rd_complaint_policy(id) VALUES(1) ON CONFLICT DO NOTHING',
  `CREATE TABLE IF NOT EXISTS rd_complaint_claims (
    issue_id bigint PRIMARY KEY, claim_id uuid UNIQUE NOT NULL, expires_at timestamptz NOT NULL,
    payload jsonb NOT NULL, worker text NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rd_complaint_audit (
    id bigserial PRIMARY KEY, issue_id bigint, event text NOT NULL, actor text NOT NULL,
    detail jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE OR REPLACE FUNCTION rd_complaint_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'immutable complaint audit'; END $$`,
  `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='rd_complaint_audit_guard'
    AND tgrelid='rd_complaint_audit'::regclass) THEN
    CREATE TRIGGER rd_complaint_audit_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON rd_complaint_audit
    FOR EACH STATEMENT EXECUTE FUNCTION rd_complaint_immutable();
  END IF; END $$`,
];
