import { z } from 'zod';
import { isBusinessDomain } from '../shared/catalog';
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
const memberQuery = search.extend({ role: roleName.optional(), domain: z.enum(domains).optional() }).strict();
const roles = z.array(roleName).max(200).refine(names => new Set(names).size === names.length);
const change = z.object({
  userId: id, roles: roles.optional(), grant: roles.optional(), revoke: roles.optional(), expectedRoles: roles.optional(),
}).strict().refine(input => input.roles ? !input.grant && !input.revoke : !!(input.grant?.length || input.revoke?.length));

export function privileged(name: string) {
  return name === 'root' || name === 'admin';
}

function domainFor(name: string) {
  if (privileged(name) || name.startsWith('ontology_')) return 'platform';
  if (name === 'plm_admin' || name === 'doc_control') return 'rd';
  return domains.find(domain => name === domain || name.startsWith(domain + '_')) ?? 'system';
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
  rawAttributes?: Record<string, unknown>;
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

export function memberDirectory(db: McpDatabase, registry: WorkbenchRegistry) {
  function model<K extends keyof Models>(name: K) {
    return db.getCollection(name).model as unknown as Model<Models[K]>;
  }

  async function listRoles(transaction?: object) {
    const rows = await model('roles').findAll({ attributes: ['name', 'title'], raw: true, order: [['name', 'ASC']], transaction });
    const items = rows
      .map(({ name, title }) => ({
        name, title: title || name, domain: domainFor(name), securityLevel: privileged(name) ? 'privileged' : 'standard',
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { items, groups: Object.fromEntries(domains.map(d => [d, items.filter(item => item.domain === d)])) };
  }

  async function users(forDrift = false) {
    const table = model('users');
    const optional = ['status', 'disabled', 'isActive', 'is_active'].filter(key => table.rawAttributes?.[key]);
    if (forDrift && table.rawAttributes?.email) optional.push('email');
    const rows = await table.findAll({
      attributes: ['id', 'username', 'nickname', ...optional], raw: true, order: [['id', 'ASC']],
    });
    return rows.map(row => ({
      ...(forDrift ? { email: row.email } : {}),
      id: String(row.id), username: row.username ?? '', nickname: row.nickname ?? '',
      active: !row.disabled && row.isActive !== false && row.is_active !== false &&
        !['disabled', 'locked', 'inactive'].includes(String(row.status).toLowerCase()) &&
        (!forDrift || (row.isActive !== 0 && row.is_active !== 0 &&
          !['departed', 'terminated', 'resigned', 'left'].includes(String(row.status).toLowerCase()))),
    }));
  }

  const bindings = (transaction?: object, userId?: string) => model('rolesUsers').findAll({
    attributes: ['userId', 'roleName', 'default'], raw: true, transaction,
    ...(userId ? { where: { userId }, lock: 'UPDATE' } : {}),
  });

  async function listMembers(input: unknown) {
    const { keyword, role, domain, limit, offset } = memberQuery.parse(input);
    const byUser = new Map<string, Set<string>>();
    for (const row of await bindings()) {
      const key = String(row.userId);
      if (!byUser.has(key)) byUser.set(key, new Set());
      byUser.get(key)!.add(row.roleName);
    }
    const registered = registry.getSnapshot().filter(isBusinessDomain);
    const items = (await users()).flatMap(user => {
      const assigned = [...byUser.get(user.id) ?? []].sort();
      if (role && !assigned.includes(role)) return [];
      if (keyword && ![user.id, user.nickname, user.username].some(s => s.toLowerCase().includes(keyword.toLowerCase()))) return [];
      const covered = new Set<string>(assigned.map(domainFor));
      for (const entry of registered) {
        if (assigned.length && (!entry.requiredRoles?.length || entry.requiredRoles.some(r => assigned.includes(r)))) covered.add(entry.id);
      }
      if (domain && !covered.has(domain)) return [];
      return [{ ...user, roles: assigned, domains: [...covered].sort() }];
    });
    return { items: items.slice(offset, offset + limit), total: items.length };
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
