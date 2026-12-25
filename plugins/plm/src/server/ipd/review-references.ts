import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { attachmentId, upload, type AttachmentPolicy } from '../../../../workbench-shell/src/shared/attachments';
import { referenceDomain, referenceEntity, referenceMaxBytes, referenceMime } from '../../shared/ipd/reviewReferences';
import type { IpdTemplate, ReviewReferenceTemplate } from '../../shared/ipd/templateTypes';
import { AccessControlError } from '../access-control/errors';
import { canPlmAction, withPlmPolicy } from '../rbac-policy';
import { scanZeroPiiStrict } from '../pii-guard';
import { toPlainRow } from './ipd-error';

export const referenceSchema = z.object({
  attachmentId: attachmentId.shape.id,
  fileName: upload.shape.filename.refine(name => !!referenceMime(name)),
  fileSize: z.number().int().positive().max(referenceMaxBytes).optional(),
  mimeType: z.string().trim().min(1).max(150).optional(),
  uploadedAt: z.string().datetime({ offset: true }).optional(),
  note: z.string().trim().max(255).optional(),
}).strict();

export function referencePolicy(db: Database): AttachmentPolicy {
  return {
    canAccess(actor, file) {
      if (actor.source !== 'session' || file.domain !== referenceDomain || file.entityType !== referenceEntity) return false;
      return withPlmPolicy(db, () => {
        if (actor.action === 'list' || actor.action === 'get') return canPlmAction('ipd.read', actor.roles);
        if (!actor.roles.includes('rd_pmo') && !canPlmAction('config.admin', actor.roles)) return false;
        if (actor.action === 'delete') return true;
        return actor.action === 'register' && file.visibility === 'domain' && !!file.filename &&
          !!referenceMime(file.filename) && !scanZeroPiiStrict(file.filename).length &&
          !!file.sizeBytes && file.sizeBytes > 0 && file.sizeBytes <= referenceMaxBytes;
      });
    },
  };
}

// Resolve new links in one query under the same lock as the template snapshot.
// Never allow another domain's attachment to be presented under a different filename.
export async function validateReferenceFiles(db: Database, input: IpdTemplate, previous: IpdTemplate | null, transaction: unknown) {
  const old = new Map(previous?.deliverables.map(d => [d.key, d.referenceTemplate]));
  const changed: ReviewReferenceTemplate[] = [];
  for (const item of input.deliverables) {
    const ref = item.referenceTemplate;
    if (!ref) continue;
    const prior = old.get(item.key);
    if (prior?.attachmentId === ref.attachmentId) item.referenceTemplate = { ...prior, note: ref.note ?? prior.note };
    else changed.push(ref);
  }
  if (!changed.length) return;
  const rows = await db.getCollection('sw_attachments')?.model.findAll({
    where: { id: changed.map(r => r.attachmentId), domain: referenceDomain, entity_type: referenceEntity,
      entity_id: input.templateKey, visibility: 'domain', deleted_at: null },
    attributes: ['id', 'filename', 'size_bytes', 'mime_type', 'created_at'], transaction,
  });
  const files = new Map(rows?.map(toPlainRow).map(row => [String(row.id), row]));
  for (const ref of changed) {
    const file = files.get(ref.attachmentId);
    if (!file || file.filename !== ref.fileName || !(Number(file.size_bytes) > 0 && Number(file.size_bytes) <= referenceMaxBytes)) {
      throw new AccessControlError('INVALID_REFERENCE', 422, '参考模板附件无效，请重新上传', {
        errorFields: [{ path: 'referenceTemplate.attachmentId', code: 'invalid_reference' }],
      });
    }
    ref.fileSize = Number(file.size_bytes);
    ref.mimeType = String(file.mime_type);
    ref.uploadedAt = new Date(String(file.created_at)).toISOString();
  }
}
