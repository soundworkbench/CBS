import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { z } from 'zod';
import {
  MAX_ATTACHMENT_BYTES, serverAttachments, upload, type AttachmentPolicy,
} from '../../../../workbench-shell/src/shared/attachments';
import { resolveSafeUserDisplayName } from '../mcp/key-service';
import { forProjectViewer, projectScope } from '../project-scope';
import { canPlmAction, withPlmPolicy } from '../rbac-policy';
import { assertTestMgmtZeroPii, requireModel, TestMgmtError, toPlainRow, txOpts } from './errors';
import { readPlan, selectedRound } from './rounds-service';

const domain = 'rd_test_evidence';
const entityType = 'test_run';
const media = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'],
  ['log', 'text/plain'], ['txt', 'text/plain'], ['csv', 'text/plain'], ['json', 'text/plain'],
  ['raw', 'application/octet-stream'], ['bin', 'application/octet-stream'], ['dat', 'application/octet-stream'],
]);
function mimeFor(filename: string) {
  return media.get(/.+\.([^.]+)$/.exec(filename)?.[1].toLowerCase() ?? '');
}

export function testEvidencePolicy(db: Database): AttachmentPolicy {
  return {
    async canAccess(actor, record) {
      if (actor.source !== 'session' || record.entityType !== entityType || actor.action === 'delete' ||
          !/^[1-9]\d{0,14}$/.test(record.entityId)) return false;
      const write = actor.action === 'register';
      if (!await withPlmPolicy(db, () => canPlmAction(write ? 'test.write' : 'test.read', actor.roles))) return false;
      const scoped = forProjectViewer(db, {
        userId: actor.userId, roles: actor.roles, loadDisplayName: () => resolveSafeUserDisplayName(db, actor.userId),
      });
      const run = toPlainRow(await requireModel(scoped, 'rd_test_plan_runs').findOne({
        where: { id: Number(record.entityId) }, ...txOpts(actor.transaction),
      }));
      if (!run.id) return false;
      if (!write) return true;
      if (!record.filename || !record.sizeBytes || record.sizeBytes > MAX_ATTACHMENT_BYTES ||
          record.visibility !== 'domain' || record.mimeType !== mimeFor(record.filename)) return false;
      assertTestMgmtZeroPii(record.filename, '证据文件名');
      const plan = await readPlan(scoped, Number(run.plan_id), actor.transaction);
      return !['archived', 'cancelled'].includes(plan.status) && selectedRound(plan) === Number(run.round_no ?? 1)
        && !!await requireModel(scoped, 'rd_test_cases').findOne({
          where: { id: run.case_id, deleted_at: null }, ...txOpts(actor.transaction),
        });
    },
  };
}

export function registerTestEvidence(resourceManager: object, db: Database) {
  return serverAttachments({ resourceManager }).registerDomain(domain, testEvidencePolicy(db));
}

const evidenceInput = z.object({
  runId: z.number().int().positive().safe(), filename: upload.shape.filename,
  contentBase64: upload.shape.contentBase64, mimeType: upload.shape.mimeType.optional(),
}).strict();

export async function uploadTestEvidence(ctx: ActionContext, resourceManager: object, input: unknown) {
  const parsed = evidenceInput.safeParse(input);
  if (!parsed.success) throw new TestMgmtError('INVALID_EVIDENCE', 400, '文件参数无效或超过 5 MB');
  const { runId, filename, contentBase64, mimeType } = parsed.data;
  const type = mimeFor(filename);
  const bytes = Buffer.from(contentBase64, 'base64');
  if (!type || (mimeType && mimeType !== type) || !bytes.length || bytes.length > MAX_ATTACHMENT_BYTES ||
      bytes.toString('base64') !== contentBase64) {
    throw new TestMgmtError('INVALID_EVIDENCE', 400, '文件类型、内容或大小不符合要求');
  }
  assertTestMgmtZeroPii(filename, '证据文件名');
  if (type === 'text/plain') assertTestMgmtZeroPii(bytes.toString('utf8'), '测试日志');
  return serverAttachments({ resourceManager }).register(ctx, {
    domain, entityType, entityId: String(runId), filename, mimeType: type, contentBase64, visibility: 'domain',
  });
}

export async function listTestEvidence(ctx: ActionContext, resourceManager: object, runId: number, offset: number) {
  if (!Number.isSafeInteger(runId) || runId < 1 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) {
    throw new TestMgmtError('INVALID_EVIDENCE', 400, '执行编号或分页参数无效');
  }
  return serverAttachments({ resourceManager }).list(ctx, {
    domain, entityType, entityId: String(runId), limit: 100, offset,
  });
}

export async function assertRunEvidence(db: Database, tx: unknown, runId: number, ids?: string[]) {
  if (!ids?.length) return;
  const rows: unknown[] = await requireModel(projectScope(db)?.source ?? db, 'sw_attachments').findAll({
    where: { id: ids, domain, entity_type: entityType, entity_id: String(runId), visibility: 'domain', deleted_at: null },
    attributes: ['id'], ...txOpts(tx), lock: true,
  });
  const found = new Set(rows.map(row => String(toPlainRow(row).id)));
  if (ids.some(id => !found.has(id))) {
    throw new TestMgmtError('INVALID_EVIDENCE', 400, '证据不存在或不属于当前执行记录');
  }
}
