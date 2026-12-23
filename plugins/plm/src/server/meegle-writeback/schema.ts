import { itemKinds, workItems } from './work-items';
import { weeklyDdl } from '../weekly';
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

export function workItemTrackingFields(): CollectionFieldOptions[] {
  return [
    ...echoFields(),
    // Host db.sync runs before the plugin can backfill legacy rows.
    { name: 'local_edited_fields', type: 'jsonb', defaultValue: [], allowNull: true,
      interface: 'json', uiSchema: { title: '本地修改字段', type: 'array', readOnly: true } },
    { name: 'local_edited_at', type: 'date', allowNull: true,
      interface: 'datetime', uiSchema: { title: '本地修改时间', type: 'string', readOnly: true } },
    { name: 'local_edited_by', type: 'string', allowNull: true,
      interface: 'input', uiSchema: { title: '本地修改人', type: 'string', readOnly: true } },
  ];
}

const entities = ['project', 'task', 'subtask', 'node', ...itemKinds] as const;
const workItemTables = [...new Set(itemKinds.map(kind => workItems[kind].table))];
const allowed = `(CASE entity_type
  ${entities.map(kind => `WHEN '${kind}' THEN ARRAY['${localFields[kind].join("','")}']`).join(' ')} END)`;
const operationCheck = `(
  (operation='update' AND entity_type <> 'node' AND nullif(external_id,'') IS NOT NULL) OR
  (operation='update_node' AND entity_type='node' AND nullif(external_id,'') IS NOT NULL
    AND parent_external_id IS NOT DISTINCT FROM project_id AND local_version>=2) OR
  (operation='create_subtask' AND entity_type='subtask' AND parent_external_id IS NOT NULL) OR
  (operation='create' AND entity_type IN ('timesheet','issue','defect','risk')
    AND parent_external_id IS NULL AND (external_id IS NULL OR status='succeeded')))`;
const compatible = `(${allowed} IS NOT NULL AND (after_json - ${allowed})='{}'::jsonb AND (before_json - ${allowed})='{}'::jsonb
  AND changed_fields_json <@ to_jsonb(${allowed})
  AND (entity_type NOT IN ('node','task') OR jsonb_exists(after_json,'planned_start') = jsonb_exists(after_json,'planned_end'))
  AND (entity_type NOT IN ('subtask','issue','complaint') OR after_json->>'priority' IS DISTINCT FROM 'P3'))`;

// The two branches used identical constraint names for different allowlists.
// Replace both checks in one transaction, including on the legacy jobs table if present.
function upgradeChecks(table: 'rd_meegle_writeback_outbox' | 'rd_meegle_writeback_jobs') {
  return String.raw`DO $$
  DECLARE legacy record;
  BEGIN
    IF to_regclass('${table}') IS NULL THEN RETURN; END IF;
    -- PostgreSQL numbers anonymous multi-column checks in creation order. A
    -- suffix alone cannot distinguish a field allowlist from an unrelated check.
    LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE;
    FOR legacy IN
      SELECT conname, pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conrelid = '${table}'::regclass AND contype = 'c'
        AND (conname ~ '^${table}_(operation_)?check[0-9]*$'
          OR conname ~ '^rd_wb_(fields|operation)_v[0-4]$')
    LOOP
      IF (legacy.definition ~ '\mentity_type\M'
          AND legacy.definition ~ '\mafter_json\s*-\s+'
          AND legacy.definition ~ '''project''')
        OR (legacy.definition ~ '\moperation\s*=\s*(ANY\s*\(ARRAY\[|''update'')'
          AND legacy.definition ~ '''update'''
          AND legacy.definition ~ '''create_subtask''') THEN
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', '${table}', legacy.conname);
      END IF;
    END LOOP;
    ALTER TABLE ${table}
      DROP CONSTRAINT IF EXISTS rd_wb_operation_v5,
      DROP CONSTRAINT IF EXISTS rd_wb_fields_v5;
    -- Preserve historical diffs without allowing a partial legacy schedule to dispatch.
    UPDATE ${table} SET status='dead_letter',last_error='LEGACY_FIELDS',updated_at=now()
      WHERE status IN ('pending','failed','claimed') AND NOT (${compatible} AND ${operationCheck});
    ALTER TABLE ${table}
      ADD CONSTRAINT rd_wb_operation_v5 CHECK ${operationCheck} NOT VALID,
      ADD CONSTRAINT rd_wb_fields_v5 CHECK (jsonb_typeof(after_json)='object' AND after_json <> '{}'::jsonb
        AND jsonb_typeof(before_json)='object' AND jsonb_typeof(changed_fields_json)='array'
        AND jsonb_array_length(changed_fields_json)>0 AND ${compatible}) NOT VALID;
  END; $$`;
}

export const WRITEBACK_DDL = [
  ...weeklyDdl,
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
    operation text NOT NULL,
    changed_fields_json jsonb NOT NULL, before_json jsonb NOT NULL, after_json jsonb NOT NULL,
    echo_fingerprint varchar(128) NOT NULL, actor_user_id varchar(128) NOT NULL,
    source_channel text NOT NULL CHECK (source_channel IN ('workbench','mcp')),
    status text NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','claimed','succeeded','failed','dead_letter','cancelled')),
    retry_count integer NOT NULL DEFAULT 0, next_retry_at timestamptz NOT NULL DEFAULT now(),
    last_error varchar(64), claim_token uuid, lease_until timestamptz, permitted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`,
  upgradeChecks('rd_meegle_writeback_outbox'),
  upgradeChecks('rd_meegle_writeback_jobs'),
  `CREATE OR REPLACE FUNCTION rd_wb_check_route() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_NARGS <> ${entities.length + 1} OR NEW.meegle_type_key='' OR NEW.space_key IS DISTINCT FROM TG_ARGV[0]
        OR NEW.meegle_type_key IS DISTINCT FROM (CASE NEW.entity_type
          ${entities.map((kind, i) => `WHEN '${kind}' THEN TG_ARGV[${i + 1}]`).join(' ')} END)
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
  `ALTER TABLE IF EXISTS rd_ipd_timesheets
    ADD COLUMN IF NOT EXISTS source_system varchar(32) NOT NULL DEFAULT 'native',
    ADD COLUMN IF NOT EXISTS external_item_type varchar(32),
    ADD COLUMN IF NOT EXISTS external_work_item_id varchar(128),
    ADD COLUMN IF NOT EXISTS synced_at timestamptz`,
  `DO $$ BEGIN IF to_regclass('rd_ipd_timesheets') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_ipd_ts_src_ext ON rd_ipd_timesheets(source_system,external_work_item_id);
  END IF; END $$`,
  `ALTER TABLE IF EXISTS rd_ipd_issues ADD COLUMN IF NOT EXISTS priority varchar(16) NOT NULL DEFAULT 'P1'`,
  `ALTER TABLE IF EXISTS rd_ipd_requirements ADD COLUMN IF NOT EXISTS target_version varchar(120) NOT NULL DEFAULT ''`,
  ...workItemTables.flatMap(table => [
    `ALTER TABLE IF EXISTS ${table}
      ADD COLUMN IF NOT EXISTS local_edited_fields jsonb DEFAULT '[]'::jsonb,
      ALTER COLUMN local_edited_fields SET DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS local_edited_at timestamptz,
      ADD COLUMN IF NOT EXISTS local_edited_by varchar(128)`,
    `DO $$ BEGIN IF to_regclass('${table}') IS NOT NULL THEN
      UPDATE ${table} SET local_edited_fields = '[]'::jsonb WHERE local_edited_fields IS NULL;
    END IF; END $$`,
  ]),
  `DO $$ BEGIN IF to_regclass('rd_node_audit_logs') IS NOT NULL THEN
    CREATE OR REPLACE TRIGGER rd_node_audit_immutable BEFORE UPDATE OR DELETE ON rd_node_audit_logs
      FOR EACH ROW EXECUTE FUNCTION rd_wb_immutable();
  END IF; END $$`,
  ...['rd_projects', 'rd_ipd_tasks', 'rd_workflow_nodes', ...workItemTables].map(table => `ALTER TABLE IF EXISTS ${table}
    ADD COLUMN IF NOT EXISTS last_pushed_fields_json jsonb ${table === 'rd_workflow_nodes' ? '' : 'NOT NULL '}DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS last_pushed_at timestamptz,
    ADD COLUMN IF NOT EXISTS last_echo_fingerprint varchar(128)`),
];

export async function ensureWritebackSchema(db: Database): Promise<void> {
  // Refresh on bootstrap even if the table was first created with writeback disabled.
  // With no valid route, zero trigger arguments deny all inserts and route changes.
  const route = writebackRoute();
  const keys = route ? [route.space, ...entities.map(kind =>
    kind === 'node' ? (isNodeSpace(route.space) ? route.types.project : '') : route.types[kind] ?? '')] : [];
  await db.sequelize.transaction(async transaction => {
    for (const sql of WRITEBACK_DDL) await db.sequelize.query(sql, { transaction });
    await db.sequelize.query(`CREATE OR REPLACE TRIGGER rd_wb_check_route
      BEFORE INSERT OR UPDATE OF space_key, entity_type, meegle_type_key ON rd_meegle_writeback_outbox
      FOR EACH ROW EXECUTE FUNCTION rd_wb_check_route(${keys.map(key => `'${key}'`).join(',')})`, { transaction });
  });
}
