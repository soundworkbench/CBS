import type { Database } from '@nocobase/database';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { maxDeliverableBytes } from '../../shared/ipd/deliverableFiles';
import type { AttachmentSource } from '../ipd/deliverable-parts';
import { validatedSample } from '../ipd/deliverable-validation';
import { runInMcpChannel } from '../meegle-writeback/enqueue';
import { forProjectViewer } from '../project-scope';
import { withPlmPolicy } from '../rbac-policy';
import { WRITE_INVALIDATION_NAMESPACES, type RdReadCache } from '../read-cache';
import { binaryType, claimTransfer, downloadPath, uploadPath, type DownloadRequest } from './attachment-grants';
import { assertUserActiveIfUsersTableAvailable, computeMcpCapabilitiesFromRoles } from './auth-guard';
import { appendMcpAuditLog, queryLiveUserRolesFromPgOrDb } from './key-service';
import { getMcpToolByName, isToolAllowedForContext, loadRuntimeMcpRolePolicy } from './tools';
import { auditedWrite } from './tools/domain-tool';
import { resolveNodeAttachment } from './tools/ipd-agent';
import { uploadNodeAttachment } from './tools/node-attachment-upload';
import { McpServiceError, type McpAuthenticatedContext } from './types';

interface TransferContext {
  path: string;
  method: string;
  query: Record<string, unknown>;
  req: Readable;
  get(name: string): string;
  set(name: string, value: string): void;
  status: number;
  body: unknown;
}

async function authorize(db: Database, grant: ReturnType<typeof claimTransfer>) {
  const { userId } = grant.auth;
  await assertUserActiveIfUsersTableAvailable(db, userId);
  const live = await queryLiveUserRolesFromPgOrDb(db, userId);
  const roles = grant.auth.roles.filter(role => live.roles.includes(role));
  if (!live.verifiedFromDb || live.hasOnlyGuestRole || !roles.length) {
    throw new McpServiceError('FORBIDDEN', 403, '附件权限已失效');
  }
  const auth = { ...grant.auth, roles, ...computeMcpCapabilitiesFromRoles(roles, true) };
  const tool = getMcpToolByName(grant.method === 'PUT' ? 'ipd_node_attachment_upload_init' : 'ipd_node_attachment_read')!;
  const { configured, policy } = await loadRuntimeMcpRolePolicy(db);
  const access = isToolAllowedForContext(tool, auth, configured ? policy : null);
  if (!access.allowed) throw new McpServiceError(access.code, 403, access.message);
  return { scoped: forProjectViewer(db, auth), auth };
}

async function receive(ctx: TransferContext, file: FileHandle, declared: number): Promise<AttachmentSource> {
  if (ctx.get('Content-Type').toLowerCase() !== binaryType) {
    throw new McpServiceError('INVALID_CONTENT_TYPE', 415, '请使用二进制上传');
  }
  const limit = Math.min(declared, maxDeliverableBytes);
  const tooLarge = () => new McpServiceError('ATTACHMENT_TOO_LARGE', 413, '附件超过指定长度');
  if (Number(ctx.get('Content-Length')) > limit) throw tooLarge();
  let size = 0;
  const hash = createHash('sha256');
  // Keep the socket open for the error response if the stream crosses the limit.
  for await (const bytes of ctx.req.iterator({ destroyOnReturn: false })) {
    size += bytes.length;
    if (size > limit) throw tooLarge();
    hash.update(bytes);
    await file.writeFile(bytes);
  }
  if (size !== declared) throw new McpServiceError('INVALID_SIZE', 400, '附件长度不符');
  return {
    size, sha256: hash.digest('hex'),
    async read(offset, length) {
      const bytes = Buffer.allocUnsafe(length);
      let done = 0;
      while (done < length) {
        const { bytesRead } = await file.read(bytes, done, length - done, offset + done);
        if (!bytesRead) throw new McpServiceError('INVALID_SIZE', 400, '附件不完整');
        done += bytesRead;
      }
      return bytes;
    },
  };
}

async function download(ctx: TransferContext, db: Database, auth: McpAuthenticatedContext,
  input: DownloadRequest, handle: FileHandle, path: string) {
  const start = Date.now();
  const { file, filename } = await resolveNodeAttachment(db, input, auth);
  if (file.sha256 !== input.sha256) throw new McpServiceError('ATTACHMENT_CHANGED', 409, '附件已变更');
  // Authenticate all shell parts before sending response headers or exposing any bytes.
  for await (const bytes of file.chunks()) await handle.writeFile(bytes);
  await appendMcpAuditLog(db, {
    keyId: auth.keyId, userId: auth.userId, actionKind: 'read', toolName: 'nodeAttachmentSignedDownload',
    targetEntity: 'sw_attachments', targetId: input.attachment_id, status: 'ok',
    deniedReason: '', durationMs: Date.now() - start,
  }, start);
  ctx.set('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(filename).replace(/'/g, '%27'));
  ctx.set('Content-Type', binaryType);
  ctx.set('Content-Length', String(file.size));
  ctx.body = createReadStream(path, { fd: handle, start: 0, autoClose: true });
}

export function signedAttachmentMiddleware(db: Database, cache: RdReadCache, enabled = () => true) {
  return async (ctx: TransferContext, next: () => Promise<unknown>) => {
    if (!enabled() || (ctx.path !== uploadPath && ctx.path !== downloadPath)) return next();
    ctx.set('Cache-Control', 'private, no-store');
    ctx.set('X-Content-Type-Options', 'nosniff');
    try {
      if (ctx.method !== (ctx.path === uploadPath ? 'PUT' : 'GET')) {
        throw new McpServiceError('METHOD_NOT_ALLOWED', 405, '请求方法不符');
      }
      const grant = claimTransfer(db, ctx.method, ctx.query.token);
      const dir = await mkdtemp(join(tmpdir(), 'plm-transfer-'));
      try {
        const path = join(dir, 'data');
        const handle = await open(path, 'wx+', 0o600);
        let streaming = false;
        try {
          if (grant.method === 'GET') {
            await withPlmPolicy(db, async () => {
              const { scoped, auth } = await authorize(db, grant);
              await download(ctx, scoped, auth, grant.input, handle, path);
              streaming = true;
            });
          } else {
            const source = await receive(ctx, handle, grant.input.file_size);
            const sample = await validatedSample(grant.input.file_name, source);
            if (!sample) throw new McpServiceError('INVALID_INPUT', 400, '附件格式与文件名不符');
            await withPlmPolicy(db, async () => {
              const { scoped, auth } = await authorize(db, grant);
              const { data } = await runInMcpChannel(() => auditedWrite(scoped, 'nodeAttachmentSignedUpload',
                'sw_attachments', auth, new AbortController().signal, tx => uploadNodeAttachment(scoped,
                  { ...grant.input, source, validatedSample: sample }, auth, tx)));
              cache.invalidateNamespaces(WRITE_INVALIDATION_NAMESPACES.ipdDeliverableBind);
              ctx.body = {
                attachment_id: data.attachment_id, deliverable_id: data.deliverable_id, status: data.status,
                file_name: data.filename, size_bytes: source.size, sha256: source.sha256,
              };
            });
          }
          ctx.status = 200;
        } finally {
          if (!streaming) await handle.close();
        }
      } finally {
        // The response stream owns its open descriptor after unlink.
        await rm(dir, { recursive: true, force: true });
      }
    } catch (error) {
      const status = Number((error as { status?: number })?.status);
      ctx.status = Number.isInteger(status) && status >= 400 && status < 500 ? status : 500;
      ctx.body = { code: error instanceof McpServiceError ? error.code : 'ATTACHMENT_TRANSFER_FAILED' };
      if (ctx.method === 'PUT' && !ctx.req.readableEnded) ctx.set('Connection', 'close');
    }
  };
}
