import { AsyncLocalStorage } from 'node:async_hooks';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  serverAttachments, type AttachmentContext, type AttachmentPolicy,
} from '../../../../workbench-shell/src/shared/server-registry';
import { upload } from '../../../../workbench-shell/src/shared/attachments';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { deliverableMime } from '../../shared/ipd/deliverableFiles';
import { forProjectViewer, projectScope } from '../project-scope';
import { resolveSafeUserDisplayName } from '../mcp/key-service';
import { IpdServiceError, toPlainRow } from './ipd-error';

const domain = 'rd_deliverables';
const entityType = 'node_deliverable';
const services = new WeakMap<Database, ReturnType<typeof serverAttachments>>();
const mutation = new AsyncLocalStorage<{ userId: string; entityId: string; deleteId?: string }>();
export const fileInput = upload.pick({ filename: true, contentBase64: true }).strict()
  .refine(file => !!deliverableMime(file.filename), '不支持该附件类型');
export type DeliverableAttachment = { id: string; filename: string };

export function deliverablePolicy(db: Database): AttachmentPolicy {
  return {
    async canAccess(actor, record) {
      if (actor.source !== 'session' || record.entityType !== entityType || !/^[1-9]\d*$/.test(record.entityId)) return false;
      // Generic shell writes must never bypass the node lock, project ACL or audit.
      if (actor.action === 'register' || actor.action === 'delete') {
        const grant = mutation.getStore();
        return grant?.userId === actor.userId && grant.entityId === record.entityId &&
          (actor.action === 'delete' ? grant.deleteId === record.id : !grant.deleteId);
      }
      if (actor.action !== 'get' || !actor.roles.some(role =>
        [...WORKBENCH_WRITE_ALLOWED_ROLES, 'rd_viewer', 'pmo', 'mcp_readonly'].includes(role))) return false;
      const scoped = forProjectViewer(db, {
        ...actor, loadDisplayName: () => resolveSafeUserDisplayName(db, actor.userId),
      });
      const row = await scoped.getCollection('rd_node_deliverables')?.model.findOne({
        where: { id: Number.isSafeInteger(Number(record.entityId)) ? Number(record.entityId) : record.entityId }, attributes: ['id', 'project_work_item_id'],
      });
      return !!row;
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

// Only look up public metadata for rows already selected by the scoped node query.
export async function filesByDeliverable(db: Database, ids: string[], transaction?: unknown) {
  const result = new Map<string, DeliverableAttachment[]>();
  if (!ids.length) return result;
  const model = db.getCollection('sw_attachments')?.model;
  if (!model) return result;
  const rows = await model.findAll({
    where: { domain, entity_type: entityType, entity_id: ids, visibility: 'domain', deleted_at: null },
    transaction, attributes: ['id', 'entity_id', 'filename'], order: [['created_at', 'DESC']],
  });
  for (const raw of rows) {
    const row = toPlainRow(raw);
    const key = String(row.entity_id);
    const files = result.get(key) ?? [];
    files.push({ id: String(row.id), filename: String(row.filename) });
    result.set(key, files);
  }
  return result;
}

export async function attachFile(db: Database, ctx: AttachmentContext | undefined, userId: string,
  entityId: string, file: z.infer<typeof fileInput>) {
  const service = services.get(projectScope(db)?.source ?? db);
  if (!ctx || !service || !/^[1-9]\d*$/.test(entityId)) {
    throw new IpdServiceError('ATTACHMENTS_UNAVAILABLE', 503, '共享附件服务不可用');
  }
  const mimeType = deliverableMime(file.filename);
  if (!mimeType || (mimeType === 'application/octet-stream' &&
      !['504b0304', '504b0506', '504b0708'].includes(Buffer.from(file.contentBase64.slice(0, 8), 'base64').toString('hex', 0, 4)))) {
    throw new IpdServiceError('INVALID_INPUT', 400, '附件格式与文件名不符');
  }
  const { id, filename } = await mutation.run({ userId, entityId }, () =>
    service.register(ctx, { ...file, domain, entityType, entityId, mimeType, visibility: 'domain' }));
  return {
    file: { id, filename },
    rollback: () => mutation.run({ userId, entityId, deleteId: id }, () => service.delete(ctx, { id })),
  };
}
