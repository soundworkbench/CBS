import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { userId } from '../shared/notifications';
import type { UserChannelIdentity, UserChannelIdentityInput } from '../shared/server-registry';
import { McpError, type McpDatabase } from './mcp-keys';

export const identityTable = 'sw_user_channel_identities';
export const identityIndexes = [
  { name: 'idx_sw_user_chan_id_user_chan', fields: ['user_id', 'channel'], unique: true },
  { name: 'idx_sw_user_chan_id_chan_ext', fields: ['channel', 'external_id_type', 'external_id'], unique: true },
];

type Row = Record<string, unknown>;
type IdType = UserChannelIdentity['externalIdType'];
const channelName = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).default('feishu');
const mapping = z.object({
  userId, channel: channelName, externalIdType: z.enum(['open_id', 'union_id']),
  externalId: z.string().max(255), source: z.string().regex(/^[a-zA-Z0-9_.:-]{1,64}$/).default('server'),
}).strict();

function idType(value: unknown): IdType | undefined {
  if (typeof value !== 'string' || !/^o[un]_[A-Za-z0-9_-]{1,252}$/.test(value)) return;
  return value.startsWith('ou_') ? 'open_id' : 'union_id';
}

const userFields: Record<string, IdType> = {
  feishu_open_id: 'open_id', feishuOpenId: 'open_id', feishu_union_id: 'union_id', feishuUnionId: 'union_id',
};
type HostModel = {
  rawAttributes?: Row;
  findByPk(id: string, options: object): Promise<Row | null>;
  findAll(options: object): Promise<Row[]>;
};

async function hostIdentity(db: McpDatabase, userId: string): Promise<UserChannelIdentity | null> {
  const users = db.getCollection('users')?.model as unknown as HostModel | undefined;
  const attributes = Object.keys(userFields).filter(key => users?.rawAttributes?.[key]);
  if (users && attributes.length) {
    const user = await users.findByPk(userId, { attributes, raw: true });
    for (const key of attributes) {
      const externalId = user?.[key];
      const externalIdType = userFields[key]!;
      if (typeof externalId === 'string' && idType(externalId) === externalIdType) {
        return { userId, channel: 'feishu', externalIdType, externalId, source: 'users' };
      }
    }
  }

  const auth = db.getCollection('usersAuthenticators')?.model as unknown as HostModel | undefined;
  if (!auth?.findAll) return null;
  const providers = ['authenticator', 'authenticatorName'].filter(key => auth.rawAttributes?.[key]);
  if (!providers.length || !auth.rawAttributes?.uuid || !auth.rawAttributes.userId) return null;
  const bindings = await auth.findAll({ attributes: [...providers, 'uuid'], where: { userId }, raw: true });
  for (const name of ['feishu', 'lark', 'workbench-oidc']) {
    for (const row of bindings) {
      if (String(row.authenticator ?? row.authenticatorName).toLowerCase() !== name) continue;
      const externalId = row.uuid;
      const externalIdType = idType(externalId);
      if (typeof externalId === 'string' && externalIdType) {
        return { userId, channel: 'feishu', externalIdType, externalId, source: 'usersAuthenticators' };
      }
    }
  }
  return null;
}

interface Store {
  query(sql: string, bind: unknown[], transaction?: object): Promise<Row[]>;
  identity(id: string, session: undefined, transaction: object): Promise<unknown>;
  audit(actor: string, action: string, id: string, after: object, tx: object): Promise<void>;
  ensureIndexes(db: McpDatabase): Promise<void> | undefined;
}

export function channelIdentities(db: McpDatabase, store: Store) {
  async function upsertUserChannelIdentity(input: UserChannelIdentityInput) {
    const value = mapping.parse(input);
    const { userId, channel, externalIdType, externalId, source } = value;
    if (idType(externalId) !== externalIdType) throw new McpError(400, 'Invalid channel identity');
    await store.ensureIndexes(db);
    await db.sequelize.transaction(async tx => {
      await store.identity(userId, undefined, tx);
      await store.query(`INSERT INTO sw_user_channel_identities
        (id,user_id,channel,external_id_type,external_id,source,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (user_id,channel) DO UPDATE SET external_id_type=excluded.external_id_type,
          external_id=excluded.external_id,source=excluded.source,updated_at=excluded.updated_at`,
      [randomUUID(), userId, channel, externalIdType, externalId, source, new Date().toISOString()], tx);
      await store.audit('0', 'notificationsIdentityUpsert', userId, { channel, externalIdType }, tx);
    });
  }

  async function resolveUserChannelIdentity(owner: string | number, name?: string): Promise<UserChannelIdentity | null> {
    const id = userId.parse(owner);
    const channel = channelName.parse(name);
    const [row] = await store.query(`SELECT external_id_type,external_id,source FROM sw_user_channel_identities
      WHERE user_id=$1 AND channel=$2`, [id, channel]);
    if (row) {
      const externalIdType = idType(row.external_id);
      if (!externalIdType || externalIdType !== row.external_id_type) return null;
      return { userId: id, channel, externalIdType, externalId: String(row.external_id), source: String(row.source) };
    }
    if (channel !== 'feishu') return null;
    const fallback = await hostIdentity(db, id);
    if (!fallback) return null;
    // A stale host binding must never override another user's explicit mapping.
    const [reserved] = await store.query(`SELECT user_id FROM sw_user_channel_identities
      WHERE channel=$1 AND external_id_type=$2 AND external_id=$3`, [channel, fallback.externalIdType, fallback.externalId]);
    return reserved ? null : fallback;
  }

  return { upsertUserChannelIdentity, resolveUserChannelIdentity };
}
