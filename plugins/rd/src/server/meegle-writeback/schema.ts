import type { Database, CollectionFieldOptions } from '@nocobase/database';
import { isNodeSpace } from './node-space';
import { localFields, writebackRoute } from './contract';

export const WRITEBACK_TABLES = [
  'rd_meegle_writeback_config', 'rd_meegle_writeback_outbox', 'rd_meegle_writeback_audit',
] as const;
export function echoFields({ allowNull = false } = {}): CollectionFieldOptions[] {
  return [
    { name: 'last_pushed_fields_json', type: 'jsonb', defaultValue: {}, allowNull,
      interface: 'json', uiSchema: { title: '待回读字段', type: 'object', readOnly: true } },
    { name: 'last_pushed_at', type: 'date', allowNull: true,
      interface: 'datetime', uiSchema: { title: '最近回写时间', type: 'string', readOnly: true } },
    { name: 'last_echo_fingerprint', type: 'string', allowNull: true,
      interface: 'input', uiSchema: { title: '回声摘要', type: 'string', readOnly: true } },
  ];
}

const allowed = `(CASE entity_type
  WHEN 'project' THEN ARRAY['${localFields.project.join("','")}']
  WHEN 'node' THEN ARRAY['${localFields.node.join("','")}']
  WHEN 'task' THEN ARRAY['${localFields.task.join("','")}']
  WHEN 'subtask' THEN ARRAY['${localFields.subtask.join("','")}'] END)`;
const compatible = `((after_json - ${allowed})='{}'::jsonb AND (before_json - ${allowed})='{}'::jsonb
  AND changed_fields_json <@ to_jsonb(${allowed})
  AND (entity_type NOT IN ('node','task') OR jsonb_exists(after_json,'planned_start') = jsonb_exists(after_json,'planned_end'))
  AND (entity_type <> 'subtask' OR after_json->>'priority' IS DISTINCT FROM 'P3'))`;

const operations = `(
  (operation='update' AND entity_type IN ('project','task','subtask') AND nullif(external_id,'') IS NOT NULL) OR
  (operation='create_subtask' AND entity_type='subtask' AND parent_external_id IS NOT NULL) OR
  (operation='update_node' AND entity_type='node' AND nullif(external_id,'') IS NOT NULL
    AND parent_external_id IS NOT DISTINCT FROM project_id AND local_version>=2))`;

export const WRITEBACK_DDL = [
  `CREATE TABLE IF NOT EXISTS rd_meegle_writeback_config (
    id smallint PRIMARY KEY CHECK (id=1), enabled boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 0, updated_by varchar(128), reason varchar(200),
    updated_at timestamptz NOT NULL DEFAULT now())`,
  'INSERT INTO rd_meegle_writeback_config(id) VALUES (1) ON CONFLICT DO NOTHING',
  `CREATE TABLE IF NOT EXISTS rd_meegle_writeback_outbox (
    id bigserial PRIMARY KEY, idempotency_key varchar(128) NOT NULL UNIQUE,
    space_key text NOT NULL,
    entity_type text NOT NULL, meegle_type_key text NOT NULL,
    local_id varchar(128) NOT NULL, external_id varchar(128), project_id varchar(128) NOT NULL,
    parent_external_id varchar(128), local_version integer NOT NULL,
    operation text NOT NULL CONSTRAINT rd_wb_operation_v3 CHECK ${operations},
    changed_fields_json jsonb NOT NULL, before_json jsonb NOT NULL, after_json jsonb NOT NULL,
    CONSTRAINT rd_wb_fields_v3 CHECK (jsonb_typeof(after_json)='object' AND after_json <> '{}'::jsonb
      AND jsonb_typeof(before_json)='object' AND jsonb_typeof(changed_fields_json)='array'
      AND jsonb_array_length(changed_fields_json)>0
      AND ${compatible}),
    echo_fingerprint varchar(128) NOT NULL, actor_user_id varchar(128) NOT NULL,
    source_channel text NOT NULL CHECK (source_channel IN ('workbench','mcp')),
    status text NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','claimed','succeeded','failed','dead_letter','cancelled')),
    retry_count integer NOT NULL DEFAULT 0, next_retry_at timestamptz NOT NULL DEFAULT now(),
    last_error varchar(64), claim_token uuid, lease_until timestamptz, permitted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
  // Upgrade existing queues as well. Preserve historical diffs, never dispatch a partial legacy schedule.
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='rd_meegle_writeback_outbox'::regclass
      AND conname='rd_wb_operation_v3') THEN
      ALTER TABLE rd_meegle_writeback_outbox ADD CONSTRAINT rd_wb_operation_v3 CHECK ${operations} NOT VALID;
      ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT IF EXISTS rd_meegle_writeback_outbox_check;
      ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT IF EXISTS rd_meegle_writeback_outbox_operation_check;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='rd_meegle_writeback_outbox'::regclass
      AND conname='rd_wb_fields_v3') THEN
      UPDATE rd_meegle_writeback_outbox SET status='dead_letter',last_error='LEGACY_FIELDS',updated_at=now()
        WHERE status IN ('pending','failed','claimed') AND NOT ${compatible};
      ALTER TABLE rd_meegle_writeback_outbox ADD CONSTRAINT rd_wb_fields_v3
        CHECK (jsonb_typeof(after_json)='object' AND after_json <> '{}'::jsonb
          AND jsonb_typeof(before_json)='object' AND jsonb_typeof(changed_fields_json)='array'
          AND jsonb_array_length(changed_fields_json)>0
          AND (status IN ('succeeded','cancelled','dead_letter') OR ${compatible})) NOT VALID;
      ALTER TABLE rd_meegle_writeback_outbox DROP CONSTRAINT IF EXISTS rd_wb_fields_v2;
    END IF;
  END; $$`,
  `CREATE OR REPLACE FUNCTION rd_wb_check_route() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_NARGS NOT IN (4,5) OR NEW.space_key IS DISTINCT FROM TG_ARGV[0]
        OR NEW.meegle_type_key IS DISTINCT FROM (CASE NEW.entity_type
          WHEN 'node' THEN TG_ARGV[4] WHEN 'project' THEN TG_ARGV[1] WHEN 'task' THEN TG_ARGV[2] WHEN 'subtask' THEN TG_ARGV[3] END)
      THEN RAISE EXCEPTION 'invalid writeback route'; END IF;
      RETURN NEW;
    END; $$`,
  `CREATE INDEX IF NOT EXISTS rd_wb_node_project ON rd_meegle_writeback_outbox(project_id,local_id,id DESC)
    WHERE entity_type='node'`,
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
  `DO $$ BEGIN IF to_regclass('rd_node_audit_logs') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER rd_node_audit_immutable BEFORE UPDATE OR DELETE ON rd_node_audit_logs
      FOR EACH ROW EXECUTE FUNCTION rd_wb_immutable();
  END IF; END $$`,
  ...['rd_projects', 'rd_ipd_tasks', 'rd_workflow_nodes'].map(table => `ALTER TABLE IF EXISTS ${table}
    ADD COLUMN IF NOT EXISTS last_pushed_fields_json jsonb ${table === 'rd_workflow_nodes' ? '' : 'NOT NULL '}DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS last_pushed_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_echo_fingerprint varchar(128)`),
];

export async function ensureWritebackSchema(db: Database): Promise<void> {
  // Refresh on bootstrap even if the table was first created with writeback disabled.
  // With no valid route, zero trigger arguments deny all inserts and route changes.
  const route = writebackRoute();
  const keys = route ? [route.space, route.types.project, route.types.task, route.types.subtask] : [];
  if (route && isNodeSpace(route.space)) keys.push(route.types.project);
  await db.sequelize.transaction(async transaction => {
    for (const sql of WRITEBACK_DDL) await db.sequelize.query(sql, { transaction });
    await db.sequelize.query(`CREATE OR REPLACE TRIGGER rd_wb_check_route
      BEFORE INSERT OR UPDATE OF space_key, entity_type, meegle_type_key ON rd_meegle_writeback_outbox
      FOR EACH ROW EXECUTE FUNCTION rd_wb_check_route(${keys.map(key => `'${key}'`).join(',')})`, { transaction });
  });
}
