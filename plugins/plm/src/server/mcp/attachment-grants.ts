import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { projectScope } from '../project-scope';
import { McpServiceError, type McpAuthenticatedContext } from './types';

export const uploadPath = '/api/rdWorkbench:nodeAttachmentSignedUpload';
export const downloadPath = '/api/rdWorkbench:nodeAttachmentSignedDownload';
export const binaryType = 'application/octet-stream';
const ttl = 10 * 60_000;

interface Slot {
  project_id: string;
  node_key: string;
  deliverable_id: string | number;
}
export interface UploadRequest extends Slot {
  file_name: string;
  file_size: number;
  mime_type?: string;
  status: 'draft' | 'submitted';
}
export interface DownloadRequest extends Slot {
  attachment_id: string;
  sha256: string;
}

type Transfer = { method: 'PUT'; input: UploadRequest & { lock_version: number } }
  | { method: 'GET'; input: DownloadRequest };
type Grant = Transfer & { auth: McpAuthenticatedContext; expires: number };
type Registry = { key: Buffer; grants: Map<string, Grant> };
const registries = new WeakMap<Database, Registry>();

function signature(key: Buffer, method: string, nonce: string, expires: number) {
  return createHmac('sha256', key).update([method, nonce, expires].join('.')).digest('hex');
}

// The signed nonce names a fixed scope on this host. No identity or file metadata goes into the URL.
export function issueTransfer(db: Database, auth: McpAuthenticatedContext, transfer: Transfer) {
  const host = projectScope(db)?.source ?? db;
  let registry = registries.get(host);
  if (!registry) {
    registry = { key: randomBytes(32), grants: new Map() };
    registries.set(host, registry);
  }
  const { grants, key } = registry;
  const expires = Date.now() + ttl;
  const nonce = randomBytes(24).toString('hex');
  const token = nonce + '.' + signature(key, transfer.method, nonce, expires);
  const path = transfer.method === 'PUT' ? uploadPath : downloadPath;
  grants.set(nonce, { ...transfer, expires, auth: {
    userId: auth.userId, numericUserId: auth.numericUserId, displayName: auth.displayName, roles: [...auth.roles],
    keyId: auth.keyId, keyName: '', keyPrefix: '', canRead: auth.canRead, canWrite: auth.canWrite,
    canManageTeam: auth.canManageTeam, canWriteProduct: auth.canWriteProduct, canViewFinancials: auth.canViewFinancials,
  } });
  setTimeout(() => grants.delete(nonce), ttl).unref();
  return { url: path + '?token=' + token, expires_at: new Date(expires).toISOString() };
}

export function claimTransfer(db: Database, method: string, token: unknown) {
  const registry = registries.get(db);
  const reject = () => new McpServiceError('INVALID_TRANSFER', 401, '附件签名无效或已失效');
  if (!registry || typeof token !== 'string' || !/^[a-f0-9]{48}\.[a-f0-9]{64}$/.test(token)) throw reject();
  const [nonce, mac] = token.split('.');
  const grant = registry.grants.get(nonce);
  if (!grant || grant.method !== method || grant.expires <= Date.now() ||
      !timingSafeEqual(Buffer.from(mac), Buffer.from(signature(registry.key, method, nonce, grant.expires)))) throw reject();
  // Synchronous check-and-delete before any stream or database work.
  if (grant.method === 'PUT') registry.grants.delete(nonce);
  return grant;
}
