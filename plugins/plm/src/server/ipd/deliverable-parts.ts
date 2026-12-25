import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { MAX_ATTACHMENT_BYTES } from '../../../../workbench-shell/src/shared/attachments';
import type { AttachmentContext, AttachmentService } from '../../../../workbench-shell/src/shared/server-registry';
import { deliverableMime, maxDeliverableBytes } from '../../shared/ipd/deliverableFiles';
import { IpdServiceError, toPlainRow } from './ipd-error';

export const domain = 'rd_deliverables';
export const entityType = 'node_deliverable';
export const largeType = 'node_deliverable_large';
export const partType = 'node_deliverable_part';

// Only the first object's UUID goes into the deliverable's active manifest.
// Internal parts are scoped to that UUID and cannot be fetched independently.
export const partGrant = new AsyncLocalStorage<{
  userId: string; parent: string; action: 'register' | 'get' | 'delete'; id?: string;
}>();
export const assembling = new AsyncLocalStorage<string>();
const chunk = MAX_ATTACHMENT_BYTES;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function partsFor(db: Database, parents: string[], transaction?: unknown) {
  const groups = new Map<string, { id: string; filename: string; size: number }[]>();
  if (!parents.length) return groups;
  const rows = await db.getCollection('sw_attachments')?.model.findAll({
    where: { domain, entity_type: partType, entity_id: parents, visibility: 'domain', deleted_at: null },
    attributes: ['id', 'filename', 'entity_id', 'size_bytes'], order: [['filename', 'ASC']], transaction,
  });
  for (const row of rows ?? []) {
    const item = toPlainRow(row);
    const parent = String(item.entity_id);
    const parts = groups.get(parent) ?? [];
    parts.push({ id: String(item.id), filename: String(item.filename), size: Number(item.size_bytes) });
    groups.set(parent, parts);
  }
  return groups;
}

export async function largeFileSizes(db: Database, parents: string[], transaction?: unknown) {
  const groups = await partsFor(db, parents, transaction);
  return new Map([...groups].map(([id, parts]) => [id, parts.reduce((sum, p) => sum + p.size, chunk)]));
}

export async function deleteParts(db: Database, service: AttachmentService, ctx: AttachmentContext,
  userId: string, parent: string) {
  const parts = (await partsFor(db, [parent])).get(parent) ?? [];
  await Promise.all(parts.map(({ id }) =>
    partGrant.run({ userId, parent, action: 'delete', id }, () => service.delete(ctx, { id }))));
}

export interface AttachmentSource {
  size: number;
  sha256: string;
  read(offset: number, length: number): Promise<Buffer>;
}

export async function writeParts(service: AttachmentService, ctx: AttachmentContext, userId: string,
  parent: string, source: AttachmentSource) {
  for (let offset = chunk; offset < source.size; offset += chunk) {
    const index = String(offset / chunk).padStart(3, '0');
    const bytes = await source.read(offset, Math.min(chunk, source.size - offset));
    await partGrant.run({ userId, parent, action: 'register' }, () => service.register(ctx, {
      domain, entityType: partType, entityId: parent, visibility: 'domain', mimeType: 'application/octet-stream',
      filename: index + '-' + source.size + '-' + source.sha256,
      contentBase64: bytes.toString('base64'),
    }));
  }
}

export async function openAttachment(db: Database, service: AttachmentService, ctx: AttachmentContext, id: string) {
  const first = await assembling.run(id, () => service.get(ctx, { id }));
  const { record } = first;
  const invalid = () => new IpdServiceError('INVALID_ATTACHMENT', 409, '交付件附件不完整');
  if (record.id !== id || record.domain !== domain || ![entityType, largeType].includes(record.entityType)) throw invalid();
  if (record.entityType !== largeType) {
    return { record, size: first.content.length, sha256: digest(first.content), inline: first.content,
      async *chunks() { yield first.content; } };
  }
  const parts = (await partsFor(db, [id])).get(id) ?? [];
  const size = chunk + parts.reduce((sum, part) => sum + part.size, 0);
  if (first.content.length !== chunk || size <= chunk || size > maxDeliverableBytes ||
      parts.length !== Math.ceil(size / chunk) - 1) throw invalid();
  const userId = String(ctx.state?.currentUser?.id);
  const hash = parts[0].filename.split('-')[2];
  if (!/^[a-f0-9]{64}$/.test(hash)) throw invalid();
  for (const [index, part] of parts.entries()) {
    const offset = (index + 1) * chunk;
    if (part.filename !== String(index + 1).padStart(3, '0') + '-' + size + '-' + hash ||
        part.size !== Math.min(chunk, size - offset)) throw invalid();
  }
  async function* chunks() {
    const check = createHash('sha256').update(first.content);
    yield first.content;
    for (const part of parts) {
      const piece = await partGrant.run({ userId, parent: id, action: 'get', id: part.id },
        () => service.get(ctx, { id: part.id }));
      if (piece.content.length !== part.size || piece.record.id !== part.id || piece.record.domain !== domain ||
          piece.record.entityType !== partType || piece.record.entityId !== id) throw invalid();
      check.update(piece.content);
      yield piece.content;
    }
    if (check.digest('hex') !== hash) throw invalid();
  }
  return { record: { ...record, entityType, sizeBytes: size, sha256: hash,
    mimeType: deliverableMime(record.filename) ?? 'application/octet-stream' }, size, sha256: hash, chunks };
}

export async function readAttachment(db: Database, service: AttachmentService, ctx: AttachmentContext, id: string) {
  const file = await openAttachment(db, service, ctx, id);
  if (file.inline) return { record: file.record, content: file.inline };
  const content = Buffer.alloc(file.size);
  let offset = 0;
  for await (const piece of file.chunks()) {
    content.set(piece, offset);
    offset += piece.length;
  }
  return { record: file.record, content };
}
