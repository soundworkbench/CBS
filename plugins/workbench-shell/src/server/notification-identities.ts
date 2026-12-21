import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { userId } from '../shared/notifications';
import type { UserChannelIdentity } from '../shared/server-registry';
import type { McpDatabase } from './mcp-keys';
import { conflict, ensureIdentityIndexes, type notificationStore, type Row } from './notification-store';

const channel = z.literal('feishu');
const binding = z.object({
  userId, channel, externalIdType: z.enum(['open_id', 'union_id']),
  externalId: z.string().max(255).regex(/^(ou|on)_[A-Za-z0-9_-]+$/),
  source: z.string().regex(/^[a-zA-Z0-9_.:-]{1,64}$/),
}).strict().refine(value => value.externalId.startsWith(value.externalIdType === 'open_id' ? 'ou_' : 'on_'));

interface HostModel {
  rawAttributes?: Record<string, unknown>;
  findAll?(options: object): Promise<Row[]>;
}
const columns = {
  feishu_open_id: 'open_id', feishuOpenId: 'open_id', feishu_union_id: 'union_id', feishuUnionId: 'union_id',
} as const;

async function hostIdentity(db: McpDatabase, id: string) {
  const users: HostModel | undefined = db.getCollection('users')?.model as HostModel;
  const fields = (Object.keys(columns) as (keyof typeof columns)[])
    .filter(key => users?.rawAttributes && Object.hasOwn(users.rawAttributes, key));
  if (fields.length && users?.findAll) {
    const [row] = await users.findAll({ where: { id }, attributes: fields, raw: true, limit: 1 });
    for (const key of fields) {
      const result = binding.safeParse({ userId: id, channel: 'feishu', source: 'users',
        externalIdType: columns[key], externalId: row?.[key] });
      if (result.success) return result.data;
    }
  }

  const auth = db.getCollection('usersAuthenticators')?.model as HostModel | undefined;
  if (!auth?.findAll) return null;
  const attrs = auth.rawAttributes;
  const owner = attrs?.user_id && !attrs.userId ? 'user_id' : 'userId';
  const provider = attrs?.authenticatorName && !attrs.authenticator ? 'authenticatorName' : 'authenticator';
  if (attrs && (!attrs[owner] || !attrs[provider] || !attrs.uuid)) return null;
  const rows = await auth.findAll({ where: { [owner]: id }, attributes: [owner, provider, 'uuid'], raw: true });
  for (const row of rows) {
    if (String(row[owner]) !== id ||
      !['feishu', 'lark', 'workbench-oidc'].includes(String(row[provider]).toLowerCase())) continue;
    const result = binding.safeParse({ userId: id, channel: 'feishu', source: 'usersAuthenticators',
      externalIdType: String(row.uuid).startsWith('ou_') ? 'open_id' : 'union_id', externalId: row.uuid });
    if (result.success) return result.data;
  }
  return null;
}

export function channelIdentities(db: McpDatabase, { query, identity, audit }: ReturnType<typeof notificationStore>) {
  async function upsertUserChannelIdentity(input: unknown) {
    const value = binding.parse(input);
    await ensureIdentityIndexes(db);
    await db.sequelize.transaction(async tx => {
      await identity(value.userId, undefined, tx);
      const [saved] = await query(`INSERT INTO sw_user_channel_identities
        (id,user_id,channel,external_id_type,external_id,source,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (user_id,channel) DO UPDATE SET external_id_type=excluded.external_id_type,
          external_id=excluded.external_id,source=excluded.source,updated_at=excluded.updated_at RETURNING id`,
      [randomUUID(), value.userId, value.channel, value.externalIdType, value.externalId, value.source,
        new Date().toISOString()], tx).catch(() => { throw conflict(); });
      await audit('0', 'notificationsIdentityUpsert', String(saved!.id),
        { recipientUserId: value.userId, externalIdType: value.externalIdType }, tx);
    });
  }

  async function resolveUserChannelIdentity(owner: string | number, name = 'feishu'): Promise<UserChannelIdentity | null> {
    const id = userId.parse(owner);
    const [row] = await query(`SELECT external_id_type,external_id,source FROM sw_user_channel_identities
      WHERE user_id=$1 AND channel=$2`, [id, channel.parse(name)]);
    if (row) {
      const result = binding.safeParse({ userId: id, channel: name, externalIdType: row.external_id_type,
        externalId: row.external_id, source: row.source });
      return result.success ? result.data : null;
    }
    const fallback = await hostIdentity(db, id);
    if (!fallback) return null;
    // A stale host binding must never override another user's explicit mapping.
    const [claimed] = await query(`SELECT user_id FROM sw_user_channel_identities
      WHERE channel=$1 AND external_id_type=$2 AND external_id=$3`, [name, fallback.externalIdType, fallback.externalId]);
    return claimed ? null : fallback;
  }
  return { upsertUserChannelIdentity, resolveUserChannelIdentity };
}
