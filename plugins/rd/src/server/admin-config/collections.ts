import type { CollectionOptions, Database } from '@nocobase/database';

export const CONFIG = 'rd_admin_configs';
export const HISTORY = 'rd_admin_config_snapshots';
export const MCP_READONLY_CONFIG_TABLES = [CONFIG, HISTORY];

function field(name: string, title: string, type = 'string') {
  return { name, type, allowNull: true, interface: type === 'jsonb' ? 'json' : 'input', uiSchema: { title } };
}
function fields() {
  return [field('module', '模块'), field('version', '版本', 'integer'), field('payload', '配置', 'jsonb')];
}
export const configCollections: CollectionOptions[] = [
  {
    name: CONFIG, title: '工作台配置', createdAt: false, updatedAt: false,
    fields: fields(), indexes: [{ name: 'rd_config_module', unique: true, fields: ['module'] }],
  },
  {
    name: HISTORY, title: '配置变更快照', createdAt: false, updatedAt: false,
    fields: [...fields(), field('previous', '变更前', 'jsonb'), field('operation', '操作'),
      field('actor', '操作账号'), field('time', '操作时间')],
    indexes: [{ name: 'rd_snapshot_version', unique: true, fields: ['module', 'version'] }],
  },
];

// Like the other additive modules, keep these tables out of the legacy collection sync.
export async function upgradeConfig(db: Database, build: (definition: CollectionOptions) => string[]) {
  await db.sequelize.transaction(async transaction => {
    const run = (sql: string) => db.sequelize.query(sql, { transaction });
    for (const statement of configCollections.flatMap(build)) await run(statement);
    await run('ALTER TABLE IF EXISTS rd_ipd_risks ADD COLUMN IF NOT EXISTS risk_type VARCHAR(32)');
    await run('ALTER TABLE IF EXISTS rd_plm_ecrs ADD COLUMN IF NOT EXISTS change_scope VARCHAR(32)');
    await run(`CREATE OR REPLACE FUNCTION rd_reject_snapshot_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Immutable configuration snapshot' USING ERRCODE = '42501'; END; $$`);
    await run(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'rd_config_immutable'
        AND tgrelid = 'rd_admin_config_snapshots'::regclass) THEN
        CREATE TRIGGER rd_config_immutable BEFORE UPDATE OR DELETE ON rd_admin_config_snapshots
        FOR EACH ROW EXECUTE FUNCTION rd_reject_snapshot_mutation();
      END IF;
    END $$`);
  });
}
