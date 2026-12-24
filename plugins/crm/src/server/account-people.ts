import type { Database } from '@nocobase/database';
import type { UserChannelIdentity } from '../../../workbench-shell/src/shared/server-registry';

interface HostModel {
  rawAttributes?: Record<string, unknown>;
}

const isUnion = (value: unknown): value is string => typeof value === 'string' && /^on_[A-Za-z0-9_-]+$/.test(value);

const columnsOf = (db: Database, name: string) =>
  (db.getCollection(name) as { model?: HostModel } | undefined)?.model?.rawAttributes ?? {};
const unionField = (db: Database) => ['feishu_union_id', 'feishuUnionId'].find(name => Object.hasOwn(columnsOf(db, 'users'), name));

// The other direction, for a signed request that names its member by union ID. Every place that may hold one is only a
// hint. The reader below has to give the same answer for the member found, and there must be exactly one.
export function createUnionResolver(db: Database, unionId: (id: string) => Promise<string | null>) {
  async function query(sql: string, bind: unknown[] = []) {
    const result = await db.sequelize.query(sql, { bind } as unknown as { transaction: object });
    return (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : []) as Record<string, unknown>[];
  }

  return async function memberOf(union: string): Promise<string | null> {
    if (!isUnion(union)) return null;
    const ids = new Set<string>();
    const [table] = await query("SELECT to_regclass('sw_user_channel_identities') IS NOT NULL AS present");
    if (table?.present === true) {
      const rows = await query('SELECT user_id FROM sw_user_channel_identities WHERE channel = $1 AND external_id_type = $2 ' +
        'AND external_id = $3', ['feishu', 'union_id', union]);
      for (const row of rows) ids.add(String(row.user_id));
    }
    const field = unionField(db);
    if (field) {
      const rows = await db.getRepository('users').find({ filter: { [field]: union }, fields: ['id', field], limit: 5, raw: true });
      for (const row of rows) ids.add(String(row.id));
    }
    const links = columnsOf(db, 'usersAuthenticators');
    if (Object.hasOwn(links, 'userId') && Object.hasOwn(links, 'uuid')) {
      const rows = await db.getRepository('usersAuthenticators').find({
        filter: { uuid: union }, fields: ['userId', 'uuid'], limit: 5, raw: true,
      });
      for (const row of rows) ids.add(String(row.userId));
    }
    const confirmed: string[] = [];
    for (const id of ids) if (await unionId(id) === union) confirmed.push(id);
    return confirmed.length === 1 ? confirmed[0] : null;
  };
}

// The channel identity may be an open ID, which must never end up in a union ID column. In that
// case ask the host directory for the union ID of the same member, and answer null without one.
export function createUnionReader(db: Database, identity: (id: string) => Promise<UserChannelIdentity | null>) {
  return async function unionId(id: string): Promise<string | null> {
    const binding = await identity(id);
    if (binding?.userId === id && binding.externalIdType === 'union_id') return binding.externalId;
    const field = unionField(db);
    if (field) {
      const [user] = await db.getRepository('users').find({ filter: { id }, fields: ['id', field], raw: true });
      if (user && String(user.id) === id && isUnion(user[field])) return user[field];
    }
    const links = columnsOf(db, 'usersAuthenticators');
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
