import { z } from 'zod';
import { isBusinessDomain } from '../shared/catalog';
import { DESIGN_SYSTEM_DOMAIN_ID, DESIGN_SYSTEM_VIEWER } from '../shared/design-system';
import type { McpToolActor } from '../shared/server-registry';
import type { WorkbenchRegistry } from '../shared/registry';
import { McpError, type McpDatabase } from './mcp-keys';

export const id = z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,18}$/)]).transform(String);
const integer = (min: number, max: number) => z.union([z.string().regex(/^\d+$/), z.number()]).pipe(z.coerce.number().int().min(min).max(max));
export const page = z.object({
  limit: integer(1, 200).default(50),
  offset: integer(0, 1_000_000).default(0),
});
export const search = page.extend({ keyword: z.string().trim().max(100).optional() });
const domains = ['platform', 'rd', 'qms', 'planning', 'insights', 'hub', 'crm', 'system'] as const;
const roleName = z.string().trim().min(1).max(128);
const memberQuery = search.extend({
  role: roleName.optional(), domain: z.enum(domains).optional(),
  withoutRoles: z.union([z.boolean(), z.enum(['true', 'false']).transform(value => value === 'true')]).optional(),
}).strict();
const roles = z.array(roleName).max(200).refine(names => new Set(names).size === names.length);
const change = z.object({
  userId: id, roles: roles.optional(), grant: roles.optional(), revoke: roles.optional(), expectedRoles: roles.optional(),
}).strict().refine(input => input.roles ? !input.grant && !input.revoke : !!(input.grant?.length || input.revoke?.length));

const privilegedRoles = ['root', 'admin'];
export const privileged = (name: string) => privilegedRoles.includes(name);

// Both the SQL filter and the displayed domains use these same case-sensitive rules.
const domainRules = domains.filter(domain => domain !== 'system').map(domain => ({
  domain,
  names: [domain, ...(domain === 'platform' ? [...privilegedRoles, DESIGN_SYSTEM_VIEWER] : domain === 'rd' ? ['plm_admin', 'doc_control'] : [])],
  prefixes: domain === 'platform' ? ['platform_', 'ontology_'] : [domain + '_'],
}));

function domainFor(name: string) {
  return domainRules.find(rule => rule.names.includes(name) || rule.prefixes.some(prefix => name.startsWith(prefix)))?.domain ?? 'system';
}

interface User {
  id: string | number;
  username?: string;
  email?: string;
  nickname?: string;
  status?: string;
  disabled?: boolean;
  isActive?: boolean | number;
  is_active?: boolean | number;
}
interface Grant { userId: string | number; roleName: string; default: boolean }
interface Model<Row> {
  rawAttributes?: Record<string, { field?: string }>;
  getTableName?(): string | { schema?: string; tableName: string };
  options?: { paranoid?: boolean; deletedAt?: string };
  findAll(options: object): Promise<Row[]>;
  create(values: Row, options: object): Promise<unknown>;
  destroy(options: object): Promise<number>;
  update(values: Partial<Row>, options: object): Promise<[number]>;
}
interface Models {
  users: User;
  roles: { name: string; title?: string };
  rolesUsers: Grant;
}

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';

function source<Row>(table: Model<Row>, fallback: string, alias: string) {
  const name = table.getTableName?.() ?? fallback;
  const path = typeof name === 'string' ? quote(name) : (name.schema ? quote(name.schema) + '.' : '') + quote(name.tableName);
  const column = (key: string) => alias + '.' + quote(table.rawAttributes?.[key]?.field ?? key);
  const live = table.options?.paranoid ? [column(table.options.deletedAt || 'deletedAt') + ' IS NULL'] : [];
  return { from: path + ' ' + alias, column, live };
}

function domainFilter(domain: typeof domains[number], column: string, required: readonly string[] | undefined,
  param: (value: string) => string) {
  // The gallery grant alone never opens a business workbench.
  if (required && !required.length) return domain === 'platform' ? 'TRUE' : `${column} <> ${param(DESIGN_SYSTEM_VIEWER)}`;
  const rules = domainRules.filter(rule => domain === 'system' || rule.domain === domain);
  const conditions = rules.flatMap(rule => [
    `${column} IN (${rule.names.map(param).join(', ')})`,
    ...rule.prefixes.map(prefix => `substr(${column}, 1, ${prefix.length}) = ${param(prefix)}`),
  ]);
  const inferred = (domain === 'system' ? 'NOT ' : '') + '(' + conditions.join(' OR ') + ')';
  return required ? `(${inferred} OR ${column} IN (${required.map(param).join(', ')}))` : inferred;
}

export function memberDirectory(db: McpDatabase, registry: WorkbenchRegistry) {
  function model<K extends keyof Models>(name: K) {
    return db.getCollection(name).model as unknown as Model<Models[K]>;
  }

  async function listRoles(transaction?: object) {
    const rows = await model('roles').findAll({ attributes: ['name', 'title'], raw: true, order: [['name', 'ASC']], transaction });
    const items = rows
      .map(({ name, title }) => ({
        name, title: name === DESIGN_SYSTEM_VIEWER ? '设计系统只读' : title || name,
        domain: domainFor(name), securityLevel: privileged(name) ? 'privileged' : 'standard',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { items, groups: Object.fromEntries(domains.map(d => [d, items.filter(item => item.domain === d)])) };
  }

  function userFields(table: Model<User>, forDrift = false) {
    const optional = ['status', 'disabled', 'isActive', 'is_active'].filter(key => table.rawAttributes?.[key]);
    if (forDrift && table.rawAttributes?.email) optional.push('email');
    return ['id', 'username', 'nickname', ...optional];
  }

  function member(row: User, forDrift = false) {
    return {
      ...(forDrift ? { email: row.email } : {}),
      id: String(row.id), username: row.username ?? '', nickname: row.nickname ?? '',
      active: !row.disabled && row.isActive !== false && row.is_active !== false &&
        !['disabled', 'locked', 'inactive'].includes(String(row.status).toLowerCase()) &&
        (!forDrift || (row.isActive !== 0 && row.is_active !== 0 &&
          !['departed', 'terminated', 'resigned', 'left'].includes(String(row.status).toLowerCase()))),
    };
  }

  async function users(forDrift = false) {
    const table = model('users');
    const rows = await table.findAll({
      attributes: userFields(table, forDrift), raw: true, order: [['id', 'ASC']],
    });
    return rows.map(row => member(row, forDrift));
  }

  const bindings = (transaction?: object, userId?: string) => model('rolesUsers').findAll({
    attributes: ['userId', 'roleName', 'default'], raw: true, transaction,
    ...(userId ? { where: { userId }, lock: 'UPDATE' } : {}),
  });

  async function listMembers(input: unknown) {
    const { keyword, role, domain, withoutRoles, limit, offset } = memberQuery.parse(input);
    const registered = registry.getSnapshot().filter(isBusinessDomain);
    const table = model('users');
    const grants = model('rolesUsers');
    const user = source(table, 'users', 'u');
    const grant = source(grants, 'rolesUsers', 'g');
    const bind: string[] = [];
    const param = (value: string) => '$' + bind.push(value);
    const filters = [...user.live];
    if (keyword) {
      const pattern = param('%' + keyword.toLowerCase().replace(/[!%_]/g, '!$&') + '%');
      const fields = ['id', 'username', 'nickname'].map(key =>
        `LOWER(CAST(${user.column(key)} AS TEXT)) LIKE ${pattern} ESCAPE '!'`);
      filters.push('(' + fields.join(' OR ') + ')');
    }
    // Different grants may satisfy the role and domain. EXISTS keeps each user in the count once.
    const exists = (condition: string) => {
      const match = [`${grant.column('userId')} = ${user.column('id')}`, ...grant.live, condition];
      return `EXISTS (SELECT 1 FROM ${grant.from} WHERE ${match.join(' AND ')})`;
    };
    if (withoutRoles) filters.push('NOT ' + exists('TRUE'));
    if (role) filters.push(exists(`${grant.column('roleName')} = ${param(role)}`));
    if (domain) {
      const entry = registered.find(item => item.id === domain);
      filters.push(exists(domainFilter(domain, grant.column('roleName'), entry ? entry.requiredRoles ?? [] : undefined, param)));
    }
    const from = 'FROM ' + user.from + (filters.length ? ' WHERE ' + filters.join(' AND ') : '');
    const [count] = await db.sequelize.query('SELECT COUNT(*) AS total ' + from, { type: 'SELECT', bind });
    const total = Number(count!.total);
    if (offset >= total) return { items: [], total };
    const fields = userFields(table).map(key => `${user.column(key)} AS ${quote(key)}`).join(', ');
    const rows = await db.sequelize.query(
      `SELECT ${fields} ${from} ORDER BY ${user.column('id')} ASC LIMIT ${limit} OFFSET ${offset}`,
      { type: 'SELECT', bind },
    );
    if (!rows.length) return { items: [], total };
    const pageGrants = await grants.findAll({
      attributes: ['userId', 'roleName'], raw: true, where: { userId: rows.map(row => row.id) },
    });
    const byUser = new Map<string, Set<string>>();
    for (const row of pageGrants) {
      const key = String(row.userId);
      if (!byUser.has(key)) byUser.set(key, new Set());
      byUser.get(key)!.add(row.roleName);
    }
    const items = rows.map(row => {
      const user = member(row as unknown as User);
      const assigned = [...byUser.get(user.id) ?? []].sort();
      const covered = new Set<string>(assigned.map(domainFor));
      const businessRoles = assigned.filter(role => role !== DESIGN_SYSTEM_VIEWER);
      for (const entry of registered) {
        if (entry.id !== DESIGN_SYSTEM_DOMAIN_ID && businessRoles.length &&
          (!entry.requiredRoles?.length || entry.requiredRoles.some(r => businessRoles.includes(r)))) covered.add(entry.id);
      }
      return { ...user, roles: assigned, domains: [...covered].sort() };
    });
    return { items, total };
  }

  async function setRoles(actor: McpToolActor, input: unknown, transaction: object) {
    const { userId, roles, grant = [], revoke = [], expectedRoles } = change.parse(input);
    if (grant.some(name => revoke.includes(name))) throw new McpError(400, 'Conflicting roles');
    const target = await db.getRepository('users').findOne({ filterByTk: userId, fields: ['id'], transaction, lock: 'UPDATE' });
    if (!target || String(target.id) !== userId) throw new McpError(404, 'Member not found');
    const rows = await bindings(transaction, userId);
    const before = rows.map(row => row.roleName).sort();
    const after = [...new Set(roles ?? [...before.filter(r => !revoke.includes(r)), ...grant])].sort();
    if (!after.length) throw new McpError(400, 'At least one role is required');
    if (expectedRoles && JSON.stringify([...expectedRoles].sort()) !== JSON.stringify(before)) throw new McpError(409, 'Roles changed');
    const removed = before.filter(r => !after.includes(r));
    const added = after.filter(r => !before.includes(r));
    if (actor.userId === userId && removed.some(privileged)) throw new McpError(403, 'Cannot remove own administrator role');
    if (!actor.roles.includes('root') && [...removed, ...added, ...grant, ...revoke].includes('root')) {
      throw new McpError(403, 'Root required');
    }
    const known = new Set((await listRoles(transaction)).items.map(item => item.name));
    if (after.some(r => !known.has(r)) || added.some(r => ['anonymous', 'guest', '__union__'].includes(r))) {
      throw new McpError(400, 'Unknown or invalid role');
    }
    const table = model('rolesUsers');
    const retainedDefault = rows.find(row => row.default && after.includes(row.roleName));
    const nextDefault = retainedDefault?.roleName ?? after[0]!;
    for (const roleName of removed) {
      if (await table.destroy({ where: { userId, roleName }, transaction }) !== 1) throw new McpError(409, 'Roles changed');
    }
    for (const roleName of added) {
      await table.create({ userId, roleName, default: roleName === nextDefault }, { transaction });
    }
    if (!retainedDefault && !added.includes(nextDefault)) {
      await table.update({ default: true }, { where: { userId, roleName: nextDefault }, transaction });
    }
    const saved = await bindings(transaction, userId);
    if (JSON.stringify(saved.map(row => row.roleName).sort()) !== JSON.stringify(after) ||
        !saved.some(row => row.roleName === nextDefault && row.default)) throw new McpError(409, 'Roles changed');
    return { targetId: userId, before, after, result: { userId, roles: after } };
  }

  return { listRoles, listMembers, setRoles, driftUsers: () => users(true), bindings, activeCount: async () => (await users()).filter(user => user.active).length };
}
