import type { Database, CollectionFieldOptions } from '@nocobase/database';
import { PROJECT_FIELDS, SPACE, TASK_FIELDS, TYPES } from './contract';

export const WRITEBACK_TABLES = [
  'rd_meegle_writeback_config', 'rd_meegle_writeback_outbox', 'rd_meegle_writeback_audit',
] as const;
export function echoFields(): CollectionFieldOptions[] {
  return [
    { name: 'last_pushed_fields_json', type: 'jsonb', defaultValue: {}, allowNull: false,
      interface: 'json', uiSchema: { title: '待回读字段', type: 'object', readOnly: true } },
    { name: 'last_pushed_at', type: 'date', allowNull: true,
      interface: 'datetime', uiSchema: { title: '最近回写时间', type: 'string', readOnly: true } },
    { name: 'last_echo_fingerprint', type: 'string', allowNull: true,
      interface: 'input', uiSchema: { title: '回声摘要', type: 'string', readOnly: true } },
  ];
}

const allowed = `(CASE WHEN entity_type='project' THEN ARRAY['${PROJECT_FIELDS.join("','")}']
  ELSE ARRAY['${TASK_FIELDS.join("','")}'] END)`;

export const WRITEBACK_DDL = [
  `CREATE TABLE IF NOT EXISTS rd_meegle_writeback_config (
    id smallint PRIMARY KEY CHECK (id=1), enabled boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 0, updated_by varchar(128), reason varchar(200),
    updated_at timestamptz NOT NULL DEFAULT now())`,
  'INSERT INTO rd_meegle_writeback_config(id) VALUES (1) ON CONFLICT DO NOTHING',
  `CREATE TABLE IF NOT EXISTS rd_meegle_writeback_outbox (
    id bigserial PRIMARY KEY, idempotency_key varchar(128) NOT NULL UNIQUE,
    space_key text NOT NULL CHECK (space_key='${SPACE}'),
    entity_type text NOT NULL, meegle_type_key text NOT NULL,
    CHECK ((entity_type='project' AND meegle_type_key='${TYPES.project}') OR
      (entity_type='task' AND meegle_type_key='${TYPES.task}') OR
      (entity_type='subtask' AND meegle_type_key='${TYPES.subtask}')),
    local_id varchar(128) NOT NULL, external_id varchar(128), project_id varchar(128) NOT NULL,
    parent_external_id varchar(128), local_version integer NOT NULL,
    operation text NOT NULL CHECK (
      (operation='update' AND external_id IS NOT NULL AND length(external_id)>0) OR
      (operation='create_subtask' AND entity_type='subtask' AND parent_external_id IS NOT NULL)),
    changed_fields_json jsonb NOT NULL, before_json jsonb NOT NULL, after_json jsonb NOT NULL,
    CHECK (jsonb_typeof(after_json)='object' AND after_json <> '{}'::jsonb
      AND jsonb_typeof(before_json)='object' AND jsonb_typeof(changed_fields_json)='array'
      AND jsonb_array_length(changed_fields_json)>0
      AND (after_json - ${allowed})='{}'::jsonb AND (before_json - ${allowed})='{}'::jsonb
      AND changed_fields_json <@ to_jsonb(${allowed})),
    echo_fingerprint varchar(128) NOT NULL, actor_user_id varchar(128) NOT NULL,
    source_channel text NOT NULL CHECK (source_channel IN ('workbench','mcp')),
    status text NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','claimed','succeeded','failed','dead_letter','cancelled')),
    retry_count integer NOT NULL DEFAULT 0, next_retry_at timestamptz NOT NULL DEFAULT now(),
    last_error varchar(64), claim_token uuid, lease_until timestamptz, permitted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS rd_wb_due ON rd_meegle_writeback_outbox(next_retry_at,id)
    WHERE status IN ('pending','failed')`,
  `CREATE INDEX IF NOT EXISTS rd_wb_child_claim ON rd_meegle_writeback_outbox(parent_external_id)
    WHERE operation='create_subtask' AND status='claimed'`,
  `CREATE INDEX IF NOT EXISTS rd_wb_target ON rd_meegle_writeback_outbox(entity_type,local_id,id)
    WHERE status IN ('pending','failed','claimed')`,
  `CREATE TABLE IF NOT EXISTS rd_meegle_writeback_audit (
    id bigserial PRIMARY KEY, outbox_id bigint NOT NULL REFERENCES rd_meegle_writeback_outbox(id),
    actor_user_id varchar(128) NOT NULL, source_channel text NOT NULL, entity_type text NOT NULL,
    external_id varchar(128), diff_json jsonb NOT NULL, meegle_status varchar(64) NOT NULL,
    duration_ms integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE OR REPLACE FUNCTION rd_wb_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'immutable writeback audit'; END; $$`,
  `CREATE OR REPLACE TRIGGER rd_wb_immutable BEFORE UPDATE OR DELETE ON rd_meegle_writeback_audit
    FOR EACH ROW EXECUTE FUNCTION rd_wb_immutable()`,
  ...['rd_projects', 'rd_ipd_tasks'].map(table => `ALTER TABLE IF EXISTS ${table}
    ADD COLUMN IF NOT EXISTS last_pushed_fields_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS last_pushed_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_echo_fingerprint varchar(128)`),
];

export async function ensureWritebackSchema(db: Database): Promise<void> {
  await db.sequelize.transaction(async transaction => {
    for (const sql of WRITEBACK_DDL) await db.sequelize.query(sql, { transaction });
  });
}
