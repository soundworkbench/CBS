import type { Database } from '@nocobase/database';
import { McpServiceError } from '../mcp/types';

export interface OwnerIdentity {
  id?: unknown;
  userId?: unknown;
  numericUserId?: unknown;
  username?: unknown;
  email?: unknown;
  feishu_open_id?: unknown;
  openId?: unknown;
  isGuest?: unknown;
}

function identifier(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function owners() {
  return new Set((process.env.RD_PRE_RESEARCH_OWNER_IDENTIFIERS ?? '').split(',').map(identifier).filter(Boolean));
}

export function isPreResearchOwner(user: OwnerIdentity) {
  const allowed = owners();
  const ids = [user.id, user.userId, user.numericUserId].map(identifier);
  if (user.isGuest || !ids.some(Boolean) || !allowed.size) return false;
  return [...ids, user.username, user.email, user.feishu_open_id, user.openId]
    .some(value => allowed.has(identifier(value)));
}

export function assertPreResearchOwner(user: OwnerIdentity | undefined, probe = false) {
  if (!user || user.isGuest || !identifier(user.id ?? user.userId ?? user.numericUserId)) {
    throw new McpServiceError('UNAUTHENTICATED', 401, '请先登录');
  }
  const allowed = isPreResearchOwner(user);
  if (!allowed && !probe) throw new McpServiceError('FORBIDDEN', 403, '无权访问');
  return allowed;
}

// Personal keys carry an account id only. Match additional names from the host,
// never from tool arguments, role labels, key names or display names.
export async function personalOwnerIdentity(db: Database, userId: string): Promise<OwnerIdentity> {
  if (![...owners()].some(value => !/^\d+$/.test(value))) return {};
  try {
    const model = db.getCollection?.('users')?.model;
    if (!model) return {};
    const attributes = ['username', 'email', 'feishu_open_id', 'openId']
      .filter(field => !model.rawAttributes || Object.hasOwn(model.rawAttributes, field));
    const row = await model.findOne({ where: { id: userId }, attributes, raw: true });
    if (row) return { username: row.username, email: row.email, feishu_open_id: row.feishu_open_id, openId: row.openId };
  } catch {
    // An unavailable directory cannot grant named access.
  }
  return {};
}
