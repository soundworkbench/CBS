import { z } from 'zod';
import { ROLE, type Actor } from './authorization';
import type { TableName } from './collections';
import { digest } from './integrity';
import { appendAudit } from './service';
import type { Reader, Writer } from './store';
import { key } from './validation';

export const visibility = z.array(key).max(100);

export function visible(actor: Actor, row: { visibility_roles_json: unknown }) {
  const roles = row.visibility_roles_json;
  return actor.roles.includes(ROLE.admin) || (Array.isArray(roles) &&
    (roles.length === 0 || roles.some(role => typeof role === 'string' && actor.roles.includes(role))));
}

// Audit readers can have fewer grants than the writer. Bind the entire change
// to the existing chain without copying restricted text into shared audit views.
export function auditChange(tx: Writer, action: string, actor: Actor, entityType: string,
  before: object | null, after: { id: string }, occurred_at: string) {
  return appendAudit(tx, action, actor, {
    entityType, target: after.id, before: before && { digest: digest(before) }, after: { digest: digest(after) },
  }, { occurred_at });
}

export async function* batches<T>(reader: Reader, table: TableName, where: Record<string, unknown>,
  attributes?: readonly string[]) {
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const rows = await reader.list<T>(table, where, [['id', 'ASC']], size, offset, attributes);
    yield rows;
    if (rows.length < size) return;
  }
}

export function paginate<T>(items: T[], { limit, offset }: { limit: number; offset: number }) {
  return {
    items: items.slice(offset, offset + limit),
    nextOffset: items.length > offset + limit ? offset + limit : null,
  };
}
