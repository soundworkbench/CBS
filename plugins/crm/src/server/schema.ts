import { crmRoles } from '../shared/roles';
import type { CrmDatabase } from './host';

// Private policy tables have no generic collection resource.
export const tables = [
  `CREATE TABLE IF NOT EXISTS crm_user_scope_ext (
    id bigserial PRIMARY KEY, user_id bigint NOT NULL, role_name text NOT NULL, product_line text NOT NULL,
    department text NOT NULL, team text NOT NULL, enabled boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS crm_org_norm_rules (
    id bigserial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('department', 'team')),
    alias text NOT NULL, canonical text NOT NULL, enabled boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS crm_routing_rules (
    id bigserial PRIMARY KEY, product_line text NOT NULL, rule_key text NOT NULL, priority integer NOT NULL,
    criteria jsonb NOT NULL, target_team text NOT NULL, enabled boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS crm_pool_rules (
    id bigserial PRIMARY KEY, product_line text NOT NULL, rule_key text NOT NULL,
    idle_days integer NOT NULL CHECK (idle_days > 0), claim_limit integer NOT NULL CHECK (claim_limit > 0),
    enabled boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1)`,
];

export const uniqueIndexes = [
  'CREATE UNIQUE INDEX IF NOT EXISTS crm_scope_grant_uq ON crm_user_scope_ext (user_id, role_name, product_line, department, team)',
  'CREATE UNIQUE INDEX IF NOT EXISTS crm_org_alias_uq ON crm_org_norm_rules (kind, alias)',
  'CREATE UNIQUE INDEX IF NOT EXISTS crm_routing_rule_uq ON crm_routing_rules (product_line, rule_key)',
  'CREATE UNIQUE INDEX IF NOT EXISTS crm_pool_rule_uq ON crm_pool_rules (product_line, rule_key)',
];
export const lookupIndexes = [
  'CREATE INDEX IF NOT EXISTS crm_scope_line_idx ON crm_user_scope_ext (product_line, department, team) WHERE enabled',
  'CREATE INDEX IF NOT EXISTS crm_routing_priority_idx ON crm_routing_rules (product_line, priority) WHERE enabled',
  'CREATE INDEX IF NOT EXISTS crm_pool_idle_idx ON crm_pool_rules (product_line, idle_days) WHERE enabled',
];

export async function ensureCrmWriteIndexes(db: CrmDatabase, transaction: object) {
  for (const sql of uniqueIndexes) await db.sequelize.query(sql, { transaction });
}

export async function upgradeCrm(db: CrmDatabase) {
  await db.sequelize.transaction(async transaction => {
    for (const sql of tables) await db.sequelize.query(sql, { transaction });
    await ensureCrmWriteIndexes(db, transaction);
    for (const sql of lookupIndexes) await db.sequelize.query(sql, { transaction });
    const roles = db.getCollection('roles').model;
    for (const [name, title] of Object.entries(crmRoles)) {
      await roles.findOrCreate({
        where: { name }, transaction,
        defaults: { name, title, default: false, hidden: false, allowConfigure: false, allowNewMenu: false },
      });
    }
  });
}
