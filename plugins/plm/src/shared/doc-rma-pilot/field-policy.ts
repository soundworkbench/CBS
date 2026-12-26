import { z } from 'zod';

export const PILOT_POLICY_KEY = { namespace: 'plm', module: 'pilot_field_policy' } as const;

// A policy grants a position as a whole. Its host role aliases are not editable payload data.
export const PILOT_POSITIONS = [
  { key: 'pm', label: '项目经理', roles: ['rd_pm', 'pdt_manager', 'project_manager'] },
  { key: 'pmc', label: 'PMC', roles: ['rd_pmc'] },
  { key: 'production', label: '生产经理', roles: ['rd_production_mgr'] },
  { key: 'test', label: '测试', roles: ['qa_lead', 'quality_engineer', 'test_engineer'] },
  { key: 'hardware', label: '硬件工程师', roles: ['hw_engineer', 'hardware_engineer'] },
  { key: 'structure', label: '结构工程师', roles: ['me_engineer', 'structure_engineer'] },
  { key: 'supervisor', label: '工程主管', roles: ['rd_eng_supervisor'] },
  { key: 'admin', label: '兜底管理', roles: ['root', 'admin', 'rd_admin', 'rd_builder', 'plm_admin'] },
] as const;
export type PilotPosition = typeof PILOT_POSITIONS[number];
type PositionKey = PilotPosition['key'];
const positions = PILOT_POSITIONS.map(position => position.key);
const grant = z.array(z.enum(positions as [PositionKey, ...PositionKey[]])).max(positions.length)
  .refine(keys => new Set(keys).size === keys.length);

export const pilotFieldPolicySchema = z.object({
  create_and_base: grant,
  production_order_and_status: grant,
  planned_qty: grant,
  built_qty: grant,
  passed_qty_and_notes: grant,
  sw_versions: grant,
  hw_version: grant,
  mech_version: grant,
  void_batch: grant,
  manage_issues: grant,
}).strict();

export type PilotFieldPolicy = z.infer<typeof pilotFieldPolicySchema>;
export type PilotField = keyof PilotFieldPolicy;
export const PILOT_FIELDS = pilotFieldPolicySchema.keyof().options;

export const DEFAULT_PILOT_FIELD_POLICY: PilotFieldPolicy = {
  create_and_base: ['pm', 'admin'],
  production_order_and_status: ['pmc', 'admin'],
  planned_qty: ['pmc', 'production', 'admin'],
  built_qty: ['pmc', 'production', 'admin'],
  passed_qty_and_notes: ['pmc', 'production', 'test', 'admin'],
  sw_versions: ['test', 'admin'],
  hw_version: ['hardware', 'admin'],
  mech_version: ['structure', 'admin'],
  void_batch: ['supervisor', 'admin'],
  manage_issues: [...positions],
};

// Only an absent configuration gets defaults. Never re-grant a revoked bit on corrupt data.
export function normalizePilotFieldPolicy(value: unknown = DEFAULT_PILOT_FIELD_POLICY): PilotFieldPolicy {
  const policy = pilotFieldPolicySchema.parse(value);
  for (const field of PILOT_FIELDS) {
    policy[field] = positions.filter(key => policy[field].includes(key));
  }
  return policy;
}

export type PilotFieldPermissions = Record<PilotField, boolean> & {
  readOnlyHints: Partial<Record<PilotField, string>>;
};

export function resolvePilotFieldPermissions(
  userRoles: readonly string[],
  policy: PilotFieldPolicy = DEFAULT_PILOT_FIELD_POLICY,
): PilotFieldPermissions {
  const roles = new Set(userRoles.map(role => role.trim().toLowerCase()));
  const effective = { readOnlyHints: {} } as PilotFieldPermissions;
  for (const field of PILOT_FIELDS) {
    const owners = PILOT_POSITIONS.filter(position => policy[field].includes(position.key));
    effective[field] = owners.some(position => position.roles.some(role => roles.has(role)));
    if (!effective[field]) {
      const maintainers = owners.filter(owner => owner.key !== 'admin' || owners.length === 1);
      effective.readOnlyHints[field] = maintainers.length
        ? '只读，由' + maintainers.map(owner => owner.label).join('、') + '维护'
        : '只读，尚未分配维护岗位';
    }
  }
  return effective;
}

export function hasPilotPosition(roles: readonly string[]) {
  return PILOT_POSITIONS.some(position => position.roles.some(role => roles.includes(role)));
}
