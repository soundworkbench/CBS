import type { Database } from '@nocobase/database';
import type { UserChannelIdentity } from '../../../workbench-shell/src/shared/server-registry';

interface HostModel {
  rawAttributes?: Record<string, unknown>;
}

const isUnion = (value: unknown): value is string => typeof value === 'string' && /^on_[A-Za-z0-9_-]+$/.test(value);

// The channel identity may be an open ID, which must never end up in a union ID column. In that
// case ask the host directory for the union ID of the same member, and answer null without one.
export function createUnionReader(db: Database, identity: (id: string) => Promise<UserChannelIdentity | null>) {
  return async function unionId(id: string): Promise<string | null> {
    const binding = await identity(id);
    if (binding?.userId === id && binding.externalIdType === 'union_id') return binding.externalId;
    const columnsOf = (name: string) =>
      (db.getCollection(name) as { model?: HostModel } | undefined)?.model?.rawAttributes ?? {};
    const field = ['feishu_union_id', 'feishuUnionId'].find(name => Object.hasOwn(columnsOf('users'), name));
    if (field) {
      const [user] = await db.getRepository('users').find({ filter: { id }, fields: ['id', field], raw: true });
      if (user && String(user.id) === id && isUnion(user[field])) return user[field];
    }
    const links = columnsOf('usersAuthenticators');
    if (Object.hasOwn(links, 'userId') && Object.hasOwn(links, 'uuid')) {
      const rows = await db.getRepository('usersAuthenticators').find({
        filter: { userId: id }, fields: ['userId', 'uuid'], raw: true,
      });
      const found = rows.find(row => String(row.userId) === id && isUnion(row.uuid));
      if (found) return found.uuid as string;
    }
    return null;
  };
}
