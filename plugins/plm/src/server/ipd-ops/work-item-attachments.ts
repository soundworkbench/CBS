import type { Database } from '@nocobase/database';
import { serverAttachments, type AttachmentPolicy } from '../../../../workbench-shell/src/shared/attachments';
import { WORK_ITEM_ATTACHMENT_DOMAIN } from '../../shared/ipd-ops/collaboration';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { resolveSafeUserDisplayName } from '../mcp/key-service';
import { forProjectViewer, projectScope } from '../project-scope';
import { plmConstraints } from '../rbac-policy';
import { linkTables } from './entity-links';
import { IpdOpsServiceError, toPlain } from './errors';
import { attachmentIdsOf, getWorkItemHistory } from './work-item-history';

type Kind = 'task' | 'issue';

async function referenced(db: Database, type: Kind, row: Record<string, any>, id: string) {
  if (type === 'issue') return attachmentIdsOf(row.attachment_ids).includes(id);
  // Progress entries are immutable, so their files have to stay as well.
  for (let offset = 0; ; offset += 200) {
    const { items, hasMore } = await getWorkItemHistory(db, type, Number(row.id), { limit: 200, offset });
    if (items.some(item => item.attachmentIds.includes(id))) return true;
    if (!hasMore) return false;
  }
}

/** Files follow their record: whoever can open it reads them, and only workbench writers add more. */
export function workItemAttachmentPolicy(db: Database): AttachmentPolicy {
  return {
    async canAccess(actor, record) {
      const type = record.entityType;
      if (actor.source !== 'session' || (type !== 'task' && type !== 'issue') ||
          !/^[1-9]\d{0,14}$/.test(record.entityId)) return false;
      const write = actor.action === 'register' || actor.action === 'delete';
      const writers: readonly string[] = WORKBENCH_WRITE_ALLOWED_ROLES;
      if (!actor.roles.some(role => write ? writers.includes(role) : plmConstraints.accounts.has(role))) return false;
      const scoped = forProjectViewer(db, {
        userId: actor.userId, roles: actor.roles, loadDisplayName: () => resolveSafeUserDisplayName(db, actor.userId),
      });
      // The scoped lookup throws for a foreign record. The shared service treats that as a denial.
      const row = toPlain(await scoped.getCollection(linkTables[type])?.model.findOne({
        where: { id: Number(record.entityId) },
      }));
      if (!row.id || row.deleted_at) return false;
      return actor.action !== 'delete' || !record.id || !await referenced(scoped, type, row, record.id);
    },
  };
}

export function registerWorkItemAttachments(app: { resourceManager: object }, db: Database) {
  return serverAttachments(app).registerDomain(WORK_ITEM_ATTACHMENT_DOMAIN, workItemAttachmentPolicy(db));
}

/** Only files uploaded to this very record, and visible to its readers, can be referenced. */
export async function assertAttachments(db: Database, transaction: unknown, type: Kind, id: number,
  attachmentIds: string[] | undefined) {
  if (!attachmentIds?.length) return;
  const model = (projectScope(db)?.source ?? db).getCollection('sw_attachments')?.model;
  if (!model) throw new IpdOpsServiceError('ATTACHMENTS_UNAVAILABLE', 503, '共享附件服务不可用');
  const rows: unknown[] = await model.findAll({
    where: {
      id: attachmentIds, domain: WORK_ITEM_ATTACHMENT_DOMAIN, entity_type: type, entity_id: String(id),
      visibility: 'domain', deleted_at: null,
    },
    attributes: ['id'], ...(transaction ? { transaction } : {}),
  });
  const found = new Set(rows.map(row => String(toPlain(row).id)));
  if (attachmentIds.some(file => !found.has(file))) {
    throw new IpdOpsServiceError('INVALID_ATTACHMENT', 400, '附件不存在、未对项目成员开放或不属于当前单据');
  }
}
