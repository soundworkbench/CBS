import type { Database } from '@nocobase/database';
import { CRM_ROLES, ROLE_LABELS } from '../shared/roles';

const sqlTypes = {
  string: 'VARCHAR(255)',
  bigInt: 'BIGINT',
  integer: 'INTEGER',
  jsonb: 'JSONB',
  boolean: 'BOOLEAN',
};

function collection(name: string, title: string, columns: Record<string, keyof typeof sqlTypes>,
  indexes: { name: string; fields: string[]; unique?: boolean }[]) {
  return {
    name, title, tableName: name, createdAt: false, updatedAt: false, indexes,
    fields: Object.entries(columns).map(([name, type]) => ({ name, type, allowNull: false })),
  };
}

// Share the index definitions between NocoBase sync and the SQL bootstrap.
// Existing tables also need unique indexes before any ON CONFLICT upsert.
export const CRM_COLLECTIONS = [
  collection('crm_user_scope_ext', '销售成员范围', {
    user_id: 'bigInt', region: 'string', org_path: 'string', team_id: 'string',
    product_lines: 'jsonb', enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_user_scope_ext_user_id', fields: ['user_id'], unique: true },
    { name: 'idx_crm_user_scope_ext_region', fields: ['region'] },
  ]),
  collection('crm_org_norm_rules', '组织归一规则', {
    pattern: 'string', region: 'string', dept_id: 'string', enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_org_norm_pattern_region', fields: ['pattern', 'region'], unique: true },
    { name: 'idx_crm_org_norm_dept_id', fields: ['dept_id'] },
  ]),
  collection('crm_routing_rules', '线索分派规则', {
    code: 'string', type: 'string', priority: 'integer', conditions: 'jsonb',
    target: 'jsonb', enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_routing_rules_code', fields: ['code'], unique: true },
    { name: 'idx_crm_routing_rules_type_prio', fields: ['type', 'priority'] },
  ]),
  collection('crm_pool_rules', '公海策略', {
    policy_code: 'string', protection_days: 'integer', claim_quota: 'integer',
    enabled: 'boolean', version: 'integer',
  }, [
    { name: 'uq_crm_pool_rules_policy_code', fields: ['policy_code'], unique: true },
  ]),
];

export function buildCrmDdlStatements() {
  return CRM_COLLECTIONS.flatMap(({ name, fields, indexes }) => [
    'CREATE TABLE IF NOT EXISTS ' + name + ' (id BIGSERIAL PRIMARY KEY, ' +
      fields.map(field => field.name + ' ' + sqlTypes[field.type] + ' NOT NULL').join(', ') + ')',
    ...indexes.map(index => 'CREATE ' + (index.unique ? 'UNIQUE ' : '') +
      'INDEX IF NOT EXISTS ' + index.name + ' ON ' + name + ' (' + index.fields.join(', ') + ')'),
  ]);
}

export async function ensureCrmSchema(db: Database) {
  await db.sequelize.transaction(async transaction => {
    for (const sql of buildCrmDdlStatements()) await db.sequelize.query(sql, { transaction });
    const roles = db.getRepository('roles');
    for (const name of CRM_ROLES) {
      if (await roles.findOne({ filter: { name }, transaction })) continue;
      await roles.create({
        values: { name, title: ROLE_LABELS[name], default: false, allowConfigure: false, allowNewMenu: false },
        transaction,
      });
    }
  });
}
