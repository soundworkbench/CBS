import type { Database } from '@nocobase/database';
import { platformConfigRegistry } from '../../../../workbench-shell/src/shared/server-registry';
import { docRmaPilotReadRoles } from '../../shared/access-control/roles';
import {
  DEFAULT_PILOT_FIELD_POLICY, PILOT_POLICY_KEY, PILOT_POSITIONS,
  normalizePilotFieldPolicy, pilotFieldPolicySchema, type PilotFieldPolicy,
} from '../../shared/doc-rma-pilot/field-policy';
import { ensureWorkbenchRoleExists } from '../plugin-schema-bootstrap';
import { plmDefaults } from '../rbac-policy';

export const pilotPolicyReaders: readonly string[] = [...new Set([
  ...docRmaPilotReadRoles, ...PILOT_POSITIONS.flatMap(position => [...position.roles]),
])];

export function registerPilotFieldPolicy(db: Database) {
  return platformConfigRegistry(db).register({
    ...PILOT_POLICY_KEY,
    title: '样机试制字段权限',
    editableRoles: plmDefaults['config.admin'],
    readRoles: pilotPolicyReaders,
    defaultValue: DEFAULT_PILOT_FIELD_POLICY,
    validate: value => pilotFieldPolicySchema.safeParse(value).success,
  });
}

// Read before opening the batch transaction. A missing relation aborts a PostgreSQL transaction.
export async function loadPilotFieldPolicy(db: Database): Promise<PilotFieldPolicy> {
  if (!db.sequelize?.query) return normalizePilotFieldPolicy();
  try {
    const [rows] = await db.sequelize.query(
      'SELECT payload FROM wb_platform_configs WHERE namespace=$1 AND module=$2',
      { bind: [PILOT_POLICY_KEY.namespace, PILOT_POLICY_KEY.module] },
    );
    if (!rows.length) return normalizePilotFieldPolicy();
    const payload = rows[0].payload;
    return normalizePilotFieldPolicy(typeof payload === 'string' ? JSON.parse(payload) : payload ?? null);
  } catch (error) {
    const e = error as { original?: { code?: string }; parent?: { code?: string }; code?: string };
    if ((e.original?.code ?? e.parent?.code ?? e.code) === '42P01' || /no such table: wb_platform_configs/i.test(String(error))) {
      return normalizePilotFieldPolicy();
    }
    throw error;
  }
}

export async function ensurePilotPolicyRolesExist(db: Database) {
  for (const position of PILOT_POSITIONS) {
    if (position.key !== 'pmc' && position.key !== 'production' && position.key !== 'supervisor' && position.key !== 'buyer') continue;
    await ensureWorkbenchRoleExists(db, {
      name: position.roles[0], title: position.label, description: '样机试制' + position.label,
    });
  }
  await ensureWorkbenchRoleExists(db, {
    name: 'quality_engineer', title: '质量/测试工程师', description: '样机试制质量与测试',
  });
}
