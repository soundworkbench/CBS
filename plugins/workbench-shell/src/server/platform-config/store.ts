import type { McpDatabase } from '../mcp-keys';

export const configs = 'wb_platform_configs';
export const snapshots = 'wb_platform_config_snapshots';
export const platformTables = [configs, snapshots];

export function registerPlatformCollections(db: McpDatabase) {
  const field = (name: string, type = 'string') => ({ name, type, allowNull: false });
  for (const name of platformTables) {
    db.collection({
      name, tableName: name, autoGenId: false, timestamps: false, createdAt: false, updatedAt: false,
      fields: [
        { ...field('id', 'integer'), primaryKey: true, autoIncrement: true },
        field('namespace'), field('module'), field('version', 'integer'), field('payload', 'json'),
        ...(name === snapshots ? [field('previous', 'json'), field('operation'), field('actor'), field('time', 'date')] : []),
      ],
    });
  }
}

export async function syncPlatformConfigs(db: McpDatabase) {
  for (const table of platformTables) {
    await db.getCollection(table).model.sync({ force: false, alter: false });
  }
  const sql = db.sequelize;
  if (sql.getDialect() !== 'postgres') return;
  // Some host versions map the portable json field to json instead of jsonb.
  for (const table of platformTables) {
    for (const column of table === snapshots ? ['payload', 'previous'] : ['payload']) {
      await sql.query(`DO $$ BEGIN
        IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = '${table}'::regclass
          AND attname = '${column}' AND atttypid = 'json'::regtype) THEN
          ALTER TABLE ${table} ALTER COLUMN ${column} TYPE jsonb USING ${column}::jsonb;
        END IF;
      END; $$`);
    }
  }
  await sql.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_wb_plat_cfg_ns_mod ON ${configs} (namespace, module)`);
  await sql.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_wb_plat_snap_ns_mod_ver ON ${snapshots} (namespace, module, version)`);
  await sql.query(`CREATE OR REPLACE FUNCTION wb_platform_reject_mutation() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'Platform snapshots are immutable' USING ERRCODE = '42501';
    END; $$`);
  await sql.query(`DO $$ BEGIN
    CREATE TRIGGER wb_platform_config_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON ${snapshots}
      FOR EACH STATEMENT EXECUTE FUNCTION wb_platform_reject_mutation();
    EXCEPTION WHEN duplicate_object THEN NULL;
  END; $$`);
}
