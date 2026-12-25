import { plmConstraints } from '../rbac-policy';
import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  serverAttachments, type AttachmentContext, type AttachmentPolicy,
} from '../../../../workbench-shell/src/shared/server-registry';
import { MAX_ATTACHMENT_BYTES, upload } from '../../../../workbench-shell/src/shared/attachments';
import { deliverableMime, maxDeliverableBytes } from '../../shared/ipd/deliverableFiles';
import { currentReviewText } from '../../shared/ipd/reviewRenames';
import { forProjectViewer, projectScope } from '../project-scope';
import { resolveSafeUserDisplayName } from '../mcp/key-service';
import { IpdServiceError, parseJsonArray, parseJsonObject, toPlainRow } from './ipd-error';

import { decodeDeliverable, decodedSize, matchesDeliverable } from './deliverable-validation';
import {
  domain, entityType, largeType, partType, partGrant, assembling, largeFileSizes, writeParts, deleteParts, readAttachment, openAttachment, type AttachmentSource,
} from './deliverable-parts';

const services = new WeakMap<Database, ReturnType<typeof serverAttachments>>();
const mutation = new AsyncLocalStorage<{ userId: string; entityId: string; deleteId?: string; readId?: string }>();
export const fileInput = z.object({
  filename: upload.shape.filename,
  contentBase64: z.string().min(4).max(4 * Math.ceil(maxDeliverableBytes / 3))
    .refine(value => decodedSize(value) <= maxDeliverableBytes, '附件不能超过 200 MB'),
}).strict()
  .refine(file => !!deliverableMime(file.filename), '不支持该附件类型');
export type DeliverableAttachment = { id: string; filename: string; large?: boolean };
export type DeliverableAttachmentDetail = {
  id: string;
  filename: string;
  large?: boolean;
  mimeType: string;
  sizeBytes: number;
  createdAt: string | null;
};

export function attachmentDownloadPath(id: string, projectId: string, deliverableId: string | number, large?: boolean) {
  if (!large) return '/api/workbenchShell:attachmentsGet?id=' + encodeURIComponent(id);
  return '/api/plmWorkbench:ipdDeliverablePreview?' + new URLSearchParams({
    projectId, deliverableId: String(deliverableId), attachmentId: id, download: '1',
  });
}

export function deliverablePolicy(db: Database): AttachmentPolicy {
  return {
    async canAccess(actor, record) {
      if (actor.source !== 'session' || record.domain !== domain) return false;
      if (record.entityType === partType) {
        const grant = partGrant.getStore();
        return grant?.userId === actor.userId && grant.parent === record.entityId && grant.action === actor.action &&
          (actor.action === 'register' || grant.id === record.id);
      }
      if (![entityType, largeType].includes(record.entityType) || !/^[1-9]\d*$/.test(record.entityId)) return false;
      if (record.entityType === largeType && actor.action === 'get' && assembling.getStore() !== record.id) return false;
      // Generic shell writes must never bypass the node lock, project ACL or audit.
      if (actor.action === 'register' || actor.action === 'delete') {
        const grant = mutation.getStore();
        return grant?.userId === actor.userId && grant.entityId === record.entityId &&
          (actor.action === 'delete' ? grant.deleteId === record.id : !grant.deleteId && !grant.readId);
      }
      if (actor.action === 'get') {
        const grant = mutation.getStore();
        if (grant?.readId && grant.userId === actor.userId && grant.entityId === record.entityId && grant.readId === record.id) {
          return true;
        }
      }
      if (actor.action !== 'get' || !actor.roles.some(role =>
        plmConstraints.accounts.has(role))) return false;
      const scoped = forProjectViewer(db, {
        ...actor, loadDisplayName: () => resolveSafeUserDisplayName(db, actor.userId),
      });
      const row = await scoped.getCollection('rd_node_deliverables')?.model.findOne({
        where: { id: Number.isSafeInteger(Number(record.entityId)) ? Number(record.entityId) : record.entityId },
        attributes: ['id', 'project_work_item_id', 'active_attachment_ids'],
      });
      return !!row && activeFile(toPlainRow(row), record.id);
    },
  };
}

export function registerDeliverableDomain(resourceManager: object, db: Database) {
  const service = serverAttachments({ resourceManager });
  const unregister = service.registerDomain(domain, deliverablePolicy(db));
  services.set(db, service);
  return () => {
    unregister();
    services.delete(db);
  };
}

// Legacy rows have no manifest. Once set, the node transaction controls visibility
// even while the shell is still removing superseded objects.
function activeFile(row: Record<string, unknown>, id?: string) {
  return row.active_attachment_ids == null || !!id && parseJsonArray<string>(row.active_attachment_ids).includes(id);
}

export async function fileDetailsByDeliverable(
  db: Database,
  records: Record<string, unknown>[],
  transaction?: unknown,
): Promise<Map<string, DeliverableAttachmentDetail[]>> {
  const owners = new Map(records.map(row => [String(row.id), row]));
  const ids = [...owners.keys()];
  const result = new Map<string, DeliverableAttachmentDetail[]>();
  if (!ids.length) return result;
  const model = db.getCollection('sw_attachments')?.model;
  if (!model) return result;
  const rows = await model.findAll({
    where: { domain, entity_type: [entityType, largeType], entity_id: ids, visibility: 'domain', deleted_at: null },
    transaction,
    attributes: ['id', 'entity_type', 'entity_id', 'filename', 'mime_type', 'size_bytes', 'created_at'],
    order: [['created_at', 'DESC']],
  });
  const entries = rows.map(toPlainRow);
  const sizes = await largeFileSizes(db, entries.filter(row => row.entity_type === largeType).map(row => String(row.id)), transaction);
  for (const row of entries) {
    const key = String(row.entity_id);
    const owner = owners.get(key);
    if (!owner || !activeFile(owner, String(row.id))) continue;
    const filename = String(row.filename ?? '');
    const large = row.entity_type === largeType;
    const rawMime = large ? deliverableMime(filename) : typeof row.mime_type === 'string' && row.mime_type.trim() ? row.mime_type.trim() : '';
    const isMarkdown = /\.(md|markdown)$/i.test(filename);
    const mimeType = isMarkdown && (!rawMime || rawMime === 'text/plain')
      ? 'text/markdown'
      : rawMime || deliverableMime(filename) || 'application/octet-stream';
    const sizeBytes = Number.isFinite(Number(row.size_bytes)) && Number(row.size_bytes) >= 0
      ? Number(row.size_bytes)
      : 0;
    const createdAt = row.created_at instanceof Date
      ? row.created_at.toISOString()
      : typeof row.created_at === 'string' && row.created_at.trim()
        ? row.created_at.trim()
        : null;
    const files = result.get(key) ?? [];
    files.push({ id: String(row.id), filename, mimeType, sizeBytes, createdAt,
      ...(large && { large, sizeBytes: sizes.get(String(row.id)) ?? 0 }) });
    result.set(key, files);
  }
  return result;
}

export async function filesByDeliverable(db: Database, records: Record<string, unknown>[], transaction?: unknown) {
  const detailed = await fileDetailsByDeliverable(db, records, transaction);
  const result = new Map<string, DeliverableAttachment[]>();
  for (const [key, list] of detailed) {
    result.set(key, list.map(({ id, filename, large }) => ({ id, filename, ...(large && { large }) })));
  }
  return result;
}

export async function getDeliverableFile(
  db: Database,
  ctx: AttachmentContext | undefined,
  id: string,
) {
  const service = services.get(projectScope(db)?.source ?? db);
  if (!ctx || !service) {
    throw new IpdServiceError('ATTACHMENTS_UNAVAILABLE', 503, '共享附件服务不可用');
  }
  return readAttachment(db, service, ctx, id);
}

export function readDeliverableFileForMcp(
  db: Database,
  ctx: AttachmentContext | undefined,
  userId: string,
  entityId: string,
  readId: string,
) {
  const service = services.get(projectScope(db)?.source ?? db);
  if (!ctx || !service || !/^[1-9]\d*$/.test(entityId)) {
    throw new IpdServiceError('ATTACHMENTS_UNAVAILABLE', 503, '共享附件服务不可用');
  }
  return mutation.run({ userId, entityId, readId }, () => openAttachment(db, service, ctx, readId));
}

export async function removeFile(db: Database, ctx: AttachmentContext | undefined, userId: string,
  entityId: string, deleteId: string) {
  const service = services.get(projectScope(db)?.source ?? db);
  if (!ctx || !service) throw new IpdServiceError('ATTACHMENTS_UNAVAILABLE', 503, '共享附件服务不可用');
  const removed = await mutation.run({ userId, entityId, deleteId }, () => service.delete(ctx, { id: deleteId }));
  await deleteParts(db, service, ctx, userId, deleteId);
  return removed;
}

export function hasAttachmentService(db: Database): boolean {
  return services.has(projectScope(db)?.source ?? db);
}

export function buildAutoMarkdownFilename(deliverableName: string): string {
  const cleaned = deliverableName
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  const base = cleaned || 'deliverable';
  const withExt = /\.md$/i.test(base)
    ? base
    : /\.markdown$/i.test(base)
      ? `${base.slice(0, -'.markdown'.length) || 'deliverable'}.md`
      : `${base}.md`;
  if (withExt.length <= 180) return withExt;
  return `${withExt.slice(0, 177).replace(/\.+$/, '') || 'deliverable'}.md`;
}

export async function syncMarkdownAttachment(
  db: Database,
  ctx: AttachmentContext | undefined,
  userId: string,
  deliverableRow: Record<string, unknown>,
  contentMarkdown: string,
  transaction?: unknown,
): Promise<{
  uploaded: Awaited<ReturnType<typeof attachFile>>;
  activeIds: string[];
  retiredIds: string[];
  effectiveCtx: AttachmentContext;
} | null> {
  if (!hasAttachmentService(db)) return null;
  const sanitizedText = contentMarkdown.replace(/\0/g, '');
  if (!sanitizedText.trim()) return null;
  const entityId = String(deliverableRow.id ?? '');
  if (!/^[1-9]\d*$/.test(entityId)) return null;
  const effectiveCtx: AttachmentContext = ctx ?? { state: { currentUser: { id: userId } } };
  const filename = buildAutoMarkdownFilename(String(deliverableRow.deliverable_name ?? ''));
  const contentBase64 = Buffer.from(sanitizedText, 'utf8').toString('base64');
  const previous = (await filesByDeliverable(db, [deliverableRow], transaction)).get(entityId) ?? [];
  const retiredIds = previous.filter((f) => currentReviewText(f.filename) === filename).map((f) => f.id);
  const retiredSet = new Set(retiredIds);
  const uploaded = await attachFile(db, effectiveCtx, userId, entityId, { filename, contentBase64 });
  const activeIds = previous.filter((f) => !retiredSet.has(f.id)).map((f) => f.id);
  activeIds.push(uploaded.file.id);
  return { uploaded, activeIds, retiredIds, effectiveCtx };
}

export async function attachFile(db: Database, ctx: AttachmentContext | undefined, userId: string,
  entityId: string, file: z.infer<typeof fileInput>) {
  const mimeType = deliverableMime(file.filename);
  const bytes = decodeDeliverable(file.contentBase64);
  if (!mimeType || !bytes || !matchesDeliverable(file.filename, bytes)) {
    throw new IpdServiceError('INVALID_INPUT', 400, '附件格式与文件名不符');
  }
  return attachSource(db, ctx, userId, entityId, file.filename, {
    size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  });
}

export async function attachSource(db: Database, ctx: AttachmentContext | undefined, userId: string,
  entityId: string, name: string, source: AttachmentSource) {
  const service = services.get(projectScope(db)?.source ?? db);
  if (!ctx || !service || !/^[1-9]\d*$/.test(entityId)) {
    throw new IpdServiceError('ATTACHMENTS_UNAVAILABLE', 503, '共享附件服务不可用');
  }
  const large = source.size > MAX_ATTACHMENT_BYTES;
  const first = await source.read(0, Math.min(source.size, MAX_ATTACHMENT_BYTES));
  const { id, filename } = await mutation.run({ userId, entityId }, () => service.register(ctx, {
    filename: name, domain, entityType: large ? largeType : entityType, entityId, visibility: 'domain',
    mimeType: large ? 'application/octet-stream' : deliverableMime(name)!,
    contentBase64: first.toString('base64'),
  }));
  const rollback = () => removeFile(db, ctx, userId, entityId, id);
  try {
    if (large) await writeParts(service, ctx, userId, id, source);
    return { file: { id, filename, ...(large && { large }) }, rollback };
  } catch (error) {
    await rollback();
    throw error;
  }
}

export interface QuickPrecheck {
  passed: boolean;
  summary: string;
  issues: string[];
}

export interface DeliverablePrecheckMeta {
  quickPrecheck?: QuickPrecheck;
  verificationSource?: 'auto_precheck' | 'manual';
  uploadedBy?: string;
  uploadedAt?: string;
  rejectionReason?: string;
}

export function precheckMeta(row: Record<string, unknown>): DeliverablePrecheckMeta {
  return parseJsonObject(row.precheck_meta) ?? {};
}

function meaningfulText(text: string) {
  const value = text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
  return value.length >= 2 && !/^(?:待填写|待补充|待定|占位符?|暂无|空白|todo|tbd|na|null|undefined|x+|0+)$/i.test(value);
}

export function runQuickDeliverablePrecheck(input: {
  file?: z.infer<typeof fileInput> | { filename: string; validatedSample: Buffer };
  contentMarkdown?: string;
  allowedExtensions?: string[];
}): QuickPrecheck {
  const issues: string[] = [];
  const { file, contentMarkdown, allowedExtensions } = input;
  const extension = (file ? file.filename.slice(file.filename.lastIndexOf('.') + 1) : 'md').toLowerCase();
  const formats = allowedExtensions?.map(ext => ext.trim().replace(/^\./, '').toLowerCase());
  if (formats?.length && !formats.includes(extension)) {
    issues.push('交付件格式不符，请使用 ' + formats.join('、'));
  }
  if (file) {
    const staged = 'validatedSample' in file;
    const data = staged ? file.validatedSample : decodeDeliverable(file.contentBase64);
    if (!data) issues.push('附件为空或编码无效');
    else if ((!staged && !matchesDeliverable(file.filename, data)) ||
        (file.filename.match(/\.(?:zip|pptx|xlsx|docx)$/i) && data.toString('hex', 0, 4) !== '504b0304')) {
      issues.push('附件格式与文件名不符');
    } else if (deliverableMime(file.filename) === 'text/plain' && !meaningfulText(data.toString('utf8', 0, 200_000))) {
      issues.push('附件缺少有效正文，请替换占位内容');
    }
  } else if (!meaningfulText(contentMarkdown ?? '')) {
    issues.push('请填写有效正文，不能仅包含空白或占位内容');
  }
  return { passed: !issues.length, summary: issues.join('，') || '交付件快速预检通过', issues };
}
