import { MCP_DOMAIN_COVERAGE_MANIFEST } from './mcp-coverage';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { attachmentId, mimeType, scope, thumbnailOptions, upload } from '../shared/attachments';
import {
  attachmentBindings, serverMcpRegistry, type AttachmentActor, type AttachmentContext,
  type AttachmentMetadata, type AttachmentPolicy, type AttachmentScope, type AttachmentService,
} from '../shared/server-registry';
import { page, privileged } from './admin-members';
import { LocalAttachmentStorage, matchesMime, sha256, ThumbnailCachePipeline, validSize } from './attachment-storage';
import type { Handler, HostApp } from './index';
import { safeError } from './mcp-gateway';
import { createMcpKeys, McpError, type McpDatabase } from './mcp-keys';

export { LocalAttachmentStorage, ThumbnailCachePipeline } from './attachment-storage';
export const ATTACHMENTS = 'sw_attachments';
export { MCP_DOMAIN_COVERAGE_MANIFEST };

function defineCollection(db: McpDatabase) {
  const field = (name: string, type = 'string', allowNull = false) => ({ name, type, allowNull });
  db.collection({
    name: ATTACHMENTS, tableName: ATTACHMENTS, autoGenId: false, timestamps: false, createdAt: false, updatedAt: false,
    indexes: [
      { name: 'idx_sw_attach_domain_entity_deleted_created',
        fields: ['domain', 'entity_type', 'entity_id', 'deleted_at', 'created_at'] },
    ],
    fields: [
      { ...field('id'), primaryKey: true }, field('domain'), field('entity_type'), field('entity_id'),
      field('filename'), field('mime_type'), field('size_bytes', 'integer'), field('sha256'), field('storage_key'),
      field('thumbnail_key', 'string', true), field('thumbnail_status'), field('encrypted_flag', 'boolean'),
      field('visibility'), field('uploaded_by'), field('created_at', 'date'), field('deleted_at', 'date', true),
    ],
  });
}

const listInput = scope.extend(page.shape);
const previewInput = attachmentId.extend(thumbnailOptions.shape);
const denied = () => new McpError(403, 'Attachment access denied');
type Action = Parameters<AttachmentPolicy['canAccess']>[0]['action'];
type Row = Record<string, unknown>;

function metadata(row: Row): AttachmentMetadata {
  return {
    id: String(row.id), domain: String(row.domain), entityId: String(row.entity_id), entityType: String(row.entity_type),
    filename: String(row.filename), mimeType: mimeType.parse(row.mime_type), sizeBytes: Number(row.size_bytes),
    sha256: String(row.sha256), thumbnailStatus: z.enum(['pending', 'ready', 'unsupported', 'failed']).parse(row.thumbnail_status),
    encryptedFlag: ![false, 0, '0', '0.0'].some(value => value === row.encrypted_flag),
    visibility: z.enum(['domain', 'private']).parse(row.visibility), uploadedBy: String(row.uploaded_by),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

function mcpAllowed(policy: AttachmentPolicy, actor: AttachmentActor) {
  try { return actor.roles.length > 0 && policy.canListViaMcp?.(actor) === true; }
  catch { return false; }
}

export function registerAttachments(app: HostApp, db: McpDatabase) {
  defineCollection(db);
  const bindings = attachmentBindings(app);
  const { domains, renderers } = bindings;
  const storage = () => bindings.storage ??= new LocalAttachmentStorage('storage/workbench-attachments');
  let pipeline: ThumbnailCachePipeline | undefined;
  const query = (statement: string, bind: unknown[], transaction?: object) =>
    db.sequelize.query(statement, { type: 'SELECT', bind, transaction });
  const keys = createMcpKeys(db);
  async function identity(ctx: AttachmentContext, tx?: object): Promise<AttachmentActor> {
    const id = ctx.state?.currentUser?.id;
    if (typeof id !== 'string' && typeof id !== 'number') throw new McpError(401, 'Sign in to continue');
    const { userId, roles } = await keys.identity(String(id), ctx.state, tx);
    return { userId, roles };
  }

  async function allowed(actor: AttachmentActor, action: Action, record: AttachmentScope & Partial<AttachmentMetadata>,
    transaction?: object, source: 'session' | 'mcp' = 'session') {
    const policy = domains.get(record.domain);
    if (!policy || (source === 'mcp' && !mcpAllowed(policy, actor))) return false;
    if (record.uploadedBy && record.uploadedBy !== actor.userId) {
      const admin = actor.roles.some(privileged);
      if (action === 'delete' ? !admin : record.visibility !== 'domain' && !(record.domain === 'feedback' && admin)) {
        return false;
      }
    }
    try {
      return await policy.canAccess({ ...actor, action, transaction, source }, Object.freeze({ ...record })) === true;
    } catch { return false; }
  }

  async function list(actor: AttachmentActor, input: unknown, source: 'session' | 'mcp') {
    const { limit, offset, ...entity } = listInput.parse(input);
    if (!await allowed(actor, 'list', entity, undefined, source)) throw denied();
    const items: AttachmentMetadata[] = [];
    // Apply pagination to visible records only. Never return a count of forbidden rows.
    let visible = 0;
    for (let start = 0; ; start += 100) {
      const rows = await query(`SELECT * FROM sw_attachments WHERE domain=$1 AND entity_type=$2
        AND entity_id=$3 AND deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 100 OFFSET $4`,
      [entity.domain, entity.entityType, entity.entityId, start]);
      for (const row of rows) {
        const record = metadata(row);
        if (!await allowed(actor, 'list', record, undefined, source) || visible++ < offset) continue;
        if (items.length === limit) return { items, hasMore: true };
        items.push(record);
      }
      if (rows.length < 100) return { items, hasMore: false };
    }
  }

  async function find(actor: AttachmentActor, id: string, action: Action, tx?: object) {
    const [row] = await query('SELECT * FROM sw_attachments WHERE id=$1 AND deleted_at IS NULL', [id], tx);
    if (!row) throw new McpError(404, 'Attachment unavailable');
    const record = metadata(row);
    if (!await allowed(actor, action, record, tx)) throw denied();
    return { row, record };
  }

  async function readOriginal({ row, record }: { row: Row; record: AttachmentMetadata }) {
    if (row.storage_key !== 'file-' + record.id) throw new McpError(500, 'Invalid attachment');
    const bytes = await storage().read(String(row.storage_key));
    if (!bytes || !validSize(bytes) || bytes.length !== record.sizeBytes || sha256(bytes) !== record.sha256) {
      throw new McpError(500, 'Invalid attachment');
    }
    return bytes;
  }

  async function audit(actor: AttachmentActor, action: 'attachmentsRegister' | 'attachmentsDelete',
    record: AttachmentMetadata, tx: object) {
    const summary = JSON.stringify({ domain: record.domain, sha256: record.sha256, sizeBytes: record.sizeBytes });
    await query(`INSERT INTO sw_governance_audit_logs
      (actor_user_id,action,target_type,target_id,before_json,after_json,status,created_at)
      VALUES ($1,$2,'attachment',$3,$4,$5,'ok',$6)`, [actor.userId, action, record.id,
      action === 'attachmentsDelete' ? summary : null, action === 'attachmentsRegister' ? summary : null,
      new Date().toISOString()], tx);
  }

  const service: AttachmentService = {
    async register(ctx, input) {
      let written: string | undefined;
      try {
        return await db.sequelize.transaction(async tx => {
          const actor = await identity(ctx, tx);
          const { contentBase64, ...data } = upload.parse(input);
          const bytes = Buffer.from(contentBase64, 'base64');
          if (!validSize(bytes) || bytes.toString('base64') !== contentBase64) throw new McpError(400, 'Invalid content');
          const hash = sha256(bytes);
          if (data.sha256 && data.sha256 !== hash) throw new McpError(400, 'Digest mismatch');
          const encryptedFlag = data.encryptedFlag || data.mimeType === 'application/octet-stream' ||
            (data.mimeType === 'application/pdf' && bytes.includes('/Encrypt'));
          if (!encryptedFlag && !matchesMime(bytes, data.mimeType)) throw new McpError(400, 'Invalid media type');
          const record: AttachmentMetadata = {
            ...data, encryptedFlag, id: randomUUID(), uploadedBy: actor.userId, createdAt: new Date().toISOString(),
            sha256: hash, sizeBytes: bytes.length, mimeType: encryptedFlag ? 'application/octet-stream' : data.mimeType,
            thumbnailStatus: encryptedFlag || !renderers.has(data.mimeType) ? 'unsupported' : 'pending',
          };
          if (!await allowed(actor, 'register', record, tx)) throw denied();
          const key = 'file-' + record.id;
          if (!await storage().putIfAbsent(key, bytes)) throw new McpError(409, 'Attachment conflict');
          written = key;
          await query(`INSERT INTO sw_attachments (id,domain,entity_type,entity_id,filename,mime_type,size_bytes,
            sha256,storage_key,thumbnail_status,encrypted_flag,visibility,uploaded_by,created_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [
            record.id, record.domain, record.entityType, record.entityId, record.filename, record.mimeType, bytes.length,
            hash, key, record.thumbnailStatus, encryptedFlag ? '1' : '0', record.visibility, actor.userId, record.createdAt,
          ], tx);
          await audit(actor, 'attachmentsRegister', record, tx);
          return record;
        });
      } catch (error) {
        if (written) await storage().remove(written);
        throw error;
      }
    },
    async list(ctx, input) { return list(await identity(ctx), input, 'session'); },
    async get(ctx, input) {
      const found = await find(await identity(ctx), attachmentId.parse(input).id, 'get');
      return { record: found.record, content: await readOriginal(found) };
    },
    async thumbnail(ctx, input) {
      const actor = await identity(ctx);
      const { id, width, format } = previewInput.parse(input);
      const found = await find(actor, id, 'thumbnail');
      pipeline ??= new ThumbnailCachePipeline(storage(), renderers);
      const result = await pipeline.render(found.record, () => readOriginal(found), { width, format });
      if (width === 256 && format === 'png' && found.record.thumbnailStatus !== result.status) {
        await query(`UPDATE sw_attachments SET thumbnail_status=$1,thumbnail_key=$2
          WHERE id=$3 AND deleted_at IS NULL AND thumbnail_status=$4`,
        [result.status, result.status === 'ready' ? result.key : null, id, found.record.thumbnailStatus]);
      }
      return { status: result.status, format, content: result.status === 'ready' ? result.content : undefined };
    },
    async delete(ctx, input) {
      return db.sequelize.transaction(async tx => {
        const actor = await identity(ctx, tx);
        const { id } = attachmentId.parse(input);
        const { record } = await find(actor, id, 'delete', tx);
        const [deleted] = await query(`UPDATE sw_attachments SET deleted_at=$1
          WHERE id=$2 AND deleted_at IS NULL RETURNING id`, [new Date().toISOString(), id], tx);
        if (!deleted) throw new McpError(409, 'Attachment changed');
        await audit(actor, 'attachmentsDelete', record, tx);
        return { id };
      });
    },
  };
  bindings.service = service;
  serverMcpRegistry(app).register({
    domainId: 'shell', namespacePrefixes: ['shell_attachments_'],
    canAccess: actor => [...domains.values()].some(policy => mcpAllowed(policy, { userId: actor.userId, roles: actor.roles })),
    tools: [{
      name: MCP_DOMAIN_COVERAGE_MANIFEST.domains.attachments[0], tier: 'read',
      description: 'List visible attachment metadata for one entity',
      inputSchema: {
        type: 'object', additionalProperties: false, required: ['domain', 'entityType', 'entityId'],
        properties: {
          domain: { type: 'string' }, entityType: { type: 'string' }, entityId: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 200 }, offset: { type: 'integer', minimum: 0, maximum: 1000000 },
        },
      },
      execute: (args, { actor }) => list({ userId: actor.userId, roles: actor.roles }, args, 'mcp'),
    }],
  });
  const actions = attachmentActions(service);
  app.acl.allow('workbenchShell', Object.keys(actions), 'loggedIn');
  return actions;
}

function attachmentActions(service: AttachmentService) {
  type Context = Parameters<Handler>[0];
  function binary(ctx: Context, content: Uint8Array, type: string, disposition: string) {
    ctx.body = Buffer.from(content);
    ctx.set('Content-Type', type);
    ctx.set('Content-Disposition', disposition);
    ctx.set('X-Content-Type-Options', 'nosniff');
    ctx.set('Content-Security-Policy', "default-src 'none'; sandbox");
  }
  const action = (name: keyof AttachmentService): Handler => async (ctx, next) => {
    ctx.withoutDataWrapping = true;
    ctx.set('Cache-Control', 'private, no-store');
    if (ctx.state?.currentUser?.id == null) return ctx.throw(401, 'Sign in to continue');
    const write = name === 'register' || name === 'delete';
    if (ctx.request.method !== (write ? 'POST' : 'GET')) return ctx.throw(405, 'Method not allowed');
    const input = write ? ctx.action?.params?.values ?? ctx.request.body : ctx.query;
    try {
      // All entry points, including calls from other plugins, validate inside the service.
      switch (name) {
        case 'get': {
          const { record, content } = await service.get(ctx, input as { id: string });
          const filename = encodeURIComponent(record.filename).replace(/['()*]/g, char =>
            '%' + char.charCodeAt(0).toString(16).toUpperCase());
          binary(ctx, content, record.mimeType, "attachment; filename*=UTF-8''" + filename);
          break;
        }
        case 'thumbnail': {
          const { status, format, content } = await service.thumbnail(ctx, input as { id: string });
          if (content) binary(ctx, content, 'image/' + format, 'inline; filename="thumbnail.' + format + '"');
          else ctx.body = { data: { status } };
          break;
        }
        case 'list': ctx.body = { data: await service.list(ctx, input as AttachmentScope) }; break;
        case 'register': ctx.body = { data: await service.register(ctx, input as z.input<typeof upload>) }; break;
        case 'delete': ctx.body = { data: await service.delete(ctx, input as { id: string }) }; break;
      }
    } catch (error) {
      const failure = safeError(error);
      return ctx.throw(failure.status, failure.message);
    }
    return next();
  };
  return {
    attachmentsList: action('list'), attachmentsRegister: action('register'), attachmentsGet: action('get'),
    attachmentsThumbnail: action('thumbnail'), attachmentsDelete: action('delete'),
  };
}
