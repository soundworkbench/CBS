import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AdminDriftAudit, DriftFinding, RoleException } from '../shared/admin-drift';
import { DESIGN_SYSTEM_VIEWER } from '../shared/design-system';
import type { McpToolActor } from '../shared/server-registry';
import { allowlistTable } from './admin-allowlist';
import { id, privileged, type memberDirectory } from './admin-members';
import { McpError, type McpDatabase } from './mcp-keys';
import { redactText } from './mcp-privacy';

export const EXCEPTIONS = 'sw_role_exception_grants';
const day = 86_400_000;
const timestamp = z.string().datetime({ offset: true });
const upsert = z.object({
  userId: id, roleName: z.string().trim().min(1).max(128),
  reason: z.string().trim().min(1).max(240).refine(s => redactText(s) === s),
  expiresAt: timestamp.refine(s => Date.parse(s) > Date.now()), expectedUpdatedAt: timestamp.optional(),
}).strict();
const revoke = z.object({ id, expectedUpdatedAt: timestamp }).strict();
const columns = 'id,user_id,role_name,approved_by,expires_at,status,created_at,updated_at';
const iso = (value: unknown) => new Date(value instanceof Date ? value : String(value)).toISOString();
const subject = (userId: string) => '#' + createHash('sha256').update('member:' + userId).digest('hex').slice(0, 10);
const roleLabel = (name: string) => /^[a-z][a-z_]{0,63}$/.test(name) ? name : 'custom';

export function registerRoleExceptions(db: McpDatabase) {
  db.collection({
    name: EXCEPTIONS, tableName: EXCEPTIONS, timestamps: false, autoGenId: false, createdAt: false, updatedAt: false,
    indexes: [{ name: 'sw_role_exception_user_role_uidx', unique: true, fields: ['user_id', 'role_name'] }],
    fields: [
      { name: 'id', type: 'integer', primaryKey: true, autoIncrement: true, allowNull: false },
      ...['user_id', 'approved_by'].map(name => ({ name, type: 'bigInt', allowNull: false })),
      ...['role_name', 'reason', 'status'].map(name => ({ name, type: 'string', allowNull: false })),
      ...['expires_at', 'created_at', 'updated_at'].map(name => ({ name, type: 'date', allowNull: false })),
    ],
  });
}

// Match explicit standard roles only. A department prefix alone does not authorize an administrator.
const baselines: [RegExp, string, string[]][] = [
  [/研发|工程|engineering|^rd$|r&d/i, 'rd', ['rd_member', 'rd_viewer', 'rd_builder', 'rd_pmo', 'doc_control']],
  [/质量|品质|quality|qms/i, 'qms', ['qms_member', 'qms_viewer', 'qms_reader', 'qms_inspector']],
  [/销售|市场|sales|crm/i, 'crm', ['crm_sales', 'crm_member', 'crm_reader', 'crm_global_viewer']],
  [/规划|计划|planning/i, 'planning', ['planning_reader', 'planning_member', 'planning_planner']],
  [/洞察|分析|insights/i, 'insights', ['insights_reader', 'insights_analyst']],
  [/管理层|经营|^hub$/i, 'hub', ['hub_reader', 'hub_editor', 'crm_global_viewer']],
  [/信息技术|平台|^it$|platform/i, 'platform', ['ontology_reader', 'ontology_editor']],
];
const service = /^(svc|service|bot|robot|automation|system)(?:[_.-]|$)|(?:[_.-](?:bot|svc|service))$|服务账号|机器人/i;
const empty = z.object({}).strict();

export function adminDrift(db: McpDatabase, members: ReturnType<typeof memberDirectory>) {
  const sql = (statement: string, bind: unknown[] = [], transaction?: object) =>
    db.sequelize.query(statement, { type: 'SELECT', bind, transaction });

  async function save(actor: McpToolActor, input: unknown, revokeOnly: boolean, tx: object) {
    const change = revokeOnly ? revoke.parse(input) : upsert.parse(input);
    const creating = 'userId' in change;
    if (creating) {
      const target = await db.getRepository('users').findOne({
        filterByTk: change.userId, fields: ['id'], transaction: tx, lock: 'UPDATE',
      });
      if (String(target?.id) !== change.userId) throw new McpError(404, 'Member not found');
      const assigned = await members.bindings(tx, change.userId);
      if (!assigned.some(row => row.roleName === change.roleName)) throw new McpError(400, 'Role not assigned');
    }
    const [before] = await sql(`SELECT ${columns} FROM ${EXCEPTIONS} WHERE ` +
      (creating ? 'user_id=$1 AND role_name=$2' : 'id=$1'),
    creating ? [change.userId, change.roleName] : [change.id], tx);
    if (!creating && !before) throw new McpError(404, 'Exception not found');
    const owner = creating ? change.userId : String(before!.user_id);
    const role = creating ? change.roleName : String(before!.role_name);
    if (owner === actor.userId || (role === 'root' && !actor.roles.includes('root'))) {
      throw new McpError(403, 'Independent administrator required');
    }
    const current = before && before.status === 'active' && Date.parse(iso(before.expires_at)) > Date.now();
    const expected = change.expectedUpdatedAt;
    if ((!creating && !current) || (expected ? !before || iso(before.updated_at) !== iso(expected) : current)) {
      throw new McpError(409, 'Exception changed');
    }
    const now = new Date(Math.max(Date.now(), before ? Date.parse(iso(before.updated_at)) + 1 : 0)).toISOString();
    const [after] = !creating
      ? await sql(`UPDATE ${EXCEPTIONS} SET status='revoked',updated_at=$1
          WHERE id=$2 AND updated_at=$3 RETURNING ${columns}`, [now, change.id, iso(before!.updated_at)], tx)
      : before
        ? await sql(`UPDATE ${EXCEPTIONS} SET reason=$1,approved_by=$2,expires_at=$3,status='active',updated_at=$4
            WHERE id=$5 AND updated_at=$6 RETURNING ${columns}`,
          [change.reason, actor.userId, iso(change.expiresAt), now, before.id, iso(before.updated_at)], tx)
        : await sql(`INSERT INTO ${EXCEPTIONS} (user_id,role_name,reason,approved_by,expires_at,status,created_at,updated_at)
            VALUES ($1,$2,$3,$4,$5,'active',$6,$6) RETURNING ${columns}`,
          [owner, role, change.reason, actor.userId, iso(change.expiresAt), now], tx);
    if (!after) throw new McpError(409, 'Exception changed');
    return { targetId: String(after.id), before: before ?? null, after,
      result: { id: String(after.id), status: after.status, updatedAt: iso(after.updated_at) } };
  }

  // Probe the optional schema before selecting. Never fetch full directory or identity records.
  async function optional(table: string, fields: string[]) {
    const schema = await sql(db.sequelize.getDialect() === 'postgres'
      ? 'SELECT attname AS name FROM pg_attribute WHERE attrelid=to_regclass($1) AND attnum>0 AND NOT attisdropped'
      : 'SELECT name FROM pragma_table_info($1)', [db.sequelize.getDialect() === 'postgres' ? '"' + table + '"' : table]);
    const names = new Set(schema.map(row => row.name));
    return fields.every(field => names.has(field)) ? sql(`SELECT ${fields.join(',')} FROM "${table}"`) : [];
  }

  async function audit(input: unknown): Promise<AdminDriftAudit> {
    empty.parse(input);
    const now = Date.now();
    const [users, bindings, grants, keys, spikes, directory, allowlist] = await Promise.all([
      members.driftUsers(), members.bindings(),
      sql(`SELECT id,user_id,role_name,expires_at,updated_at FROM ${EXCEPTIONS} WHERE status='active' ORDER BY expires_at,id`),
      sql('SELECT DISTINCT user_id FROM sw_mcp_api_keys WHERE revoked_at IS NULL AND expires_at>$1', [new Date(now).toISOString()]),
      sql(`SELECT user_id FROM sw_mcp_audit_logs WHERE status='denied' AND user_id>0 AND created_at>=$1
        GROUP BY user_id HAVING COUNT(*)>=5`, [new Date(now - day).toISOString()]),
      optional('rd_org_directory_members', ['linked_user_id', 'department_name', 'active']),
      optional(allowlistTable(), ['identifier_type', 'identifier_value', 'status']),
    ]);
    const byId = new Map(users.map(user => [user.id, user]));
    const departments = new Map(directory.map(row => [String(row.linked_user_id), row]));
    const allowed = new Set(allowlist.filter(row => row.status === 'active')
      .map(row => row.identifier_type + ':' + String(row.identifier_value).trim().toLowerCase()));
    const mcp = new Set(keys.map(row => String(row.user_id)));
    const denied = new Set(spikes.map(row => String(row.user_id)));
    const roles = new Map<string, Set<string>>();
    for (const row of bindings) {
      const uid = String(row.userId);
      if (!roles.has(uid)) roles.set(uid, new Set());
      roles.get(uid)!.add(row.roleName);
    }
    const exceptions: RoleException[] = [];
    const covered = new Map<string, Map<string, RoleException>>();
    for (const row of grants) {
      const uid = String(row.user_id);
      const role = String(row.role_name);
      const expiry = Date.parse(iso(row.expires_at));
      if (expiry <= now) continue;
      const grant = { id: String(row.id), subject: subject(uid), roleName: roleLabel(role),
        expiresAt: iso(row.expires_at), updatedAt: iso(row.updated_at), expiring: expiry <= now + 7 * day };
      exceptions.push(grant);
      if (!covered.has(uid)) covered.set(uid, new Map());
      covered.get(uid)!.set(role, grant);
    }

    const items: DriftFinding[] = [];
    const noncompliant = new Set<string>();
    const counts = { high: 0, medium: 0, low: 0 };
    for (const uid of new Set([...byId.keys(), ...roles.keys(), ...mcp, ...denied, ...covered.keys()])) {
      const user = byId.get(uid);
      const entry = departments.get(uid);
      const name = String(entry?.department_name ?? '').trim();
      const baseline = baselines.find(([pattern]) => pattern.test(name));
      const assigned = [...roles.get(uid) ?? []].sort();
      const allowedLogin = !!user && [user.email, user.username].some(value =>
        value && allowed.has('email:' + value.trim().toLowerCase())) ||
        !!name && allowed.has('department:' + name.toLowerCase());
      const access = [...assigned.map(roleLabel), ...mcp.has(uid) ? ['MCP'] : [], ...allowedLogin ? ['OIDC'] : []];
      const add = (type: DriftFinding['type'], risk: DriftFinding['risk'], permissions = access) => {
        items.push({ subject: subject(uid), department: baseline?.[1] ?? '', type, risk, permissions });
        counts[risk]++;
        if (user && type !== 'exception_expiring') noncompliant.add(uid);
      };
      if ((user && !user.active || entry && !entry.active) && access.length) add('departed_with_access', 'high');
      if (!user || !(user.nickname.trim() || user.username.trim())) add('ghost_or_unnamed', 'medium');
      const excess = assigned.filter(role => role !== 'member' && role !== DESIGN_SYSTEM_VIEWER && !covered.get(uid)?.has(role));
      if (user && [user.username, user.nickname].some(value => service.test(value))) {
        const elevated = excess.filter(role => privileged(role) || /_(admin|owner|manager|editor|builder)$/.test(role));
        if (elevated.length) add('service_overprivileged', 'high', elevated.map(roleLabel));
      } else if (baseline) {
        const drift = excess.filter(role => !baseline[2].includes(role));
        if (drift.length) add('cross_dept_drift', drift.some(privileged) ? 'high' : 'medium', drift.map(roleLabel));
      }
      if (denied.has(uid)) add('mcp_denied_spike', 'medium', ['MCP']);
      for (const grant of covered.get(uid)?.values() ?? []) {
        if (grant.expiring) add('exception_expiring', 'low', [grant.roleName]);
      }
    }
    const totalUsers = users.length;
    const compliantUsers = totalUsers - noncompliant.size;
    return { metrics: { totalUsers, compliantUsers, complianceRate: totalUsers ? Math.round(compliantUsers * 1000 / totalUsers) / 10 : 100,
      highCount: counts.high, mediumCount: counts.medium, lowCount: counts.low,
      expiringExceptions: exceptions.filter(grant => grant.expiring).length }, items, exceptions };
  }

  return { audit, save };
}
